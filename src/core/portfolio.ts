import type { Entry } from "./model.ts";
export const phases = ["进行中", "已规划", "待规划", "已完成"] as const;
export type Phase = (typeof phases)[number];
export function isPhase(value: unknown): value is Phase {
  return phases.some((phase) => phase === value);
}
export const day = 86400000;
export function today(time = Date.now()) {
  return new Date(time + 8 * 3600000).toISOString().slice(0, 10);
}
export function distance(start: string, end: string) {
  return (Date.parse(end) - Date.parse(start)) / day;
}
export type Plan = {
  id?: string;
  name: string;
  kind: string;
  goal: string;
  owner: string;
  members: string;
  priority: string;
  start: string;
  end: string;
  progress: number | null;
  snapshotStatus?: string;
  phaseOverride?: Phase;
  lead: number;
  interval: number;
  confirmed: number;
  revision: number;
  note: string;
  updated: number;
};
export type Notice = {
  project: string;
  person: string;
  subject: string;
  body: string;
  status: string;
  created: number;
};
export type Portfolio = {
  plans: Plan[];
  notices: Notice[];
  analysis: string;
  reviewed: number;
  ai: string;
};
export function phase(p: Plan, date = today()): Phase {
  if (p.phaseOverride) return p.phaseOverride;
  if (!p.confirmed) return "待规划";
  if (p.progress === 100 || p.snapshotStatus === "已完成") return "已完成";
  if (!p.start && p.snapshotStatus === "未启动") return "已规划";
  return p.start > date ? "已规划" : "进行中";
}
export function participants(p: Plan) {
  return [
    ...new Set(
      [p.owner, ...(p.members ?? "").split(/[,，、]/)]
        .map((s) => s?.trim())
        .filter(Boolean),
    ),
  ];
}
export function assess(
  p: Plan,
  entries: Entry[],
  plans: Plan[],
  date = today(),
) {
  const related = entries.filter(
    (e) => e.project === p.name && e.source !== "项目通知",
  );
  const recent = related.filter((e) => distance(today(e.created), date) < 7);
  const state = phase(p, date);
  if (p.snapshotStatus && !p.phaseOverride && (!p.start || !p.end || state === "已完成")) {
    const conflict =
      p.snapshotStatus === "已完成" && p.progress !== null && p.progress !== 100;
    return {
      health: p.snapshotStatus,
      advice: conflict
        ? "来源标为已完成，但进度为 " + p.progress + "%，请核对。"
        : "",
      related,
      recent,
    };
  }
  const overlap = plans.find(
    (q) =>
      q.name !== p.name &&
      q.start &&
      q.end &&
      (phase(q, date) === "进行中" || phase(q, date) === "已规划") &&
      !!p.owner &&
      q.owner === p.owner &&
      q.start <= p.end &&
      p.start <= q.end,
  );
  const expected = Math.round(
    (100 * distance(p.start, date)) / (distance(p.start, p.end) + 1),
  );
  const risk = recent.find((e) =>
    /阻塞|延期|受阻|卡住/.test(e.title + e.summary),
  );
  let health = "正常",
    advice = "";
  if (state === "待规划") {
    health = p.owner ? "待共识" : "待认领";
    advice = p.owner
      ? "由" + p.owner + "核实影响范围与收益，再决定是否立项。"
      : "先指定跟进人，补充影响范围和验收条件。";
  } else if (state === "已完成") health = "已完成";
  else if (state === "已规划") {
    health = "待启动";
    const untilStart = distance(date, p.start);
    advice = untilStart >= 0
      ? "距启动 " + untilStart + " 天，请确认人员与前置条件。"
      : "请核对启动日期和前置条件。";
  } else if (p.end && date > p.end) {
    health = "已逾期";
    advice =
      "已超期 " + distance(p.end, date) + " 天，请重新评估剩余范围和交付日期。";
  } else if (risk) {
    health = "需关注";
    advice =
      risk.source +
      " 动态「" +
      risk.title +
      "」含风险信号，请核实是否仍影响交付。";
  } else if (!p.start || !p.end) {
    health = "未排期";
    advice = "请补齐项目起止日期。";
  } else if (p.progress !== null && expected - p.progress >= 15) {
    health = "进度滞后";
    advice =
      "周期已过 " +
      expected +
      "%，确认进度 " +
      p.progress +
      "%，建议拆分剩余里程碑或调整截止日。";
  } else if (!recent.length && distance(p.start, date) >= 7) {
    health = "缺少动态";
    advice = "近 7 天无项目动态，请补充进展与阻塞信息。";
  }
  if (overlap && p.confirmed && state !== "已完成")
    advice +=
      " 与「" + overlap.name + "」负责人相同且排期重叠，建议先核对优先级。";
  return { health, advice, related, recent };
}
