import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { sources } from "./core/model.ts";

const base = "http://127.0.0.1:" + Number(process.env.PORT || 3000) + "/api/";
async function request(path: string, body?: unknown) {
  const token = process.env.FLOW_TOKEN;
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  return {
    isError: !response.ok,
    content: [{ type: "text" as const, text: await response.text() }],
  };
}

serveStdio(() => {
  const server = new McpServer(
    { name: "flowhub", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  const project = z.string().trim().min(1).max(120);
  const byProject = z.object({ project });
  server.registerTool(
    "list_projects",
    {
      description: "查询项目计划、负责人、日期和确认进度",
      inputSchema: z.object({}),
    },
    () => request("projects"),
  );
  server.registerTool(
    "list_entries",
    { description: "读取项目原始动态及编号", inputSchema: byProject },
    ({ project }) => request("entries?project=" + encodeURIComponent(project)),
  );
  server.registerTool(
    "list_wiki",
    { description: "读取项目知识页、来源及版本", inputSchema: byProject },
    ({ project }) => request("wiki?project=" + encodeURIComponent(project)),
  );
  server.registerTool(
    "import_entries",
    {
      description: "批量导入项目动态，自动去重。新项目进入待规划。",
      inputSchema: z.object({
        entries: z
          .array(
            z.object({
              project,
              source: z.enum(sources),
              title: z.string(),
              author: z.string(),
              summary: z.string(),
            }),
          )
          .min(1)
          .max(500),
      }),
    },
    ({ entries }) => request("import", entries),
  );
  server.registerTool(
    "save_wiki",
    {
      description:
        "新增或更新完整知识页。新建时 revision 为 0，更新时使用 list_wiki 返回的当前版本。sourceId 为同项目动态编号，无来源传 null。",
      inputSchema: z.object({
        project,
        title: z.string(),
        body: z.string(),
        sourceId: z.number().int().positive().nullable(),
        revision: z.number().int().nonnegative(),
      }),
    },
    (data) => request("wiki", data),
  );
  return server;
});
