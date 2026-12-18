import type { DatabaseSync } from "node:sqlite";
import type { WikiPage } from "../core/model.ts";
import { Invalid } from "../core/projects.ts";

export function setupKnowledge(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS wiki (
    project TEXT REFERENCES plans(name), title TEXT, body TEXT NOT NULL,
    sourceId INTEGER REFERENCES entries(id), revision INTEGER NOT NULL,
    updated INTEGER NOT NULL, PRIMARY KEY(project,title)
  )`);
  function list(project?: string) {
    return db
      .prepare(
        "SELECT * FROM wiki WHERE (? IS NULL OR project=?) ORDER BY updated DESC,rowid DESC",
      )
      .all(project ?? null, project ?? null) as WikiPage[];
  }
  function save(input: WikiPage) {
    const { project, sourceId, revision } = input;
    const title = typeof input.title === "string" ? input.title.trim() : "";
    const body = typeof input.body === "string" ? input.body.trim() : "";
    if (
      !title ||
      title.length > 120 ||
      /[\[\]\r\n]/.test(title) ||
      !body ||
      body.length > 20000
    )
      throw new Invalid(
        "请填写有效标题和正文，标题最多 120 字，正文最多 20000 字",
      );
    if (
      typeof project !== "string" ||
      !db.prepare("SELECT 1 FROM plans WHERE name=?").get(project)
    )
      throw new Invalid("请选择已有项目");
    if (
      sourceId != null &&
      (!Number.isSafeInteger(sourceId) ||
        !db
          .prepare(
            "SELECT 1 FROM entries WHERE id=? AND project=? AND source!='项目通知'",
          )
          .get(sourceId, project))
    )
      throw new Invalid("请关联同一项目的动态");
    const params = [body, sourceId ?? null, Date.now(), project, title];
    if (!Number.isSafeInteger(revision) || revision < 0)
      throw new Invalid("请提供有效版本号");
    const result =
      revision === 0
        ? db
            .prepare(
              "INSERT OR IGNORE INTO wiki(body,sourceId,updated,project,title,revision) VALUES(?,?,?,?,?,1)",
            )
            .run(...params)
        : db
            .prepare(
              "UPDATE wiki SET body=?,sourceId=?,updated=?,revision=revision+1 WHERE project=? AND title=? AND revision=?",
            )
            .run(...params, revision);
    if (!result.changes)
      throw new Invalid("知识页已存在或版本已更新，请重新打开");
  }
  return { list, save };
}
