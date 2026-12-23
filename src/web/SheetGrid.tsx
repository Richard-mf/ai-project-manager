import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowUpRight, CalendarDays, CircleDot, Columns3, Hash, Link2, Plus, Search, Trash2, Type, UserRound } from "lucide-react";
import type { Plan } from "../core/portfolio.ts";
import { isSheetProgressField, type Sheet, type SheetField, type SheetRow } from "../core/sheets.ts";
import "./grid.css";
import "./sheet-grid.css";

type SheetGridProps = {
  sheet: Sheet;
  plans: Plan[];
  writable: boolean;
  act: (action: string, body: unknown) => Promise<boolean | undefined>;
  load: () => Promise<boolean | void>;
  openProject: (plan: Plan) => void;
  addField: () => void;
  initialProjectId?: string;
  projectFilterRequest?: number;
};

type Values = SheetRow["values"];
type Draft = { original?: SheetRow; values: Values; fieldId: string };
type Feedback = { message: string; reload?: boolean };

const fieldIcons = { text: Type, number: Hash, date: CalendarDays, select: CircleDot, project: Link2 };
const widths = { text: 172, number: 104, date: 127, select: 134, project: 176 };
const collator = new Intl.Collator("zh-CN", { numeric: true });
const titleColors = ["#1765c1", "#7545b3", "#087d68", "#176b91", "#a13f73", "#98552b"];
const defaultTones = ["blue", "yellow", "green", "gray"];
const selectTones = new Map([
  ["已完成", "green"], ["已交付", "green"], ["已关闭", "green"],
  ["已采纳", "blue"], ["已规划", "blue"], ["待验证", "blue"],
  ["进行中", "yellow"], ["处理中", "yellow"], ["中", "yellow"], ["一般", "yellow"],
  ["待规划", "gray"], ["待处理", "gray"], ["待评估", "gray"], ["暂缓", "gray"], ["低", "gray"], ["轻微", "gray"],
  ["高", "red"], ["严重", "red"],
]);

function valueIssue(field: SheetField, value: string, projects: Map<string, Plan>, required: boolean) {
  if (value.length > 4000) return `「${field.name}」最多 4000 字。`;
  if (!value.trim()) return required ? `请填写「${field.name}」。` : "";
  switch (field.type) {
    case "number": {
      const number = Number(value);
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(number))
        return `「${field.name}」需要有效数字。`;
      return isSheetProgressField(field) && (number < 0 || number > 100) ? "进度须在 0–100 之间。" : "";
    }
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value ? "" : `「${field.name}」需要有效日期。`;
    case "select":
      return field.options?.includes(value) ? "" : `请为「${field.name}」选择有效选项。`;
    case "project":
      return projects.has(value) ? "" : `请为「${field.name}」选择可用项目，或清空关联。`;
    case "text":
      return "";
  }
}

