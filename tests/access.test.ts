import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";

test(
  "关闭看板后 API 和 MCP 共用鉴权与工作区",
  { timeout: 15000 },
  async (t) => {
    const token = () => randomBytes(20).toString("hex");
    const reader = token(),
      editor = token();
    const users = {
      甲: { role: "reader", token: reader },
      乙: { role: "editor", token: editor },
    };
    const server = spawn(process.execPath, ["src/server.ts"], {
      env: {
        ...process.env,
        PORT: "0",
        LAN_HOST: "",
        FLOW_USERS: JSON.stringify(users),
        FLOW_WEB: "0",
        FLOW_PI: "0",
        FLOW_CHAT: "0",
        FLOW_DB: ":memory:",
        SMTP_HOST: "",
        FLOW_CONTACTS: "",
      },
    });
    t.after(() => server.kill());
    server.stderr.pipe(process.stderr);
    const log = createInterface({ input: server.stdout })[
      Symbol.asyncIterator
    ]();
    const line = (await log.next()).value;
    assert.ok(line, "服务未启动");
    const url = new URL(line.split(" ")[1]);
    assert.equal((await fetch(new URL("/api/state", url))).status, 401);
    const headers = { Authorization: "Bearer " + reader };
    assert.equal((await fetch(url, { headers })).status, 404);
    for (const action of [
      "plan",
      "reschedule",
      "cron-draft",
      "cron-preview",
      "create",
      "run",
      "toggle",
    ]) {
      assert.equal(
        (
          await fetch(new URL("/api/" + action, url), {
            method: "POST",
            headers,
          })
        ).status,
        403,
      );
    }
    function client(token: string) {
      const child = spawn(process.execPath, ["src/mcp.ts"], {
        env: { ...process.env, PORT: url.port, FLOW_TOKEN: token },
      });
      t.after(() => child.kill());
      child.stderr.pipe(process.stderr);
      const lines = createInterface({ input: child.stdout })[
        Symbol.asyncIterator
      ]();
      let id = 0;
      async function send(method: string, params: object, notify = false) {
        child.stdin.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: notify ? undefined : ++id,
            method,
            params,
          }) + "\n",
        );
        if (notify) return;
        const message = (await lines.next()).value;
        assert.ok(message, "MCP 连接已关闭");
        const response = JSON.parse(message);
        assert.equal(response.id, id);
        assert.ok(!response.error, JSON.stringify(response.error));
        return response.result;
      }
      return {
        async init() {
          await send("initialize", {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
          });
          await send("notifications/initialized", {}, true);
          const { tools } = await send("tools/list", {});
          assert.equal(tools.length, 5);
        },
        call: (name: string, args = {}) =>
          send("tools/call", { name, arguments: args }),
      };
    }
    const admin = client(editor),
      viewer = client(reader);
    await Promise.all([admin.init(), viewer.init()]);
    const project = "测试项目";
    const entries = [
      {
        project,
        author: "成员甲",
        source: "禅道",
        title: "新建事项",
        summary: "补充验收项",
      },
    ];
    assert.ok((await viewer.call("import_entries", { entries })).isError);
    assert.ok(!(await admin.call("import_entries", { entries })).isError);
    assert.equal(
      JSON.parse((await viewer.call("list_projects")).content[0].text)[0].name,
      project,
    );
    const [source] = JSON.parse(
      (await viewer.call("list_entries", { project })).content[0].text,
    );
    const page = {
      project,
      title: "验收记录",
      body: "补充测试",
      sourceId: source.id,
      revision: 0,
    };
    assert.ok(!(await admin.call("save_wiki", page)).isError);
    assert.ok(
      (await viewer.call("save_wiki", { ...page, revision: 1 })).isError,
    );
    const result = await viewer.call("list_wiki", { project });
    assert.equal(JSON.parse(result.content[0].text)[0].body, page.body);
    const state = await (
      await fetch(new URL("/api/state", url), { headers })
    ).json();
    assert.equal(state.pages[0].revision, 1);
    assert.equal(state.chat, false);
  },
);
