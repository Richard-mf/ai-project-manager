import React, { useState } from "react";
import { Send, Sparkles } from "lucide-react";
import type { Turn, WikiPage } from "../core/model.ts";
import type { Plan } from "../core/portfolio.ts";

export function Chat({
  plans,
  onDraft,
}: {
  plans: Plan[];
  onDraft: (page: WikiPage) => void;
}) {
  const [name, select] = useState("");
  const [history, update] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const project = name || plans[0]?.name;
  return (
    <>
      <div className="heading">
        <h1>AI 会话</h1>
        <select
          disabled={pending}
          aria-label="选择项目"
          value={project ?? ""}
          onChange={(e) => {
            select(e.target.value);
            update([]);
            setQuestion("");
            setError("");
          }}
        >
          {plans.map((p) => (
            <option key={p.name}>{p.name}</option>
          ))}
        </select>
      </div>
      <section className="chat">
        <h2>
          <Sparkles size={22} /> 项目助手
        </h2>
        <p>
          {project
            ? "回答参考当前计划、最近 5 条动态和最近更新的 5 篇知识页。切换项目或离开会话将清空对话。"
            : "请先创建项目或导入动态。"}
        </p>
        {history.map((turn, i) => (
          <div key={i}>
            <b>{turn.question}</b>
            <p>{turn.answer}</p>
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
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (pending || !question.trim()) return;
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
            placeholder="询问项目风险、决策依据或下一步安排"
            maxLength={1500}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            required
            disabled={!project || pending}
          />
          <button
            className="primary"
            disabled={!project || pending || !question.trim()}
          >
            <Send size={18} />
            {pending ? "正在分析…" : "发送"}
          </button>
        </form>
      </section>
    </>
  );
}
