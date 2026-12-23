import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity, Bug, ChartGantt, CircleAlert, Clock, FolderTree, List,
  ListChecks, Plus, Sparkles, Table2, X,
} from "lucide-react";
import { emptyPlan, ProjectDetail } from "./Dashboard";
import { Gantt } from "./Gantt";
import {
  gridRowHeights, ProjectTable, ProjectViewControls, ProjectViewPicker, useProjectView,
  type GridRowHeight,
} from "./ProjectTable";
import { assess, phase, type Plan } from "../core/portfolio.ts";
import { beijing, type State } from "../core/model.ts";
import { workbenchRiskSignals } from "../core/workbench.ts";
import { sheetPresets, type Sheet } from "../core/sheets.ts";
import { SheetDesigner } from "./SheetDesigner";
import { SheetGrid } from "./SheetGrid";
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

type GridAppearance = { rowHeight: GridRowHeight; labelColors: boolean };
const appearanceKey = "flowhub.workbench.appearance";
const emptySheets: Sheet[] = [];
const presetIcons = [ListChecks, Bug, FolderTree];
function loadAppearance(): GridAppearance {
  const defaults: GridAppearance = { rowHeight: "standard", labelColors: true };
  try {
    const stored = JSON.parse(localStorage.getItem(appearanceKey) ?? "null");
    if (stored && gridRowHeights.includes(stored.rowHeight) && typeof stored.labelColors === "boolean")
      return { rowHeight: stored.rowHeight, labelColors: stored.labelColors };
  } catch {
    // The table uses the defaults when browser storage is unavailable.
  }
  return defaults;
}

