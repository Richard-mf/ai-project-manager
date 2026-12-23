import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarDays, Hash, Link2, ListChecks, Plus, Table2, Type, X } from "lucide-react";
import { sheetFieldTypes, type Sheet, type SheetFieldDraft } from "../core/sheets.ts";
import "./sheet-designer.css";

type FieldType = SheetFieldDraft["type"];
type FieldInput = { id: number; name: string; type: FieldType; options: string };
const fieldStyles = {
  text: { label: "文本", icon: Type },
  number: { label: "数字", icon: Hash },
  date: { label: "日期", icon: CalendarDays },
  select: { label: "单选", icon: ListChecks },
  project: { label: "关联项目", icon: Link2 },
};
const maxFields = 40;
const maxNameLength = 80;

type Props = {
  sheet?: Sheet;
  notice: string;
  close: () => void;
  reload: () => Promise<boolean | void>;
  submit: (input:
    | { op: "create"; name: string; fields: SheetFieldDraft[] }
    | { op: "addField"; sheetId: string; revision: number; field: SheetFieldDraft }
  ) => Promise<boolean | undefined>;
};

function newField(id: number): FieldInput {
  return { id, name: "", type: "text", options: "" };
}

function fieldValue(input: FieldInput): SheetFieldDraft {
  const name = input.name.trim();
  if (!name) throw new Error("请填写字段名称。");
  if (input.type !== "select") return { name, type: input.type };
  const options = input.options.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  if (options.length === 0 || options.length > 50 || options.some((item) => item.length > maxNameLength))
    throw new Error("单选字段需填写 1 至 50 个选项，每个选项最多 80 字。");
  if (new Set(options).size !== options.length) throw new Error("同一字段的单选选项不能重复。");
  return { name, type: input.type, options };
}

