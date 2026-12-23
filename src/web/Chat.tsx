import React, { useState } from "react";
import { CronGuide } from "./CronGuide";
import { Send, Sparkles, CalendarClock } from "lucide-react";
import type { Turn, WikiPage } from "../core/model.ts";
import type { Plan } from "../core/portfolio.ts";

export function Chat({
  plans,
  initialProject,
  act,
  openWorkflows,
  onDraft,
}: {
  plans: Plan[];
  initialProject: string;
  openWorkflows: () => void;
  act: (action: string, body: unknown) => Promise<boolean | undefined>;
  onDraft: (page: WikiPage) => void;
}) {
  const [project, select] = useState(initialProject);
  const [history, update] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [guide, setGuide] = useState<string | null>(null);
  const empty = !plans.length;
  return (
    <>
      <div className="heading">
        <h1>AI 会话</h1>
        <select
          disabled={pending}
          aria-label="选择项目"
          value={project}
          onChange={(e) => {
            select(e.target.value);
            setGuide(null);
            update([]);
            setQuestion("");
            setError("");
          }}
        >
          <option value="">全部项目</option>
          {plans.map((p) => (
            <option key={p.name}>{p.name}</option>
          ))}
        </select>
      </div>
      <div className="chat-grid">
        <section className="chat">
          <div className="tabs">
            <button
              className={guide === null ? "active" : ""}
              disabled={pending}
              onClick={() => setGuide(null)}
            >
              <Sparkles size={16} />
              项目问答
            </button>
            <button
              className={guide !== null ? "active" : ""}
              disabled={pending}
              onClick={() => setGuide("")}
            >
              <CalendarClock size={16} />
              配置定时任务
            </button>
          </div>
          {guide !== null ? (
            <CronGuide
              project={project}
              projects={plans.map((p) => p.name)}
              act={act}
              initialQuestion={guide}
            />
          ) : (
            <>
              <h2>
                <Sparkles size={22} /> 项目助手
              </h2>
              <p>
                {empty
                  ? "请先创建项目或导入动态。"
                  : "每次提问都会读取最新项目数据。问题、最近 4 轮对话和相关资料将发送至配置的模型。"}
              </p>
              {history.map((turn, i) => (
                <div className="turn" key={i}>
                  <b>{turn.question}</b>
                  <p>{turn.answer}</p>
                  {project && (
                    <button
                      className="soft"
                      disabled={pending}
                      onClick={() =>
                        onDraft({
                          project,
                          title: turn.question
                            .replace(/[\[\]\r\n]/g, " ")
                            .trim()
                            .slice(0, 120),
                          body: turn.answer,
                          revision: 0,
                          sourceId: null,
                          updated: 0,
                        })
                      }
                    >
                      整理为知识页
                    </button>
                  )}
                </div>
              ))}
              {error && <p role="alert">{error}</p>}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (pending || !question.trim()) return;
                  if (
                    /\bcron\b|定时任务|定时(推送|发送|分发|提醒|记录|生成)|每(日|天|周|月|个?工作日|星期).*(发给|推送|通知|发送|分发|提醒|汇报|记录|生成)/i.test(
                      question,
                    )
                  ) {
                    setGuide(question);
                    setQuestion("");
                    return;
                  }
                  setPending(true);
                  setError("");
                  try {
                    const res = await fetch("/api/chat", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        project,
                        question,
                        history: history.slice(-4),
                      }),
                    });
                    const result = await res.json();
                    if (!res.ok) {
                      setError(result.message);
                      return;
                    }
                    update([
                      ...history,
                      { question, answer: result.answer.slice(0, 4000) },
                    ]);
                    setQuestion("");
                  } catch {
                    setError("会话失败，请重试");
                  } finally {
                    setPending(false);
                  }
                }}
              >
                <textarea
                  aria-label="问题"
                  placeholder={
                    project
                      ? "这个项目有哪些未完成的任务？"
                      : "目前有多少个项目？各阶段分别有多少？"
                  }
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  maxLength={1500}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  required
                  disabled={empty || pending}
                />
                <button
                  className="primary"
                  disabled={empty || pending || !question.trim()}
                >
                  <Send size={18} />
                  {pending ? "正在分析…" : "发送"}
                </button>
              </form>
            </>
          )}
        </section>
        <section className="chat-workflows">
          <button className="soft" onClick={openWorkflows}>查看工作流</button>
        </section>
      </div>
    </>
  );
}
