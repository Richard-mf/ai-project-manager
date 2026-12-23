export const sources = ["Git", "禅道", "汇报邮件", "年度计划"];
export type Entry = {
  id: number;
  source: string;
  project: string;
  title: string;
  author: string;
  summary: string;
  created: number;
};
export type Rule = {
  id: number;
  name: string;
  project: string;
  source: string;
  people: string;
  cron?: string | null;
  minutes: number;
  enabled: number;
  next: number;
};
export type Receipt = {
  entry: number;
  person: string;
  seen: number;
  sent: number;
};
export type ScheduleTask = {
  row_no: number;
  project: string;
  title: string;
  owner: string;
  status: string;
  start: string | null;
  deadline: string | null;
  completed: string | null;
};
export type State = {
  tasks?: ScheduleTask[];
  pages: WikiPage[];
  access?: Access;
  chat?: boolean;
  views?: SavedView[];
  sheets?: import("./sheets.ts").Sheet[];
  entries: Entry[];
  rules: Rule[];
  receipts: Receipt[];
  portfolio?: import("./portfolio.ts").Portfolio;
};
export function frequency(minutes: number) {
  return minutes ? "每 " + minutes + " 分钟执行" : "即时触发";
}

export type WikiPage = {
  project: string;
  title: string;
  body: string;
  sourceId: number | null;
  revision: number;
  updated: number;
};
export type Access = {
  name: string;
  role: "reader" | "editor";
  login: boolean;
  personalViews?: boolean;
};
export type SavedView = { name: string; config: unknown };
export type Turn = { question: string; answer: string };

export const workflowSources = [...sources, "项目进度"];
export type RuleDraft = Pick<Rule, "name" | "project" | "source" | "people"> & {
  cron: string;
};
export function beijing(time: number) {
  return new Date(time + 8 * 3600000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
}
