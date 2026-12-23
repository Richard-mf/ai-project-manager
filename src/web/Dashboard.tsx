import React, { useState, type FormEvent } from "react";
import { Activity, ArrowLeft, ArrowUpRight, BookOpen, CalendarDays, Link2, Sparkles, X } from "lucide-react";
import { assess, phase, day, today, participants, type Plan, type Notice } from "../core/portfolio.ts";
import { beijing, type Entry, type ScheduleTask } from "../core/model.ts";
import type { Sheet } from "../core/sheets.ts";
import "./dashboard.css";

export function emptyPlan(confirmed: boolean): Plan {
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
function PlanForm({ plan, save, saving }: { plan: Plan; save: (p: Plan) => void; saving: boolean }) {
  const [confirm, setConfirm] = useState(!!plan.confirmed);
  const creating = plan.revision === 0;
  const confirming = confirm && !plan.confirmed;
  const requiresFields = creating || confirming;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fields = Object.fromEntries(new FormData(e.currentTarget));
        save({
          ...plan,
          ...fields,
          confirmed: Number(confirm),
          progress: fields.progress ? Number(fields.progress) : plan.confirmed && !creating ? null : 0,
          interval: Number(fields.interval ?? plan.interval),
          lead: Number(fields.lead ?? plan.lead),
        });
      }}
    >
      {plan.revision ? (
        <h3>{plan.confirmed ? "更新进度与计划" : "跟进与立项"}</h3>
      ) : (
        <h2>{confirm ? "新建项目" : "收集待规划事项"}</h2>
      )}
      <div className="pair">
        <label>
          类型
          <select name="kind" defaultValue={plan.kind || ""} required={requiresFields}>
            {!plan.kind && <option value="">未填类型</option>}
            {["项目", "需求", "缺陷"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          优先级
          <select name="priority" defaultValue={plan.priority || ""} required={requiresFields}>
            {(!requiresFields || !plan.priority) && <option value="">未填优先级</option>}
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
          required={requiresFields}
        />
      </label>
      <div className="pair">
        <label>
          负责人
          <input name="owner" defaultValue={plan.owner} required={confirm && requiresFields} />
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
                  plan.start || (requiresFields ? today() : "")
                }
                required={requiresFields}
              />
            </label>
            <label>
              目标完成日
              <input
                type="date"
                name="end"
                defaultValue={
                  plan.end || (requiresFields ? today(Date.now() + 90 * day) : "")
                }
                required={requiresFields}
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
              required={requiresFields}
              defaultValue={plan.progress ?? ""}
            />
          </label>
          <small>
            系统会生成启动、进展和结项通知，关联负责人及参与人。
          </small>
        </>
      )}
      <label>
        跟进记录与下一步
        <textarea name="note" defaultValue={plan.note} maxLength={1000} />
      </label>
      <button className="primary" disabled={saving}>
        {confirm ? (plan.confirmed ? "保存调整" : "确认立项") : "保存待规划事项"}
      </button>
    </form>
  );
}


type DetailProps = {
  plan: Plan;
  creating: boolean;
  plans: Plan[];
  entries: Entry[];
  riskSignals: Entry[];
  notices: Notice[];
  tasks: ScheduleTask[];
  sheets?: Sheet[];
  openSheet?: (sheetId: string, projectId: string) => void;
  writable: boolean;
  notice: string;
  close: () => void;
  reload: () => Promise<boolean | void>;
  save: (action: "plan" | "reschedule", input: Partial<Plan>) => Promise<boolean | undefined>;
  openWiki: (name: string) => void;
  openEntries: (name: string) => void;
  openChat?: (name: string) => void;
};

export function scheduleSpan(tasks: ScheduleTask[]) {
  const dated = tasks.filter((t) => t.start && t.deadline && t.deadline >= t.start);
  return {
    start: dated.map((t) => t.start!).sort()[0],
    end: dated.map((t) => t.deadline!).sort().at(-1),
  };
}

