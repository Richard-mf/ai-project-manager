import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  AlignLeft, ArrowDown, ArrowUp, ArrowUpRight, CalendarDays, CircleDot, Columns3,
  Filter, Gauge, Inbox, Layers3, ListOrdered, PaintBucket, Plus, Rows3, Save,
  Search, Signal, Trash2, Type, UserRound,
} from "lucide-react";
import type { SavedView, State } from "../core/model.ts";
import { phase, today, type Plan } from "../core/portfolio.ts";
import {
  attentionView,
  columnLabels,
  defaultView,
  parseView,
  queryProjects,
  signalLabels,
  workbenchColumns,
  workbenchOwners,
  workbenchPhases,
  workbenchSignals,
  type ViewConfig,
} from "../core/workbench.ts";
import "./table.css";
import "./grid.css";

type ViewSelection = { scope: string; value: string };
type ViewProps = {
  data: State;
  post: (action: string, body: unknown) => Promise<boolean | void>;
  reload: () => Promise<boolean | void>;
};

const allProjects = "all";
const attention = "attention";
const personal = (name: string) => "saved:" + name;
const priorities = ["高", "中", "低"] as const;
const emptyPlans: Plan[] = [];
const ownerLabel = (owner: string) => owner || "未指定负责人";
const shortSignalLabels = { overdue: "已逾期", risk: "风险信号", dueSoon: "7 天内到期" } as const;

function readStored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function getLocalViews() {
  const value = readStored<unknown>("flowhub.workbench.views", []);
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is SavedView => item && typeof item.name === "string" && "config" in item);
}

export function useProjectView({ data, post, reload }: ViewProps) {
  const [localViews, setLocalViews] = useState(getLocalViews);
  const [selection, setSelection] = useState<ViewSelection>();
  const [draft, setDraft] = useState<{ scope: string; config: ViewConfig }>();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const serverViews = data.views !== undefined;
  const scope = serverViews ? "account:" + data.access?.name : "browser";
  const scopeKey = "flowhub.workbench.selection." + scope;
  const saved = data.views ?? localViews;
  const savedSelection = readStored<unknown>(scopeKey, allProjects);
  const selected = selection?.scope === scope
    ? selection.value
    : typeof savedSelection === "string" ? savedSelection : allProjects;
  const name = selected.startsWith("saved:")
    ? selected.slice("saved:".length)
    : selected === attention ? "本周需要关注" : "全部项目";
  const selectedView = saved.find((item) => personal(item.name) === selected);
  const savedConfig = useMemo(() => {
    if (selectedView === undefined) return null;
    try {
      return parseView(selectedView.config);
    } catch {
      return null;
    }
  }, [selectedView]);
  const invalid = selected.startsWith("saved:") && savedConfig === null;
  const config = savedConfig ?? (selected === attention ? attentionView : defaultView);
  const activeConfig = draft?.scope === scope ? draft.config : config;
  const date = today();
  const plans = data.portfolio?.plans ?? emptyPlans;
  const query = useMemo(
    () => queryProjects(invalid ? emptyPlans : plans, data.entries, activeConfig, date, data.tasks),
    [activeConfig, data.entries, data.tasks, date, invalid, plans],
  );

  function select(value: string) {
    setSelection({ scope, value });
    setDraft(undefined);
    setMessage("");
    try {
      localStorage.setItem(scopeKey, JSON.stringify(value));
    } catch {
      // The selected view still works for the current session.
    }
  }
  function update(config: ViewConfig) {
    setDraft({ scope, config });
    setMessage("");
  }
  function persistLocal(items: SavedView[]) {
    try {
      localStorage.setItem("flowhub.workbench.views", JSON.stringify(items));
      setLocalViews(items);
      return true;
    } catch {
      setMessage("浏览器无法保存个人视图。请检查本地存储权限。");
      return false;
    }
  }
  async function save(rawName: string) {
    const viewName = rawName.trim();
    if (!viewName) return;
    setPending(true);
    try {
      const items = [...localViews.filter((item) => item.name !== viewName), { name: viewName, config: activeConfig }];
      const success = serverViews
        ? await post("view", { name: viewName, config: activeConfig })
        : persistLocal(items);
      if (success) {
        select(personal(viewName));
        setMessage("已保存个人视图");
      } else if (serverViews) setMessage("无法保存个人视图，请重试");
    } finally {
      setPending(false);
    }
  }
  async function remove() {
    if (!selectedView) return;
    setPending(true);
    try {
      const success = serverViews
        ? await post("view", { name, remove: true })
        : persistLocal(localViews.filter((item) => item.name !== name));
      if (success) {
        select(allProjects);
        setMessage("已删除个人视图");
      } else if (serverViews) setMessage("无法删除个人视图，请重试");
    } finally {
      setPending(false);
    }
  }
  return {
    ...query, name, date, config: activeConfig, invalid, selected, selectedView,
    saved, serverViews, message, pending, plans, owners: workbenchOwners(plans),
    dirty: draft?.scope === scope,
    writable: data.access?.role === "editor",
    select, update, save, remove, post, reload,
  };
}

