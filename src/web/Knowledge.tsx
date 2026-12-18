import React, { useState } from "react";
import { BookOpen, FileText, PenLine, Plus, Search, X } from "lucide-react";
import type { Entry, WikiPage } from "../core/model.ts";

type Props = {
  initialDraft: WikiPage | null;
  projects: string[];
  pages: WikiPage[];
  entries: Entry[];
  project: string;
  selectProject: (name: string) => void;
  writable: boolean;
  notice: string;
  act: (action: string, data: unknown) => Promise<boolean | undefined>;
};

export function Knowledge({
  initialDraft,
  projects,
  pages,
  entries,
  project,
  selectProject,
  writable,
  notice,
  act,
}: Props) {
  const [query, setQuery] = useState("");
  const [selection, select] = useState<{ project: string; title: string }>();
  const [draft, edit] = useState<WikiPage | null>(initialDraft);
  const filtered = pages.filter(
    (p) =>
      (!project || project === p.project) &&
      [p.title, p.body, p.project]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const current =
    filtered.find(
      (p) => p.project === selection?.project && p.title === selection.title,
    ) ?? filtered[0];
  const source = entries.find((e) => e.id === current?.sourceId);
  const related = pages.filter((p) => p.project === current?.project);
  const backlinks = related.filter(
    (p) => p !== current && p.body.includes("[[" + current.title + "]]"),
  );
  function open(page: WikiPage) {
    setQuery("");
    select(page);
  }
  return (
    <>
      <div className="heading">
        <h1>知识库</h1>
        <select
          aria-label="筛选项目"
          value={project}
          onChange={(e) => {
            selectProject(e.target.value);
            setQuery("");
            select(undefined);
          }}
        >
          <option value="">全部项目</option>
          {projects.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        {writable && (
          <button
            className="primary"
            disabled={!projects.length}
            onClick={() =>
              edit({
                project: project || current?.project || projects[0],
                title: "",
                body: "",
                revision: 0,
                sourceId: null,
                updated: 0,
              })
            }
          >
            <Plus />
            新建知识页
          </button>
        )}
      </div>
      <div className="wiki">
        <section>
          <label className="search">
            <Search size={18} />
            <input
              placeholder="搜索标题或正文"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {filtered.map((p) => (
            <button
              className={"insight " + (current === p ? "chosen" : "")}
              key={JSON.stringify([p.project, p.title])}
              onClick={() => select(p)}
            >
              <FileText size={20} />
              <div className="grow">
                <b>{p.title}</b>
                <small>
                  {p.project} · 第 {p.revision} 版
                </small>
              </div>
            </button>
          ))}
          {!filtered.length && (
            <p>{query ? "没有匹配的知识页" : "暂无知识页"}</p>
          )}
        </section>
        <section>
          {current ? (
            <>
              <div className="top">
                <h2>{current.title}</h2>
                {writable && (
                  <button className="soft" onClick={() => edit(current)}>
                    <PenLine size={18} />
                    编辑
                  </button>
                )}
              </div>
              <small>
                {current.project} · 第 {current.revision} 版 ·{" "}
                {new Date(current.updated).toLocaleString()} 更新
              </small>
              <p>
                {current.body.split(/(\[\[[^\[\]\n]+\]\])/g).map((part, i) => {
                  const link =
                    i % 2 && related.find((p) => p.title === part.slice(2, -2));
                  return link ? (
                    <button
                      className="wikiLink"
                      key={i}
                      onClick={() => open(link)}
                    >
                      {link.title}
                    </button>
                  ) : (
                    part
                  );
                })}
              </p>
              {source && (
                <details>
                  <summary>
                    来源动态 · {source.source} · {source.title}
                  </summary>
                  <p>{source.summary}</p>
                  <small>
                    {source.author} ·{" "}
                    {new Date(source.created).toLocaleString()}
                  </small>
                </details>
              )}
              {!!backlinks.length && (
                <>
                  <h3>引用此页</h3>
                  {backlinks.map((p) => (
                    <button
                      className="wikiLink"
                      key={p.title}
                      onClick={() => open(p)}
                    >
                      {p.title}
                    </button>
                  ))}
                </>
              )}
            </>
          ) : (
            <>
              <BookOpen size={32} />
              <h2>{query ? "未找到内容" : "项目知识库"}</h2>
              <p>
                {query
                  ? "试试其他关键词。"
                  : !projects.length
                    ? "先在项目总览中创建项目，或导入一条动态。"
                    : writable
                      ? "新建知识页，记录项目决策、经验与待确认的问题。"
                      : "当前项目还没有知识页。"}
              </p>
            </>
          )}
        </section>
      </div>
      {draft && (
        <dialog
          className="planDialog"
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
              const page = { ...draft, title: draft.title.trim() };
              if (await act("wiki", page)) {
                selectProject(page.project);
                open(page);
                edit(null);
              }
            }}
          >
            <h2>{draft.revision ? "编辑知识页" : "新建知识页"}</h2>
            <small>
              请核对正文与来源。使用 [[标题]] 链接同一项目的知识页。
            </small>
            <label>
              所属项目
              <select
                disabled={!!draft.revision}
                value={draft.project}
                onChange={(e) =>
                  edit({ ...draft, project: e.target.value, sourceId: null })
                }
              >
                {projects.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              标题
              <input
                name="title"
                required
                readOnly={!!draft.revision}
                maxLength={120}
                value={draft.title}
                onChange={(e) => edit({ ...draft, title: e.target.value })}
              />
            </label>
            <label>
              正文
              <textarea
                rows={8}
                name="body"
                required
                maxLength={20000}
                placeholder="记录决策、依据与待确认的问题"
                value={draft.body}
                onChange={(e) => edit({ ...draft, body: e.target.value })}
              />
            </label>
            <label>
              来源动态
              <select
                name="sourceId"
                value={draft.sourceId ?? ""}
                onChange={(e) =>
                  edit({ ...draft, sourceId: Number(e.target.value) || null })
                }
              >
                <option value="">无关联动态</option>
                {entries
                  .filter(
                    (e) =>
                      e.source !== "项目通知" && e.project === draft.project,
                  )
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.source} · {e.title}
                    </option>
                  ))}
              </select>
            </label>
            <button className="primary">保存知识页</button>
            {notice && <small role="status">{notice}</small>}
          </form>
        </dialog>
      )}
    </>
  );
}
