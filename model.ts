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
export type State = {
  entries: Entry[];
  rules: Rule[];
  receipts: Receipt[];
  portfolio?: import("./portfolio.ts").Portfolio;
};
export function frequency(minutes: number) {
  return minutes ? "每 " + minutes + " 分钟执行" : "即时触发";
}
