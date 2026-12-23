import React, { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
} from "lucide-react";
import { today, distance, day, type Plan } from "../core/portfolio.ts";
import type { ScheduleTask } from "../core/model.ts";
import { scheduleSpan } from "./Dashboard";
import "./gantt.css";

type Props = {
  plans: Plan[];
  tasks: ScheduleTask[];
  openProject: (plan: Plan) => void;
};
function iso(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

export function Gantt({ plans, tasks, openProject }: Props) {
  const now = today();
  const [anchor, setAnchor] = useState(now);
  const [monthly, zoom] = useState(false);
  const [expanded, expand] = useState<string[]>([]);
  const [year, month] = anchor.split("-").map(Number);
  const base = monthly ? month - 1 : 0;
  const first = iso(Date.UTC(year, base, 1));
  const after = iso(Date.UTC(year, base + (monthly ? 1 : 12), 1));
  const days = distance(first, after);
  const pos = (date: string) => (100 * distance(first, date)) / days;
  const ticks = Array.from({ length: monthly ? days : 12 }, (_, i) => ({
    start: monthly
      ? iso(Date.parse(first) + i * day)
      : iso(Date.UTC(year, i, 1)),
    label: String(i + 1) + (monthly ? "" : "月"),
  }));
  const move = (delta: number) =>
    setAnchor(iso(Date.UTC(year, base + delta * (monthly ? 1 : 12), 1)));
  const byProject = new Map<string, ScheduleTask[]>();
  for (const task of tasks) {
    if (!byProject.has(task.project)) byProject.set(task.project, []);
    byProject.get(task.project)!.push(task);
  }
  const planning = plans.filter((p) => !p.confirmed).length;
  const rows = plans.filter((p) => p.confirmed).map((p) => {
    const children = byProject.get(p.name) ?? [];
    return { p, children, range: scheduleSpan(children) };
  });
  const scheduled = rows.filter(({ p }) => p.start && p.end).length;
  const grid = ticks.map((t) => (
    <i key={t.start} style={{ left: pos(t.start) + "%" }} />
  ));
  function track(
    start?: string | null,
    end?: string | null,
    kind = "",
    progress?: number | null,
  ) {
    const left = start ? Math.max(0, pos(start)) : 0,
      right = end ? Math.min(100, pos(end) + 100 / days) : 0;
    return (
      <div className="g-track">
        {grid}
        {start && end && end >= start ? (
          right > left ? (
            <span
              className={"g-bar " + kind}
              title={start + " 至 " + end}
              style={{ left: left + "%", width: right - left + "%" }}
            >
              {progress != null && <span style={{ width: progress + "%" }} />}
            </span>
          ) : (
            <small>{end < first ? "← 在此前" : "在此后 →"}</small>
          )
        ) : (
          <small>
            {start && end
              ? "请核对起止日期"
              : start || end
                ? "日期不完整"
                : "未排期"}
          </small>
        )}
        {first <= now && now < after && <em style={{ left: pos(now) + "%" }} />}
      </div>
    );
  }
  return (
    <div className="gantt">
      <section>
        <div className="g-tools">
          <button aria-label="上一期" onClick={() => move(-1)}>
            <ChevronLeft />
          </button>
          <b>
            {year} 年{monthly ? " " + month + " 月" : ""}
          </b>
          <button aria-label="下一期" onClick={() => move(1)}>
            <ChevronRight />
          </button>
          <button className="soft" onClick={() => setAnchor(now)}>
            今天
          </button>
          <div className="tabs">
            {["年", "月"].map((s, i) => (
              <button
                key={s}
                className={monthly === !!i ? "active" : ""}
                onClick={() => zoom(!!i)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <div className="g-note">
          <span>
            已排期 {scheduled} / {rows.length}
          </span>
          <span>未排期 {rows.length - scheduled}</span>
          <span>待规划 {planning}</span>
          <span className="g-key">项目周期</span>
          <span className="g-key ref">子任务跨度</span>
          <span className="g-today">今天</span>
        </div>
        <div className="g-scroll">
          <div className="g-line g-axis">
            <div className="g-label">项目 / 子任务</div>
            <div className="g-track">
              {ticks.map((t, i) => (
                <button
                  key={t.start}
                  disabled={monthly}
                  style={{
                    left: pos(t.start) + "%",
                    width:
                      (ticks[i + 1] ? pos(ticks[i + 1].start) : 100) -
                      pos(t.start) +
                      "%",
                  }}
                  onClick={() => {
                    setAnchor(t.start);
                    zoom(true);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          {rows.map(({ p, children, range }) => {
            const key = p.id ?? p.name;
            const open = expanded.includes(key);
            const scheduled = !!(p.start && p.end);
            const { start, end } = scheduled ? p : range;
            return (
              <React.Fragment key={key}>
                <div className="g-line">
                  <div className="g-label">
                    <button
                      className="g-fold"
                      aria-label={"展开子任务 " + p.name}
                      aria-expanded={open}
                      disabled={!children.length}
                      onClick={() =>
                        expand(
                          open
                            ? expanded.filter((x) => x !== key)
                            : [...expanded, key],
                        )
                      }
                    >
                      {open ? <ChevronDown /> : <ChevronRight />}
                    </button>
                    <button
                      className="g-title"
                      onClick={() => openProject(p)}
                      title={p.name}
                    >
                      <strong>{p.name}</strong>
                      <small>
                        {scheduled ? p.start + " 至 " + p.end : "未排期"} ·{" "}
                        {children.length} 项任务
                      </small>
                    </button>
                    <span>{p.progress == null ? "—" : p.progress + "%"}</span>
                  </div>
                  <button
                    className="g-span"
                    aria-label={"查看项目详情 " + p.name}
                    onClick={() => openProject(p)}
                  >
                    {track(
                      start,
                      end,
                      scheduled ? "" : "ref",
                      scheduled ? p.progress : null,
                    )}
                  </button>
                </div>
                {open &&
                  children.map((c) => (
                    <div className="g-line g-child" key={c.row_no}>
                      <div className="g-label" title={c.title}>
                        <div className="g-title">
                          <strong>{c.title}</strong>
                          <small>
                            {c.owner || "待认领"} · {c.start || "?"} 至{" "}
                            {c.deadline || "?"}
                          </small>
                        </div>
                      </div>
                      {track(
                        c.start,
                        c.deadline,
                        "child",
                        c.status === "已完成" ? 100 : null,
                      )}
                    </div>
                  ))}
              </React.Fragment>
            );
          })}
        </div>
        {!rows.length && <p>暂无符合条件的已立项项目</p>}
        <small>虚线展示未排期项目的子任务参考跨度。</small>
      </section>
    </div>
  );
}
