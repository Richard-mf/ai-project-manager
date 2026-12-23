import assert from "node:assert/strict";
import test from "node:test";
import type { Entry, ScheduleTask } from "../src/core/model.ts";
import type { Plan } from "../src/core/portfolio.ts";
import { attentionView, defaultView, parseView, queryProjects, workbenchRiskSignals } from "../src/core/workbench.ts";

const date = "2030-04-10";

function plan(name: string, owner: string, end: string, changes: Partial<Plan> = {}): Plan {
  return {
    name, owner, end,
    kind: "需求", goal: "", members: "", priority: "中",
    start: "2030-03-31", progress: 50, lead: 3, interval: 7,
    confirmed: 1, revision: 1, note: "", updated: 0,
    ...changes,
  };
}

const projects = [
  plan("甲", "成员甲", "2030-04-09"),
  plan("乙", "成员甲", "2030-04-16"),
  plan("丙", "成员乙", "2030-04-17"),
  plan("丁", "成员乙", "2030-04-30"),
  plan("戊", "成员乙", "", { confirmed: 0, start: "", progress: 0 }),
  plan("己", "成员甲", "2030-04-10", { progress: 100 }),
];

function entry(created: string, changes: Partial<Entry> = {}): Entry {
  return {
    id: 1, project: "丁", title: "项目更新", source: "Git", author: "成员乙",
    summary: "等待测试，当前受阻", created: Date.parse(created),
    ...changes,
  };
}

const risk = entry("2030-04-09T01:00:00Z");

test("周会视图组合阶段、关注条件、负责人分组及截止日半开区间", () => {
  const config = parseView(JSON.parse(JSON.stringify(attentionView)));
  const result = queryProjects(projects, [risk], config, date);
  assert.deepEqual(result.rows.map(({ name }) => name), ["甲", "乙", "丁"]);
  assert.deepEqual(
    [...result.groups].map(([owner, rows]) => [owner, rows.map(({ name }) => name)]),
    [["成员甲", ["甲", "乙"]], ["成员乙", ["丁"]]],
  );
  assert.equal(result.attentionCount, 3);
  assert.equal(result.riskCount, 1);
  assert.deepEqual(workbenchRiskSignals([risk], date).get("丁"), [risk]);

  const dueToday = plan("庚", "成员乙", date);
  const unscheduled = plan("辛", "成员乙", "", { start: "", progress: null, snapshotStatus: "进行中" });
  const more = queryProjects([dueToday, unscheduled], [], config, date);
  assert.deepEqual(more.rows.map(({ name }) => name), ["庚"]);
});

test("已保存视图按最新排期重算，全部项目保留原有进度", () => {
  const config = parseView(attentionView);
  const rescheduled = projects.map((p) => p.name === "乙" ? { ...p, end: "2030-04-20" } : p);
  assert.deepEqual(queryProjects(rescheduled, [risk], config, date).rows.map(({ name }) => name), ["甲", "丁"]);
  const all = queryProjects(rescheduled, [risk], defaultView, date);
  assert.equal(all.rows.length, 6);
  assert.equal(all.rows.find(({ name }) => name === "乙")?.progress, 50);
});

test("风险独立于已逾期状态，边界按北京时间，排除系统通知和未来日期", () => {
  const firstDay = entry("2030-04-03T16:00:00Z", { id: 2, project: "甲" });
  const previousDay = entry("2030-04-03T15:59:59Z", { id: 3, project: "甲" });
  const tomorrow = entry("2030-04-10T16:00:00Z", { id: 4, project: "甲" });
  const notice = entry("2030-04-09T01:00:00Z", { id: 5, project: "丙", source: "项目通知" });
  const all = { ...attentionView, filter: { ...attentionView.filter, signals: ["overdue", "risk"] as const, signalMode: "all" as const } };
  const config = parseView(all);
  const result = queryProjects(projects, [risk, firstDay, previousDay, tomorrow, notice], config, date);
  assert.deepEqual(result.rows.map(({ name }) => name), ["甲"]);
  const signals = workbenchRiskSignals([firstDay, previousDay, tomorrow, notice], date);
  assert.deepEqual([...signals.values()].flat(), [firstDay]);
});

test("统一搜索保留成员、目标与子任务负责人，兼容旧记录中缺少的可选数据", () => {
  const legacy = plan("旧项目", "成员丙", "", { start: "", progress: null, snapshotStatus: "进行中" });
  Reflect.deleteProperty(legacy, "note");
  Reflect.deleteProperty(legacy, "members");
  Reflect.deleteProperty(legacy, "goal");
  const modern = plan("新项目", "成员丁", "", { members: "联调甲", goal: "端到端核对" });
  const tasks: ScheduleTask[] = [
    { row_no: 1, project: "旧项目", title: "核查", owner: "协作者乙", status: "", start: null, deadline: null, completed: null },
  ];
  const search = (term: string) => queryProjects(
    [legacy, modern], [], { ...defaultView, filter: { ...defaultView.filter, search: term } }, date, tasks,
  ).rows.map(({ name }) => name);
  assert.deepEqual(search("协作者乙"), ["旧项目"]);
  assert.deepEqual(search("联调甲"), ["新项目"]);
  assert.deepEqual(search("端到端"), ["新项目"]);
  assert.deepEqual(search("无匹配"), []);
});

test("多级排序在同一优先级按截止日降序，同字段空值总在末尾", () => {
  const low = plan("任务 3", "", "2030-04-28", { priority: "低" });
  const missing = plan("任务 2", "", "", { priority: "" });
  const preferFirst = plan("任务 4", "", "2030-04-15", { priority: "高" });
  const preferSecond = plan("任务 1", "", "2030-04-14", { priority: "高" });
  const noDate = plan("任务 5", "", "", { priority: "高" });
  const config = parseView({
    ...defaultView,
    sort: [{ field: "priority", direction: "asc" }, { field: "end", direction: "desc" }],
  });
  const result = queryProjects([low, missing, preferFirst, preferSecond, noDate], [], config, date);
  assert.deepEqual(result.rows, [preferFirst, preferSecond, noDate, low, missing]);
});

test("拒绝失效配置及布局，接受显隐和列顺序变化", () => {
  const columns = defaultView.columns.map((column) => column.field === "note" ? { ...column, visible: false } : column);
  assert.deepEqual(parseView({ ...defaultView, columns: columns.reverse() }).columns, columns);
  assert.throws(() => parseView({ ...defaultView, version: 2 }), /视图配置无效/);
  assert.throws(() => parseView({ ...defaultView, filter: { ...defaultView.filter, unknown: true } }), /视图配置无效/);
  assert.throws(() => parseView({ ...defaultView, sort: [{ field: "revision", direction: "asc" }] }), /视图配置无效/);
  assert.throws(() => parseView({ ...defaultView, columns: columns.slice(1) }), /视图配置无效/);
  assert.throws(() => parseView({ ...defaultView, columns: columns.map((col) => ({ ...col, visible: false })) }), /视图配置无效/);
});