function SheetCellValue({ field, text, title, rowId }: { field: SheetField; text: string; title: boolean; rowId: string }) {
  if (!text) return <span className="wb-grid-empty-cell">—</span>;
  if (title) {
    const color = [...rowId].reduce((hash, char) => (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0, 0);
    return <span className="wb-project-chip" style={{ "--wb-project-color": titleColors[color % titleColors.length] } as CSSProperties}>
      <span className="wb-grid-text">{text}</span>
    </span>;
  }
  if (field.type === "text" && field.name === "负责人") {
    return <span className="wb-owner-chip">
      <span className="wb-owner-icon"><UserRound size={11} aria-hidden="true" /></span><span className="wb-grid-text">{text}</span>
    </span>;
  }
  if (field.type === "select") {
    const index = Math.max(0, field.options?.indexOf(text) ?? 0);
    const tone = selectTones.get(text) ?? defaultTones[index % defaultTones.length];
    return <span className="wb-stage sheet-grid-option" data-tone={tone}><span className="wb-grid-text">{text}</span></span>;
  }
  if (isSheetProgressField(field)) {
    const width = Math.min(100, Math.max(0, Number(text) || 0));
    return <span className="wb-grid-progress">
      <span className="wb-grid-progress-track" aria-hidden="true"><span style={{ width: width + "%" }} /></span>
      <span>{text}%</span>
    </span>;
  }
  if (field.type === "date") return <time dateTime={text} className="wb-grid-date">{text}</time>;
  if (field.type === "number") return <span className="wb-grid-text wb-grid-number">{text}</span>;
  return <span className={field.type === "project" ? "sheet-grid-project wb-grid-text" : "wb-grid-text"}>{text}</span>;
}

function SheetCellEditor({ field, value, change, projects, disabled }: {
  field: SheetField;
  value: string;
  change: (value: string) => void;
  projects: Map<string, Plan>;
  disabled: boolean;
}) {
  const props = {
    "aria-label": field.name,
    className: "wb-cell-input",
    "data-sheet-editor": true,
    value,
    disabled,
  };
  if (field.type === "select" || field.type === "project") {
    const options = field.type === "project"
      ? [...projects].map(([id, project]) => [id, project.name])
      : (field.options ?? []).map((option) => [option, option]);
    return (
      <select {...props} onChange={(event) => change(event.currentTarget.value)}>
        <option value="">{field.type === "project" ? "不关联项目" : "未选择"}</option>
        {value && !options.some(([id]) => id === value) && <option value={value}>当前值不可用</option>}
        {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    );
  }
  if (field.type === "text") {
    return <textarea {...props} rows={2} maxLength={4000} onChange={(event) => change(event.currentTarget.value)} />;
  }
  return <input {...props} type={field.type} step={field.type === "number" ? "any" : undefined}
    min={isSheetProgressField(field) ? 0 : undefined} max={isSheetProgressField(field) ? 100 : undefined}
    onChange={(event) => change(event.currentTarget.value)} />;
}

export function SheetGrid({
  sheet, plans, writable, act, load, openProject, addField, initialProjectId, projectFilterRequest,
}: SheetGridProps) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(initialProjectId ?? "");
  const [draft, setDraft] = useState<Draft>();
  const [deleting, setDeleting] = useState<SheetRow>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const grid = useRef<HTMLDivElement>(null);
  const shouldFocus = useRef(false);
  const projects = useMemo(() => new Map(
    plans.filter((plan): plan is Plan & { id: string } => !!plan.id)
      .toSorted((a, b) => collator.compare(a.name, b.name)).map((plan) => [plan.id, plan]),
  ), [plans]);
  const projectFields = sheet.fields.filter((field) => field.type === "project");
  const fieldValues = sheet.fields.map((field) => draft?.values[field.id] ?? "");
  const firstField = sheet.fields[0];
  const dirty = !!draft && sheet.fields.some((field, index) =>
    fieldValues[index] !== (draft.original?.values[field.id] ?? ""));
  const stale = !!draft?.original && sheet.rows.find((row) => row.id === draft.original?.id)?.revision !== draft.original.revision;
  const needle = search.trim().toLowerCase();
  const projectFilter = projectFields.length ? filter : "";
  const rows = sheet.rows.filter((row) => {
    if (projectFilter && !projectFields.some((field) => row.values[field.id] === projectFilter)) return false;
    return !needle || sheet.fields.some((field) => {
      const value = row.values[field.id] ?? "";
      const text = field.type === "project" ? projects.get(value)?.name ?? "" : value;
      return text.toLowerCase().includes(needle);
    });
  });
  const keepsDraft = !!draft?.original && !rows.some((row) => row.id === draft.original?.id);
  const hasDraftRow = !!draft && !draft.original;
  const widthFor = (field: SheetField, index: number) =>
    index === 0 ? "var(--sheet-title-width)" : widths[field.type] + "px";
  const columnWidths = sheet.fields.map(widthFor);

  useEffect(() => {
    setFilter(initialProjectId ?? "");
    setSearch("");
  }, [initialProjectId, projectFilterRequest]);

  useLayoutEffect(() => {
    if (shouldFocus.current) {
      shouldFocus.current = false;
      grid.current?.querySelector<HTMLElement>("[data-sheet-editor]")?.focus();
    }
  }, [draft]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function canBegin(sameRow: boolean) {
    if (!writable || busy) return false;
    if (dirty && !sameRow) {
      setFeedback({ message: "请先保存或取消当前行草稿。" });
      return false;
    }
    setDeleting(undefined);
    setFeedback(undefined);
    shouldFocus.current = true;
    return true;
  }

  function startEdit(row: SheetRow | undefined, fieldId: string) {
    const sameRow = !!draft && draft.original?.id === row?.id;
    if (!canBegin(sameRow)) return;
    if (sameRow) setDraft({ ...draft, fieldId });
    else if (row) setDraft({ original: row, values: { ...row.values }, fieldId });
  }

  function addRow() {
    if (!firstField || !canBegin(!!draft && !draft.original)) return;
    const relation = projectFields[0];
    const values = relation && projects.has(filter) ? { [relation.id]: filter } : {};
    setDraft((current) => current && !current.original
      ? { ...current, fieldId: firstField.id }
      : { values, fieldId: firstField.id });
  }

  function cancel() {
    setDraft(undefined);
    setFeedback(undefined);
  }

  async function save() {
    if (!draft || busy || stale || !writable) return;
    const original = draft.original;
    const values: Values = {};
    for (const [index, field] of sheet.fields.entries()) {
      const before = original?.values[field.id] ?? "";
      const value = fieldValues[index];
      if (original && value === before) continue;
      const issue = valueIssue(field, field.type === "text" ? value : value.trim(), projects, index === 0 || !!field.required);
      if (issue) {
        shouldFocus.current = true;
        setDraft({ ...draft, fieldId: field.id });
        setFeedback({ message: issue });
        return;
      }
      if (original || value !== "") values[field.id] = value;
    }
    setBusy(true);
    setFeedback(undefined);
    try {
      const saved = await act("sheet", {
        op: "saveRow", sheetId: sheet.id, values,
        ...(original ? { rowId: original.id, revision: original.revision } : {}),
      });
      if (saved) cancel();
      else setFeedback({ message: "保存失败，草稿已保留。可重试或重新加载记录。", reload: true });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleting || busy || !writable) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      if (await act("sheet", { op: "deleteRow", sheetId: sheet.id, rowId: deleting.id, revision: deleting.revision })) {
        if (draft?.original?.id === deleting.id) cancel();
        setDeleting(undefined);
      } else setFeedback({ message: "删除失败，记录可能已更新。请重新加载后核对。", reload: true });
    } finally {
      setBusy(false);
    }
  }

  async function reload() {
    setBusy(true);
    try {
      if (await load() === false) {
        setFeedback({ message: "重新加载失败，草稿已保留。", reload: true });
      } else {
        if (!deleting || draft?.original?.id === deleting.id) cancel();
        else setFeedback(undefined);
        setDeleting(undefined);
      }
    } finally {
      setBusy(false);
    }
  }

  const entries = rows.map((row) => ({ row, key: row.id }));
  const shown = hasDraftRow ? [...entries, { row: undefined, key: "new" }] : entries;
  const deletingName = firstField && deleting?.values[firstField.id];

  return (
    <div className="sheet-grid" ref={grid} onKeyDown={(event) => {
      if (event.key !== "Escape" || busy || (!draft && !deleting)) return;
      event.preventDefault();
      event.stopPropagation();
      if (deleting) setDeleting(undefined);
      else cancel();
    }}>
      <div className="sheet-grid-tools" role="group" aria-label="数据表工具">
        {writable && <button type="button" className="sheet-grid-add" disabled={!firstField || busy} onClick={addRow}><Plus size={16} />添加一行</button>}
        <label className="sheet-grid-search">
          <Search size={15} aria-hidden="true" />
          <input aria-label="搜索记录" value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="搜索记录或关联项目" />
        </label>
        {projectFields.length > 0 && (
          <label className="sheet-grid-filter">
            <Link2 size={15} aria-hidden="true" />
            <select aria-label="按关联项目筛选" value={filter} onChange={(event) => setFilter(event.currentTarget.value)}>
              <option value="">全部关联项目</option>
              {filter && !projects.has(filter) && <option value={filter}>项目不可用</option>}
              {[...projects].map(([id, plan]) => <option key={id} value={id}>{plan.name}</option>)}
            </select>
          </label>
        )}
        <span className="sheet-grid-count">{rows.length} 条记录</span>
        {writable && <button type="button" className="sheet-grid-field" disabled={busy} onClick={addField}><Columns3 size={15} />追加字段</button>}
      </div>

      {deleting ? (
        <div className="sheet-grid-feedback sheet-grid-delete" role="alert">
          <span>删除「{deletingName || "当前记录"}」？{draft?.original?.id === deleting.id && dirty ? "该行草稿也将丢弃。" : "此操作无法撤销。"}</span>
          <button type="button" className="sheet-grid-delete-confirm" disabled={busy} onClick={() => void remove()}>确认删除</button>
          <button type="button" disabled={busy} onClick={() => setDeleting(undefined)}>取消删除</button>
        </div>
      ) : draft && (
        <div className="sheet-grid-feedback" aria-label="编辑记录">
          <span>{draft.original ? "正在编辑记录" : "新增记录"}{keepsDraft ? " · 记录不在当前筛选范围，草稿仍已保留" : ""}</span>
          <button type="button" className="sheet-grid-save" disabled={busy || stale || !writable || (!!draft.original && !dirty)} onClick={() => void save()}>保存</button>
          <button type="button" disabled={busy} onClick={cancel}>取消</button>
        </div>
      )}
      {(feedback || stale) && (
        <div className="sheet-grid-feedback sheet-grid-error" role="alert">
          <span>{feedback?.message ?? "记录已有新版本，重新加载会清除当前草稿。"}</span>
          {(stale || feedback?.reload) && <button type="button" disabled={busy} onClick={() => void reload()}>重新加载记录</button>}
        </div>
      )}

      {sheet.fields.length > 0 && (
        <div className="wb-table-scroll sheet-grid-scroll" role="region" aria-label={sheet.name + "表格"} tabIndex={0}>
          <table className="wb-table" style={{ minWidth: `calc(var(--wb-number-width) + ${columnWidths.join(" + ")}${writable ? " + 40px" : ""})` }}>
            <colgroup>
              <col className="wb-number-col" />
              {sheet.fields.map((field, index) => <col key={field.id} style={index === sheet.fields.length - 1 ? undefined : { width: columnWidths[index] }} />)}
              {writable && <col style={{ width: "40px" }} />}
            </colgroup>
            <thead>
              <tr>
                <th className="wb-row-number" scope="col"><span aria-label="行号">#</span></th>
                {sheet.fields.map((field, index) => {
                  const Icon = field.type === "text" && field.name === "负责人" ? UserRound : fieldIcons[field.type];
                  return <th key={field.id} className="wb-column-heading" scope="col" data-frozen={index === 0 || undefined} title={field.name}>
                    <span><Icon size={13} aria-hidden="true" /><span className="sheet-grid-heading-label">{field.name}</span>
                      {(index === 0 || field.required) && <span className="sheet-field-required" aria-label="必填">*</span>}
                    </span>
                  </th>;
                })}
                {writable && <th className="sheet-grid-row-action" scope="col" aria-label="操作"><span aria-hidden="true">···</span></th>}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ row, key }, index) => {
                const editing = !!draft && draft.original?.id === row?.id;
                return (
                  <tr key={key} data-editing={editing || undefined}>
                    <td className="wb-row-number sheet-grid-row-label">{index + 1}</td>
                    {sheet.fields.map((field, columnIndex) => {
                      const value = (editing ? draft?.values[field.id] : row?.values[field.id]) ?? "";
                      const project = field.type === "project" ? projects.get(value) : undefined;
                      const active = writable && editing && draft.fieldId === field.id;
                      const text = field.type === "project" ? project?.name ?? (value ? "项目不可用" : "") : value;
                      const view = <SheetCellValue field={field} text={text} title={columnIndex === 0} rowId={key} />;
                      const content = active ? (
                        <SheetCellEditor field={field} value={value} projects={projects} disabled={busy}
                          change={(next) => {
                            setDraft((current) => current && { ...current, values: { ...current.values, [field.id]: next } });
                            setFeedback(undefined);
                          }} />
                      ) : writable ? (
                        <button type="button" className="wb-edit-cell" disabled={busy}
                          aria-label={`编辑第 ${index + 1} 行${field.name}`} onClick={() => startEdit(row, field.id)}>{view}</button>
                      ) : view;
                      return (
                        <td key={field.id} data-frozen={columnIndex === 0 || undefined} data-active={active || undefined}
                          data-dirty={editing && (draft.original?.values[field.id] ?? "") !== value || undefined} title={active ? undefined : text}>
                          {project ? (
                            <div className="sheet-grid-relation">
                              {content}
                              <button type="button" className="wb-project-link" aria-label={`查看项目详情 ${project.name}`} title="查看项目详情"
                                onClick={() => openProject(project)}><ArrowUpRight size={14} aria-hidden="true" /></button>
                            </div>
                          ) : content}
                        </td>
                      );
                    })}
                    {writable && (
                      <td className="sheet-grid-row-action">
                        {row && <button type="button" disabled={busy} aria-label={`删除第 ${index + 1} 行`} title="删除行"
                          onClick={() => { setFeedback(undefined); setDeleting(row); }}><Trash2 size={14} aria-hidden="true" /></button>}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!shown.length && <p className="sheet-grid-empty">{search || projectFilter ? "没有符合条件的记录。" : "表中还没有记录。"}</p>}
        </div>
      )}
    </div>
  );
}