function ScheduleForm({
  plan,
  tasks,
  saving,
  save,
}: {
  plan: Plan;
  tasks: ScheduleTask[];
  saving: boolean;
  save: (p: Partial<Plan>) => void;
}) {
  const [start, setStart] = useState(plan.start);
  const [end, setEnd] = useState(plan.end);
  const reference = scheduleSpan(tasks);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save({ id: plan.id, name: plan.name, revision: plan.revision, start, end });
  }
  return (
    <form onSubmit={submit}>
      <h3>项目排期</h3>
      {reference.start && reference.end && (
        <div className="schedule-reference">
          <small>子任务跨度　{reference.start} 至 {reference.end}</small>
          <button
            className="soft"
            type="button"
            disabled={saving}
            onClick={() => {
              setStart(reference.start!);
              setEnd(reference.end!);
            }}
          >
            采用子任务日期
          </button>
        </div>
      )}
      <div className="pair">
        <label>
          启动日期
          <input type="date" name="start" required value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          目标完成日
          <input type="date" name="end" required min={start || undefined} value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
      </div>
      {reference.start && reference.end && start && end &&
        (reference.start < start || reference.end > end) && (
          <small>部分子任务超出项目周期，请核对。</small>
        )}
      <small>
        只修改项目日期，子任务日期保持不变。
        {!plan.snapshotStatus && "后续项目通知按调整后的周期生成。"}
      </small>
      <button className="primary" disabled={saving}>保存排期</button>
    </form>
  );
}

function Evidence({ entry }: { entry: Entry }) {
  return (
    <>
      <p>{entry.summary}</p>
      <small>{entry.author} · {beijing(entry.created)} 北京时间</small>
    </>
  );
}

