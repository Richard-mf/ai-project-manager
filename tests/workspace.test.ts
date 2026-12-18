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
