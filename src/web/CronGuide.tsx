import React, { useState, useEffect, useRef } from "react";
import { CalendarClock, Send } from "lucide-react";
import { beijing, workflowSources, type RuleDraft } from "../core/model.ts";

type Props = {
  project: string;
  projects: string[];
  initialQuestion: string;
  act: (action: string, body: unknown) => Promise<boolean | undefined>;
};
async function request(action: string, body: unknown) {
  const res = await fetch("/api/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.message || "请求失败，请重试");
  return result;
}
export function CronGuide({ project, projects, initialQuestion, act }: Props) {
  const [draft, setDraft] = useState<RuleDraft>({
    project,
    name: "",
    source: "",
    people: "",
    cron: "",
  });
  const [question, ask] = useState(initialQuestion);
  const [answer, reply] = useState("");
  const [pending, wait] = useState(false);
  const [times, preview] = useState<number[]>([]);
  const [error, report] = useState("");
  const [created, finish] = useState(false);
  function change(key: keyof RuleDraft, value: string) {
    setDraft({ ...draft, [key]: value });
    preview([]);
    report("");
  }
  async function perform(work: () => Promise<void>) {
    if (pending) return;
    wait(true);
    report("");
    try {
      await work();
    } catch (err) {
      report(err instanceof Error ? err.message : "请求失败，请重试");
    } finally {
      wait(false);
    }
  }
  async function guide() {
    if (!question.trim()) return;
    preview([]);
    await perform(async () => {
      const result = await request("cron-draft", { draft, question });
      const suggestion: RuleDraft = result.draft;
      setDraft(suggestion);
      reply(result.answer);
      ask("");
    });
  }
  const started = useRef(false);
  useEffect(() => {
    if (initialQuestion && !started.current) {
      started.current = true;
      void guide();
    }
  }, []);
  if (created)
    return (
      <div className="guide-done">
        <b>已启用「{draft.name}」</b>
        <p>可在工作流列表查看下次执行时间，或暂停任务。</p>
        <button
          className="soft"
          onClick={() => {
            finish(false);
            preview([]);
            reply("");
            setDraft({ project, name: "", source: "", people: "", cron: "" });
          }}
        >
          再配置一个
        </button>
      </div>
    );
  return (
    <div className="guide">
      <p>
        告诉 AI 时间、内容和关联成员。点击「让 AI
        配置」会将要求和草稿发给模型，也可以直接填表。确认前不会创建任务。
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          guide();
        }}
      >
        <textarea
          aria-label="定时任务要求"
          placeholder="例如，每周一上午 9 点为成员甲记录项目进度"
          value={question}
          maxLength={1500}
          disabled={pending}
          onChange={(e) => {
            ask(e.target.value);
            preview([]);
          }}
          required
        />
        <button className="soft" disabled={pending || !question.trim()}>
          <Send size={16} />
          {pending ? "处理中…" : answer ? "让 AI 调整" : "让 AI 配置"}
        </button>
      </form>
      {answer && (
        <p className="advice" role="status">
          {answer}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          perform(async () => {
            if (!times.length) {
              preview(
                (await request("cron-preview", { cron: draft.cron })).times,
              );
              return;
            }
            if (await act("create", { ...draft, confirmed: true }))
              finish(true);
          });
        }}
      >
        <fieldset disabled={pending}>
          <label>
            工作流名称
            <input
              value={draft.name}
              onChange={(e) => change("name", e.target.value)}
              required
              maxLength={120}
            />
          </label>
          <label>
            项目范围
            <select
              value={draft.project}
              onChange={(e) => change("project", e.target.value)}
            >
              <option value="">全部项目</option>
              {draft.project && !projects.includes(draft.project) && (
                <option value={draft.project}>
                  请核对项目 · {draft.project}
                </option>
              )}
              {projects.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <div className="pair">
            <label>
              记录内容
              <select
                value={draft.source}
                onChange={(e) => change("source", e.target.value)}
                required
              >
                <option value="">请选择</option>
                {workflowSources.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              关联成员
              <input
                placeholder="姓名用逗号分隔"
                value={draft.people}
                onChange={(e) => change("people", e.target.value)}
                required
                maxLength={500}
              />
            </label>
          </div>
          <label>
            cron 表达式（北京时间）
            <input
              placeholder="0 9 * * 1-5"
              value={draft.cron}
              onChange={(e) => change("cron", e.target.value)}
              required
              maxLength={100}
            />
          </label>
          <small>
            分　时　日　月　星期　·　0 9 * * 1-5 表示周一至周五 09:00
          </small>
          {times.length > 0 && (
            <div className="advice">
              <b>接下来 3 次执行</b>
              {times.map((t) => (
                <small key={t}>{beijing(t)}</small>
              ))}
              <p>
                {draft.project || "全部项目"} · {draft.source} · 关联成员 {draft.people}
              </p>
              <small>
                {draft.source === "项目进度"
                  ? "每次按项目生成进度摘要。"
                  : "首次包含匹配的历史动态。每条动态与同一成员只记录一次。"}
                执行结果可在动态中查看。
              </small>
            </div>
          )}
          {draft.project && !projects.includes(draft.project) && (
            <small role="alert">未找到该项目，请重新选择项目范围。</small>
          )}
          <button
            className="primary"
            disabled={
              !!question.trim() ||
              (!!draft.project && !projects.includes(draft.project))
            }
          >
            <CalendarClock size={18} />
            {times.length ? "确认并启用" : "预览执行时间"}
          </button>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