type ProjectView = ReturnType<typeof useProjectView>;
export const gridRowHeights = ["compact", "standard", "tall"] as const;
export type GridRowHeight = (typeof gridRowHeights)[number];
const rowHeightLabels: Record<GridRowHeight, string> = {
  compact: "紧凑",
  standard: "标准",
  tall: "宽松",
};
type MenuProps = {
  label: string;
  icon: ReactNode;
  count?: number;
  active?: boolean;
  end?: boolean;
  children: ReactNode;
};

function ViewMenu({ label, icon, count, active, end, children }: MenuProps) {
  return (
    <details
      className={end ? "wb-tool wb-tool-end" : "wb-tool"}
      data-active={active || undefined}
      name="workbench-view-tools"
      onToggle={(event) => {
        const tool = event.currentTarget;
        if (!tool.open) return;
        tool.style.removeProperty("--wb-menu-shift");
        const box = tool.querySelector(".wb-menu")?.getBoundingClientRect();
        if (!box) return;
        const right = document.documentElement.clientWidth - 8;
        const shift = box.left < 8 ? 8 - box.left : Math.min(0, right - box.right);
        if (shift) tool.style.setProperty("--wb-menu-shift", shift + "px");
      }}
    >
      <summary>{icon}{label}{count ? <span className="wb-count">{count}</span> : null}</summary>
      <div className="wb-menu">{children}</div>
    </details>
  );
}

function CheckOptions<T extends string>({ name, options, selected, change, label = (value) => value }: {
  name: string;
  options: readonly T[];
  selected: readonly T[];
  change: (values: T[]) => void;
  label?: (value: T) => string;
}) {
  return (
    <fieldset className="wb-choices">
      <legend>{name}</legend>
      {options.map((option) => (
        <label key={option}>
          <input type="checkbox" checked={selected.includes(option)}
            onChange={(event) => change(event.target.checked ? [...selected, option] : selected.filter((value) => value !== option))} />
          {label(option)}
        </label>
      ))}
    </fieldset>
  );
}

function ViewFilters({ view }: { view: ProjectView }) {
  const { config, update } = view;
  const { filter } = config;
  const updateFilter = (patch: Partial<ViewConfig["filter"]>) => update({ ...config, filter: { ...filter, ...patch } });
  const count = filter.phases.length + filter.owners.length + filter.priorities.length + filter.signals.length;
  const owners = [...new Set([...view.owners, ...filter.owners])];
  return (
    <ViewMenu label="筛选" icon={<Filter size={15} />} count={count}>
      <CheckOptions name="阶段" options={workbenchPhases} selected={filter.phases} change={(phases) => updateFilter({ phases })} />
      <CheckOptions name="负责人" options={owners} selected={filter.owners} label={ownerLabel} change={(owners) => updateFilter({ owners })} />
      <CheckOptions name="优先级" options={[...priorities, "未填写"]} selected={filter.priorities}
        change={(priorities) => updateFilter({ priorities })} />
      <CheckOptions name="关注条件" options={workbenchSignals} selected={filter.signals}
        label={(signal) => signalLabels[signal]} change={(signals) => updateFilter({ signals })} />
      <label className="wb-select-field">
        关注条件匹配
        <select value={filter.signalMode} onChange={(event) => updateFilter({ signalMode: event.target.value === "all" ? "all" : "any" })}>
          <option value="any">任一项</option>
          <option value="all">全部满足</option>
        </select>
      </label>
      <button type="button" onClick={() => update({ ...config, filter: defaultView.filter })}>清空筛选</button>
    </ViewMenu>
  );
}

