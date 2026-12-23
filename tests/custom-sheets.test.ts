import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { Conflict } from "../src/core/projects.ts";
import { sheetPresets, type SheetFieldDraft } from "../src/core/sheets.ts";
import { openWorkspace } from "../src/core/workspace.ts";

const fields: SheetFieldDraft[] = [{ name: "标题", type: "text" }];

test("首次自动初始化三个空预设，重启保留记录和项目关联", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "flow-sheets-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "workspace.sqlite");
  const workspace = openWorkspace(path);
  try {
    workspace.execute("import", [{
      source: "Git", project: "示例项目", title: "合成更新", author: "成员甲", summary: "用于验证关联",
    }]);
    const [original] = workspace.projects.plans();
    const all = workspace.state().sheets;
    assert.deepEqual(all.map(({ name }) => name), ["需求收集", "Bug 收集", "子项目状态跟进"]);
    assert.ok(all.every(({ rows }) => rows.length === 0));
    const sheet = all[2];
    const [title, project, owner, status, progress, deadline] = sheet.fields;
    assert.ok(title.required);
    assert.equal(project.type, "project");
    workspace.execute("sheet", {
      op: "saveRow", sheetId: sheet.id,
      values: {
        [title.id]: " 样例子项目 ", [project.id]: original.id, [owner.id]: "成员乙",
        [status.id]: "进行中", [progress.id]: " 60.5 ", [deadline.id]: "2030-02-20",
      },
    });
    workspace.execute("inline", { id: original.id, revision: original.revision, name: "更名后项目" });
    assert.equal(workspace.projects.plans()[0].id, original.id);
  } finally {
    workspace.db.close();
  }
  const reopened = openWorkspace(path);
  t.after(() => reopened.db.close());
  const [linkedProject] = reopened.projects.plans();
  const all = reopened.state().sheets;
  assert.deepEqual(all.map(({ name }) => name), sheetPresets.map(({ name }) => name));
  const sheet = all[2];
  const [title, project, owner, status, progress, deadline] = sheet.fields;
  assert.equal(linkedProject.name, "更名后项目");
  assert.deepEqual(sheet.rows[0].values, {
    [title.id]: "样例子项目", [project.id]: linkedProject.id, [owner.id]: "成员乙",
    [status.id]: "进行中", [progress.id]: "60.5", [deadline.id]: "2030-02-20",
  });
  assert.equal(reopened.state().entries.length, 1);
  assert.equal(reopened.state().portfolio.notices.length, 0);
});

test("表与行各自校验版本，字段局部更新和跨表记录隔离", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "flow-sheet-conflict-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "workspace.sqlite");
  const first = openWorkspace(path);
  const other = openWorkspace(path);
  t.after(() => { first.db.close(); other.db.close(); });
  const execute = first.execute;
  execute("sheet", { op: "create", name: "示例需求", fields });
  execute("sheet", { op: "create", name: "示例缺陷", fields });
  const [sheet, separate] = first.state().sheets.slice(3);
  const currentSheet = () => first.state().sheets.find(({ id }) => id === sheet.id)!;
  const [title] = sheet.fields;
  const column = { name: "备注", type: "text" };
  execute("sheet", { op: "addField", sheetId: sheet.id, revision: sheet.revision, field: column });
  assert.throws(() => other.execute("sheet", {
    op: "addField", sheetId: sheet.id, revision: sheet.revision, field: { ...column, name: "说明" },
  }), Conflict);
  execute("sheet", { op: "saveRow", sheetId: sheet.id, values: { [title.id]: "首条记录" } });
  const row = other.state().sheets.find(({ id }) => id === sheet.id)!.rows[0];
  const revision = row.revision;
  const note = currentSheet().fields[1];
  const update = { op: "saveRow", sheetId: sheet.id, rowId: row.id, revision };
  execute("sheet", { ...update, values: { [note.id]: "首轮更新" } });
  assert.throws(() => other.execute("sheet", { ...update, values: { [note.id]: "覆盖更新" } }), Conflict);
  assert.throws(() => other.execute("sheet", { ...update, sheetId: separate.id, values: {} }), Conflict);
  assert.throws(() => execute("sheet", { ...update, op: "deleteRow" }), Conflict);
  const current = currentSheet().rows[0];
  assert.equal(current.revision, revision + 1);
  assert.deepEqual(current.values, { [title.id]: "首条记录", [note.id]: "首轮更新" });
  execute("sheet", { ...update, revision: current.revision, values: { [note.id]: "" } });
  const cleared = currentSheet().rows[0];
  assert.deepEqual(cleared.values, { [title.id]: "首条记录" });
  execute("sheet", { ...update, op: "deleteRow", revision: cleared.revision });
  assert.deepEqual(other.state().sheets.slice(3).map(({ rows }) => rows.length), [0, 0]);
});

