import express from "express";
import { Invalid, setupProjects } from "./projects.ts";
import { BlockList } from "node:net";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { sources, type Rule } from "./model.ts";

const path = process.env.FLOW_DB || "results/flow.sqlite";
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
    process.env.FLOW_DB
  )
    return;
  const demo = [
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
  demo.reverse().forEach(([source, title, author, summary], i) =>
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
const projectService = transaction(() => setupProjects(db));
const privateNetworks = new BlockList();
privateNetworks.addSubnet("10.0.0.0", 8);
privateNetworks.addSubnet("172.16.0.0", 12);
privateNetworks.addSubnet("192.168.0.0", 16);

const lanPassword =
  process.env.LAN_PASSWORD || randomBytes(12).toString("base64url");
const session = randomBytes(32).toString("hex");
const app = express();
app.use((req, res, next) => {
  const address = req.socket.remoteAddress;
  if (address === "127.0.0.1") return next();
  if (!address || !privateNetworks.check(address)) return res.sendStatus(403);
  if (req.headers.cookie?.split(/;\s*/).includes("flowhub=" + session)) {
    return next();
  }
  res.set("Cache-Control", "no-store");
  if (req.method === "POST" && req.path === "/login") {
    return express.urlencoded({ extended: false, limit: "1kb" })(
      req,
      res,
      (error) => {
        if (error || req.body?.password !== lanPassword) {
          return res.redirect(303, "/?invalid");
        }
        res.cookie("flowhub", session, { httpOnly: true, sameSite: "strict" });
        res.redirect(303, "/");
      },
    );
  }
  if (req.path !== "/" || req.method !== "GET") return res.sendStatus(401);
  res.send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>FlowHub · 局域网访问</title>
    <style>body{background:#f1f3fd;font:16px sans-serif;color:#151729}
    form{max-width:320px;margin:15vh auto;background:white;padding:32px;border-radius:16px;display:grid;gap:16px}
    input,button{font:inherit;padding:12px;border:1px solid #ccd0e3;border-radius:8px;min-width:0}
    button{background:#713afa;color:white;cursor:pointer}</style>
    <form method="post" action="/login"><h2>FlowHub</h2>
    <label for="password">局域网访问口令</label>
    <input id="password" name="password" type="password" required autofocus>
    ${"invalid" in req.query ? "口令错误，请重试" : ""}
    <button>进入工作区</button></form></html>`);
});
app.use(express.json({ limit: "2mb" }));
app.use(express.static("dist"));
app.get("/api/state", (_, res) =>
  res.json({
    portfolio: projectService.state(),
    entries: db.prepare("SELECT * FROM entries ORDER BY id DESC").all(),
    rules: rules(),
    receipts: db
      .prepare("SELECT * FROM receipts ORDER BY sent DESC,entry DESC")
      .all(),
  }),
);
app.post("/api/:action", (req, res) => {
  if (!req.is("application/json") || !req.body) return res.sendStatus(400);
  const data = req.body;
  const message = transaction(() => {
    switch (req.params.action) {
      case "plan":
        projectService.save(data);
        projectService.schedule();
        return "项目已保存";
      case "review":
        projectService.review(true);
        return projectService.state().ai;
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
        db.prepare("UPDATE receipts SET seen=1 WHERE person=? AND entry=?").run(
          data.person,
          data.id,
        );
        return "";
      default:
        throw new Invalid("未知操作");
    }
  });
  res.json({ message });
});
const errors: express.ErrorRequestHandler = (error, req, res, next) => {
  if (error instanceof Invalid)
    return void res.status(400).json({ message: error.message });
  if (error.status === 413)
    return void res.status(413).json({ message: "文件超过 2 MB" });
  console.error(error);
  res.status(500).json({ message: "操作失败，请检查输入和服务日志" });
};
app.use(errors);
function tick() {
  try {
    transaction(() => {
      dispatch();
      projectService.schedule();
    });
    projectService.deliver().catch(console.error);
    projectService.review();
  } catch (error) {
    console.error(error);
  }
}
tick();
setInterval(tick, 10000);
function listen(host: string, port: number) {
  app
    .listen(port, host, () => console.log(`FlowHub http://${host}:${port}`))
    .on("error", (error) => {
      console.error(error.message);
      process.exit(1);
    });
}

listen("127.0.0.1", Number(process.env.PORT || 3000));
if (process.env.LAN_HOST) {
  if (!privateNetworks.check(process.env.LAN_HOST)) {
    throw new Error("LAN_HOST 请填写本机的私有 IPv4 地址");
  }
  listen(process.env.LAN_HOST, Number(process.env.LAN_PORT || 30000));
  if (!process.env.LAN_PASSWORD) console.log("本次局域网访问口令", lanPassword);
}
