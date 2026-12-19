import React, { useState } from "react";
import {
  Plus,
  BookOpen,
  Folder,
  Search,
  Clock,
  Sparkles,
  ChevronRight,
  X,
  Calendar,
  Activity,
  Inbox,
} from "lucide-react";
import {
  assess,
  phase,
  phases,
  day,
  today,
  participants,
  type Plan,
  type Portfolio,
} from "../core/portfolio.ts";
import type { Entry } from "../core/model.ts";
import "./dashboard.css";

function period(p: Plan) {
  return p.start && p.end ? p.start + " 至 " + p.end : "未填写周期";
}

function emptyPlan(confirmed: boolean): Plan {
  return {
    name: "",
    goal: "",
    owner: "",
    members: "",
    priority: "中",
    start: today(),
    end: today(Date.now() + 90 * day),
    confirmed: Number(confirmed),
    kind: confirmed ? "项目" : "需求",
    note: "",
    lead: 3,
    interval: 7,
    progress: 0,
    revision: 0,
    updated: 0,
  };
}
type Props = {
  portfolio: Portfolio;
  entries: Entry[];
  act: (action: string, body: unknown) => Promise<boolean | undefined>;
  openEntries: (name: string) => void;
  notice: string;
  writable: boolean;
  openWiki: (name: string) => void;
  openChat?: (name: string) => void;
};
function PlanForm({ plan, save }: { plan: Plan; save: (p: Plan) => void }) {
  const [confirm, setConfirm] = useState(!!plan.confirmed);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fields = Object.fromEntries(new FormData(e.currentTarget));
        save({
          ...plan,
          ...fields,
          confirmed: Number(confirm),
          progress: Number(fields.progress || 0),
          interval: Number(fields.interval ?? plan.interval),
          lead: Number(fields.lead ?? plan.lead),
        });
      }}
    >
      <h2>
        {plan.revision ? plan.name : confirm ? "新建项目" : "收集待规划事项"}
      </h2>
      <div className="pair">
        <label>
          类型
          <select name="kind" defaultValue={plan.kind}>
            {["项目", "需求", "缺陷"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          优先级
          <select name="priority" defaultValue={plan.priority || ""} required>
            {!plan.priority && <option value="">请选择</option>}
            {["高", "中", "低"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      {!plan.revision && (
        <label>
          名称
          <input name="name" required maxLength={120} />
        </label>
      )}
      <label>
        目标或问题描述
        <textarea
          name="goal"
          defaultValue={plan.goal}
          maxLength={1500}
          required
        />
      </label>
      <div className="pair">
        <label>
          负责人
          <input name="owner" defaultValue={plan.owner} required={confirm} />
        </label>
        <label>
          参与人
          <input
            name="members"
            defaultValue={plan.members}
            placeholder="多个姓名用逗号分隔"
          />
        </label>
      </div>
      {!plan.confirmed && (
        <label className="consent">
          <input
            type="checkbox"
            checked={confirm}
            onChange={(e) => setConfirm(e.target.checked)}
          />{" "}
          已达成共识，确认立项
        </label>
      )}
      {confirm && (
        <>
          <div className="pair">
            <label>
              启动日期
              <input
                type="date"
                name="start"
                defaultValue={
                  plan.snapshotStatus ? plan.start : plan.start || today()
                }
                required
              />
            </label>
            <label>
              目标完成日
              <input
                type="date"
                name="end"
                defaultValue={
                  plan.snapshotStatus
                    ? plan.end
                    : plan.end || today(Date.now() + 90 * day)
                }
                required
              />
            </label>
          </div>
          <div className="pair">
            <label>
              提前提醒
              <select name="lead" defaultValue={plan.lead}>
                {[0, 1, 3, 7].map((n) => (
                  <option key={n} value={n}>
                    {n ? "提前 " + n + " 天" : "仅启动日"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              进展同步
              <select name="interval" defaultValue={plan.interval}>
                {[0, 1, 7, 14].map((n) => (
                  <option key={n} value={n}>
                    {n ? "每 " + n + " 天" : "关闭周期同步"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            确认进度（100% 结项）
            <input
              type="number"
              min="0"
              max="100"
              name="progress"
              required
              defaultValue={plan.progress ?? ""}
            />
          </label>
          <small>
            启动、进展和结项通知将投递给负责人及参与人。已配置邮箱的成员同时接收邮件。
          </small>
        </>
      )}
      <label>
        跟进记录与下一步
        <textarea name="note" defaultValue={plan.note} maxLength={1000} />
      </label>
      <button className="primary">
        {confirm ? (plan.confirmed ? "保存调整" : "确认立项") : "保存到收集箱"}
      </button>
    </form>
  );
}

export function Dashboard({
  portfolio,
  entries,
  act,
  openEntries,
  writable,
  openWiki,
  openChat,
  notice,
}: Props) {
  const { plans, notices, analysis, reviewed, ai } = portfolio;
  const [tab, setTab] = useState("进行中");
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<Plan | null>(null);
  const [edit, setEdit] = useState(false);
  function show(p: Plan, editing = false) {
    setFocus(p);
    setEdit(editing);
  }
  const list = plans.filter(
    (p) =>
      phase(p) === tab &&
      [p.name, p.owner, p.goal, p.kind]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const assessed = plans.map((p) => ({ p, ...assess(p, entries, plans) }));
  const suggestions = assessed.filter((a) => a.advice);
  const detail = assessed.find((a) => a.p.name === focus?.name);
  const upcoming = plans
    .filter((p) => p.confirmed && p.start && p.end && phase(p) !== "已完成")
    .map((p) => ({ p, date: phase(p) === "已规划" ? p.start : p.end }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="dashboard">
      <div className="heading">
        <h1>项目总览</h1>
        {writable && (
          <button
            className="primary"
            onClick={() => show(emptyPlan(tab !== "待规划"), true)}
          >
            <Plus />
            {tab === "待规划" ? "收集事项" : "新建项目"}
          </button>
        )}
      </div>
      <section>
        <div className="top">
          <div className="phases">
            {phases.map((s) => (
              <button
                key={s}
                className={s === tab ? "chosen" : ""}
                onClick={() => {
                  setTab(s);
                  setQuery("");
                }}
              >
                {s} {plans.filter((p) => phase(p) === s).length}
              </button>
            ))}
          </div>
          <label className="search">
            <Search size={18} />
            <input
              placeholder="搜索项目名称、目标或负责人"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        {tab === "待规划" && (
          <p>收集箱 · 需求和缺陷由负责人跟进，达成共识后再安排启动日期。</p>
        )}
        <div className="projectRow labels">
          {[
            "项目",
            "负责人",
            "优先级",
            tab === "待规划" ? "来源类型" : "项目周期",
            tab === "待规划" ? "跟进记录" : "进度",
            "状态",
          ].map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        {list.map((p, i) => {
          const { health } = assess(p, entries, plans);
          return (
            <button className="projectRow" key={p.name} onClick={() => show(p)}>
              <div className="identity">
                <span className={"icon s" + (i % 4)}>
                  {p.confirmed ? <Folder /> : <Inbox />}
                </span>
                <div className="grow">
                  <b>{p.name}</b>
                  <small>{p.goal}</small>
                </div>
              </div>
              <span>{p.owner || "待认领"}</span>
              <span className="priority">{p.priority || "—"}</span>
              <span>{p.confirmed ? period(p) : p.kind}</span>
              {p.confirmed ? (
                <div className="meter">
                  {p.progress === null ? (
                    "未填报"
                  ) : (
                    <>
                      {p.progress}%<progress value={p.progress} max={100} />
                    </>
                  )}
                </div>
              ) : (
                <span>{p.note || "待跟进"}</span>
              )}
              <span
                className={
                  ["正常", "已完成"].includes(health) ? "badge done" : "badge"
                }
              >
                {health}
              </span>
              <ChevronRight size={18} />
            </button>
          );
        })}
        {!list.length && (
          <p>
            暂无{tab}项目{query ? "符合搜索条件" : ""}
          </p>
        )}
      </section>
      <div className="bottom">
        <section>
          <h2>
            <Sparkles />
            规划建议
          </h2>
          <div className="ai">
            <small>
              规则巡检 · {ai === "未启用 Pi" ? "自动复盘关闭" : ai}
              {reviewed ? " · " + new Date(reviewed).toLocaleString() : ""}
            </small>
            {writable && ai !== "未启用 Pi" && (
              <button
                className="soft"
                disabled={ai === "分析中"}
                onClick={() => act("review", {})}
              >
                立即复盘
              </button>
            )}
          </div>
          {analysis && <p>{analysis}</p>}
          {suggestions.map(({ p, advice }) => (
            <button className="insight" key={p.name} onClick={() => show(p)}>
              <Activity />
              <div className="grow">
                <b>{p.name}</b>
                <small>{advice}</small>
              </div>
              <ChevronRight />
            </button>
          ))}
          {!suggestions.length && <p>暂无需要调整的项目</p>}
        </section>
        <section>
          <h2>
            <Clock />
            项目提醒
          </h2>
          <p>按启动日和目标完成日排序</p>
          {upcoming.map(({ p, date }) => (
            <button className="insight" key={p.name} onClick={() => show(p)}>
              <Calendar />
              <div className="grow">
                <b>
                  {p.name} · {phase(p) === "已规划" ? "即将启动" : "目标完成"}
                </b>
                <small>
                  {p.owner} · {p.note || p.goal}
                </small>
              </div>
              <time>{date}</time>
            </button>
          ))}
          {!upcoming.length && <p>暂无已排期项目</p>}
        </section>
      </div>
      {focus && (
        <dialog
          className="planDialog"
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          onCancel={() => setFocus(null)}
        >
          <button
            className="close"
            aria-label="关闭"
            onClick={() => setFocus(null)}
          >
            <X />
          </button>
          {edit ? (
            <PlanForm
              plan={focus}
              save={async (p) => {
                if (await act("plan", p)) {
                  setTab(phase({ ...p, snapshotStatus: undefined }));
                  setQuery("");
                  setFocus(null);
                }
              }}
            />
          ) : (
            detail && (
              <>
                <h2>{focus.name}</h2>
                <small>
                  {phase(focus)} ·{" "}
                  {focus.priority ? focus.priority + "优先级" : "未填优先级"} ·{" "}
                  {focus.kind}
                </small>
                <p>{focus.goal}</p>
                <b>负责人　{focus.owner || "待认领"}</b>
                <small>
                  项目成员　{participants(focus).join("、") || "待确定"}
                </small>
                {focus.confirmed && (
                  <p>
                    {period(focus)}　
                    {focus.snapshotStatus ? "原表进度" : "确认进度"}{" "}
                    {focus.progress === null ? "未填报" : focus.progress + "%"}{" "}
                    · {detail.health}
                  </p>
                )}
                {focus.note && <p>{focus.note}</p>}
                {detail.advice && <p className="advice">{detail.advice}</p>}
                <div className="pair">
                  {writable && (
                    <button className="primary" onClick={() => setEdit(true)}>
                      {focus.confirmed ? "更新进度与计划" : "跟进与立项"}
                    </button>
                  )}
                  <button
                    className="soft"
                    onClick={() => openEntries(focus.name)}
                  >
                    {writable ? "查看与导入动态" : "查看动态"}
                  </button>
                </div>
                <button
                  className="soft more"
                  onClick={() => openWiki(focus.name)}
                >
                  <BookOpen size={18} />
                  项目知识库
                </button>
                {openChat && (
                  <button
                    className="soft more"
                    onClick={() => openChat(focus.name)}
                  >
                    <Sparkles size={18} />向 AI 询问此项目
                  </button>
                )}
                <h3>进展依据 · 近七天 {detail.recent.length} 条</h3>
                {detail.related.slice(0, 8).map((e) => (
                  <details key={e.id}>
                    <summary>
                      {e.source} · {e.title}
                    </summary>
                    <p>{e.summary}</p>
                    <small>
                      {e.author} · {new Date(e.created).toLocaleString()}
                    </small>
                  </details>
                ))}
                {!detail.related.length && <small>尚未关联动态</small>}
                <h3>通知与邮件记录</h3>
                {notices
                  .filter((n) => n.project === focus.name)
                  .slice(0, 12)
                  .map((n) => (
                    <details key={n.subject + n.person}>
                      <summary>
                        {n.subject} · {n.person} · {n.status}
                      </summary>
                      <p>{n.body}</p>
                    </details>
                  ))}
                {!notices.some((n) => n.project === focus.name) && (
                  <small>暂无通知</small>
                )}
              </>
            )
          )}
          {notice && <p>{notice}</p>}
        </dialog>
      )}
    </div>
  );
}
