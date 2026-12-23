import type { DatabaseSync } from "node:sqlite";
import { day, isPhase, phase, today, type Phase, type Plan } from "./portfolio.ts";
import type { Entry } from "./model.ts";
import { projectNameConflicts } from "./project-migration.ts";
import { renameProject } from "./rename-project.ts";

export class Invalid extends Error {}
export class Conflict extends Invalid {}

type StoredPlan = Plan & { id: string };
type ScheduleChange = Pick<Plan, "id" | "name" | "start" | "end" | "revision">;
const priorities = ["高", "中", "低"];
const inlineFields = ["name", "owner", "phase", "priority", "note", "start", "end", "progress"] as const;
const inlineKeys = new Set<string>(["id", "revision", "confirmProgress", ...inlineFields]);
type PhaseSelection = Phase | "自动";

function planText(value: unknown, max = 120, label = "文本字段及长度") {
  if (typeof value !== "string" || value.length > max)
    throw new Invalid("请检查" + label);
  return value.trim();
}

function validDate(value: string) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

function validRange(start: string, end: string) {
  return validDate(start) && validDate(end) && start <= end;
}

function validateOptionalSchedule(plan: Plan, checkStart: boolean, checkEnd: boolean) {
  if (
    (checkStart && plan.start && !validDate(plan.start)) ||
    (checkEnd && plan.end && !validDate(plan.end)) ||
    ((checkStart || checkEnd) && validDate(plan.start) && validDate(plan.end) && plan.end < plan.start)
  )
    throw new Invalid("请检查启动日期和目标完成日");
}

function readProgress(progress: unknown): Plan["progress"] {
  if (
    progress !== null &&
    (typeof progress !== "number" || !Number.isInteger(progress) || progress < 0 || progress > 100)
  )
    throw new Invalid("进度须为 0–100 的整数，未填报可留空");
  return progress;
}

function applyStage(next: Plan, old: Plan | undefined, selected: PhaseSelection | undefined, hasProgress: boolean) {
  if (selected === "自动") {
    delete next.phaseOverride;
  } else if (selected !== undefined) {
    next.phaseOverride = selected;
    next.confirmed = Number(selected !== "待规划");
  }
  if (selected === "已完成") {
    if (hasProgress && next.progress !== 100)
      throw new Invalid("已完成阶段的进度必须为 100");
    next.progress = 100;
    return;
  }
  if (hasProgress && next.progress === 100) {
    if (selected !== undefined && selected !== "自动")
      throw new Invalid("进度为 100 时须进入已完成阶段");
    if (selected === undefined && old?.progress === 100 && phase(old) === "已完成")
      return;
    next.confirmed = 1;
    delete next.phaseOverride;
    return;
  }
  if (old && phase(old) === "已完成" && selected !== "自动") {
    if (selected !== undefined && next.progress === 100)
      throw new Invalid("重开已完成项目时请明确设置低于 100 的进度或清空进度");
    if (selected === undefined && hasProgress && next.progress !== old.progress) {
      delete next.phaseOverride;
      if (phase(next) === "已完成")
        next.phaseOverride = phase({ ...next, snapshotStatus: undefined });
    }
  }
}

