import type { openWorkspace } from "../core/workspace.ts";
import { Invalid } from "../core/projects.ts";
import { assess, phase } from "../core/portfolio.ts";

type Task = {
  project: string;
  title: string;
  owner: string;
  status: string;
  start: string | null;
  deadline: string | null;
  completed: string | null;
  result: string;
};

function distribution(labels: string[]) {
  const counts = new Map<string, number>();
  for (const label of labels) {
    const key = label || "未填";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

// 中文按相邻两字匹配，保留英文缩写和编号。按问题选取知识页中的相关段落。
function relevance(query: string) {
  const words = new Set<string>();
  for (const token of query
    .toLowerCase()
    .match(/[a-z0-9]+|[\p{Script=Han}]+/gu) ?? []) {
    if (/^[a-z0-9]/.test(token)) words.add(token);
    else
      for (let i = 1; i < token.length; i++)
        words.add(token.slice(i - 1, i + 1));
  }
  return (text: string) => {
    const lower = text.toLowerCase();
    let score = 0;
    for (const word of words) if (lower.includes(word)) score += word.length;
    return score;
  };
}

export function chatContext(
  { db, projects, knowledge }: ReturnType<typeof openWorkspace>,
  project: string,
  question: string,
  previousQuestion = "",
) {
  const plans = projects.plans().filter((p) => !project || p.name === project);
  if (project && !plans.length) throw new Invalid("项目不存在");
  const names = new Set(plans.map((p) => p.name));
  const items = projects.entries().filter((e) => names.has(e.project));
  const pages = knowledge.list(project || undefined);
  // 导入的工作区可带有子任务表，普通工作区无需建表。
  const hasTasks = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'")
    .get();
  const tasks = hasTasks
    ? (db
        .prepare(
          `SELECT project,title,owner,status,start,deadline,completed,result FROM tasks
    WHERE (?='' OR project=?) ORDER BY row_no`,
        )
        .all(project, project) as Task[])
    : [];
  const summary = {
    scope: project || "全部项目",
    projects: plans.length,
    phases: distribution(plans.map((p) => phase(p))),
    statuses: distribution(plans.map((p) => p.phaseOverride ?? p.snapshotStatus ?? phase(p))),
    missingProgress: plans.filter((p) => p.progress === null).length,
    tasks: hasTasks ? tasks.length : null,
    taskStatuses: hasTasks ? distribution(tasks.map((t) => t.status)) : null,
    knowledgePages: pages.length,
    updates: items.length,
  };
  // 简单计数不需要发送项目正文、成员或知识页。
  const remaining = question.replace(
    /请问|请帮我|告诉我|帮我|请|一下|目前|现在|当前|这个|该|所有|里|中有|到底|几|几个|哪些阶段|一共|共有|总共|全部|工作区|有|多少|各|分别|按|阶段|状态|统计|分布|总数|数量|个|条|篇|的|进行中|已完成|已规划|未启动|待规划|未填报|未填|挂起|待工程化|进度|项目|子任务|任务|知识页|动态|[？?，、。\s]/gu,
    "",
  );
  if (
    (!previousQuestion || project || /全部|总共|一共/.test(question)) &&
    !remaining &&
    /多少|几|统计|数量|总数|分布/.test(question)
  )
    return { summary };
  if (/^(你好|您好|在吗|谢谢|hello|hi)[!！?？。\s]*$/i.test(question))
    return {};
  const mentions = plans.filter((p) => question.includes(p.name));
  const focus = mentions.length ? new Set(mentions.map((p) => p.name)) : names;
  const score = relevance(question);
  const follow = relevance(previousQuestion);
  const rank = (text: string) => score(text) * 3 + follow(text);
  const byRank = <T>(
    rows: T[],
    text: (row: T) => string,
    limit: number,
    requireHit = false,
  ) =>
    rows
      .map((row) => ({ row, weight: rank(text(row)) }))
      .filter((x) => !requireHit || x.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, limit)
      .map((x) => x.row);
  const detail =
    /原因|计划|情况|进展|风险|目标|依据|建议|分析|动态|知识|报告|结果|为什么|验收|背景|总结|成员|参与|说明|进度如何|进度怎么样/.test(
      question,
    );
  const planRows = byRank(
    plans.filter((p) => focus.has(p.name)),
    (p) => p.name + " " + p.owner + " " + p.goal,
    50,
  ).map((p) => {
    const { health, advice } = assess(p, items, plans);
    const related = tasks.filter((t) => t.project === p.name);
    return {
      name: p.name,
      phase: phase(p),
      status: p.phaseOverride ?? p.snapshotStatus ?? health,
      ...(detail && p.snapshotStatus ? { snapshotStatus: p.snapshotStatus } : {}),
      progress: p.progress,
      owner: p.owner,
      start: p.start,
      end: p.end,
      priority: p.priority,
      ...(hasTasks
        ? {
            tasks: related.length,
            taskStatuses: distribution(related.map((t) => t.status)),
          }
        : {}),
      ...(detail && (project || rank(p.name + " " + p.goal) > 0 || advice)
        ? { goal: p.goal, note: p.note, members: p.members, advice }
        : {}),
    };
  });
  const scopedTasks = tasks.filter((t) => focus.has(t.project));
  const taskRows = /任务|负责|到期|延期|截止|挂起|谁|参与|分工/.test(question)
    ? byRank(
        scopedTasks,
        (t) => [t.title, t.owner, t.status, t.project].join(" "),
        100,
      )
    : byRank(scopedTasks, (t) => t.title, 6, true);
  const needsText =
    detail || !/任务|负责人|多少|数量|阶段|进度|状态|日期|排期/.test(question);
  const excerpts = (needsText ? pages : [])
    .filter((p) => focus.has(p.project))
    .flatMap((p) =>
      (p.body.match(/[\s\S]{1,600}/g) ?? []).map((body) => ({
        project: p.project,
        title: p.title,
        body,
      })),
    );
  return {
    summary,
    plans: planRows,
    tasks: taskRows.map((t) => ({
      ...t,
      result: detail ? t.result?.slice(0, 300) : undefined,
    })),
    evidence: byRank(
      needsText ? items.filter((e) => focus.has(e.project)) : [],
      (e) => e.title + " " + e.summary,
      4,
      !project || !detail,
    ).map((e) => ({
      project: e.project,
      source: e.source,
      title: e.title,
      summary: e.summary.slice(0, 400),
    })),
    wiki: byRank(
      excerpts,
      (e) => e.title + " " + e.body,
      5,
      !project || !detail,
    ),
  };
}