test("自定义表验证名称、首列、单选选项、进度、日期和稳定项目 ID", (t) => {
  const workspace = openWorkspace(":memory:");
  t.after(() => workspace.db.close());
  const exec = (data: unknown) => workspace.execute("sheet", data);
  assert.throws(() => exec({ op: "create", name: " 项目总表 ", fields }), /内置表/);
  assert.throws(() => exec({ op: "create", name: "类型错误", fields: [{ name: "标题", type: "date" }] }), /首列/);
  assert.throws(() => exec({ op: "create", name: "重名字段", fields: [...fields, { ...fields[0] }] }), /重复/);
  assert.throws(() => exec({
    op: "create", name: "重名选项",
    fields: [...fields, { name: "选项", type: "select", options: ["甲", " 甲 "] }],
  }), /唯一/);
  assert.throws(() => exec({ op: "create", ...sheetPresets[2] }), Conflict);
  const sheet = workspace.state().sheets[2];
  const [title, project, , status, progress, deadline] = sheet.fields;
  const newRow = (values: Record<string, unknown>) => exec({ op: "saveRow", sheetId: sheet.id, values });
  assert.throws(() => newRow({ [title.id]: " " }), /标题不能为空/);
  const badValueCases: [string, unknown, RegExp][] = [
    [project.id, "不存在的项目", /关联项目/],
    [status.id, "错误状态", /状态/],
    [progress.id, "100.01", /0–100/],
    [progress.id, "Infinity", /数字/],
    [progress.id, 35, /文本/],
    [deadline.id, "2030-02-29", /日期/],
    ["unknown", "值", /未知字段/],
  ];
  for (const [field, value, error] of badValueCases) {
    assert.throws(() => newRow({ [title.id]: "示例记录", [field]: value }), error);
  }
  assert.throws(() => exec({
    op: "addField", sheetId: sheet.id, revision: sheet.revision,
    field: { name: "不允许必填", type: "text", required: true },
  }), /留空/);
  assert.equal(workspace.state().sheets[2].rows.length, 0);
  newRow({ [title.id]: "最小进度", [progress.id]: "0" });
  newRow({ [title.id]: "最大进度", [progress.id]: "100" });
  assert.equal(workspace.state().sheets[2].rows.length, 2);
});

test("HTTP 自定义表读取对整个工作区可见，读者没有写权限", { timeout: 15000 }, async (t) => {
  const reader = "synthetic-reader-token";
  const editor = "synthetic-editor-token";
  const child = spawn(process.execPath, ["src/server.ts"], {
    env: {
      ...process.env, PORT: "0", LAN_HOST: "", FLOW_DB: ":memory:", FLOW_WEB: "0",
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
  const line = (await log[Symbol.asyncIterator]().next()).value;
  assert.ok(line, diagnostics || "服务未启动");
  const endpoint = new URL(line.split(" ")[1]);
  const req = (token: string, action: string, body?: object) => fetch(
    new URL("/api/" + action, endpoint),
    {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const create = { op: "create", name: "示例共享表", fields };
  assert.equal((await req(reader, "sheet", create)).status, 403);
  assert.equal((await req(editor, "sheet", create)).status, 200);
  assert.equal((await req(editor, "sheet", create)).status, 409);
  const { sheets: visible } = await (await req(reader, "state")).json();
  const sheet = visible[3];
  const values = { [sheet.fields[0].id]: "示例记录" };
  assert.equal((await req(reader, "sheet", { op: "saveRow", sheetId: sheet.id, values })).status, 403);
  assert.equal((await req(editor, "sheet", { op: "saveRow", sheetId: sheet.id, values })).status, 200);
  const { sheets: updated } = await (await req(reader, "state")).json();
  const [row] = updated[3].rows;
  assert.deepEqual(row.values, values);
  assert.equal((await req(reader, "sheet", {
    op: "deleteRow", sheetId: sheet.id, rowId: row.id, revision: row.revision,
  })).status, 403);
  assert.equal((await req(reader, "sheet", {
    op: "addField", sheetId: sheet.id, revision: sheet.revision, field: { name: "日期", type: "date" },
  })).status, 403);
});
