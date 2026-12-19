import { phase, assess } from "../src/core/portfolio.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openWorkspace } from "../src/core/workspace.ts";
import { setupAssistant } from "../src/modules/ai.ts";

const entry = {
  project: "项目甲",
  source: "Git",
  title: "提交说明",
  author: "成员甲",
  summary: "补充验证",
};
const page = {
  project: entry.project,
  title: "验收范围",
  body: "验证空数据",
  sourceId: 1,
  revision: 0,
};

test("批量导入失败回滚，重试去重并生成待规划项目", (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  assert.throws(
    () => space.execute("import", [entry, { ...entry, source: "未知" }]),
    /来源/,
  );
  assert.equal(space.state().entries.length, 0);
  space.execute("import", [entry, entry]);
  assert.equal(space.state().entries.length, 1);
  assert.equal(space.projects.plans()[0].confirmed, 0);
});
test("知识页按项目隔离，校验来源并拒绝过期版本", (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  assert.throws(() => space.execute("wiki", page), /已有项目/);
  space.execute("import", [entry, { ...entry, project: "项目乙" }]);
  space.execute("wiki", page);
  assert.throws(
    () => space.execute("wiki", { ...page, project: "项目乙" }),
    /同一项目/,
  );
  space.execute("wiki", { ...page, project: "项目乙", sourceId: 2 });
  space.execute("wiki", { ...page, revision: 1, body: "确认验收" });
  assert.throws(() => space.execute("wiki", { ...page, revision: 1 }), /版本/);
  assert.throws(() => space.execute("wiki", page), /已存在/);
  assert.equal(space.knowledge.list("项目甲")[0].body, "确认验收");
  assert.equal(space.knowledge.list("项目甲")[0].revision, 2);
  assert.equal(space.knowledge.list("项目乙")[0].body, page.body);
});
test("会话只读取所选项目资料，跟进问题带上会话历史", async (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  space.execute("import", [
    entry,
    { ...entry, project: "项目乙", summary: "其他项目摘要" },
  ]);
  space.execute("wiki", page);
  space.execute("wiki", {
    ...page,
    project: "项目乙",
    body: "其他项目知识",
    sourceId: 2,
  });
  const assistant = setupAssistant(space, async (_, input) =>
    JSON.stringify(input),
  );
  const history = [{ question: "上次提问", answer: "上次回答" }];
  const reply = await assistant.ask({
    project: entry.project,
    question: "验收条件",
    history,
  });
  assert.match(reply, /验证空数据/);
  assert.match(reply, /补充验证/);
  assert.doesNotMatch(reply, /其他项目/);
  assert.deepEqual(JSON.parse(reply).history, history);
  await assert.rejects(
    assistant.ask({ project: "不存在", question: "验收条件" }),
    /项目不存在/,
  );
});

test("无排期快照保留原始状态与空进度，不误发通知", (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  space.execute("import", [entry]);
  const plan = {
    ...space.projects.plans()[0],
    confirmed: 1,
    owner: "成员甲",
    snapshotStatus: "未启动",
    progress: null,
  };
  space.db
    .prepare("UPDATE plans SET data=? WHERE name=?")
    .run(JSON.stringify(plan), plan.name);
  space.tick();
  assert.equal(space.projects.state().notices.length, 0);
  assert.equal(phase(plan), "已规划");
  const finished = { ...plan, snapshotStatus: "已完成", progress: 80 };
  assert.equal(phase(finished), "已完成");
  assert.match(assess(finished, [], [finished]).advice, /80%/);
});

test("全局会话按实时数据统计，简单计数只发送汇总，单项目不会读出其他任务", async (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  space.execute("import", [entry, { ...entry, project: "项目乙" }]);
  space.db
    .exec(`CREATE TABLE tasks(row_no INTEGER PRIMARY KEY, project, title, owner, status, start, deadline, completed, result);
 INSERT INTO tasks(project,title,owner,status) VALUES ('项目甲','验证导出','成员甲','已完成'),('项目乙','检查附件','成员乙','进行中')`);
  const bot = setupAssistant(space, async (_, input) => JSON.stringify(input));
  const query = async (question: string, project = "") =>
    JSON.parse(await bot.ask({ question, project })).data;
  const first = await query("目前有多少个项目？各阶段分别有多少？");
  assert.deepEqual(Object.keys(first), ["summary"]);
  assert.equal(first.summary.projects, 2);
  assert.deepEqual(first.summary.taskStatuses, { 已完成: 1, 进行中: 1 });
  space.db.exec("UPDATE tasks SET status='挂起' WHERE project='项目甲'");
  const single = await query("还有哪些任务？", "项目甲");
  assert.equal(single.summary.tasks, 1);
  assert.equal(single.tasks[0].status, "挂起");
  assert.doesNotMatch(JSON.stringify(single), /成员乙|项目乙|检查附件/);
  const global = await query("各项目任务由谁负责？");
  assert.equal(global.tasks.length, 2);
  assert.match(JSON.stringify(global.tasks), /成员乙/);
  assert.equal(
    space.db.prepare("select count(*) n from notifications").get()?.n,
    0,
  );
});
test("可检索较早的知识页并追踪后续更新", async (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  space.execute("import", [entry]);
  space.execute("wiki", {
    ...page,
    body: "首段".repeat(500) + "\n蓝色标记应保留",
  });
  for (let i = 0; i < 7; i++)
    space.execute("wiki", { ...page, title: "其他说明" + i });
  const bot = setupAssistant(space, async (_, input) => JSON.stringify(input));
  const reply = await bot.ask({
    question: "蓝色标记如何处理？",
    project: entry.project,
  });
  assert.match(reply, /蓝色标记应保留/);
  assert.equal(JSON.parse(reply).data.summary.tasks, null);
  space.execute("wiki", { ...page, revision: 1, body: "蓝色标记已取消" });
  assert.match(
    await bot.ask({ question: "蓝色标记如何处理？" }),
    /蓝色标记已取消/,
  );
});

test("计数与问候无需发送项目明细，任务列表不附带知识正文", async (t) => {
  const space = openWorkspace(":memory:");
  t.after(() => space.db.close());
  space.execute("import", [entry]);
  space.execute("wiki", page);
  const bot = setupAssistant(space, async (_, input) => JSON.stringify(input));
  for (const question of [
    "你好",
    "请问现在有几个项目？",
    "请统计一下各阶段的项目数量。",
    "有哪些任务？",
  ]) {
    const reply = await bot.ask({ question, project: entry.project });
    assert.doesNotMatch(reply, /验证空数据|补充验证/);
    if (!question.includes("任务")) assert.doesNotMatch(reply, /"plans"/);
  }
});
