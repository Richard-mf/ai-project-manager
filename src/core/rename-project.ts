import type { DatabaseSync } from "node:sqlite";
import { Conflict } from "./projects.ts";

const projectTables = ["entries", "tasks", "wiki", "notifications", "rules", "evidence", "issue_links"];

function identifier(name: string) {
  return '"' + name.replaceAll('"', '""') + '"';
}

function nameReferences(db: DatabaseSync) {
  const declared = db.prepare(`
    SELECT s.name, fk."from" AS column_name
    FROM sqlite_schema s, pragma_foreign_key_list(s.name) fk
    WHERE s.type='table' AND lower(fk."table")='plans'
      AND (lower(fk."to")='name' OR fk."to" IS NULL)
  `).all();
  const links = new Map<string, { table: string; column: string }>();
  function add(table: string, column: string) {
    links.set(JSON.stringify([table, column]), {
      table: identifier(table),
      column: identifier(column),
    });
  }
  add("project_ids", "name");
  for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()) {
    if (projectTables.includes(String(name).toLowerCase())) add(String(name), "project");
  }
  for (const { name, column_name } of declared) add(String(name), String(column_name));
  return [...links.values()];
}

export function renameProject(db: DatabaseSync, oldName: string, newName: string): void {
  if (oldName === newName) return;
  if (!db.isTransaction) throw new Error("项目改名必须在工作区事务内执行");

  const references = nameReferences(db);
  const existingName = db.prepare("SELECT name FROM plans WHERE name<>?").all(oldName)
    .some(({ name }) => String(name).trim() === newName);
  const referencedTarget = references.some(({ table, column }) =>
    db.prepare(`SELECT 1 FROM ${table} WHERE ${column}=? LIMIT 1`).get(newName),
  );
  if (existingName || referencedTarget)
    throw new Conflict("目标名称已存在或关联了历史记录，请使用其他名称");

  // The plan and its name-based references must agree at commit time.
  db.exec("PRAGMA defer_foreign_keys=ON");
  db.prepare("UPDATE plans SET name=? WHERE name=?").run(newName, oldName);
  for (const { table, column } of references) {
    db.prepare(`UPDATE ${table} SET ${column}=? WHERE ${column}=?`).run(newName, oldName);
  }
}
