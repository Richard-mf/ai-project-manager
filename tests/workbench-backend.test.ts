import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync, backup } from "node:sqlite";
import { test } from "node:test";
import { defaultView } from "../src/core/workbench.ts";
import { openWorkspace } from "../src/core/workspace.ts";
import { assess, day, phase, today, type Plan } from "../src/core/portfolio.ts";
import { auditProjectMigration } from "../src/core/project-migration.ts";
import { chatContext } from "../src/modules/chat-context.ts";

const name = "示例项目";
const plan: Plan = {
  name, kind: "项目", goal: "验证隔离流程", owner: "成员甲",
  members: "", priority: "中", start: "2030-04-01", end: "2030-04-16",
  progress: 0, lead: 0, interval: 0, confirmed: 1, revision: 1,
  note: "原备注", updated: 1,
};

function oldDatabase(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE plans(name TEXT PRIMARY KEY,data TEXT NOT NULL);
    CREATE TABLE entries(id INTEGER PRIMARY KEY,source TEXT,project TEXT,title TEXT,author TEXT,summary TEXT,created INTEGER,
      UNIQUE(source,project,title,author,summary));
    CREATE TABLE tasks(row_no INTEGER PRIMARY KEY,project TEXT,title TEXT,owner TEXT,status TEXT,start TEXT,deadline TEXT,completed TEXT);
    CREATE TABLE wiki(project TEXT REFERENCES plans(name),title TEXT,body TEXT,sourceId INTEGER REFERENCES entries(id),revision INTEGER,updated INTEGER,PRIMARY KEY(project,title));
    CREATE TABLE notifications(project TEXT,event TEXT,person TEXT,subject TEXT,body TEXT,status TEXT,created INTEGER,PRIMARY KEY(project,event,person));
    CREATE TABLE rules(id INTEGER PRIMARY KEY,name TEXT,project TEXT,source TEXT,people TEXT,minutes INTEGER,enabled INTEGER,next INTEGER);
  `);
  db.prepare("INSERT INTO plans VALUES(?,?)").run(name, JSON.stringify(plan));
  db.prepare("INSERT INTO entries VALUES(1,'Git',?,'示例动态','成员甲','补充验收',1)").run(name);
  db.prepare("INSERT INTO tasks VALUES(1,?,'示例任务','成员甲','进行中','2030-04-01','2030-04-05',NULL)").run(name);
  db.prepare("INSERT INTO wiki VALUES(?,'示例知识页','确认周期',1,1,1)").run(name);
  db.prepare("INSERT INTO notifications VALUES(?,'start','成员甲','启动','示例通知','仅站内',1)").run(name);
  db.prepare("INSERT INTO rules VALUES(1,'示例规则',?,'Git','成员甲',0,0,0)").run(name);
  return db;
}

test("旧库回填稳定项目 ID，旧格式写入、按名称关联及备份恢复有效", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "flowhub-migrate-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "workspace.sqlite");
  const snapshot = join(directory, "original.sqlite");
  const original = oldDatabase(path);
  await backup(original, snapshot);
  original.close();

  let migratedId: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const workspace = openWorkspace(path);
    try {
      const [project] = workspace.projects.plans();
      assert.match(project.id, /^[0-9a-f]{32}$/);
      if (attempt === 0) migratedId = project.id;
      else assert.equal(project.id, migratedId);
      assert.deepEqual(project, { ...plan, id: migratedId });
      const state = workspace.state();
      assert.deepEqual(
        [state.entries, state.tasks, state.pages, state.portfolio.notices, state.rules]
          .map((rows) => rows.map((row) => row.project)),
        [[name], [name], [name], [name], [name]],
      );
      assert.equal(state.pages[0].sourceId, state.entries[0].id);
      assert.equal(state.receipts.length, 0);
    } finally {
      workspace.db.close();
    }
  }
  const modern = openWorkspace(path);
  const previousName = "另一示例项目";
  const legacyInsert = modern.db.prepare("INSERT INTO plans VALUES(?,?)");
  legacyInsert.run(previousName, JSON.stringify({ ...plan, name: previousName }));
  const newId = modern.projects.plans()[1].id;
  assert.match(newId, /^[0-9a-f]{32}$/);
  modern.db.prepare("INSERT OR REPLACE INTO plans VALUES(?,?)").run(
    previousName, JSON.stringify({ ...plan, name: previousName, note: "导入后的备注" }),
  );
  assert.equal(modern.projects.plans()[1].id, newId);
  modern.execute("import", [{
    source: "Git", project: name, author: "成员甲", title: "新动态", summary: "补充项目说明",
  }]);
  assert.equal(modern.projects.entries().length, 2);
  assert.equal(modern.projects.plans()[0].id, migratedId);
  modern.db.close();

  const backupDb = new DatabaseSync(snapshot, { readOnly: true });
  const recovery = join(directory, "restored.sqlite");
  await backup(backupDb, recovery);
  backupDb.close();
  const recovered = new DatabaseSync(recovery, { readOnly: true });
  try {
    const rows = recovered.prepare("SELECT data FROM plans ORDER BY rowid").all();
    assert.deepEqual(rows.map((row) => JSON.parse(String(row.data))), [plan]);
    assert.equal(recovered.prepare("SELECT name FROM sqlite_schema WHERE name='project_ids'").get(), undefined);
    assert.equal(recovered.prepare("SELECT count(*) AS n FROM entries").get()?.n, 1);
  } finally {
    recovered.close();
  }
});

test("迁移检查报告名称冲突、孤立引用和失效知识页来源，退出时不修改数据库", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "flowhub-audit-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "workspace.sqlite");
  const db = oldDatabase(path);
  const audit = () => {
    const readOnly = new DatabaseSync(path, { readOnly: true });
    try {
      return auditProjectMigration(readOnly);
    } finally {
      readOnly.close();
    }
  };
  assert.deepEqual(audit(), {
    nameConflicts: [], orphanReferences: [], invalidWikiSources: [],
  });
  db.prepare("INSERT INTO plans VALUES(?,?)").run("不匹配", JSON.stringify(plan));
  db.exec(`
    PRAGMA foreign_keys=OFF;
    UPDATE entries SET project='悬空项目';
    UPDATE tasks SET project='悬空项目';
    UPDATE wiki SET project='悬空项目', sourceId=123;
    UPDATE notifications SET project='悬空项目';
    UPDATE rules SET project='悬空项目';
    INSERT INTO rules VALUES(2,'全部项目规则','','Git','成员甲',0,0,0);
  `);
  const result = audit();
  assert.deepEqual(result.nameConflicts, ["不匹配"]);
  assert.deepEqual(result.orphanReferences.map(({ table }: { table: string }) => table),
    ["entries", "wiki", "notifications", "tasks", "rules"]);
  assert.equal(result.invalidWikiSources.length, 1);
  assert.throws(() => openWorkspace(path), /项目记录名称冲突/);
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='project_ids'").get(), undefined);
  db.close();
});

test("HTTP 拒绝只读写项目与旧版本，视图按认证账号隔离", { timeout: 15000 }, async (t) => {
  const reader = "fixture-reader-token";
  const editor = "fixture-editor-token";
  const child = spawn(process.execPath, ["src/server.ts"], {
    env: {
      ...process.env,
      PORT: "0", LAN_HOST: "", FLOW_DB: ":memory:", FLOW_WEB: "0",
      FLOW_PI: "0", FLOW_CHAT: "0", SMTP_HOST: "", FLOW_CONTACTS: "",
      FLOW_USERS: JSON.stringify({
        读者: { role: "reader", token: reader }, 编辑者: { role: "editor", token: editor },
      }),
    },
  });
  t.after(() => child.kill());
  let diagnostics = "";
  child.stderr.on("data", (chunk) => { diagnostics += String(chunk); });
  const log = createInterface({ input: child.stdout });
  const first = (await log[Symbol.asyncIterator]().next()).value;
  assert.ok(first, diagnostics || "服务未启动");
  const url = new URL(first.split(" ")[1]);
  const req = (who: string, path: string, body?: unknown) => fetch(
    new URL("/api/" + path, url),
    {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: "Bearer " + who, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const start = today(Date.now() + 30 * day);
  const end = today(Date.now() + 45 * day);
  assert.equal((await req(editor, "plan", { ...plan, start, end, revision: 0 })).status, 200);
  const [created] = await (await req(editor, "projects")).json();
  const edit = { id: created.id, revision: created.revision, priority: "高", note: "" };
  assert.equal((await req(reader, "inline", edit)).status, 403);
  assert.equal((await req(editor, "inline", { ...edit, progress: 90 })).status, 400);
  assert.equal((await req(editor, "inline", { ...edit, name: " " })).status, 400);
  assert.equal((await req(editor, "inline", edit)).status, 200);
  assert.equal((await req(editor, "inline", { ...edit, priority: "低" })).status, 409);
  const updated = await (await req(editor, "state")).json();
  assert.deepEqual({ ...updated.portfolio.plans[0], updated: created.updated }, {
    ...created, priority: "高", note: "", revision: created.revision + 1,
  });
  assert.equal(updated.portfolio.notices.length, 0);
  const view = { name: "个人关注清单", config: defaultView };
  assert.equal((await req(reader, "view", view)).status, 200);
  assert.deepEqual((await (await req(reader, "state")).json()).views, [view]);
  assert.deepEqual((await (await req(editor, "state")).json()).views, []);
  assert.equal((await req(editor, "view", { ...view, account: "读者" })).status, 400);
  assert.equal((await req(editor, "view", { ...view, config: { version: 9 } })).status, 400);
  assert.equal((await req(reader, "view", { name: view.name, remove: true })).status, 200);
  assert.deepEqual((await (await req(reader, "state")).json()).views, []);
});

test("普通计划支持负责人、日期和经显式确认的进度，沿用通知条件", (t) => {
  t.mock.method(Date, "now", () => Date.parse("2030-04-10T04:00:00Z"));
  const workspace = openWorkspace(":memory:");
  t.after(() => workspace.db.close());
  workspace.projects.save({ ...plan, progress: 25, revision: 0 });
  const current = () => workspace.projects.plans()[0];
  const original = current();
  const edit = (fields: Record<string, unknown>) => workspace.execute("inline", {
    id: original.id, revision: current().revision, ...fields,
  });
  assert.throws(() => edit({ progress: 75 }), /确认进度变更/);
  assert.throws(() => edit({ progress: 20.5, confirmProgress: true }), /0–100/);
  assert.throws(() => edit({ owner: "甲".repeat(121) }), /负责人/);
  assert.throws(() => edit({ start: "2030-04-32" }), /启动日期/);
  assert.throws(() => edit({ end: "2030-03-31" }), /启动日期/);
  assert.deepEqual(current(), original);

  edit({ progress: original.progress, priority: "高", note: "" });
  assert.equal(workspace.projects.state().notices.length, 0);
  edit({ owner: " 成员乙 ", end: "2030-04-18" });
  assert.equal(current().owner, "成员乙");
  assert.equal(current().start, original.start);
  assert.equal(current().end, "2030-04-18");
  assert.equal(current().progress, 25);
  assert.match(String(workspace.projects.state().notices[0].subject), /项目启动/);

  edit({ start: "2030-04-02", end: "2030-04-20", progress: 100, confirmProgress: true });
  assert.deepEqual(current(), {
    ...original, owner: "成员乙", priority: "高", note: "",
    start: "2030-04-02", end: "2030-04-20", progress: 100,
    revision: original.revision + 3,
  });
  assert.ok(workspace.projects.state().notices.some(({ subject, person }) =>
    String(subject).includes("项目完成") && person === "成员乙",
  ));
});

test("待规划可独立编辑和清空字段，详情保存保留预填排期和进度", (t) => {
  const workspace = openWorkspace(":memory:");
  t.after(() => workspace.db.close());
  workspace.projects.save({ ...plan, confirmed: 0, revision: 0 });
  const [draft] = workspace.projects.plans();
  const current = () => workspace.projects.plans()[0];
  const edit = (fields: Record<string, unknown>) => workspace.execute("inline", {
    id: draft.id, revision: current().revision, ...fields,
  });
  edit({ end: plan.end });
  edit({ progress: 75, confirmProgress: true });
  edit({ owner: "", priority: "" });
  assert.equal(phase(current()), "待规划");
  assert.equal(current().owner, "");
  assert.equal(current().priority, "");
  assert.equal(current().progress, 75);
  assert.equal(current().start, "");
  assert.equal(current().end, plan.end);
  workspace.execute("plan", { ...current(), progress: 0, end: "", note: "更新草稿" });
  assert.equal(current().progress, 75);
  assert.equal(current().end, plan.end);
  assert.equal(current().note, "更新草稿");
  edit({ end: "", progress: null, confirmProgress: true });
  assert.equal(current().end, "");
  assert.equal(current().progress, null);
  assert.equal(workspace.projects.state().notices.length, 0);
});

test("工作流保留分发记录并移除标记已读操作", (t) => {
  const workspace = openWorkspace(":memory:");
  t.after(() => workspace.db.close());
  workspace.execute("import", [{
    source: "Git", project: name, author: "成员甲", title: "新动态", summary: "补充验收",
  }]);
  const rule = { name: "示例规则", project: name, source: "Git", people: "成员甲", minutes: 0 };
  assert.throws(() => workspace.execute("create", { ...rule, people: "" }), /关联成员/);
  workspace.execute("create", rule);
  const [saved] = workspace.state().rules;
  assert.equal(workspace.execute("run", { id: saved.id }), "新增分发记录 0 条");
  const receipts = workspace.state().receipts;
  assert.equal(receipts.length, 1);
  assert.throws(() => workspace.execute("read", { id: receipts[0].entry, person: "成员甲" }), /未知操作/);
  assert.deepEqual(workspace.state().receipts, receipts);
});

test("快照的无日期进度和各字段可单独填写，来源状态保留且不触发计划通知", (t) => {
  const workspace = openWorkspace(":memory:");
  t.after(() => workspace.db.close());
  workspace.db.prepare("INSERT INTO plans VALUES(?,?)").run(name, JSON.stringify({
    ...plan, start: "", end: "", progress: null, snapshotStatus: "未启动",
  }));
  const [snapshot] = workspace.projects.plans();
  const current = () => workspace.projects.plans()[0];
  const edit = (fields: Record<string, unknown>) => workspace.execute("inline", {
    id: snapshot.id, revision: current().revision, ...fields,
  });
  edit({ progress: 90, confirmProgress: true });
  assert.equal(current().progress, 90);
  assert.equal(current().start, "");
  assert.equal(current().end, "");
  edit({ start: plan.start });
  edit({ end: plan.end });
  edit({ priority: "", note: "更新备注", owner: "" });
  assert.deepEqual(current(), {
    ...snapshot, start: plan.start, end: plan.end, priority: "", owner: "",
    progress: 90, note: "更新备注", revision: snapshot.revision + 4,
    updated: current().updated,
  });
  edit({ start: "", end: "", phase: "已完成", confirmProgress: true });
  assert.equal(current().progress, 100);
  assert.equal(phase(current()), "已完成");
  assert.equal(current().snapshotStatus, "未启动");
  workspace.tick();
  assert.equal(workspace.projects.state().notices.length, 0);
});

test("阶段和进度共同维护结项、重开及自动派生，保留快照来源", (t) => {
  const workspace = openWorkspace(":memory:");
  t.after(() => workspace.db.close());
  workspace.db.prepare("INSERT INTO plans VALUES(?,?)").run(name, JSON.stringify({
    ...plan, start: "", end: "", progress: 90, snapshotStatus: "已完成",
  }));
  const current = () => workspace.projects.plans()[0];
  const edit = (fields: Record<string, unknown>) => workspace.execute("inline", {
    id: current().id, revision: current().revision, ...fields,
  });
  assert.throws(() => edit({ phase: "进行中" }), /确认进度变更或阶段调整/);
  edit({ phase: "进行中", confirmProgress: true });
  assert.equal(phase(current()), "进行中");
  assert.equal(assess(current(), [], []).health, "未排期");
  const summary = chatContext(workspace, "", "统计项目阶段和状态数量").summary!;
  assert.deepEqual(summary.phases, { 进行中: 1 });
  assert.deepEqual(summary.statuses, { 进行中: 1 });
  assert.equal(current().progress, 90);
  assert.equal(current().snapshotStatus, "已完成");

  edit({ progress: 100, confirmProgress: true });
  assert.equal(phase(current()), "已完成");
  assert.equal(current().phaseOverride, undefined);
  assert.throws(() => edit({ phase: "待规划", confirmProgress: true }), /重开已完成/);
  edit({ phase: "待规划", progress: null, confirmProgress: true });
  assert.equal(current().confirmed, 0);
  assert.equal(current().progress, null);
  edit({ phase: "已规划", confirmProgress: true });
  assert.equal(current().confirmed, 1);
  assert.equal(phase(current()), "已规划");
  edit({ phase: "自动", confirmProgress: true });
  assert.equal(current().phaseOverride, undefined);
  assert.equal(phase(current()), "已完成");
  edit({ progress: 30, confirmProgress: true });
  assert.equal(phase(current()), "进行中");
  assert.equal(current().snapshotStatus, "已完成");
});
