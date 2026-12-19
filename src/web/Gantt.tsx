import React, { useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  Search,
} from "lucide-react";
import { today, distance, day, phase, type Plan } from "../core/portfolio.ts";
import type { ScheduleTask } from "../core/model.ts";
import "./gantt.css";

type Props = {
  plans: Plan[];
  tasks: ScheduleTask[];
  writable: boolean;
  notice: string;
  act: (action: string, body: unknown) => Promise<boolean | undefined>;
};
function iso(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}
function span(tasks: ScheduleTask[]) {
  const withDates = tasks.filter(
    (t) => t.start && t.deadline && t.deadline >= t.start,
  );
  return {
    start: withDates.map((t) => t.start!).sort()[0],
    end: withDates
      .map((t) => t.deadline!)
      .sort()
      .at(-1),
  };
}

export function Gantt({ plans, tasks, writable, notice, act }: Props) {
  const now = today();
  const [anchor, setAnchor] = useState(now);
  const [monthly, zoom] = useState(false);
  const [query, search] = useState("");
  const [expanded, expand] = useState<string[]>([]);
  const [editing, edit] = useState<Plan | null>(null);
  const [saving, save] = useState(false);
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
  const match = query.trim().toLowerCase();
  const rows = plans
    .filter((p) => p.confirmed)
    .map((p) => {
      const children = byProject.get(p.name) ?? [];
      return { p, children, range: span(children) };
    })
    .filter(({ p, children }) =>
      [p.name, p.owner, p.members, ...children.map((c) => c.owner)]
        .join(" ")
        .toLowerCase()
        .includes(match),
    )
    .sort((a, b) =>
      (a.p.start || a.range.start || "z").localeCompare(
        b.p.start || b.range.start || "z",
      ),
    );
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
  const reference = span(byProject.get(editing?.name ?? "") ?? []);
  return (
    <div className="gantt">
      <div className="heading">
        <h1>甘特图</h1>
        <label className="search">
          <Search size={18} />
          <input
            placeholder="搜索项目或成员"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      </div>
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
            const open = expanded.includes(p.name);
            const scheduled = !!(p.start && p.end);
            const { start, end } = scheduled ? p : range;
            return (
              <React.Fragment key={p.name}>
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
                            ? expanded.filter((x) => x !== p.name)
                            : [...expanded, p.name],
                        )
                      }
                    >
                      {open ? <ChevronDown /> : <ChevronRight />}
                    </button>
                    <button
                      className="g-title"
                      onClick={() => edit(p)}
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
                    aria-label={"查看排期 " + p.name}
                    onClick={() => edit(p)}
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
        <small>
          {writable ? "点击项目或时间条调整日期。" : ""}
          虚线汇总有完整日期的子任务，仅作排期参考。
        </small>
      </section>
      {editing && (
        <dialog
          className="g-dialog"
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          onCancel={() => edit(null)}
        >
          <button
            aria-label="关闭"
            className="close"
            onClick={() => edit(null)}
          >
            <X />
          </button>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (saving || !writable) return;
              const fields = new FormData(e.currentTarget),
                start = String(fields.get("start"));
              save(true);
              try {
                if (
                  await act("reschedule", {
                    name: editing.name,
                    revision: editing.revision,
                    start,
                    end: fields.get("end"),
                  })
                ) {
                  edit(null);
                  setAnchor(start);
                }
              } finally {
                save(false);
              }
            }}
          >
            <h2>
              <CalendarDays size={22} /> 项目排期
            </h2>
            <b>{editing.name}</b>
            <small>
              {phase(editing)} · {editing.owner || "负责人待定"} ·{" "}
              {editing.progress === null ? "进度未填" : editing.progress + "%"}
            </small>
            {reference.start && reference.end && (
              <>
                <small>
                  子任务跨度　{reference.start} 至 {reference.end}
                </small>
                {writable && (
                  <button
                    className="soft"
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      edit({
                        ...editing,
                        start: reference.start,
                        end: reference.end!,
                      })
                    }
                  >
                    采用子任务日期
                  </button>
                )}
              </>
            )}
            <label>
              启动日期
              <input
                name="start"
                type="date"
                required
                readOnly={!writable || saving}
                value={editing.start}
                onChange={(e) => edit({ ...editing, start: e.target.value })}
              />
            </label>
            <label>
              目标完成日
              <input
                name="end"
                type="date"
                required
                readOnly={!writable || saving}
                value={editing.end}
                onChange={(e) => edit({ ...editing, end: e.target.value })}
              />
            </label>
            {reference.start &&
              reference.end &&
              editing.start &&
              editing.end &&
              (reference.start < editing.start ||
                reference.end > editing.end) && (
                <small>部分子任务超出当前项目周期，请核对。</small>
              )}
            {writable && (
              <>
                <small>
                  只修改项目日期，子任务日期保持不变。
                  {!editing.snapshotStatus && "已有的项目通知会按新日期执行。"}
                </small>
                <button disabled={saving} className="primary">
                  保存排期
                </button>
              </>
            )}
            {notice && <small role="status">{notice}</small>}
          </form>
        </dialog>
      )}
    </div>
  );
}
