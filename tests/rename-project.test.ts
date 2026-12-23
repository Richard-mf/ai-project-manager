import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { openWorkspace } from "../src/core/workspace.ts";
import { Conflict } from "../src/core/projects.ts";
import type { Plan } from "../src/core/portfolio.ts";

const oldName = "旧示例项目";
const newName = "新示例项目";
const description = "保留旧示例项目的历史内容";
const entry = {
  source: "Git", project: oldName, title: "旧示例项目动态", author: "成员甲", summary: description,
};
const plan: Plan = {
  name: oldName, kind: "项目", goal: description, owner: "成员甲", members: "",
  priority: "中", start: "2030-04-01", end: "2030-04-20", progress: 10,
  lead: 0, interval: 0, confirmed: 1, revision: 0, note: "", updated: 0,
};

function workspaceFixture(t: TestContext) {
  t.mock.method(Date, "now", () => Date.parse("2030-04-10T04:00:00Z"));
  const directory = mkdtempSync(join(tmpdir(), "flowhub-rename-"));
  const path = join(directory, "workspace.sqlite");
  const schema = new DatabaseSync(path);
  schema.exec(`
    CREATE TABLE tasks(
      row_no INTEGER PRIMARY KEY, project TEXT REFERENCES plans(name),
      title TEXT, owner TEXT, status TEXT, start TEXT, deadline TEXT, completed TEXT
    );
    CREATE TABLE evidence(id INTEGER PRIMARY KEY, project TEXT REFERENCES plans(name), body TEXT);
    CREATE TABLE issue_links(id INTEGER PRIMARY KEY, project TEXT REFERENCES plans(name), title TEXT);
    CREATE TABLE "extra""links"(id INTEGER PRIMARY KEY, label TEXT REFERENCES plans, body TEXT);
  `);
  schema.close();
  const workspace = openWorkspace(path);
  t.after(() => {
    workspace.db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  workspace.execute("plan", plan);
  workspace.execute("import", [entry]);
  const sourceId = workspace.projects.entries()[0].id;
  workspace.execute("wiki", {
    project: oldName, title: "旧示例项目知识页", body: description, sourceId, revision: 0,
  });
  workspace.execute("create", {
    name: "旧示例项目动态规则", project: oldName, source: "Git", people: "成员甲", minutes: 0,
  });
  workspace.execute("create", {
    name: "全项目动态规则", project: "", source: "Git", people: "成员乙", minutes: 0,
  });
  const { db } = workspace;
  db.prepare("INSERT INTO tasks VALUES(1,?,?,'成员甲','进行中','2030-04-03','2030-04-12',NULL)")
    .run(oldName, "旧示例项目任务");
  db.prepare("INSERT INTO evidence VALUES(1,?,?)").run(oldName, description);
  db.prepare("INSERT INTO issue_links VALUES(1,?,?)").run(oldName, "旧示例项目缺陷");
  db.prepare('INSERT INTO "extra""links" VALUES(1,?,?)').run(oldName, description);
  const current = workspace.projects.plans().find(({ name }) => name === oldName)!;
  const rename = (name: string) => workspace.execute("inline", {
    id: current.id, revision: current.revision, name,
  });
  return { workspace, current, rename };
}

function checkProjectReference(
  before: Array<{ project?: unknown }>,
  after: Array<{ project?: unknown }>,
) {
  assert.deepEqual(
    after.map((row) => ({ ...row })),
    before.map((row) => ({ ...row, project: row.project === oldName ? newName : row.project })),
  );
}

test("从表格入口改名后保留 ID、历史正文和所有按项目名称关联，旧接口可使用新名称", (t) => {
  const { workspace, current, rename } = workspaceFixture(t);
  const { db } = workspace;
  assert.equal(db.prepare("PRAGMA foreign_keys").get()?.foreign_keys, 1);
  const before = workspace.state();
  rename(newName);
  const after = workspace.state();
  const [renamed] = after.portfolio.plans;
  assert.equal(renamed.name, newName);
  assert.equal(renamed.id, current.id);
  assert.equal(renamed.revision, current.revision + 1);
  assert.equal(renamed.goal, description);
  checkProjectReference(before.entries, after.entries);
  checkProjectReference(before.tasks, after.tasks);
  checkProjectReference(before.pages, after.pages);
  checkProjectReference(before.portfolio.notices, after.portfolio.notices);
  checkProjectReference(before.rules, after.rules);
  assert.deepEqual(after.receipts, before.receipts);
  assert.equal(db.prepare("SELECT project FROM evidence").get()?.project, newName);
  assert.equal(db.prepare("SELECT body FROM evidence").get()?.body, description);
  assert.equal(db.prepare("SELECT project FROM issue_links").get()?.project, newName);
  assert.equal(db.prepare("SELECT title FROM issue_links").get()?.title, "旧示例项目缺陷");
  assert.equal(db.prepare('SELECT label FROM "extra""links"').get()?.label, newName);
  assert.equal(db.prepare('SELECT body FROM "extra""links"').get()?.body, description);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db.prepare("PRAGMA defer_foreign_keys").get()?.defer_foreign_keys, 0);
  assert.deepEqual(workspace.knowledge.list(oldName), []);
  assert.deepEqual(workspace.knowledge.list(newName), after.pages);
  assert.equal(workspace.execute("import", [{ ...entry, project: newName }]), "新增 0 条，跳过重复 1 条");
  const schedule = { start: renamed.start, end: "2030-04-21", revision: renamed.revision };
  assert.throws(() => workspace.execute("reschedule", { ...schedule, name: oldName }), /确认立项/);
  workspace.execute("reschedule", { ...schedule, name: newName });
  assert.equal(workspace.projects.plans()[0].end, schedule.end);
  assert.equal(workspace.projects.plans()[0].id, current.id);
});

test("拒绝存在或有孤立关联的目标名称，关联更新中途失败时回滚所有改动", (t) => {
  const { workspace, current, rename } = workspaceFixture(t);
  const { db } = workspace;
  workspace.execute("plan", { ...plan, name: "已有项目" });
  workspace.execute("create", {
    name: "等待项目导入的规则", project: "历史目标", source: "Git", people: "成员丙", minutes: 0,
  });
  const before = workspace.state();
  for (const target of ["已有项目", "历史目标"])
    assert.throws(() => rename(target), (error) => error instanceof Conflict && /名称/.test(error.message));
  assert.deepEqual(workspace.state(), before);

  db.exec(`
    CREATE TRIGGER simulated_link_error BEFORE UPDATE OF project ON issue_links
    BEGIN SELECT RAISE(ABORT, '模拟关联更新失败'); END;
  `);
  assert.throws(() => rename(newName), /模拟关联更新失败/);
  assert.deepEqual(workspace.state(), before);
  assert.equal(db.prepare("SELECT name FROM project_ids WHERE id=?").get(current.id)?.name, oldName);
  assert.equal(db.prepare("SELECT project FROM evidence").get()?.project, oldName);
  assert.equal(db.prepare("SELECT project FROM issue_links").get()?.project, oldName);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db.isTransaction, false);
});