function ViewSorting({ view }: { view: ProjectView }) {
  const { config, update } = view;
  const available = workbenchColumns.filter((field) => !config.sort.some((item) => item.field === field));
  function change(index: number, next: ViewConfig["sort"][number]) {
    update({ ...config, sort: config.sort.map((item, at) => at === index ? next : item) });
  }
  return (
    <ViewMenu label="排序" icon={<ListOrdered size={16} />} count={config.sort.length}>
      {config.sort.map((item, index) => (
        <div className="wb-config-row" key={item.field}>
          <select aria-label={`第 ${index + 1} 排序字段`} value={item.field}
            onChange={(event) => change(index, { ...item, field: event.target.value as typeof item.field })}>
            <option value={item.field}>{columnLabels[item.field]}</option>
            {available.map((field) => <option key={field} value={field}>{columnLabels[field]}</option>)}
          </select>
          <select aria-label={`第 ${index + 1} 排序方向`} value={item.direction}
            onChange={(event) => change(index, { ...item, direction: event.target.value === "desc" ? "desc" : "asc" })}>
            <option value="asc">升序</option>
            <option value="desc">降序</option>
          </select>
          <button type="button" aria-label={`移除第 ${index + 1} 排序`}
            onClick={() => update({ ...config, sort: config.sort.filter((_, at) => at !== index) })}><Trash2 size={14} /></button>
        </div>
      ))}
      <button type="button" disabled={available.length === 0}
        onClick={() => update({ ...config, sort: [...config.sort, { field: available[0], direction: "asc" }] })}>
        添加排序
      </button>
    </ViewMenu>
  );
}

function ViewColumns({ view }: { view: ProjectView }) {
  const { config, update } = view;
  function move(index: number, offset: number) {
    const columns = [...config.columns];
    const destination = index + offset;
    [columns[index], columns[destination]] = [columns[destination], columns[index]];
    update({ ...config, columns });
  }
  return (
    <ViewMenu label="表格设置" icon={<Columns3 size={15} />}>
      {config.columns.map((column, index) => (
        <div className="wb-config-row wb-column-setting" key={column.field}>
          <label>
            <input type="checkbox" checked={column.visible} disabled={column.field === "name"}
              onChange={(event) => update({ ...config, columns: config.columns.map((item, at) => at === index ? { ...item, visible: event.target.checked } : item) })} />
            {columnLabels[column.field]}
          </label>
          <button type="button" disabled={!index} aria-label={`上移${columnLabels[column.field]}列`} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
          <button type="button" disabled={index === config.columns.length - 1} aria-label={`下移${columnLabels[column.field]}列`} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
        </div>
      ))}
      <button type="button" onClick={() => update({ ...config, columns: defaultView.columns })}>恢复默认列布局</button>
    </ViewMenu>
  );
}

function SaveView({ view }: { view: ProjectView }) {
  const [name, setName] = useState(view.selectedView?.name ?? "");
  return (
    <ViewMenu label="保存视图" icon={<Save size={15} />} end>
      <p>{view.serverViews ? "个人视图 · 当前账号" : "个人视图 · 仅本浏览器"}</p>
      <form className="wb-config-row" onSubmit={(event) => { event.preventDefault(); void view.save(name); }}>
        <input aria-label="视图名称" placeholder="视图名称" value={name} onChange={(event) => setName(event.target.value)}
          maxLength={80} required />
        <button type="submit" disabled={view.pending || !name.trim()}>
          {view.saved.some((item) => item.name === name.trim()) ? "更新" : "保存"}
        </button>
      </form>
      {view.selectedView && (
        <button className="wb-danger" type="button" disabled={view.pending} onClick={() => void view.remove()}>删除当前个人视图</button>
      )}
    </ViewMenu>
  );
}

export function ProjectViewPicker({ view }: { view: ProjectView }) {
  const { config, update } = view;
  return (
    <div className="wb-view-picker-group">
      <select className="wb-view-picker" aria-label="项目视图" value={view.selected} onChange={(event) => view.select(event.target.value)}>
        <optgroup label="内置视图">
          <option value={allProjects}>全部项目</option>
          <option value={attention}>本周需要关注</option>
        </optgroup>
        {(view.saved.length > 0 || view.invalid) && (
          <optgroup label={view.serverViews ? "个人视图" : "个人视图 · 仅本浏览器"}>
            {view.saved.map((item) => <option key={item.name} value={personal(item.name)}>{item.name}</option>)}
            {view.invalid && !view.selectedView && <option value={view.selected}>{view.name}（不可用）</option>}
          </optgroup>
        )}
      </select>
      {!view.invalid && (
        <label className="wb-project-search search">
          <Search size={15} aria-hidden="true" />
          <input aria-label="搜索项目" placeholder="搜索项目、成员或备注" maxLength={120}
            value={config.filter.search}
            onChange={(event) => update({ ...config, filter: { ...config.filter, search: event.target.value } })} />
        </label>
      )}
    </div>
  );
}