export function setupProjects(db: DatabaseSync, demo = false) {
  db.exec(`
 CREATE TABLE IF NOT EXISTS plans(name TEXT PRIMARY KEY, data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS notifications(project TEXT,event TEXT,person TEXT,subject TEXT,body TEXT,status TEXT,created INTEGER,PRIMARY KEY(project,event,person));
 `);
  // Preserve the ID during legacy INSERT OR REPLACE writes. SQLite checks
  // the foreign key at the end of the statement, after the row is restored.
  const conflicts = projectNameConflicts(db);
  if (conflicts.length)
    throw new Invalid("项目记录名称冲突，请核对：" + conflicts.join("、"));
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_ids (
      name TEXT NOT NULL PRIMARY KEY REFERENCES plans(name),
      id TEXT NOT NULL UNIQUE
    );
    INSERT INTO project_ids(name,id)
      SELECT p.name,lower(hex(randomblob(16))) FROM plans p
      WHERE NOT EXISTS (SELECT 1 FROM project_ids WHERE name=p.name);
    CREATE TRIGGER IF NOT EXISTS assign_project_id AFTER INSERT ON plans
      BEGIN
        INSERT INTO project_ids(name,id) VALUES(NEW.name,lower(hex(randomblob(16))))
          ON CONFLICT(name) DO NOTHING;
      END;
  `);
  const decode = (row: Record<string, unknown>): StoredPlan => ({
    ...JSON.parse(String(row.data)),
    id: String(row.id),
  });
  const byName = db.prepare(
    "SELECT data,id FROM plans JOIN project_ids USING(name) WHERE name=?",
  );
  const byId = db.prepare(
    "SELECT data,id FROM plans JOIN project_ids USING(name) WHERE id=?",
  );
  const all = db.prepare(
    "SELECT data,id FROM plans JOIN project_ids USING(name) ORDER BY plans.rowid",
  );
  const plans = () => all.all().map(decode);
  const entries = () =>
    db
      .prepare(
        "SELECT * FROM entries WHERE source!='项目通知' ORDER BY id DESC",
      )
      .all() as Entry[];
  const put = db.prepare(
    "INSERT INTO plans VALUES(?,?) ON CONFLICT(name) DO UPDATE SET data=excluded.data",
  );
  function store(plan: Plan) {
    const { id: _id, ...data } = plan;
    put.run(plan.name, JSON.stringify(data));
  }
  function reschedule({
    name,
    id,
    start,
    end,
    revision,
  }: ScheduleChange) {
    const row =
      typeof id === "string"
        ? byId.get(id)
        : typeof name === "string"
          ? byName.get(name)
          : undefined;
    const plan = row && decode(row);
    if (id !== undefined && (!plan || plan.name !== name))
      throw new Invalid("项目标识与名称不一致，请重新打开排期");
    if (!plan?.confirmed) throw new Invalid("请先在工作台确认立项");
    if (plan.revision !== revision)
      throw new Conflict("项目已更新，请重新打开排期");
    if (!validRange(start, end))
      throw new Invalid("请检查启动日期和目标完成日");
    if (
      start > today() &&
      ((plan.progress ?? 0) > 0 || phase(plan) === "已完成")
    )
      throw new Invalid("已有进度的项目不可移至未来启动");
    store({ ...plan, start, end, updated: Date.now(), revision: revision + 1 });
  }
  function editInline(input: unknown) {
    if (
      !input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => !inlineKeys.has(key))
    )
      throw new Invalid("请求包含不支持行内编辑的字段");
    const fields = input as Record<string, unknown>;
    const { id, revision, name, owner, phase: selected, priority, note, start, end, progress, confirmProgress } = fields;
    if (
      typeof id !== "string" || typeof revision !== "number" ||
      !Number.isSafeInteger(revision) || revision < 0
    )
      throw new Invalid("请提供项目标识与有效版本号");
    if (!inlineFields.some((key) => fields[key] !== undefined))
      throw new Invalid("请选择要编辑的字段");
    const row = byId.get(id);
    if (!row) throw new Invalid("项目不存在");
    const plan = decode(row);
    if (plan.revision !== revision)
      throw new Conflict("项目已更新，请重新加载后核对");
    if (selected !== undefined && selected !== "自动" && !isPhase(selected))
      throw new Invalid("请选择有效阶段");
    const next: Plan = {
      ...plan,
      name: name === undefined ? plan.name : planText(name, 120, "项目名称，最多 120 字"),
      owner: owner === undefined ? plan.owner : planText(owner, 120, "负责人，最多 120 字"),
      priority: priority === undefined ? plan.priority : planText(priority, 120, "优先级"),
      note: note === undefined ? plan.note : planText(note, 1000, "跟进备注，最多 1000 字"),
      start: start === undefined ? plan.start : planText(start),
      end: end === undefined ? plan.end : planText(end),
      progress: progress === undefined ? plan.progress : readProgress(progress),
      revision: revision + 1,
      updated: Date.now(),
    };
    if (name !== undefined && (!next.name || /[\u0000-\u001f\u007f]/u.test(next.name)))
      throw new Invalid("请填写有效项目名称");
    if (priority !== undefined && next.priority && !priorities.includes(next.priority))
      throw new Invalid("请选择有效优先级");
    validateOptionalSchedule(next, start !== undefined, end !== undefined);
    applyStage(next, plan, selected, progress !== undefined);
    const stageChanged = next.phaseOverride !== plan.phaseOverride ||
      next.confirmed !== plan.confirmed;
    const progressChanged = next.progress !== plan.progress;
    if ((stageChanged || progressChanged) && confirmProgress !== true)
      throw new Invalid("请确认进度变更或阶段调整");
    if (next.name !== plan.name)
      renameProject(db, plan.name, next.name);
    store(next);
    return next.owner !== plan.owner || next.start !== plan.start ||
      next.end !== plan.end || progressChanged || stageChanged;
  }
  function save(input: Plan) {
    const name = planText(input.name);
    const row = byName.get(name);
    const old = row && decode(row);
    if (input.id !== undefined && input.id !== old?.id)
      throw new Invalid("项目标识与名称不一致，请重新打开");
    if ((old?.revision ?? 0) !== input.revision)
      throw new Conflict("项目已存在或已更新，请关闭后重新打开");
    if (old?.snapshotStatus)
      throw new Invalid("请在工作台表格中编辑快照项目");
    const confirmed = Number(input.confirmed === 1);
    const newPlan = !old;
    const firstConfirmation = confirmed && !old?.confirmed;
    const p: Plan = {
      name,
      confirmed,
      phaseOverride: old?.phaseOverride,
      kind: planText(input.kind),
      goal: planText(input.goal, 1500),
      owner: planText(input.owner),
      members: planText(input.members, 500),
      priority: planText(input.priority),
      start: planText(input.start),
      end: planText(input.end),
      progress: input.progress,
      lead: input.lead,
      interval: input.interval,
      note: planText(input.note, 1000),
      updated: Date.now(),
      revision: input.revision + 1,
    };
    if (!name || ((newPlan || firstConfirmation) && (
      !p.goal || !["项目", "需求", "缺陷"].includes(p.kind) || !priorities.includes(p.priority)
    )))
      throw new Invalid("请填写名称、目标或问题描述和优先级");
    if (old && p.kind !== old.kind && !["项目", "需求", "缺陷"].includes(p.kind))
      throw new Invalid("请选择有效项目类型");
    if (p.priority && p.priority !== old?.priority && !priorities.includes(p.priority))
      throw new Invalid("请选择有效优先级");
    if (old?.confirmed && !confirmed)
      throw new Invalid("已立项，无法退回收集箱");
    if (!confirmed) {
      p.start = old?.start ?? "";
      p.end = old?.end ?? "";
      p.progress = old ? old.progress : 0;
    } else if (firstConfirmation) {
      if (!p.owner || !validRange(p.start, p.end))
        throw new Invalid("请确认负责人及起止日期");
      p.progress = readProgress(p.progress);
      if (p.progress === null || (p.start > today() && p.progress > 0))
        throw new Invalid("请填写确认进度，启动前进度为 0");
      if (p.phaseOverride === "待规划") delete p.phaseOverride;
      applyStage(p, old, undefined, p.progress !== old?.progress);
    } else {
      validateOptionalSchedule(p, p.start !== old?.start, p.end !== old?.end);
      if (p.progress !== old?.progress) {
        p.progress = readProgress(p.progress);
        applyStage(p, old, undefined, true);
      }
    }
    if (![0, 1, 3, 7].includes(p.lead) || ![0, 1, 7, 14].includes(p.interval))
      throw new Invalid("请选择有效提醒规则");
    store(p);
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
  return { save, reschedule, editInline, collect, state, plans, entries };
}
