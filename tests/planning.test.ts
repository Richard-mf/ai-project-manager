import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openWorkspace } from "../src/core/workspace.ts";
import { occurrences } from "../src/modules/schedule.ts";
import { setupAssistant } from "../src/modules/ai.ts";
import { today, phase, day } from "../src/core/portfolio.ts";

const entry = {
  source: "Git",
  project: "项目甲",
  title: "检查完成",
  author: "成员乙",
  summary: "汇总",
};
const rule = {
  name: "工作日提醒",
  project: entry.project,
  people: "成员甲",
  source: "Git",
  cron: "0 9 * * 1-5",
  confirmed: true,
};

test("甘特图排期保留原始字段并拒绝无效日期与过期版本", (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  space.execute("import", [entry]);
  const plan = {
    ...space.projects.plans()[0],
    confirmed: 1,
    snapshotStatus: "未启动",
    progress: null,
  };
  space.db.prepare("UPDATE plans SET data=?").run(JSON.stringify(plan));
  const input = {
    name: plan.name,
    revision: plan.revision,
    start: today(Date.now() + day),
    end: today(Date.now() + day * 5),
  };
  assert.throws(
    () => space.execute("reschedule", { ...input, start: "2030-02-30" }),
    /日期/,
  );
  assert.throws(
    () => space.execute("reschedule", { ...input, end: today() }),
    /日期/,
  );
  space.execute("reschedule", { ...input, owner: "不应写入", progress: 100 });
  const result = space.projects.plans()[0];
  assert.equal(result.start, input.start);
  assert.equal(result.end, input.end);
  assert.equal(result.progress, null);
  assert.equal(result.owner, plan.owner);
  assert.equal(phase(result, input.start), "进行中");
  assert.throws(() => space.execute("reschedule", input), /更新/);
  assert.equal(space.projects.state().notices.length, 0);
});

test("五段 cron 按北京时间计算工作日，排除无效时间与命令", () => {
  const dates = occurrences(
    "0 9 * * 1-5",
    Date.parse("2030-01-04T01:00:00Z"),
    3,
  );
  assert.deepEqual(
    dates.map((a) => new Date(a).toISOString().slice(0, 16)),
    ["2030-01-07T01:00", "2030-01-08T01:00", "2030-01-09T01:00"],
  );
  for (const cron of [
    "0 0 * *",
    "* * * * * echo",
    "61 9 * * *",
    "0 9 31 2 *",
    "* * * * * *",
    "0 26 * * *",
  ])
    assert.throws(() => occurrences(cron), /cron/);
});

test("工作流草稿只传递配置描述，预览不创建，确认后按时投递", async (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  space.execute("import", [entry]);
  const bot = setupAssistant(space, async (_, input) => {
    assert.doesNotMatch(JSON.stringify(input), /检查完成/);
    return JSON.stringify({ answer: "请核对执行时间", draft: rule });
  });
  const result = await bot.guide({ question: "工作日上午九点发送" });
  assert.equal(result.draft.cron, rule.cron);
  assert.equal(space.state().rules.length, 0);
  assert.throws(() => space.execute("create", result.draft), /确认/);
  space.execute("create", rule);
  const { id, next } = space.state().rules[0];
  assert.ok(next > Date.now());
  assert.equal(space.state().receipts.length, 0);
  space.execute("toggle", { id });
  space.db.exec("UPDATE rules SET next=1");
  space.tick();
  assert.equal(space.state().receipts.length, 0);
  space.execute("toggle", { id });
  assert.ok(space.state().rules[0].next > Date.now());
  space.db.exec("UPDATE rules SET next=1");
  space.tick();
  space.tick();
  assert.equal(space.state().receipts.length, 1);
  assert.ok(space.state().rules[0].next > Date.now());
});

test("兼容已有规则，重启补投进度，手动执行不改变下一期", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "workflow-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "test.sqlite");
  const old = new DatabaseSync(path);
  old.exec(
    "CREATE TABLE rules(id INTEGER PRIMARY KEY,name TEXT,project TEXT,source TEXT,people TEXT,minutes INTEGER,enabled INTEGER,next INTEGER); INSERT INTO rules VALUES(1,'旧规则','','Git','成员乙',0,1,0)",
  );
  old.close();
  const initial = openWorkspace(path);
  initial.execute("import", [entry]);
  assert.equal(initial.state().receipts.length, 1);
  initial.execute("create", { ...rule, source: "项目进度" });
  initial.db.exec("UPDATE rules SET next=1 WHERE id=2");
  initial.db.close();
  const space = openWorkspace(path);
  t.after(() => space.db.close());
  space.tick();
  space.tick();
  assert.equal(space.state().receipts.length, 2);
  const next = space.state().rules[0].next;
  space.execute("run", { id: 2 });
  assert.equal(space.state().rules[0].next, next);
  assert.ok(next > Date.now());
});

test("追问时不允许模型把指定项目改成全部项目", async (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  const bot = setupAssistant(space, async () =>
    JSON.stringify({ answer: "全部项目", draft: { ...rule, project: "" } }),
  );
  const result = await bot.guide({ question: "时间改为上午九点", draft: rule });
  assert.equal(result.draft.project, rule.project);
  assert.match(result.answer, /项目范围/);
  assert.equal(space.state().rules.length, 0);
});