export function ProjectViewControls({
  view, table, rowHeight, labelColors, setRowHeight, setLabelColors, addProject, collect,
}: {
  view: ProjectView;
  table: boolean;
  rowHeight: GridRowHeight;
  labelColors: boolean;
  setRowHeight: (value: GridRowHeight) => void;
  setLabelColors: (value: boolean) => void;
  addProject?: () => void;
  collect?: () => void;
}) {
  const { config, update } = view;
  const toolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const openMenu = () => toolbar.current?.querySelector<HTMLDetailsElement>(".wb-tool[open]");
    function dismissOutside(event: PointerEvent) {
      const menu = openMenu();
      if (menu && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    function dismissWithEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const menu = openMenu();
      if (!menu) return;
      event.preventDefault();
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissWithEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissWithEscape);
    };
  }, []);
  return (
    <div className="wb-view-controls" ref={toolbar}>
      <div className="wb-controls-row" role="group" aria-label="项目视图工具">
        {addProject && (
          <button className="wb-add" type="button" onClick={addProject}>
            <Plus size={17} /> {table ? "添加一行" : "新建项目"}
          </button>
        )}
        {collect && <button className="wb-toolbar-button" type="button" onClick={collect}><Inbox size={15} /> 收集事项</button>}
        {(addProject || collect) && !view.invalid && <span className="wb-tool-divider" aria-hidden="true" />}
        {!view.invalid && (
          <>
            {table && <ViewColumns view={view} />}
            <ViewFilters view={view} />
            <ViewMenu label="分组" icon={<Layers3 size={15} />} active={config.groupBy === "owner"}>
              <label className="wb-select-field">
                分组字段
                <select aria-label="项目分组" value={config.groupBy ?? ""} onChange={(event) => update({ ...config, groupBy: event.target.value === "owner" ? "owner" : null })}>
                  <option value="">不分组</option>
                  <option value="owner">按负责人分组</option>
                </select>
              </label>
            </ViewMenu>
            <ViewSorting view={view} />
            {table && (
              <>
                <span className="wb-tool-divider" aria-hidden="true" />
                <ViewMenu label="行高" icon={<Rows3 size={15} />} active={rowHeight !== "standard"} end>
                  <fieldset className="wb-choices wb-appearance-options">
                    <legend>表格行高</legend>
                    {gridRowHeights.map((value) => (
                      <label key={value}>
                        <input type="radio" name="wb-row-height" checked={rowHeight === value} onChange={() => setRowHeight(value)} />
                        {rowHeightLabels[value]}
                      </label>
                    ))}
                  </fieldset>
                </ViewMenu>
                <ViewMenu label="填色" icon={<PaintBucket size={15} />} active={labelColors} end>
                  <label className="wb-label-toggle">
                    <input type="checkbox" checked={labelColors} onChange={(event) => setLabelColors(event.target.checked)} />
                    彩色状态标签
                  </label>
                </ViewMenu>
              </>
            )}
            <SaveView key={view.selected} view={view} />
            {view.dirty && (
              <button className="wb-toolbar-button wb-reset" type="button"
                title="恢复视图上一次保存的配置" onClick={() => view.select(view.selected)}>
                还原视图
              </button>
            )}
          </>
        )}
      </div>
      {view.invalid ? (
        <div className="wb-view-status" role="alert">
          该视图已删除或其配置无法识别。请选择可用视图，再重新设置并保存。
          {view.selectedView && <button type="button" disabled={view.pending} onClick={() => void view.remove()}>删除失效视图</button>}
        </div>
      ) : view.message && (
        <div className="wb-view-status" aria-live="polite">
          {view.message}
        </div>
      )}
    </div>
  );
}

type EditField = keyof typeof columnLabels;
type EditValues = Record<EditField, string>;
type EditDraft = {
  original: Plan;
  values: EditValues;
  field: EditField;
};

