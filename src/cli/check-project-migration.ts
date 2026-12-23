import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { auditProjectMigration } from "../core/project-migration.ts";

try {
  const { values } = parseArgs({ options: { db: { type: "string" } } });
  const path = values.db || process.env.FLOW_DB;
  if (!path) throw new Error("请用 --db 或 FLOW_DB 指定要检查的 SQLite 文件");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("BEGIN");
    const audit = auditProjectMigration(db);
    console.log(JSON.stringify(audit, null, 2));
    if (Object.values(audit).some((issues) => issues.length)) process.exitCode = 1;
  } finally {
    db.close();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