export function SheetDesigner({ sheet, notice, close, reload, submit }: Props) {
  const [name, setName] = useState("");
  const [firstName, setFirstName] = useState("标题");
  const [fields, setFields] = useState<FieldInput[]>(() => sheet ? [newField(1)] : []);
  const [revision, setRevision] = useState(sheet?.revision);
  const [refreshing, setRefreshing] = useState(false);
  const [rebasing, setRebasing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const nextField = useRef(2);
  const content = useRef<HTMLDivElement>(null);
  const heading = sheet ? "追加字段" : "新建表格";
  const capacity = maxFields - (sheet?.fields.length ?? 1);
  const outdated = !!sheet && sheet.revision !== revision;

  useEffect(() => {
    if (failed && notice) setError(notice);
  }, [failed, notice]);
  useEffect(() => {
    if (rebasing && sheet) {
      setRevision(sheet.revision);
      setRebasing(false);
    }
  }, [rebasing, sheet]);

  function updateField(id: number, change: Partial<FieldInput>) {
    setFields((current) => current.map((field) => field.id === id ? { ...field, ...change } : field));
  }

  function addField() {
    const field = newField(nextField.current++);
    setFields((current) => [...current, field]);
    requestAnimationFrame(() => content.current?.querySelector<HTMLInputElement>(`[data-field-input="${field.id}"]`)?.focus());
  }

  async function refreshSchema() {
    setRefreshing(true);
    try {
      if (await reload() === false) {
        setError("无法刷新表格，请重试。当前输入已保留。");
      } else {
        setError("");
        setFailed(false);
        setRebasing(true);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || refreshing || outdated) return;
    setError("");
    setFailed(false);
    setSaving(true);
    try {
      const candidates = fields.map(fieldValue);
      if (sheet) {
        const [field] = candidates;
        if (!field || capacity < 1) throw new Error("这张表已达到 40 个字段上限。");
        if (sheet.fields.some((item) => item.name === field.name)) throw new Error("同一张表内的字段名称不能重复。");
        if (!(await submit({ op: "addField", sheetId: sheet.id, revision: revision!, field }))) {
          setError("未能追加字段。请检查表格结构后重试。");
          setFailed(true);
        }
      } else {
        const title = name.trim();
        const first = firstName.trim();
        if (!title || !first) throw new Error("请填写表格名称和首列名称。");
        const columns: SheetFieldDraft[] = [{ name: first, type: "text", required: true }, ...candidates];
        if (columns.length > maxFields) throw new Error("每张表最多可有 40 个字段。");
        if (new Set(columns.map((field) => field.name)).size !== columns.length)
          throw new Error("同一张表内的字段名称不能重复。");
        if (!(await submit({ op: "create", name: title, fields: columns }))) {
          setError("未能创建表格，请核对表名后重试。");
          setFailed(true);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className="sheet-designer" aria-label={heading}
      ref={(node) => { if (node && !node.open) node.showModal(); }}
      onCancel={(event) => { event.preventDefault(); if (!saving && !refreshing) close(); }}>
      <form onSubmit={save}>
        <div className="sheet-designer-heading">
          <span className="sheet-designer-icon"><Table2 size={19} aria-hidden="true" /></span>
          <div>
            <h2>{heading}</h2>
            {sheet && <small>{sheet.name} · {sheet.fields.length} 个字段</small>}
          </div>
          <button className="sheet-designer-close" type="button" aria-label="关闭" onClick={close} disabled={saving || refreshing}>
            <X size={18} />
          </button>
        </div>
        <div className="sheet-designer-content" ref={content}>
          {!sheet && (
            <>
              <label>
                表格名称
                <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="例如 交付验收" maxLength={maxNameLength} required />
              </label>
              <fieldset className="sheet-designer-fields">
                <legend>首列 · 必填文本</legend>
                <label>
                  首列名称
                  <input value={firstName} onChange={(event) => setFirstName(event.target.value)} maxLength={maxNameLength} required />
                </label>
              </fieldset>
            </>
          )}
          {(sheet || fields.length > 0) && (
            <fieldset className="sheet-designer-fields">
              <legend>{sheet ? "字段配置" : "其他字段"}</legend>
              {fields.map((field, index) => {
                const Icon = fieldStyles[field.type].icon;
                const label = sheet ? "" : `第 ${index + 1} 个`;
                return (
                  <div className="sheet-designer-field" key={field.id}>
                    <div className="sheet-designer-field-row">
                      <label>
                        {label}字段名称
                        <input autoFocus={!!sheet} data-field-input={field.id} required value={field.name} maxLength={maxNameLength}
                          placeholder="输入字段名称" onChange={(event) => updateField(field.id, { name: event.target.value })} />
                      </label>
                      <label>
                        字段类型
                        <span className="sheet-designer-type">
                          <Icon size={15} aria-hidden="true" />
                          <select aria-label={label + "字段类型"} value={field.type}
                            onChange={(event) => updateField(field.id, { type: event.target.value as FieldType })}>
                            {sheetFieldTypes.map((type) => <option value={type} key={type}>{fieldStyles[type].label}</option>)}
                          </select>
                        </span>
                      </label>
                      {!sheet && (
                        <button className="sheet-designer-remove" type="button" aria-label={`移除第 ${index + 1} 个字段`}
                          onClick={() => setFields((current) => current.filter((item) => item.id !== field.id))}>
                          <X size={16} />
                        </button>
                      )}
                    </div>
                    {field.type === "select" && (
                      <label>
                        单选选项，每行一个
                        <textarea rows={3} value={field.options} required placeholder={"待处理\n已完成"}
                          onChange={(event) => updateField(field.id, { options: event.target.value })} />
                      </label>
                    )}
                  </div>
                );
              })}
            </fieldset>
          )}
          {!sheet && <button type="button" className="sheet-designer-add" disabled={fields.length >= capacity} onClick={addField}><Plus size={16} /> 添加字段</button>}
          {outdated && <p role="alert">字段结构已更新。请重新加载后核对并保存。</p>}
          {error && <p role="alert">{error}</p>}
          {sheet && (outdated || failed) && (
            <button type="button" className="sheet-designer-refresh" disabled={refreshing || saving} onClick={refreshSchema}>
              {refreshing ? "正在加载…" : "重新加载表格"}
            </button>
          )}
        </div>
        <div className="sheet-designer-actions">
          <button type="button" className="sheet-designer-cancel" disabled={saving || refreshing} onClick={close}>取消</button>
          <button type="submit" className="sheet-designer-submit" disabled={saving || refreshing || outdated || (!!sheet && capacity < 1)}>
            {saving ? "正在保存…" : sheet ? "添加字段" : "创建表格"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