const editLabel = (field: EditField) => field === "name" ? "项目名称" : columnLabels[field];

function initialValues(plan: Plan): EditValues {
  return {
    name: plan.name,
    owner: plan.owner ?? "",
    phase: plan.phaseOverride ?? "自动",
    priority: plan.priority ?? "",
    start: plan.start ?? "",
    end: plan.end ?? "",
    progress: plan.progress == null ? "" : String(plan.progress),
    note: plan.note ?? "",
  };
}

function edits({ original, values }: EditDraft) {
  const before = initialValues(original);
  return workbenchColumns.filter((field) => values[field] !== before[field]);
}

function validateEdit(values: EditValues, changed: EditField[]) {
  if (changed.includes("name") && (!values.name.trim() || values.name.length > 120))
    return "项目名称不能为空，最多 120 字。";
  if (changed.includes("owner") && values.owner.length > 120) return "负责人最多 120 字。";
  if (changed.includes("priority") && values.priority && !priorities.some((priority) => priority === values.priority))
    return "请选择有效优先级。";
  if (changed.includes("note") && values.note.length > 1000) return "跟进备注最多 1000 字。";
  const validDate = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
  if (changed.includes("start") && values.start && !validDate(values.start) ||
      changed.includes("end") && values.end && !validDate(values.end))
    return "请输入有效日期，或将该日期留空。";
  if (changed.some((field) => field === "start" || field === "end") &&
      validDate(values.start) && validDate(values.end) && values.end < values.start)
    return "截止日须为开始日或之后。";
  if (changed.includes("progress") && values.progress &&
    (!/^\d{1,3}$/.test(values.progress) || Number(values.progress) > 100))
    return "确认进度须为 0–100 的整数。";
  return "";
}

function updateEdit(values: EditValues, field: EditField, value: string): EditValues {
  const next = { ...values, [field]: value };
  if (field === "phase" && value === "已完成") next.progress = "100";
  if (field === "phase" && value !== "已完成" && value !== "自动" && Number(next.progress) === 100)
    next.progress = "";
  if (field === "progress") {
    if (Number(value) === 100 && next.phase !== "已完成") next.phase = "自动";
    if (Number(value) !== 100 && next.phase === "已完成") next.phase = "自动";
  }
  return next;
}

function progressValue(value: string) {
  return value === "" ? null : Number(value);
}

const fieldIcons = { name: Type, owner: UserRound, phase: CircleDot, priority: Signal, start: CalendarDays, end: CalendarDays, progress: Gauge, note: AlignLeft };
const phaseTones: Record<string, string> = { 进行中: "yellow", 已规划: "blue", 待规划: "gray", 已完成: "green" };
const projectColors = ["#1765c1", "#7545b3", "#087d68", "#176b91", "#a13f73", "#98552b"];
const rowKey = (plan: Plan) => plan.id ? "id:" + plan.id : "name:" + plan.name;

function projectColor(plan: Plan) {
  let hash = 0;
  const key = plan.id ?? plan.name;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash, 31) + key.charCodeAt(i);
  return projectColors[(hash >>> 0) % projectColors.length];
}

type ProjectSignals = Partial<Record<(typeof workbenchSignals)[number], boolean>>;

