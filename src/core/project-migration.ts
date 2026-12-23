import type { DatabaseSync } from "node:sqlite";

export function projectNameConflicts(db: DatabaseSync) {
  const records = db.prepare(`
    SELECT name,
      CASE WHEN json_valid(data)
        THEN json_extract(data, '$.name') IS NOT name
        ELSE 1 END AS mismatch
    FROM plans ORDER BY name
  `).all();
  const issues = new Set<string>();
  const byTrimmedName = new Map<string, string>();
  for (const row of records) {
    const name = String(row.name);
    const trimmed = name.trim();
    if (row.mismatch || typeof row.name !== "string" || !trimmed) issues.add(name);
    const previous = byTrimmedName.get(trimmed);
    if (previous !== undefined) {
      issues.add(previous);
      issues.add(name);
    }
    byTrimmedName.set(trimmed, name);
  }
  return [...issues];
}

export function auditProjectMigration(db: DatabaseSync) {
  const tables = new Set(db.prepare(
    "SELECT name FROM sqlite_schema WHERE type='table'",
  ).all().map((row) => row.name));
  if (!tables.has("plans")) throw new Error("找不到项目计划表");
  const nameConflicts = projectNameConflicts(db);
  const orphanReferences = ["entries", "wiki", "notifications", "tasks", "rules"]
    .filter((table) => tables.has(table))
    .flatMap((table) => db.prepare(`
      SELECT source.project, count(*) AS records FROM ${table} source
      LEFT JOIN plans ON source.project=plans.name
      WHERE plans.name IS NULL ${table === "rules" ? "AND source.project IS NOT ''" : ""}
      GROUP BY source.project ORDER BY source.project
    `).all().map(({ project, records }) => ({ table, project, records })));
  const invalidWikiSources = tables.has("wiki") && tables.has("entries")
    ? db.prepare(`
      SELECT wiki.project,wiki.title,wiki.sourceId FROM wiki
      LEFT JOIN entries ON entries.id=wiki.sourceId AND entries.project=wiki.project
        AND entries.source!='项目通知'
      WHERE wiki.sourceId IS NOT NULL AND entries.id IS NULL
      ORDER BY wiki.project,wiki.title
    `).all()
    : [];
  return { nameConflicts, orphanReferences, invalidWikiSources };
}
