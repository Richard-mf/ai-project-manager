import { z } from "zod";
import type { Entry, ScheduleTask } from "./model.ts";
import { distance, phase, today, type Plan } from "./portfolio.ts";

export const columnLabels = {
  name: "项目",
  owner: "负责人",
  phase: "阶段",
  priority: "优先级",
  start: "开始日",
  end: "截止日",
  progress: "确认进度",
  note: "跟进备注",
} as const;

export const signalLabels = {
  overdue: "已逾期",
  risk: "有风险信号",
  dueSoon: "未来 7 天到期（含今天）",
} as const;

export const workbenchColumns = Object.keys(columnLabels) as (keyof typeof columnLabels)[];
export const workbenchSignals = Object.keys(signalLabels) as (keyof typeof signalLabels)[];
const field = z.enum(workbenchColumns);
const signal = z.enum(workbenchSignals);

export const workbenchPhases = ["进行中", "已规划", "待规划", "已完成"] as const;

const viewSchema = z.strictObject({
  version: z.literal(1),
  filter: z.strictObject({
    search: z.string().max(120),
    phases: z.array(z.enum(workbenchPhases)).max(4),
    owners: z.array(z.string()),
    priorities: z.array(z.enum(["高", "中", "低", "未填写"])).max(4),
    signals: z.array(signal).max(3),
    signalMode: z.enum(["any", "all"]),
  }),
  sort: z.array(z.strictObject({ field, direction: z.enum(["asc", "desc"]) })).max(workbenchColumns.length),
  groupBy: z.literal("owner").nullable(),
  columns: z.array(z.strictObject({ field, visible: z.boolean() })).length(workbenchColumns.length),
}).refine((config) =>
  new Set(config.columns.map((column) => column.field)).size === workbenchColumns.length &&
  config.columns.some((column) => column.field === "name" && column.visible) &&
  new Set(config.sort.map((sort) => sort.field)).size === config.sort.length,
);

export type ViewConfig = z.infer<typeof viewSchema>;

export function parseView(raw: unknown): ViewConfig {
  const result = viewSchema.safeParse(raw);
  if (!result.success) throw new Error("视图配置无效或版本不受支持");
  return result.data;
}

export const defaultView: ViewConfig = {
  version: 1,
  filter: { search: "", phases: [], owners: [], priorities: [], signals: [], signalMode: "any" },
  sort: [{ field: "name", direction: "asc" }],
  groupBy: null,
  columns: workbenchColumns.map((field) => ({ field, visible: true })),
};

export const attentionView: ViewConfig = {
  ...defaultView,
  filter: { ...defaultView.filter, phases: ["进行中"], signals: workbenchSignals },
  sort: [{ field: "end", direction: "asc" }],
  groupBy: "owner",
};

export function workbenchRiskSignals(entries: Entry[], date = today()) {
  const riskByProject = new Map<string, Entry[]>();
  for (const entry of entries) {
    if (entry.source === "项目通知" || !/阻塞|延期|受阻|卡住/.test(entry.title + " " + entry.summary)) continue;
    const age = distance(today(entry.created), date);
    if (age < 0 || age >= 7) continue;
    const related = riskByProject.get(entry.project);
    if (related) related.push(entry);
    else riskByProject.set(entry.project, [entry]);
  }
  return riskByProject;
}

const priorityRanks = new Map([["高", 1], ["中", 2], ["低", 3]]);
const collator = new Intl.Collator("zh-CN", { numeric: true });

function compare(a: string | number | null, b: string | number | null, direction = 1) {
  if (a === b) return 0;
  if (a === "" || a === null) return 1;
  if (b === "" || b === null) return -1;
  const order = typeof a === "number" && typeof b === "number"
    ? a - b
    : collator.compare(String(a), String(b));
  return order * direction;
}

export function queryProjects(
  plans: Plan[],
  entries: Entry[],
  config: ViewConfig,
  date = today(),
  tasks: ScheduleTask[] = [],
) {
  const risks = workbenchRiskSignals(entries, date);
  const filter = config.filter;
  const search = filter.search.trim().toLowerCase();
  const taskOwners = new Map<string, string[]>();
  if (search) {
    for (const { project, owner } of tasks) {
      const owners = taskOwners.get(project);
      if (owners) owners.push(owner);
      else taskOwners.set(project, [owner]);
    }
  }
  const matches = plans.map((plan) => {
    const stage = phase(plan, date);
    const daysLeft = distance(date, plan.end);
    const signals = {
      overdue: stage !== "已完成" && !!plan.end && daysLeft < 0,
      risk: risks.has(plan.name),
      dueSoon: stage !== "已完成" && !!plan.end && daysLeft >= 0 && daysLeft < 7,
    };
    return { plan, stage, signals };
  }).filter(({ plan, stage, signals }) => {
    const searchFields = [plan.name, plan.owner, plan.members, plan.goal, plan.kind, plan.note, ...(taskOwners.get(plan.name) ?? [])];
    if (search && !searchFields.join(" ").toLowerCase().includes(search)) return false;
    if (filter.phases.length && !filter.phases.some((value) => value === stage)) return false;
    if (filter.owners.length && !filter.owners.includes(plan.owner || "")) return false;
    if (filter.priorities.length && !filter.priorities.some((value) => value === (plan.priority || "未填写"))) return false;
    if (!filter.signals.length) return true;
    const signalMatches = filter.signals.map((key) => signals[key]);
    return filter.signalMode === "all" ? signalMatches.every(Boolean) : signalMatches.some(Boolean);
  });
  matches.sort((a, b) => {
    if (config.groupBy === "owner") {
      const groupOrder = compare(a.plan.owner || "", b.plan.owner || "");
      if (groupOrder) return groupOrder;
    }
    for (const { field, direction } of config.sort) {
      const value = (row: typeof a) => {
        if (field === "phase") return row.stage;
        if (field === "priority") return priorityRanks.get(row.plan.priority) ?? null;
        return row.plan[field] ?? null;
      };
      const order = compare(value(a), value(b), direction === "asc" ? 1 : -1);
      if (order) return order;
    }
    return compare(a.plan.name, b.plan.name);
  });
  const groups = new Map<string, Plan[]>();
  for (const { plan } of matches) {
    const key = config.groupBy === "owner" ? plan.owner || "" : "";
    const group = groups.get(key);
    if (group) group.push(plan);
    else groups.set(key, [plan]);
  }
  return {
    rows: matches.map(({ plan }) => plan),
    groups,
    signalsByProject: new Map(matches.map(({ plan, signals }) => [plan.name, signals])),
    attentionCount: matches.filter(({ stage, signals }) => stage === "进行中" && Object.values(signals).some(Boolean)).length,
    riskCount: matches.filter(({ signals }) => signals.risk).length,
  };
}

export function workbenchOwners(plans: Plan[]) {
  return [...new Set(plans.map(({ owner }) => owner || ""))].sort(compare);
}