function GridValue({ plan, field, date, draft, signals }: {
  plan: Plan;
  field: EditField;
  date: string;
  draft?: EditDraft;
  signals?: ProjectSignals;
}) {
  if (field === "phase") {
    const selected = draft?.values.phase;
    const autoChanged = !!draft && (
      draft.values.phase !== (plan.phaseOverride ?? "自动") ||
      draft.values.progress !== String(plan.progress ?? "") ||
      draft.values.start !== plan.start
    );
    const value = selected && selected !== "自动" ? selected : autoChanged ? "自动判断" : phase(plan, date);
    return (
      <span className="wb-grid-badges">
        <span className="wb-stage" data-tone={phaseTones[value] ?? "gray"}>{value}</span>
        {signals?.risk && <span className="wb-grid-signal" data-signal="risk">{shortSignalLabels.risk}</span>}
      </span>
    );
  }
  const value = draft ? draft.values[field] : field === "progress" ? String(plan.progress ?? "") : plan[field] ?? "";
  if (value === "") return <span className="wb-grid-empty-cell">—</span>;
  if (field === "name")
    return <span className="wb-project-chip" style={{ "--wb-project-color": projectColor(plan) } as CSSProperties}><span className="wb-grid-text">{value}</span></span>;
  if (field === "owner")
    return <span className="wb-owner-chip"><span className="wb-owner-icon"><UserRound size={11} aria-hidden="true" /></span><span className="wb-grid-text">{value}</span></span>;
  if (field === "priority")
    return <span className="wb-priority-chip" data-priority={value}>{value}</span>;
  if (field === "start" || field === "end")
    return (
      <span className="wb-grid-badges">
        <time className="wb-grid-date" dateTime={value}>{value}</time>
        {field === "end" && (signals?.overdue || signals?.dueSoon) && (
          <span className="wb-grid-signal" data-signal={signals.overdue ? "overdue" : "dueSoon"}>{signals.overdue ? shortSignalLabels.overdue : "即将到期"}</span>
        )}
      </span>
    );
  if (field === "progress") {
    const width = Math.min(100, Math.max(0, Number(value) || 0));
    return (
      <span className="wb-grid-progress">
        <span className="wb-grid-progress-track" aria-hidden="true"><span style={{ width: width + "%" }} /></span>
        <span>{value}%</span>
      </span>
    );
  }
  return <span className="wb-grid-note wb-grid-text">{value}</span>;
}

function CellEditor({ plan, field, value, disabled, change }: {
  plan: Plan;
  field: EditField;
  value: string;
  disabled: boolean;
  change: (value: string) => void;
}) {
  const props = {
    "aria-label": plan.name + editLabel(field),
    "data-edit-field": field,
    className: "wb-cell-input",
    disabled,
    value,
  };
  switch (field) {
    case "phase":
      return (
        <select {...props} onChange={(event) => change(event.target.value)}>
          <option value="自动">自动判断</option>
          {workbenchPhases.map((item) => <option key={item}>{item}</option>)}
        </select>
      );
    case "priority":
      return (
        <select {...props} onChange={(event) => change(event.target.value)}>
          <option value="">未设置</option>
          {value && !priorities.some((priority) => priority === value) && <option value={value}>{value}</option>}
          {priorities.map((item) => <option key={item}>{item}</option>)}
        </select>
      );
    case "note":
      return <textarea {...props} rows={2} maxLength={1000} onChange={(event) => change(event.target.value)} />;
    case "name":
    case "owner":
      return <input {...props} type="text" maxLength={120} onChange={(event) => change(event.target.value)} />;
    case "start":
    case "end":
      return <input {...props} type="date" onChange={(event) => change(event.target.value)} />;
    case "progress":
      return <input {...props} type="number" min={0} max={100} step={1} onChange={(event) => change(event.target.value)} />;
  }
}

