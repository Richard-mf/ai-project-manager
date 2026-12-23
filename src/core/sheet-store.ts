import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { Conflict, Invalid } from "./projects.ts";
import {
  isSheetProgressField, sheetFieldTypes, sheetPresets, type Sheet, type SheetField, type SheetFieldDraft,
} from "./sheets.ts";

const maxFields = 40;
const name = z.string().trim().min(1).max(80);
const id = z.string().min(1).max(120);
const revision = z.number().int().nonnegative();
const fieldSchema = z.strictObject({
  name,
  type: z.enum(sheetFieldTypes),
  options: z.array(name).max(50).optional(),
  required: z.boolean().optional(),
});
const schema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("create"), name, fields: z.array(fieldSchema).min(1).max(maxFields) }),
  z.strictObject({ op: z.literal("addField"), sheetId: id, revision, field: fieldSchema }),
  z.strictObject({
    op: z.literal("saveRow"), sheetId: id, values: z.unknown(), rowId: id.optional(),
    revision: revision.optional(),
  }),
  z.strictObject({ op: z.literal("deleteRow"), sheetId: id, rowId: id, revision }),
]);

function newField(draft: SheetFieldDraft, title: boolean): SheetField {
  if (title && draft.type !== "text")
    throw new Invalid("首列须为必填文本，用作记录标题");
  if (!title && draft.required)
    throw new Invalid("记录标题以外的字段需允许留空");
  const field: SheetField = { id: randomUUID(), name: draft.name, type: draft.type };
  if (title) field.required = true;
  if (draft.type === "select") {
    if (!draft.options?.length || new Set(draft.options).size !== draft.options.length)
      throw new Invalid("请添加单选字段的选项，每个选项需唯一");
    field.options = draft.options;
  } else if (draft.options?.length) {
    throw new Invalid("只有单选字段可以设置选项");
  }
  return field;
}

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