function LinkedSheetRecords({ sheets, projectId, open }: {
  sheets: Sheet[];
  projectId: string;
  open: (sheetId: string, projectId: string) => void;
}) {
  const linked = sheets.flatMap((sheet) => {
    const projectFields = sheet.fields.filter((field) => field.type === "project");
    const title = sheet.fields[0];
    if (!title || !projectFields.length) return [];
    const status = sheet.fields.find((field) => field.name === "状态" && (field.type === "select" || field.type === "text"));
    const rows = sheet.rows.filter((row) => projectFields.some((field) => row.values[field.id] === projectId));
    return rows.length ? [{ sheet, title, status, rows }] : [];
  });
  return (
    <div className="detail-evidence project-linked-records">
      <h3><Link2 size={17} aria-hidden="true" /> 关联记录</h3>
      {linked.map(({ sheet, title, status, rows }) => (
        <div key={sheet.id} className="project-linked-sheet">
          <div className="project-linked-sheet-heading">
            <h4>{sheet.name} <small>{rows.length} 条</small></h4>
            <button type="button" aria-label={`在${sheet.name}中查看`} onClick={() => open(sheet.id, projectId)}>
              查看表格 <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>
          <ul>
            {rows.map((row) => (
              <li key={row.id}>
                <span>{row.values[title.id] || "未命名记录"}</span>
                {status && row.values[status.id] && <small>{row.values[status.id]}</small>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {!linked.length && <small>暂无关联的数据表记录</small>}
    </div>
  );
}

export function ProjectDetail({
  plan, creating, plans, entries, riskSignals, notices, tasks, writable,
  notice, close, reload, save, openWiki, openEntries, openChat, sheets, openSheet,
}: DetailProps) {
  const [editor, setEditor] = useState<{ kind: "plan" | "reschedule"; draft: Plan } | null>(
    creating ? { kind: "plan", draft: plan } : null,
  );
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failure, setFailure] = useState("");
  const { health, advice, related, recent } = assess(plan, entries, plans);

  async function submit(input: Partial<Plan>) {
    if (!editor || saving || !writable) return;
    setSaving(true);
    try {
      if (!(await save(editor.kind, input))) setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  // Keep server validation errors visible after the shared notification times out.
  React.useEffect(() => {
    if (notice && failed) setFailure(notice);
  }, [notice, failed]);

  function edit(kind: "plan" | "reschedule") {
    setFailed(false);
    setFailure("");
    setEditor({ kind, draft: plan });
  }
  return (
    <dialog
      className="planDialog project-detail"
      aria-label={creating ? "新建记录" : plan.name + "详情"}
      ref={(node) => {
        if (node && !node.open) node.showModal();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) close();
      }}
    >
      <button className="close" aria-label="关闭" disabled={saving} onClick={close}>
        <X size={19} />
      </button>
      {!creating && (
        <>
          <h2>{plan.name}</h2>
          <small className="detail-meta">
            {phase(plan)} · {plan.priority ? plan.priority + "优先级" : "未填优先级"} · {plan.kind || "未填类型"}
          </small>
        </>
      )}
      {editor ? (
        <>
          {!creating && (
            <button
              className="detail-back"
              disabled={saving}
              onClick={() => setEditor(null)}
            >
              <ArrowLeft size={16} /> 返回项目详情
            </button>
          )}
          {editor.kind === "plan" ? (
            <PlanForm plan={editor.draft} save={submit} saving={saving} />
          ) : (
            <ScheduleForm plan={editor.draft} tasks={tasks} save={submit} saving={saving} />
          )}
          {failed && (
            <div className="detail-error">
              <p role="alert">{failure || "保存失败，请检查后重试。"}</p>
              {!creating && (
                <button
                  className="soft"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    try {
                      if (await reload() === false) {
                        setFailure("项目刷新失败，已保留当前表单，请重试。");
                      } else {
                        setEditor(null);
                        setFailed(false);
                      }
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  重新加载并查看当前项目
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <p>{plan.goal || "未填写项目目标"}</p>
          <dl className="detail-facts">
            <div><dt>负责人</dt><dd>{plan.owner || "待认领"}</dd></div>
            <div><dt>项目成员</dt><dd>{participants(plan).join("、") || "待确定"}</dd></div>
            <div><dt>启动日期</dt><dd>{plan.start || "未填写"}</dd></div>
            <div><dt>目标完成日</dt><dd>{plan.end || "未填写"}</dd></div>
            <div>
              <dt>确认进度</dt>
              <dd>{plan.progress == null ? "未填报" : plan.progress + "%"}</dd>
            </div>
            {health !== plan.snapshotStatus && <div><dt>巡检状态</dt><dd>{health}</dd></div>}
            {plan.snapshotStatus && <div><dt>快照来源状态</dt><dd>{plan.snapshotStatus}</dd></div>}
          </dl>
          {plan.note && <p>{plan.note}</p>}
          {advice && <p className="advice">{advice}</p>}
          <div className="detail-actions">
            {writable && !plan.snapshotStatus && (
              <button className="soft" onClick={() => edit("plan")}>
                {plan.confirmed ? "更新进度与计划" : "跟进与立项"}
              </button>
            )}
            {writable && !!plan.confirmed && (
              <button className="soft" onClick={() => edit("reschedule")}>
                <CalendarDays size={17} /> 调整排期
              </button>
            )}
            <button className="soft" onClick={() => openWiki(plan.name)}>
              <BookOpen size={17} /> 项目知识库
            </button>
            <button className="soft" onClick={() => openEntries(plan.name)}>
              <Activity size={17} /> {writable ? "查看与导入动态" : "查看动态"}
            </button>
            {openChat && (
              <button className="soft" onClick={() => openChat(plan.name)}>
                <Sparkles size={17} /> 向 AI 询问此项目
              </button>
            )}
          </div>
          {plan.id && sheets && openSheet && <LinkedSheetRecords sheets={sheets} projectId={plan.id} open={openSheet} />}
          {riskSignals.length > 0 && (
            <div className="detail-evidence">
              <h3>近七天风险依据</h3>
              {riskSignals.map((entry) => (
                <details key={entry.id} open>
                  <summary>{entry.source} · {entry.title}</summary>
                  <Evidence entry={entry} />
                </details>
              ))}
            </div>
          )}
          <div className="detail-evidence">
            <h3>项目动态 · 近七天 {recent.length} 条</h3>
            {related.slice(0, 8).map((entry) => (
              <details key={entry.id}>
                <summary>{entry.source} · {entry.title}</summary>
                <Evidence entry={entry} />
              </details>
            ))}
            {!related.length && <small>尚未关联动态</small>}
          </div>
          <div className="detail-evidence">
            <h3>项目通知记录</h3>
            {notices.slice(0, 12).map((n, i) => (
              <details key={i}>
                <summary>{n.subject} · {n.person} · {n.status === "仅站内" ? "已记录" : n.status}</summary>
                <p>{n.body}</p>
              </details>
            ))}
            {!notices.length && <small>暂无通知</small>}
          </div>
        </>
      )}
    </dialog>
  );
}
