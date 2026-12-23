import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Layers,
  Upload,
  Mail,
  Calendar,
  GitBranch,
  Search,
  ChevronRight,
  Clock,
  CircleCheck,
  Workflow,
  Plus,
  X,
} from "lucide-react";
import {
  sources,
  frequency,
  beijing,
  type Entry,
  type State,
  type Rule,
  type WikiPage,
} from "../core/model.ts";
import "./style.css";

import { Workbench } from "./Workbench";
import { Knowledge } from "./Knowledge";
import { Chat } from "./Chat";
import {
  LayoutDashboard,
  Activity,
  Network,
  BookOpen,
  MessagesSquare,
} from "lucide-react";
const pages = [
  ["数据工作台", LayoutDashboard],
  ["知识库", BookOpen],
  ["动态", Activity],
  ["工作流", Network],
  ["AI 会话", MessagesSquare],
] as const;
type Page = (typeof pages)[number][0];
const template = JSON.stringify(
  [
    {
      source: "Git",
      project: "示例项目 A",
      author: "成员甲",
      title: "提交更新",
      summary: "补充测试说明",
    },
  ],
  null,
  2,
);
function age(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return minutes + " 分钟前";
  return minutes < 1440
    ? Math.floor(minutes / 60) + " 小时前"
    : new Date(time).toLocaleDateString();
}
const recordStatuses = ["已记录", "待执行", "未匹配"];
function Chart({ counts }: { counts: number[] }) {
  const total = counts.reduce((a, b) => a + b, 0);
  const split = (counts[0] * 100) / total;
  const end = split + (counts[1] * 100) / total;
  const colors = ["#8054f6", "#64dcb0", "#ffa646"];
  return (
    <section>
      <h2>分发概况</h2>
      <div className="chart">
        <div
          className="ring"
          style={{
            background: total
              ? "conic-gradient(#8054f6 " +
                split +
                "%,#64dcb0 0 " +
                end +
                "%,#ffa646 0)"
              : "#eee",
          }}
        >
          <div>
            总计<strong>{total}</strong>
          </div>
        </div>
        <div className="legend">
          {recordStatuses.map((label, i) => (
            <div key={label}>
              <i style={{ background: colors[i] }} />
              {label}
              <b>{counts[i]}</b>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
function RuleRow({
  rule,
  full,
  writable,
  act,
}: {
  rule: Rule;
  full: boolean;
  writable: boolean;
  act: (action: string, data: unknown) => void;
}) {
  return (
    <div className="row rule">
      <span className="icon flow">
        <Workflow />
      </span>
      <div className="grow">
        <b>{rule.name}</b>
        <small>
          {rule.cron ? rule.cron + " · 北京时间" : frequency(rule.minutes)}
        </small>
        {!!rule.cron && (
          <small>
            {rule.enabled ? "下次 " + beijing(rule.next) : "已暂停"}
          </small>
        )}
        {full && (
          <small>
            {rule.project || "全部项目"} · {rule.source} · 关联成员 {rule.people}
          </small>
        )}
      </div>
      {full && (
        <button
          disabled={!writable || !rule.enabled}
          className="soft"
          onClick={() => act("run", { id: rule.id })}
        >
          立即执行
        </button>
      )}
      <button
        className="switch"
        role="switch"
        disabled={!writable}
        aria-label={rule.name}
        aria-checked={!!rule.enabled}
        onClick={() => act("toggle", { id: rule.id })}
      />
    </div>
  );
}
function Editor({
  rule,
  project,
  source,
  projects,
  submit,
}: {
  rule: boolean;
  project: string;
  source: string;
  projects: string[];
  submit: (action: string, data: unknown) => void;
}) {
  const [fileMode, setFile] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const values = Object.fromEntries(new FormData(e.currentTarget));
        if (fileMode) {
          try {
            const rows = JSON.parse(await (values.file as File).text());
            submit("import", Array.isArray(rows) ? rows : [rows]);
          } catch {
            setError("JSON 格式错误，请参照模板");
          }
        } else submit(rule ? "create" : "import", rule ? values : [values]);
      }}
    >
      <h2>{rule ? "新建工作流" : "导入信息"}</h2>
      {!rule && (
        <div className="tabs">
          {["手动录入", "JSON 文件"].map((label, i) => (
            <button
              type="button"
              className={fileMode === !!i ? "active" : ""}
              key={label}
              onClick={() => setFile(!!i)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {fileMode ? (
        <>
          <a
            download="example.json"
            href={
              "data:application/json;charset=utf-8," +
              encodeURIComponent(template)
            }
          >
            下载 JSON 模板
          </a>
          <input name="file" type="file" accept=".json" required />
          {error}
        </>
      ) : (
        <>
          {rule && (
            <label>
              工作流名称
              <input name="name" required />
            </label>
          )}
          <label>
            来源
            <select name="source" defaultValue={sources.includes(source) ? source : sources[0]}>
              {sources.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            项目
            <input
              list="projects"
              name="project"
              defaultValue={project}
              placeholder={rule ? "留空匹配全部项目" : "输入或选择项目"}
              required={!rule}
            />
          </label>
          <datalist id="projects">
            {projects.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </datalist>
          {rule ? (
            <>
              <label>
                关联成员
                <input
                  name="people"
                  required
                  placeholder="多个姓名用逗号分隔"
                />
              </label>
              <label>
                执行方式
                <select name="minutes">
                  {[0, 1, 5, 30, 60, 1440].map((n) => (
                    <option value={n} key={n}>
                      {frequency(n)}
                    </option>
                  ))}
                </select>
              </label>
              <small>
                首次执行会记录已匹配的动态。同一动态与同一成员只记录一次。
              </small>
            </>
          ) : (
            <>
              <label>
                标题
                <input name="title" required />
              </label>
              <label>
                作者
                <input name="author" required />
              </label>
              <label>
                摘要
                <textarea name="summary" required maxLength={2000} />
              </label>
            </>
          )}
        </>
      )}
      <button className="primary">{rule ? "创建并启用" : "确认导入"}</button>
    </form>
  );
}
function App() {
  const [data, setData] = useState<State>({
    pages: [],
    entries: [],
    rules: [],
    receipts: [],
  });
  const [page, setPage] = useState<Page>("数据工作台");
  const [wikiDraft, setWikiDraft] = useState<WikiPage | null>(null);
  const [project, setProject] = useState("");
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<Entry | "create" | "import" | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const loadVersion = useRef(0);
  const appliedVersion = useRef(0);
  async function load(): Promise<boolean> {
    const version = ++loadVersion.current;
    try {
      const response = await fetch("/api/state");
      if (response.status === 401) {
        location.reload();
        return false;
      }
      if (!response.ok) throw Error();
      const state = await response.json();
      if (version >= appliedVersion.current) {
        appliedVersion.current = version;
        setData(state);
        setError("");
      }
      return true;
    } catch {
      if (version === loadVersion.current) setError("无法连接服务，正在重试");
      return false;
    }
  }
  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(""), 3200);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  async function act(action: string, body: unknown) {
    try {
      const response = await fetch("/api/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      setNotice(result.message);
      if (!response.ok) return;
      if (action === "create" || action === "import") {
        setModal(null);
        setQuery("");
        setSource("");
        setProject("");
      }
      await load();
      return true;
    } catch {
      setNotice("操作失败，请重试");
    }
  }
  const { entries, rules, receipts, access } = data;
  const writable = access?.role === "editor";
  const plans = data.portfolio?.plans ?? [];
  const withChat = !!data.chat && writable;
  const projects = [
    ...new Set(
      entries
        .map((e) => e.project)
        .concat(data.portfolio?.plans.map((p) => p.name) ?? [])
        .concat(rules.map((r) => r.project).filter(Boolean)),
    ),
  ];
  const visibleRules = rules.filter(
    (r) => !project || !r.project || r.project === project,
  );
  const running = visibleRules.filter((r) => r.enabled);
  const recorded = new Set(receipts.map((r) => r.entry));
  const scoped = entries.filter((e) => !project || e.project === project);
  function status(e: Entry) {
    if (recorded.has(e.id)) return 0;
    return running.some(
      (r) => r.source === e.source && (!r.project || r.project === e.project),
    )
      ? 1
      : 2;
  }
  const counts = [0, 1, 2].map(
    (i) => scoped.filter((e) => status(e) === i).length,
  );
  const list = scoped.filter(
    (e) =>
      (!source || source === e.source) &&
      [e.title, e.project, e.author, e.summary]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function navigate(next: Page) {
    setWikiDraft(null);
    setProject("");
    setPage(next);
    setSource("");
    setQuery("");
  }
  return (
    <div className="app-layout">
      <header className="app-sidebar">
        <nav aria-label="主导航">
          <strong>
            <Layers />
            FlowHub
          </strong>
          <div className="navigation">
            {pages.map(([label, Icon]) =>
              label === "AI 会话" && !withChat ? null : (
                <button
                  className={page === label ? "current" : ""}
                  aria-current={page === label ? "page" : undefined}
                  key={label}
                  onClick={() => navigate(label)}
                >
                  <Icon />
                  {label}
                </button>
              ),
            )}
          </div>
          {access?.login && (
            <form className="account" action="/logout" method="post">
              <small>
                {access.name} · {writable ? "编辑" : "只读"}
              </small>
              <button>退出</button>
            </form>
          )}
        </nav>
      </header>
      <main className="app-main">
        {data.portfolio && (
          <div hidden={page !== "数据工作台"}>
            <Workbench
              data={data}
              writable={writable}
              notice={notice}
              load={load}
              act={act}
              openWiki={(name) => {
                navigate("知识库");
                setProject(name);
              }}
              openEntries={(name) => {
                navigate("动态");
                setProject(name);
              }}
              openChat={withChat ? (name) => {
                navigate("AI 会话");
                setProject(name);
              } : undefined}
            />
          </div>
        )}
        {page === "知识库" ? (
          <Knowledge
            initialDraft={wikiDraft}
            pages={data.pages}
            entries={entries}
            project={project}
            projects={plans.map((p) => p.name)}
            selectProject={setProject}
            writable={writable}
            act={act}
            notice={notice}
          />
        ) : page === "AI 会话" && data.chat && writable ? (
          <Chat
            initialProject={project}
            act={act}
            openWorkflows={() => navigate("工作流")}
            plans={plans}
            onDraft={(draft) => {
              navigate("知识库");
              setProject(draft.project);
              setWikiDraft(draft);
            }}
          />
        ) : page === "数据工作台" || page === "AI 会话" ? null : (
          <>
            <div className="heading">
              <h1>{page}</h1>
              <select
                value={project}
                aria-label="筛选项目"
                onChange={(e) => setProject(e.target.value)}
              >
                <option value="">全部项目</option>
                {projects.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              {writable && (
                <button
                  className="primary"
                  onClick={() =>
                    setModal(page === "工作流" ? "create" : "import")
                  }
                >
                  {page === "工作流" ? (
                    <>
                      <Plus />
                      新建工作流
                    </>
                  ) : (
                    <>
                      <Upload />
                      导入信息
                    </>
                  )}
                </button>
              )}
            </div>
            {page === "工作流" ? (
              <section>
                {visibleRules.map((rule) => (
                  <RuleRow
                    writable={writable}
                    key={rule.id}
                    rule={rule}
                    full
                    act={act}
                  />
                ))}
                {!visibleRules.length && <p>暂无工作流，请新建分发规则。</p>}
              </section>
            ) : (
              <div className="grid">
                <section>
                  <div className="top">
                    <h2>信息动态</h2>
                    <label className="search">
                      <Search size={19} />
                      <input
                        placeholder="搜索标题、项目或作者"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="tabs">
                    {["", ...sources, "项目通知"].map((s) => (
                      <button
                        key={s}
                        className={s === source ? "active" : ""}
                        onClick={() => setSource(s)}
                      >
                        {s || "全部"}
                      </button>
                    ))}
                  </div>
                  {list.map((e) => {
                    const idx =
                      e.source === "项目通知" ? 2 : sources.indexOf(e.source);
                    const state = status(e);
                    const done = state === 0;
                    return (
                      <button
                        className="row entry"
                        key={e.id}
                        onClick={() => setModal(e)}
                      >
                        <span className={"icon s" + idx}>
                          {[<GitBranch />, "禅", <Mail />, <Calendar />][idx]}
                        </span>
                        <div className="grow">
                          <b>{e.title}</b>
                          <small>
                            {e.source}　·　{e.project}　·　{e.author}
                          </small>
                        </div>
                        <time>{age(e.created)}</time>
                        <span className={done ? "badge done" : "badge"}>
                          {done ? <CircleCheck /> : <Clock />}
                          {recordStatuses[state]}
                        </span>
                      </button>
                    );
                  })}
                  {!list.length && <p>暂无符合条件的信息</p>}
                </section>
                <aside>
                  <Chart counts={counts} />
                  <section>
                    <h2>运行中的工作流</h2>
                    {running.slice(0, 3).map((rule) => (
                      <RuleRow
                        writable={writable}
                        key={rule.id}
                        rule={rule}
                        full={false}
                        act={act}
                      />
                    ))}
                    {!running.length && <p>暂无启用的工作流</p>}
                    <button
                      className="more soft"
                      onClick={() => navigate("工作流")}
                    >
                      查看全部工作流 <ChevronRight size={18} />
                    </button>
                  </section>
                </aside>
              </div>
            )}
          </>
        )}
      </main>
      {modal && (
        <dialog
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          onCancel={() => setModal(null)}
        >
          <button
            aria-label="关闭"
            className="close"
            onClick={() => setModal(null)}
          >
            <X />
          </button>
          {typeof modal === "string" ? (
            <Editor
              rule={modal === "create"}
              project={project}
              source={source}
              projects={projects}
              submit={act}
            />
          ) : (
            <>
              <h2>{modal.title}</h2>
              <small>
                {modal.project} · {modal.source} · {modal.author} ·{" "}
                {new Date(modal.created).toLocaleString()}
              </small>
              <p>{modal.summary}</p>
              <b>分发记录</b>
              {receipts
                .filter((r) => r.entry === modal.id)
                .map((r) => (
                  <small key={r.person}>
                    {r.person} · {beijing(r.sent)} 北京时间
                  </small>
                ))}
              {!recorded.has(modal.id) && (
                <p>
                  {status(modal) === 1 ? "等待工作流执行" : "暂无匹配的工作流"}
                </p>
              )}
              {writable && modal.source !== "项目通知" && (
                <button
                  className="more soft"
                  onClick={() => {
                    setSource(modal.source);
                    setProject(modal.project);
                    setPage("工作流");
                    setModal("create");
                  }}
                >
                  为此来源新建工作流
                </button>
              )}
            </>
          )}
          {notice && <p role="status">{notice}</p>}
        </dialog>
      )}
      {(notice || error) && !modal && <output>{notice || error}</output>}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
