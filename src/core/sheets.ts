export const sheetFieldTypes = ["text", "number", "date", "select", "project"] as const;
export type SheetField = {
  id: string;
  name: string;
  type: (typeof sheetFieldTypes)[number];
  options?: string[];
  required?: boolean;
};

export type SheetFieldDraft = Omit<SheetField, "id">;
export type SheetRow = { id: string; revision: number; values: Record<string, string> };
export type Sheet = {
  id: string;
  name: string;
  revision: number;
  fields: SheetField[];
  rows: SheetRow[];
};

export const sheetPresets: { name: string; fields: SheetFieldDraft[] }[] = [
  {
    name: "需求收集",
    fields: [
      { name: "需求标题", type: "text", required: true },
      { name: "关联项目", type: "project" },
      { name: "需求描述", type: "text" },
      { name: "优先级", type: "select", options: ["高", "中", "低"] },
      { name: "状态", type: "select", options: ["待评估", "已采纳", "暂缓", "已交付"] },
    ],
  },
  {
    name: "Bug 收集",
    fields: [
      { name: "Bug 标题", type: "text", required: true },
      { name: "关联项目", type: "project" },
      { name: "现象描述", type: "text" },
      { name: "严重程度", type: "select", options: ["严重", "一般", "轻微"] },
      { name: "状态", type: "select", options: ["待处理", "处理中", "待验证", "已关闭"] },
    ],
  },
  {
    name: "子项目状态跟进",
    fields: [
      { name: "子项目名称", type: "text", required: true },
      { name: "关联项目", type: "project" },
      { name: "负责人", type: "text" },
      { name: "状态", type: "select", options: ["待规划", "已规划", "进行中", "已完成"] },
      { name: "进度", type: "number" },
      { name: "截止日期", type: "date" },
      { name: "跟进备注", type: "text" },
    ],
  },
];

export function isSheetProgressField(field: SheetFieldDraft) {
  return field.type === "number" && field.name === "进度";
}
