import { occurrences } from "./modules/schedule.ts";
import express from "express";
import { openWorkspace } from "./core/workspace.ts";
import { Conflict, Invalid } from "./core/projects.ts";
import type { Access } from "./core/model.ts";
import { accessControl, privateNetworks } from "./modules/auth.ts";
import { setupAssistant } from "./modules/ai.ts";

const web = process.env.FLOW_WEB !== "0";
const auth = accessControl(web);
const workspace = openWorkspace();
const reviewEnabled = process.env.FLOW_PI === "1";
const chat =
  process.env.FLOW_CHAT === undefined
    ? reviewEnabled
    : process.env.FLOW_CHAT === "1";
const assistant = reviewEnabled || chat ? setupAssistant(workspace) : null;
const app = express();
app.use(auth.handle);
app.use(express.json({ limit: "2mb" }));
if (web) app.use(express.static("dist"));
app.get("/api/state", (_, res) => {
  const data = workspace.state();
  const access: Access = res.locals.access;
  res.json({
    ...data,
    access,
    chat: chat && access.role === "editor",
    ...(access.personalViews ? { views: workspace.views.list(access.name) } : {}),
    portfolio: {
      ...data.portfolio,
      ...(reviewEnabled && assistant
        ? assistant.state()
        : { ai: "未启用 Pi", analysis: "", reviewed: 0 }),
    },
  });
});
app.get("/api/projects", (_, res) => res.json(workspace.projects.plans()));
app.get("/api/entries", (req, res) =>
  res.json(
    workspace.projects.entries().filter((e) => e.project === req.query.project),
  ),
);
app.get("/api/wiki", (req, res) =>
  res.json(workspace.knowledge.list(String(req.query.project ?? ""))),
);
app.post("/api/:action", async (req, res) => {
  if (!req.is("application/json") || !req.body)
    throw new Invalid("请提供 JSON 数据");
  const { action } = req.params;
  if (action === "view") {
    const access: Access = res.locals.access;
    if (!access.personalViews)
      return void res.status(403).json({ message: "当前会话仅支持本浏览器视图" });
    return void res.json({ message: workspace.views.save(access.name, req.body) });
  }
  if (action === "cron-preview")
    return void res.json({ times: occurrences(req.body.cron, Date.now(), 3) });
  if ((action === "chat" || action === "cron-draft") && assistant && chat) {
    try {
      if (action === "cron-draft") res.json(await assistant.guide(req.body));
      else res.json({ answer: await assistant.ask(req.body) });
    } catch (error) {
      if (error instanceof Invalid) throw error;
      res.status(502).json({ message: "会话失败，请检查 Pi 配置" });
    }
    return;
  }
  if (action === "review" && reviewEnabled && assistant) {
    assistant.review(true);
    return void res.json({ message: assistant.state().ai });
  }
  res.json({ message: workspace.execute(action, req.body) });
});
const errors: express.ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof Conflict)
    return void res.status(409).json({ message: error.message });
  if (error instanceof Invalid)
    return void res.status(400).json({ message: error.message });
  if (error.status === 413)
    return void res.status(413).json({ message: "文件超过 2 MB" });
  if (error.status === 400)
    return void res.status(400).json({ message: "请检查 JSON 格式" });
  console.error(error);
  res.status(500).json({ message: "操作失败，请检查输入和服务日志" });
};
app.use(errors);
function tick() {
  try {
    workspace.tick();
    if (reviewEnabled) assistant?.review();
  } catch (error) {
    console.error(error);
  }
}
tick();
setInterval(tick, 10000);
function listen(host: string, port: number) {
  const server = app
    .listen(port, host)
    .on("listening", () => {
      const address = server.address();
      if (address && typeof address !== "string")
        console.log(`FlowHub http://${host}:${address.port}`);
    })
    .on("error", (error) => {
      console.error(error.message);
      process.exit(1);
    });
}

listen("127.0.0.1", Number(process.env.PORT || 3000));
if (process.env.LAN_HOST) {
  if (!privateNetworks.check(process.env.LAN_HOST)) {
    throw new Error("LAN_HOST 请填写本机的私有 IPv4 地址");
  }
  listen(process.env.LAN_HOST, Number(process.env.LAN_PORT || 30000));
  if (auth.generatedPassword)
    console.log("本次局域网访问口令", auth.generatedPassword);
}