export function ProjectTable({ view, openProject, onSaved }: {
  view: ProjectView;
  openProject: (plan: Plan) => void;
  onSaved?: (plan: Plan) => void;
}) {
  const [edit, setEdit] = useState<EditDraft>();
  const [error, setError] = useState<{ message: string; reload?: boolean }>();
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [selectedRows, setSelectedRows] = useState<Set<string>>(() => new Set());
  const editor = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<{ id: string; field: EditField }>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  const columns = view.config.columns.filter((column) => column.visible);
  const colSpan = columns.length + 1;
  const visibleKeys = view.rows.map(rowKey);
  const rowNumbers = new Map(visibleKeys.map((key, index) => [key, index + 1]));
  const selectedCount = visibleKeys.filter((key) => selectedRows.has(key)).length;
  const allSelected = visibleKeys.length > 0 && visibleKeys.length === selectedCount;
  const flexibleColumn = columns.slice(1).find(({ field }) => field === "note") ?? columns.at(-1);
  const columnWidths = columns.map(({ field }, index) => {
    const width = `var(--wb-col-${field})`;
    if (edit?.field === field && (field === "start" || field === "end")) return `max(${width}, 124px)`;
    return index === 0 && columns.length > 1 ? `min(${width}, var(--wb-frozen-max))` : width;
  });
  const currentPlan = edit && view.plans.find((plan) => plan.id === edit.original.id);
  const inView = !!edit && view.rows.some((plan) => plan.id === edit.original.id);
  const stale = !!edit && currentPlan?.revision !== edit.original.revision;
  const changed = edit ? edits(edit) : [];
  const dirty = changed.length > 0;
  const progress = edit ? progressValue(edit.values.progress) : null;
  const phaseChanged = changed.includes("phase");
  const progressChanged = !!edit && changed.includes("progress") && progress !== edit.original.progress;
  const requiresConfirmation = phaseChanged || progressChanged;
  const completes = progress === 100 && !!edit && phase(edit.original, view.date) !== "已完成";
  const confirmationParts = [
    ...(phaseChanged && edit ? [edit.values.phase === "自动" ? "恢复自动判断阶段" : `将阶段改为「${edit.values.phase}」`] : []),
    ...(progressChanged ? [progress === null ? "清空确认进度" : `将进度改为 ${progress}%`] : []),
  ];
  const confirmationLabel = completes ? "确认结项" : phaseChanged ? (progressChanged ? "确认阶段与进度" : "确认阶段") : "确认进度";

  useLayoutEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selectedCount > 0 && !allSelected;
  }, [selectedCount, allSelected]);

  useLayoutEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    focusTarget.current = null;
    editor.current?.querySelector<HTMLElement>(
      `[data-project-id="${CSS.escape(target.id)}"] [data-edit-field="${target.field}"]`,
    )?.focus();
  }, [edit]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function begin(plan: Plan, field: EditField) {
    if (saving || !plan.id || !view.writable) return;
    if (edit && dirty && plan.id !== edit.original.id) {
      setError({ message: "请先保存或取消当前项目的修改。" });
      return;
    }
    focusTarget.current = { id: plan.id, field };
    setEdit(edit && edit.original.id === plan.id
      ? { ...edit, field }
      : { original: plan, values: initialValues(plan), field });
    setError(undefined);
    setConfirming(false);
  }

  function finish(restoreFocus = true) {
    if (restoreFocus && edit?.original.id)
      focusTarget.current = { id: edit.original.id, field: edit.field };
    setEdit(undefined);
    setError(undefined);
    setConfirming(false);
  }

  async function save(confirmed = false) {
    if (!edit || !dirty || saving || stale || !view.writable) return;
    const issue = validateEdit(edit.values, changed);
    if (issue) {
      setError({ message: issue });
      return;
    }
    if (requiresConfirmation && !confirmed) {
      setError(undefined);
      setConfirming(true);
      return;
    }
    const { original, values } = edit;
    const payload = {
      id: original.id,
      revision: original.revision,
      ...Object.fromEntries(changed.map((field) => [field, field === "progress" ? progress : values[field]])),
      ...(requiresConfirmation ? { confirmProgress: true } : {}),
    };
    setSaving(true);
    setError(undefined);
    try {
      if (await view.post("inline", payload)) {
        finish();
        onSaved?.({ ...original, name: values.name.trim() });
      } else {
        setConfirming(false);
        setError({ message: "保存失败，草稿已保留。可重试或重新加载记录。", reload: true });
      }
    } finally {
      setSaving(false);
    }
  }

  async function refresh() {
    setSaving(true);
    try {
      if (await view.reload() === false) {
        setError({ message: "未能重新加载记录，草稿已保留。", reload: true });
      } else finish();
    } finally {
      setSaving(false);
    }
  }

  function toggleRows(keys: string[], checked: boolean) {
    setSelectedRows((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  return (
    <div ref={editor} className="wb-grid" data-replace-toolbar={!!edit && !view.invalid || undefined} onKeyDown={(event) => {
      if (event.key !== "Escape" || !edit || saving) return;
      event.preventDefault();
      event.stopPropagation();
      if (confirming) setConfirming(false);
      else finish();
    }}>
      {edit && (
        <div className="wb-row-action wb-edit-bar">
          <div>
            <strong>正在编辑「{edit.original.name}」</strong>
            {dirty && <span className="wb-edit-state">{changed.length} 项待提交</span>}
            {!inView && <span className="wb-edit-state">项目已离开当前表格，草稿已保留。</span>}
          </div>
          {confirming && !stale ? (
            <div className="wb-progress-confirm">
              <span role="alert">
                {completes ? "将进度设为 100% 并确认结项？" : `确认${confirmationParts.join("，并")}？`}
                同行的其他修改将一并保存。
              </span>
              <button type="button" className="wb-grid-save" disabled={saving} onClick={() => void save(true)}>
                {confirmationLabel}
              </button>
              <button type="button" disabled={saving} onClick={() => setConfirming(false)}>继续编辑</button>
            </div>
          ) : (
            <div>
              <button type="button" className="wb-grid-save" disabled={saving || stale || !dirty || !view.writable} onClick={() => void save()}>保存</button>
              <button type="button" disabled={saving} onClick={() => finish()}>取消</button>
            </div>
          )}
          {(stale || error) && (
            <div className="wb-edit-error" role="alert">
              <span>{error?.message ?? "记录已有新版本，重新加载会清除当前草稿。"}</span>
              {(stale || error?.reload) && (
                <button type="button" disabled={saving} onClick={() => void refresh()}>重新加载记录</button>
              )}
            </div>
          )}
        </div>
      )}
      {!view.invalid && (!view.rows.length ? (
        <p className="wb-table-empty">当前视图没有匹配的项目。</p>
      ) : (
        <div className="wb-table-scroll" tabIndex={0} role="region" aria-label="项目表格">
          <table className="wb-table" style={{ minWidth: `calc(var(--wb-number-width) + ${columnWidths.join(" + ")})` }}>
            <colgroup>
              <col className="wb-number-col" />
              {columns.map((column, index) => (
                <col key={column.field} style={column === flexibleColumn ? undefined : { width: columnWidths[index] }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th className="wb-row-number" scope="col">
                  <input type="checkbox" aria-label="全选当前表格" ref={selectAll} checked={allSelected}
                    onChange={(event) => toggleRows(visibleKeys, event.target.checked)} />
                </th>
                {columns.map(({ field }, index) => {
                  const Icon = fieldIcons[field];
                  return (
                    <th className={`wb-column-heading wb-cell-${field}`} data-frozen={index === 0 || undefined} key={field} scope="col">
                      <span><Icon size={13} aria-hidden="true" />{columnLabels[field]}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            {[...view.groups].map(([group, plans]) => (
              <tbody key={group}>
                {view.config.groupBy && (
                  <tr className="wb-group">
                    <th scope="rowgroup" colSpan={colSpan}><span className="wb-group-title">{ownerLabel(group)} <small>{plans.length}</small></span></th>
                  </tr>
                )}
                {plans.map((plan) => {
                  const key = rowKey(plan);
                  const draft = edit && edit.original.id === plan.id ? edit : undefined;
                  const checked = selectedRows.has(key);
                  const projectSignals = view.signalsByProject.get(plan.name);
                  const rowWritable = view.writable && !!plan.id;
                  return (
                    <tr key={key} data-project-id={plan.id} data-checked={checked || undefined} data-editing={!!draft || undefined}>
                      <td className="wb-row-number">
                        <label className="wb-row-toggle">
                          <input type="checkbox" aria-label={`选择项目 ${plan.name}`} checked={checked}
                            onChange={(event) => toggleRows([key], event.target.checked)} />
                          <span aria-hidden="true">{rowNumbers.get(key)}</span>
                        </label>
                      </td>
                      {columns.map(({ field }, index) => {
                        const currentCell = rowWritable && draft?.field === field;
                        const value = <GridValue plan={plan} field={field} date={view.date} draft={draft} signals={projectSignals} />;
                        const fullText = field === "name" || field === "owner" || field === "note"
                          ? (draft ? draft.values[field] : plan[field]) || undefined : undefined;
                        const content = currentCell ? (
                          <CellEditor plan={plan} field={field} value={draft.values[field]} disabled={saving}
                            change={(value) => {
                              setEdit({ ...draft, values: updateEdit(draft.values, field, value) });
                              setError(undefined);
                              setConfirming(false);
                            }} />
                        ) : rowWritable ? (
                          <button type="button" className="wb-edit-cell" data-edit-field={field}
                            aria-label={`编辑${plan.name}${editLabel(field)}`}
                            disabled={saving} onClick={() => begin(plan, field)}>
                            {value}
                          </button>
                        ) : value;
                        return (
                          <td key={field} className={`wb-cell-${field}`} data-frozen={index === 0 || undefined}
                            title={currentCell ? undefined : fullText}
                            data-active={currentCell || undefined} data-dirty={!!draft && changed.includes(field) || undefined}>
                            {field === "name" ? (
                              <div className="wb-project-cell">
                                {content}
                                <button type="button" className="wb-project-link"
                                  title="查看详情" aria-label={`查看项目详情 ${plan.name}`} onClick={() => openProject(plan)}>
                                  <ArrowUpRight size={14} aria-hidden="true" />
                                </button>
                              </div>
                            ) : content}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      ))}
    </div>
  );
}