export function setupSheets(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS custom_sheets (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL UNIQUE,
      revision INTEGER NOT NULL,
      fields TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS custom_sheet_rows (
      sheet_id TEXT NOT NULL REFERENCES custom_sheets(id),
      id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      values_json TEXT NOT NULL,
      PRIMARY KEY(sheet_id,id)
    );
  `);
  const allSheets = db.prepare("SELECT * FROM custom_sheets ORDER BY rowid");
  const allRows = db.prepare("SELECT * FROM custom_sheet_rows ORDER BY rowid");
  const getSheet = db.prepare("SELECT * FROM custom_sheets WHERE id=?");
  const hasName = db.prepare("SELECT 1 FROM custom_sheets WHERE name=?");
  const createSheet = db.prepare(
    "INSERT INTO custom_sheets(id,name,revision,fields) VALUES(?,?,1,?)",
  );
  const updateSheet = db.prepare(
    "UPDATE custom_sheets SET fields=?,revision=revision+1 WHERE id=? AND revision=?",
  );
  const getRow = db.prepare("SELECT * FROM custom_sheet_rows WHERE sheet_id=? AND id=?");
  const createRow = db.prepare(
    "INSERT INTO custom_sheet_rows(sheet_id,id,revision,values_json) VALUES(?,?,1,?)",
  );
  const updateRow = db.prepare(
    "UPDATE custom_sheet_rows SET values_json=?,revision=revision+1 WHERE sheet_id=? AND id=? AND revision=?",
  );
  const deleteRow = db.prepare("DELETE FROM custom_sheet_rows WHERE sheet_id=? AND id=? AND revision=?");
  const getProject = db.prepare(
    "SELECT 1 FROM project_ids JOIN plans USING(name) WHERE project_ids.id=?",
  );

  function insertSheet(sheetName: string, drafts: SheetFieldDraft[]) {
    const fields = drafts.map((field, index) => newField(field, index === 0));
    if (new Set(fields.map((field) => field.name)).size !== fields.length)
      throw new Invalid("字段名称不能重复");
    createSheet.run(randomUUID(), sheetName, JSON.stringify(fields));
  }
  for (const preset of sheetPresets)
    if (!hasName.get(preset.name)) insertSheet(preset.name, preset.fields);

  function list(): Sheet[] {
    const bySheet = new Map(allSheets.all().map((row) => {
      const sheet: Sheet = {
        id: String(row.id), name: String(row.name), revision: Number(row.revision),
        fields: JSON.parse(String(row.fields)), rows: [],
      };
      return [sheet.id, sheet] as const;
    }));
    for (const row of allRows.all()) {
      bySheet.get(String(row.sheet_id))?.rows.push({
        id: String(row.id), revision: Number(row.revision),
        values: JSON.parse(String(row.values_json)),
      });
    }
    return [...bySheet.values()];
  }

  function cellValue(field: SheetField, value: unknown) {
    if (typeof value !== "string" || value.length > 4000)
      throw new Invalid(field.name + "须为 4000 字以内的文本");
    const normalized = value.trim();
    if (!normalized) return "";
    switch (field.type) {
      case "text":
        return field.required ? normalized : value;
      case "number":
        if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(normalized) ||
          !Number.isFinite(Number(normalized)))
          throw new Invalid(field.name + "须为有效数字");
        if (isSheetProgressField(field) && (Number(normalized) < 0 || Number(normalized) > 100))
          throw new Invalid("进度须在 0–100 之间");
        return normalized;
      case "date":
        if (!validDate(normalized)) throw new Invalid(field.name + "须为有效日期");
        return normalized;
      case "select":
        if (!field.options?.includes(normalized)) throw new Invalid("请选择有效的" + field.name);
        return normalized;
      case "project":
        if (!getProject.get(normalized)) throw new Invalid("请选择有效的关联项目");
        return normalized;
    }
  }

  function valuesFor(fields: SheetField[], input: unknown, existing?: string) {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Invalid("请提供按字段标识填写的记录");
    const byField = new Map(fields.map((field) => [field.id, field]));
    const values: Record<string, string> = existing ? JSON.parse(existing) : {};
    for (const [key, value] of Object.entries(input)) {
      const field = byField.get(key);
      if (!field) throw new Invalid("记录包含未知字段，请重新加载表格");
      const normalized = cellValue(field, value);
      if (normalized === "") delete values[key];
      else values[key] = normalized;
    }
    if (!values[fields[0].id]) throw new Invalid("记录标题不能为空");
    return JSON.stringify(values);
  }

  function execute(input: unknown) {
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new Invalid("请检查表格操作、名称及字段配置");
    const command = parsed.data;
    if (command.op === "create") {
      if (command.name === "项目总表") throw new Invalid("项目总表为内置表，请使用其他名称");
      if (hasName.get(command.name)) throw new Conflict("表格名称已存在");
      insertSheet(command.name, command.fields);
      return "表格已创建";
    }

    const sheet = getSheet.get(command.sheetId);
    if (!sheet) throw new Invalid("表格不存在");
    if (command.op === "deleteRow") {
      if (!deleteRow.run(command.sheetId, command.rowId, command.revision).changes)
        throw new Conflict("记录已更新或删除，请重新加载");
      return "记录已删除";
    }
    const fields: SheetField[] = JSON.parse(String(sheet.fields));
    if (command.op === "addField") {
      if (command.revision !== sheet.revision) throw new Conflict("表格已更新，请重新加载");
      if (fields.length >= maxFields) throw new Invalid("每张表最多 " + maxFields + " 个字段");
      if (fields.some((field) => field.name === command.field.name))
        throw new Invalid("字段名称不能重复");
      const serialized = JSON.stringify([...fields, newField(command.field, false)]);
      if (!updateSheet.run(serialized, command.sheetId, command.revision).changes)
        throw new Conflict("表格已更新，请重新加载");
      return "字段已添加";
    }
    if (command.rowId === undefined) {
      if (command.revision !== undefined && command.revision !== 0)
        throw new Invalid("新记录不需要已有版本号");
      createRow.run(command.sheetId, randomUUID(), valuesFor(fields, command.values));
      return "记录已创建";
    }
    if (command.revision === undefined) throw new Invalid("请提供记录的当前版本号");
    const row = getRow.get(command.sheetId, command.rowId);
    if (!row || row.revision !== command.revision)
      throw new Conflict("记录已更新或删除，请重新加载");
    const serialized = valuesFor(fields, command.values, String(row.values_json));
    if (!updateRow.run(serialized, command.sheetId, command.rowId, command.revision).changes)
      throw new Conflict("记录已更新或删除，请重新加载");
    return "记录已保存";
  }
  return { list, execute };
}
