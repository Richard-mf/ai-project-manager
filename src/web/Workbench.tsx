import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Activity, ChartGantt, CircleAlert, Clock, List, Plus, Sparkles, X } from "lucide-react";
import { emptyPlan, ProjectDetail } from "./Dashboard";
import { Gantt } from "./Gantt";
import { ProjectTable, ProjectViewControls, useProjectView } from "./ProjectTable";
import { assess, phase, type Plan } from "../core/portfolio.ts";
import { beijing, type State } from "../core/model.ts";
import { workbenchRiskSignals } from "../core/workbench.ts";
import "./workbench.css";

type Props = {
  data: State;
  writable: boolean;
  notice: string;
  act: (action: string, body: unknown) => Promise<boolean | undefined>;
  load: () => Promise<boolean | void>;
  openWiki: (name: string) => void;
  openEntries: (name: string) => void;
  openChat?: (name: string) => void;
};

export function Workbench({
  data, writable, notice, act, load, openWiki, openEntries, openChat,
}: Props) {
  const view = useProjectView({ data, post: act, reload: load });
  const [mode, setMode] = useState<"table" | "gantt">("table");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Plan | null>(null);
  const scope = view.selected + JSON.stringify(view.config);
  const [changed, setChanged] = useState<{ key: string; name: string; scope: string } | null>(null);
  const [removed, setRemoved] = useState<{ name: string; scope: string } | null>(null);
  const tableScroll = useRef(0);
  const switchFocus = useRef(false);
  const tableButton = useRef<HTMLButtonElement>(null);
  const portfolio = data.portfolio;
  const plans = portfolio?.plans ?? [];
  const active = draft ?? plans.find((p) => (p.id ?? p.name) === selectedId);

  useLayoutEffect(() => {
    if (mode === "table" && switchFocus.current) {
      window.scrollTo(0, tableScroll.current);
      switchFocus.current = false;
    }
  }, [mode]);
  useEffect(() => {
    setRemoved(null);
  }, [scope]);
  useEffect(() => {
    if (!changed) return;
    if (scope === changed.scope && !view.rows.some((p) => (p.id ?? p.name) === changed.key)) {
      setRemoved(changed);
      tableButton.current?.focus({ preventScroll: true });
    }
    setChanged(null);
  }, [changed, scope, view.rows]);

  function checkScope(plan: Plan) {
    setChanged({ key: plan.id ?? plan.name, name: plan.name, scope });
  }

  function switchMode(next: typeof mode) {
    if (mode === "table" && next === "gantt") {
      tableScroll.current = window.scrollY;
      switchFocus.current = true;
    }
    setMode(next);
  }

  function close() {
    setSelectedId(null);
    setDraft(null);
  }
  function openProject(plan: Plan) {
    setSelectedId(plan.id ?? plan.name);
    setDraft(null);
  }
  const reminders = view.rows
    .filter((p) => p.confirmed && phase(p) !== "已完成")
    .flatMap((p) => {
      const planning = phase(p) === "已规划";
      const date = planning ? p.start : p.end;
      return date ? [{ plan: p, date, planning }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const suggestions = view.rows
    .map((plan) => ({ plan, advice: assess(plan, data.entries, plans).advice }))
    .filter(({ advice }) => advice);

  return (
    <div className="workbench">
      <div className="heading workbench-heading">
        <h1>数据工作台</h1>
        {writable && (
          <div className="workbench-actions">
            <button className="soft" onClick={() => setDraft(emptyPlan(false))}>
              收集事项
            </button>
            <button className="primary" onClick={() => setDraft(emptyPlan(true))}>
              <Plus size={18} /> 新建项目
            </button>
          </div>
        )}
      </div>

      <div className="workbench-panel">
        <div className="workbench-bar">
          <div className="workbench-modes" role="group" aria-label="工作区显示方式">
            <button
              ref={tableButton}
              aria-pressed={mode === "table"}
              onClick={() => switchMode("table")}
            >
              <List size={17} /> 表格
            </button>
            <button
              aria-pressed={mode === "gantt"}
              onClick={() => switchMode("gantt")}
            >
              <ChartGantt size={17} /> 甘特图
            </button>
          </div>
          <div className="workbench-counts" aria-label="当前视图统计">
            <span>项目 <b>{view.rows.length}</b></span>
            <span>需关注 <b>{view.attentionCount}</b></span>
            <span>有风险动态 <b>{view.riskCount}</b></span>
          </div>
        </div>
        <ProjectViewControls view={view} />
        {removed?.scope === scope && (
          <div className="workbench-message" role="status">
            <CircleAlert size={18} />
            <span>「{removed.name}」已移出当前视图，可从「全部项目」查看。</span>
            <button aria-label="关闭提示" onClick={() => setRemoved(null)}><X size={17} /></button>
          </div>
        )}
        <div className="workbench-content" hidden={mode !== "table"}>
          <ProjectTable view={view} openProject={openProject} onSaved={checkScope} />
        </div>
        <div className="workbench-content" hidden={mode !== "gantt"}>
          <Gantt plans={view.rows} tasks={data.tasks ?? []} openProject={openProject} />
        </div>
      </div>

      {portfolio && (
        <div className="workbench-insights">
          <section>
            <h2><Clock size={19} /> 项目提醒</h2>
            {reminders.length ? (
              <div className="workbench-reminders">
                {reminders.map(({ plan, date, planning }) => (
                  <button key={plan.id ?? plan.name} onClick={() => openProject(plan)}>
                    <span>
                      <strong>{plan.name}</strong>
                      <small>{planning ? "计划启动" : "目标完成"} · {plan.owner || "负责人待定"}</small>
                    </span>
                    <time dateTime={date}>{date}</time>
                  </button>
                ))}
              </div>
            ) : (
              <p>当前视图暂无项目提醒。</p>
            )}
          </section>
          <section>
            <div className="workbench-review">
              <h2><Sparkles size={19} /> 巡检与复盘</h2>
              {writable && portfolio.ai !== "未启用 Pi" && (
                <button className="soft" disabled={portfolio.ai === "分析中"} onClick={() => act("review", {})}>
                  立即复盘
                </button>
              )}
            </div>
            <p>
              {portfolio.ai === "未启用 Pi" ? "自动复盘关闭" : portfolio.ai}
              {portfolio.reviewed ? " · " + beijing(portfolio.reviewed) : ""}
            </p>
            {suggestions.length ? (
              <div className="workbench-reminders">
                {suggestions.map(({ plan, advice }) => (
                  <button key={plan.id ?? plan.name} onClick={() => openProject(plan)}>
                    <span>
                      <strong>{plan.name}</strong>
                      <small>{advice}</small>
                    </span>
                    <Activity size={16} />
                  </button>
                ))}
              </div>
            ) : (
              <p>当前视图暂无巡检建议。</p>
            )}
            {portfolio.analysis && (
              <details>
                <summary>全工作区复盘</summary>
                <p>{portfolio.analysis}</p>
              </details>
            )}
          </section>
        </div>
      )}

      {active && (
        <ProjectDetail
          key={draft ? "draft" : selectedId}
          plan={active}
          creating={!!draft}
          plans={plans}
          entries={data.entries}
          riskSignals={workbenchRiskSignals(data.entries).get(active.name) ?? []}
          notices={(portfolio?.notices ?? []).filter((n) => n.project === active.name)}
          tasks={(data.tasks ?? []).filter((t) => t.project === active.name)}
          writable={writable}
          notice={notice}
          close={close}
          reload={load}
          save={async (action, input) => {
            const key = active.id ?? active.name;
            const tracked = !draft && view.rows.some((p) => (p.id ?? p.name) === key);
            const success = await act(action, input);
            if (success) {
              close();
              if (tracked) checkScope(active);
            }
            return success;
          }}
          openWiki={(name) => { close(); openWiki(name); }}
          openEntries={(name) => { close(); openEntries(name); }}
          openChat={openChat ? (name) => { close(); openChat(name); } : undefined}
        />
      )}
    </div>
  );
}
