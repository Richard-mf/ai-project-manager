import { Invalid, setupProjects } from "./projects.ts";
import { setupKnowledge } from "../modules/knowledge.ts";
import { setupGateway } from "../modules/gateway.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { sources, type Rule } from "./model.ts";

export function openWorkspace(
  path = process.env.FLOW_DB || "results/flow.sqlite",
) {
  const demo = path === "results/flow.sqlite" && !process.env.FLOW_DB;
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
CREATE TABLE IF NOT EXISTS entries (
 id INTEGER PRIMARY KEY, source TEXT, project TEXT, title TEXT, author TEXT, summary TEXT, created INTEGER,
 UNIQUE(source,project,title,author,summary)
);
CREATE TABLE IF NOT EXISTS rules (
 id INTEGER PRIMARY KEY,name TEXT,project TEXT,source TEXT,people TEXT,minutes INTEGER,enabled INTEGER,next INTEGER
);
CREATE TABLE IF NOT EXISTS receipts (
 entry INTEGER REFERENCES entries(id),person TEXT,seen INTEGER DEFAULT 0,sent INTEGER,
 PRIMARY KEY(entry,person)
);
CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY);
`);
  function transaction<T>(work: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function field(value: unknown, label: string, max = 120) {
    if (typeof value !== "string" || !value.trim() || value.length > max)
      throw new Invalid(label + "不能为空，最多 " + max + " 字");
    return value.trim();
  }
  function sourceName(value: string) {
    if (!sources.includes(value))
      throw new Invalid("来源须为 " + sources.join("、"));
    return value;
  }
  function add(row: Record<string, string>, created = Date.now()) {
    if (!row) throw new Invalid("记录不能为空");
    return db
      .prepare(
        "INSERT INTO entries(source,project,title,author,summary,created) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      )
      .run(
        sourceName(row.source),
        field(row.project, "项目"),
        field(row.title, "标题"),
        field(row.author, "作者"),
        field(row.summary, "摘要", 2000),
        created,
      ).changes;
  }
  function createRule(data: Rule) {
    const people = [
      ...new Set(
        field(data.people, "收件人", 500)
          .split(/[,，、]/)
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    ];
    const minutes = Number(data.minutes);
    if (
      !people.length ||
      !Number.isInteger(minutes) ||
      minutes < 0 ||
      minutes > 1440
    )
      throw new Invalid("请检查收件人和执行间隔");
    db.prepare(
      "INSERT INTO rules(name,project,source,people,minutes,enabled,next) VALUES(?,?,?,?,?,1,?)",
    ).run(
      field(data.name, "名称"),
      data.project === "" ? "" : field(data.project, "项目"),
      sourceName(data.source),
      people.join(","),
      minutes,
      Date.now() + minutes * 60000,
    );
  }
  function rules() {
    return db.prepare("SELECT * FROM rules ORDER BY id DESC").all() as Rule[];
  }
  function dispatch(manual?: number) {
    const now = Date.now();
    let count = 0;
    for (const rule of rules()) {
      if (
        !rule.enabled ||
        (manual !== undefined ? rule.id !== manual : rule.next > now)
      )
        continue;
      for (const person of rule.people.split(",")) {
        count += Number(
          db
            .prepare(
              `INSERT OR IGNORE INTO receipts(entry,person,sent)
 SELECT id,?,? FROM entries WHERE source=? AND (?='' OR project=?)`,
            )
            .run(person, now, rule.source, rule.project, rule.project).changes,
        );
      }
      if (rule.minutes)
        db.prepare("UPDATE rules SET next=? WHERE id=?").run(
          now + rule.minutes * 60000,
          rule.id,
        );
    }
    return count;
  }
  transaction(() => {
    if (
      !db.prepare("INSERT OR IGNORE INTO metadata VALUES('initialized')").run()
        .changes ||
      !demo
    )
      return;
    const samples = [
      ["Git", "优化列表加载速度", "林晓", "合并请求已通过检查，等待评审。"],
      [
        "禅道",
        "更新任务状态 · 登录流程验证",
        "苏宁",
        "验证已完成，任务进入验收阶段。",
      ],
      [
        "汇报邮件",
        "本周进展与下周安排",
        "陈安",
        "已完成首轮验证，下周集中处理反馈。",
      ],
      [
        "年度计划",
        "更新年度里程碑安排",
        "林晓",
        "新增阶段评审节点，待确认时间。",
      ],
      ["Git", "补充导出功能测试用例", "周明", "新增空数据与重复导出的测试。"],
      ["禅道", "新建任务 · 检查移动端布局", "苏宁", "检查窄屏下的表格和导航。"],
    ];
    samples.reverse().forEach(([source, title, author, summary], i) =>
      add(
        {
          source,
          title,
          author,
          summary,
          project: i % 2 ? "示例项目 A" : "示例项目 B",
        },
        Date.now() - [180, 120, 60, 32, 18, 5][i] * 60000,
      ),
    );
    for (const [i, source] of sources.slice(0, 3).reverse().entries()) {
      createRule({
        source,
        project: "",
        name: source + ["自动分发", "任务信息分发", "提交信息分发"][i],
        people: "林晓,苏宁",
        minutes: [60, 5, 0][i],
      } as Rule);
    }
    dispatch(2);
    dispatch();
  });
  const projectService = transaction(() => setupProjects(db, demo));

  const knowledge = setupKnowledge(db);
  const gateway = setupGateway(
    db,
    projectService.plans,
    projectService.entries,
  );
  const state = () => ({
    portfolio: projectService.state(),
    pages: knowledge.list(),
    entries: db.prepare("SELECT * FROM entries ORDER BY id DESC").all(),
    rules: rules(),
    receipts: db
      .prepare("SELECT * FROM receipts ORDER BY sent DESC,entry DESC")
      .all(),
  });
  function execute(action: string, data: any) {
    return transaction(() => {
      switch (action) {
        case "plan":
          projectService.save(data);
          gateway.schedule();
          return "项目已保存";
        case "wiki":
          knowledge.save(data);
          return "知识页已保存";
        case "import": {
          if (!Array.isArray(data) || !data.length || data.length > 500)
            throw new Invalid("请选择 1 至 500 条记录");
          let added = 0;
          for (const row of data) added += Number(add(row));
          projectService.collect();
          dispatch();
          return (
            "新增 " + added + " 条，跳过重复 " + (data.length - added) + " 条"
          );
        }
        case "create":
          createRule(data);
          dispatch();
          return "工作流已创建";
        case "toggle":
          db.prepare(
            "UPDATE rules SET enabled=1-enabled,next=?+minutes*60000 WHERE id=?",
          ).run(Date.now(), data.id);
          dispatch();
          return "工作流已更新";
        case "run":
          return "新增投递 " + dispatch(data.id) + " 份";
        case "read":
          db.prepare(
            "UPDATE receipts SET seen=1 WHERE person=? AND entry=?",
          ).run(data.person, data.id);
          return "";
        default:
          throw new Invalid("未知操作");
      }
    });
  }
  function tick() {
    transaction(() => {
      dispatch();
      gateway.schedule();
    });
    gateway.deliver().catch(console.error);
  }
  return { db, state, execute, tick, projects: projectService, knowledge };
}
