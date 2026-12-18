import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { setupProjects } from "./projects.ts";
import { day, today } from "./portfolio.ts";

test("启动前、启动日和周报边界只触发一次", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE entries(id INTEGER PRIMARY KEY,source,project,title,author,summary,created);
CREATE TABLE receipts(entry,person,sent);
CREATE TABLE metadata(key TEXT PRIMARY KEY);
INSERT INTO metadata VALUES('portfolio-demo');`);
  const service = setupProjects(db);
  const date = (offset: number) => today(Date.now() + offset * day);
  service.save({
    name: "测试",
    kind: "项目",
    owner: "成员甲",
    members: "",
    goal: "合成数据",
    priority: "中",
    start: date(7),
    end: date(97),
    confirmed: 1,
    progress: 0,
    interval: 7,
    lead: 3,
    revision: 0,
    updated: 0,
    note: "",
  });
  for (const [offset, total, label] of [
    [0, 0, ""],
    [4, 1, "启动预告"],
    [6, 1, "启动预告"],
    [7, 2, "项目启动"],
    [13, 2, "项目启动"],
    [14, 3, "进展同步"],
  ] as const) {
    service.schedule(date(offset));
    service.schedule(date(offset));
    const { notices } = service.state();
    assert.equal(notices.length, total);
    if (total) assert.ok(String(notices[0].subject).includes(label));
  }
  db.close();
});
