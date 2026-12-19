import type { DatabaseSync } from "node:sqlite";
import { day, today, type Plan } from "./portfolio.ts";
import type { Entry } from "./model.ts";

export class Invalid extends Error {}
export function setupProjects(db: DatabaseSync, demo = false) {
  db.exec(`
 CREATE TABLE IF NOT EXISTS plans(name TEXT PRIMARY KEY, data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS notifications(project TEXT,event TEXT,person TEXT,subject TEXT,body TEXT,status TEXT,created INTEGER,PRIMARY KEY(project,event,person));
 `);
  const plans = () =>
    db
      .prepare("SELECT data FROM plans ORDER BY rowid")
      .all()
      .map((row) => JSON.parse(String(row.data)) as Plan);
  const entries = () =>
    db
      .prepare(
        "SELECT * FROM entries WHERE source!='项目通知' ORDER BY id DESC",
      )
      .all() as Entry[];
  const put = db.prepare(
    "INSERT INTO plans VALUES(?,?) ON CONFLICT(name) DO UPDATE SET data=excluded.data",
  );
  const valid = (d: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().startsWith(d);

  function reschedule({
    name,
    start,
    end,
    revision,
  }: Pick<Plan, "name" | "start" | "end" | "revision">) {
    const plan = plans().find((p) => p.name === name);
    if (!plan?.confirmed) throw new Invalid("请先在项目总览确认立项");
    if (plan.revision !== revision)
      throw new Invalid("项目已更新，请重新打开排期");
    if (
      typeof start !== "string" ||
      typeof end !== "string" ||
      !valid(start) ||
      !valid(end) ||
      end < start
    )
      throw new Invalid("请检查启动日期和目标完成日");
    if (
      start > today() &&
      ((plan.progress ?? 0) > 0 || plan.snapshotStatus === "已完成")
    )
      throw new Invalid("已有进度的项目不可移至未来启动");
    put.run(
      name,
      JSON.stringify({
        ...plan,
        start,
        end,
        updated: Date.now(),
        revision: revision + 1,
      }),
    );
  }
  function save(input: Plan) {
    const string = (value: unknown, max = 120) => {
      if (typeof value !== "string" || value.length > max)
        throw new Invalid("请检查文本字段及长度");
      return value.trim();
    };
    const name = string(input.name);
    const old = plans().find((p) => p.name === name);
    if ((old?.revision ?? 0) !== input.revision)
      throw new Invalid("项目已存在或已更新，请关闭后重新打开");
    const confirmed = Number(input.confirmed === 1);
    const p: Plan = {
      name,
      confirmed,
      kind: string(input.kind),
      goal: string(input.goal, 1500),
      owner: string(input.owner),
      members: string(input.members, 500),
      priority: string(input.priority),
      start: string(input.start),
      end: string(input.end),
      progress: input.progress,
      lead: input.lead,
      interval: input.interval,
      note: string(input.note, 1000),
      updated: Date.now(),
      revision: input.revision + 1,
    };
    if (
      !name ||
      !p.goal ||
      !["项目", "需求", "缺陷"].includes(p.kind) ||
      !["高", "中", "低"].includes(p.priority)
    )
      throw new Invalid("请填写名称、目标或问题描述和优先级");
    if (old?.confirmed && !confirmed)
      throw new Invalid("已立项，无法退回收集箱");
    if (!confirmed) {
      p.start = p.end = "";
      p.progress = 0;
    } else {
      if (!p.owner || !valid(p.start) || !valid(p.end) || p.end < p.start)
        throw new Invalid("请确认负责人及起止日期");
      if (
        p.progress === null ||
        !Number.isInteger(p.progress) ||
        p.progress < 0 ||
        p.progress > 100 ||
        (p.start > today() && p.progress > 0)
      )
        throw new Invalid("进度须为 0–100 的整数，启动前进度为 0");
    }
    if (![0, 1, 3, 7].includes(p.lead) || ![0, 1, 7, 14].includes(p.interval))
      throw new Invalid("请选择有效提醒规则");
    put.run(name, JSON.stringify(p));
  }
  function collect() {
    for (const row of db
      .prepare(
        "SELECT DISTINCT project FROM entries WHERE project NOT IN (SELECT name FROM plans)",
      )
      .all()) {
      save({
        name: String(row.project),
        kind: "需求",
        goal: "从动态收集，待确认项目目标与范围",
        owner: "",
        members: "",
        priority: "中",
        start: "",
        end: "",
        progress: 0,
        lead: 1,
        interval: 7,
        confirmed: 0,
        revision: 0,
        note: "",
        updated: 0,
      });
    }
  }
  if (
    demo &&
    db.prepare("INSERT OR IGNORE INTO metadata VALUES('portfolio-demo')").run()
      .changes
  ) {
    const sample = (
      name: string,
      owner: string,
      goal: string,
      start: number,
      progress: number,
      kind = "项目",
    ) =>
      save({
        name,
        owner,
        goal,
        kind,
        start: today(Date.now() + start * day),
        end: today(Date.now() + (start + 90) * day),
        priority: progress === 72 ? "高" : "中",
        progress,
        lead: 3,
        interval: 7,
        confirmed: Number(kind === "项目"),
        members: "苏宁",
        note: "",
        revision: 0,
        updated: 0,
      });
    sample("示例项目 A", "林晓", "验证核心流程，完成阶段验收", -55, 72);
    sample("示例项目 B", "陈安", "完善协作流程与交付检查", -60, 46);
    sample("示例项目 C", "周明", "完成下一阶段方案验证", 7, 0);
    sample("示例需求 D", "林晓", "评估新需求的影响范围", 0, 0, "需求");
    sample("示例缺陷 E", "陈安", "确认复现条件及影响程度", 0, 0, "缺陷");
  }
  collect();
  function state() {
    return {
      plans: plans(),
      notices: db
        .prepare("SELECT * FROM notifications ORDER BY rowid DESC")
        .all(),
    };
  }
  return { save, reschedule, collect, state, plans, entries };
}