export function Workbench({
  data, writable, notice, act, load, openWiki, openEntries, openChat,
}: Props) {
  const view = useProjectView({ data, post: act, reload: load });
  const [mode, setMode] = useState<"table" | "gantt">("table");
  const [appearance, setAppearance] = useState(loadAppearance);
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null);
  const [visitedSheets, setVisitedSheets] = useState<string[]>([]);
  const [openingSheet, setOpeningSheet] = useState("");
  const [sheetDialog, setSheetDialog] = useState<{ op: "create" } | { op: "addField"; sheetId: string } | null>(null);
  const [linkedFilters, setLinkedFilters] = useState<Record<string, { projectId: string; request: number }>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Plan | null>(null);
  const scope = view.selected + JSON.stringify(view.config);
  const [changed, setChanged] = useState<{ key: string; name: string; scope: string } | null>(null);
  const [removed, setRemoved] = useState<{ name: string; scope: string } | null>(null);
  const tableScroll = useRef(0);
  const switchFocus = useRef(false);
  const tableButton = useRef<HTMLButtonElement>(null);
  const sheetTabs = useRef<HTMLDivElement>(null);
  const portfolio = data.portfolio;
  const plans = portfolio?.plans ?? [];
  const sheets = data.sheets ?? emptySheets;
  const activeSheet = sheets.find((sheet) => sheet.id === activeSheetId);
  const editingSheet = sheetDialog?.op === "addField" ? sheets.find((sheet) => sheet.id === sheetDialog.sheetId) : undefined;
  const active = draft ?? plans.find((p) => (p.id ?? p.name) === selectedId);

  useEffect(() => {
    try {
      localStorage.setItem(appearanceKey, JSON.stringify(appearance));
    } catch {
      // Current display settings remain available for this session.
    }
  }, [appearance]);
  useLayoutEffect(() => {
    if (mode === "table" && switchFocus.current) {
      window.scrollTo(0, tableScroll.current);
      switchFocus.current = false;
    }
  }, [mode]);
  useLayoutEffect(() => {
    const tabs = sheetTabs.current;
    if (!tabs) return;
    function revealActive() {
      if (!tabs || tabs.clientWidth === 0) return;
      const selected = tabs.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      if (!selected) return;
      const viewport = tabs.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.left < viewport.left + 2) tabs.scrollLeft -= viewport.left + 2 - tab.left;
      else if (tab.right > viewport.right - 2) tabs.scrollLeft += tab.right - viewport.right + 2;
    }
    revealActive();
    const observer = new ResizeObserver(revealActive);
    observer.observe(tabs);
    return () => observer.disconnect();
  }, [activeSheet?.id]);
  useEffect(() => {
    setRemoved(null);
  }, [scope]);
  useEffect(() => {
    if (!openingSheet) return;
    const created = sheets.find((sheet) => sheet.name === openingSheet);
    if (created) {
      showSheet(created.id);
      setOpeningSheet("");
    }
  }, [openingSheet, sheets]);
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
  function showSheet(sheetId: string) {
    setVisitedSheets((previous) => previous.includes(sheetId) ? previous : [...previous, sheetId]);
    setActiveSheetId(sheetId);
  }
  function openLinkedSheet(sheetId: string, projectId: string) {
    close();
    showSheet(sheetId);
    setLinkedFilters((previous) => ({
      ...previous,
      [sheetId]: { projectId, request: (previous[sheetId]?.request ?? 0) + 1 },
    }));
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
      <div className="workbench-heading">
        <h1>数据工作台</h1>
        <div className="workbench-counts" aria-label="当前视图统计">
          {activeSheet ? (
            <>
              <span>全表记录 <b>{activeSheet.rows.length}</b></span>
              <span>字段 <b>{activeSheet.fields.length}</b></span>
            </>
          ) : (
            <>
              <span>项目 <b>{view.rows.length}</b></span>
              <span>需关注 <b>{view.attentionCount}</b></span>
              <span>有风险动态 <b>{view.riskCount}</b></span>
            </>
          )}
        </div>
      </div>

      <div className="workbench-sheets">
        <div className="workbench-sheet-tabs" role="group" aria-label="数据表" ref={sheetTabs}>
          <button type="button" aria-pressed={!activeSheet} onClick={() => setActiveSheetId(null)}>
            <Table2 size={15} aria-hidden="true" /> 项目总表
          </button>
          {sheets.map((sheet) => {
            const index = sheetPresets.findIndex((preset) => preset.name === sheet.name);
            const Icon = presetIcons[index] ?? Table2;
            return (
              <button type="button" key={sheet.id} aria-pressed={activeSheet?.id === sheet.id}
                title={sheet.name} onClick={() => showSheet(sheet.id)}>
                <Icon size={15} aria-hidden="true" /> <span>{sheet.name}</span>
              </button>
            );
          })}
        </div>
        {writable && (
          <button type="button" className="workbench-sheet-add" onClick={() => setSheetDialog({ op: "create" })}>
            <Plus size={16} aria-hidden="true" /> 新建表格
          </button>
        )}
      </div>

      <div className="workbench-panel" hidden={!!activeSheet}
        data-row-height={appearance.rowHeight} data-label-colors={appearance.labelColors}>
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
          <ProjectViewPicker view={view} />
        </div>
        <ProjectViewControls
          view={view}
          table={mode === "table"}
          rowHeight={appearance.rowHeight}
          labelColors={appearance.labelColors}
          setRowHeight={(rowHeight) => setAppearance((current) => ({ ...current, rowHeight }))}
          setLabelColors={(labelColors) => setAppearance((current) => ({ ...current, labelColors }))}
          addProject={writable ? () => setDraft(emptyPlan(true)) : undefined}
          collect={writable ? () => setDraft(emptyPlan(false)) : undefined}
        />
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

      {sheets.filter((sheet) => visitedSheets.includes(sheet.id)).map((sheet) => (
        <div className="workbench-sheet-panel" key={sheet.id} hidden={activeSheet?.id !== sheet.id} aria-label={sheet.name}>
          <SheetGrid sheet={sheet} plans={plans} writable={writable} act={act} load={load} openProject={openProject}
            initialProjectId={linkedFilters[sheet.id]?.projectId}
            projectFilterRequest={linkedFilters[sheet.id]?.request}
            addField={() => { if (writable) setSheetDialog({ op: "addField", sheetId: sheet.id }); }} />
        </div>
      ))}

      {portfolio && !activeSheet && (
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
          sheets={sheets}
          openSheet={openLinkedSheet}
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
      {writable && sheetDialog && (sheetDialog.op === "create" || editingSheet) && (
        <SheetDesigner
          sheet={editingSheet}
          notice={notice}
          reload={load}
          close={() => setSheetDialog(null)}
          submit={async (input) => {
            const success = await act("sheet", input);
            if (success) {
              setSheetDialog(null);
              if (input.op === "create") setOpeningSheet(input.name);
            }
            return success;
          }}
        />
      )}
    </div>
  );
}
