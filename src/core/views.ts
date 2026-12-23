import type { DatabaseSync } from "node:sqlite";
import type { SavedView } from "./model.ts";
import { Invalid } from "./projects.ts";
import { parseView } from "./workbench.ts";

export function setupViews(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS personal_views (
      account TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL,
      PRIMARY KEY(account,name)
    )
  `);
  const select = db.prepare(
    "SELECT name,config FROM personal_views WHERE account=? ORDER BY name",
  );
  const put = db.prepare(`
    INSERT INTO personal_views(account,name,config) VALUES(?,?,?)
      ON CONFLICT(account,name) DO UPDATE SET config=excluded.config
  `);
  const drop = db.prepare("DELETE FROM personal_views WHERE account=? AND name=?");
  function list(account: string): SavedView[] {
    return select.all(account).map(({ name, config }) => {
      try {
        return { name: String(name), config: JSON.parse(String(config)) };
      } catch {
        return { name: String(name), config: null };
      }
    });
  }
  function save(account: string, input: unknown) {
    if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => !["name", "config", "remove"].includes(key)))
      throw new Invalid("请提供视图名称和配置");
    const { name, config, remove } = input as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || name.length > 80)
      throw new Invalid("视图名称需为 1 至 80 字");
    if (remove === true) {
      drop.run(account, name.trim());
      return "视图已删除";
    }
    let parsed: ReturnType<typeof parseView>;
    try {
      parsed = parseView(config);
    } catch (error) {
      throw new Invalid(error instanceof Error ? error.message : "请检查视图配置");
    }
    put.run(account, name.trim(), JSON.stringify(parsed));
    return "视图已保存";
  }
  return { list, save };
}
