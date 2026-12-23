import express from "express";
import { BlockList } from "node:net";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Access } from "../core/model.ts";

export const privateNetworks = new BlockList();
privateNetworks.addSubnet("10.0.0.0", 8);
privateNetworks.addSubnet("172.16.0.0", 12);
privateNetworks.addSubnet("192.168.0.0", 16);

export function accessControl(web: boolean) {
  const users = new Map<string, Access>();
  if (process.env.FLOW_USERS !== undefined) {
    let config: unknown;
    try {
      config = JSON.parse(process.env.FLOW_USERS);
    } catch {
      throw new Error("FLOW_USERS 需要有效的 JSON");
    }
    const accounts = z
      .record(
        z.string().min(1).max(64),
        z.object({
          token: z.string().regex(/^[A-Za-z0-9._~-]{16,256}$/),
          role: z.enum(["reader", "editor"]),
        }),
      )
      .safeParse(config);
    if (!accounts.success)
      throw new Error("请检查 FLOW_USERS 中的用户名、角色和口令格式");
    const names = new Set<string>();
    for (const [key, { token, role }] of Object.entries(accounts.data)) {
      const name = key.trim();
      if (!name || names.has(name)) throw new Error("用户名不能为空或重复");
      if (users.has(token)) throw new Error("用户口令不能重复");
      names.add(name);
      users.set(token, { name, role, login: true, personalViews: true });
    }
    if (!users.size) throw new Error("FLOW_USERS 至少需要一个用户");
  }
  const password =
    process.env.LAN_PASSWORD || randomBytes(12).toString("base64url");
  const sessions = new Map<string, { access: Access; expires: number }>();
  const handle: express.RequestHandler = (req, res, next) => {
    const address = req.socket.remoteAddress;
    const local = address === "127.0.0.1";
    if (!local && (!address || !privateNetworks.check(address)))
      return void res.sendStatus(403);
    res.set("Cache-Control", "no-store");
    if (!users.size && local) {
      res.locals.access = { role: "editor", name: "", login: false };
      return next();
    }
    const id =
      req.headers.cookie
        ?.split(/;\s*/)
        .find((c) => c.startsWith("flowhub="))
        ?.slice(8) ?? "";
    const session = sessions.get(id);
    const token = req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    const access = token
      ? users.get(token)
      : session && session.expires > Date.now()
        ? session.access
        : undefined;
    if (web && req.method === "POST" && req.path === "/logout") {
      sessions.delete(id);
      res.clearCookie("flowhub").redirect(303, "/");
      return;
    }
    if (access) {
      res.locals.access = access;
      const ownView = req.method === "POST" && req.path === "/api/view";
      if (access.role === "reader" && !ownView && !["GET", "HEAD"].includes(req.method))
        return void res.status(403).json({ message: "只读账号无操作权限" });
      return next();
    }
    if (web && req.method === "POST" && req.path === "/login") {
      return express.urlencoded({ extended: false, limit: "1kb" })(
        req,
        res,
        (error) => {
          const value = req.body?.password;
          const user = users.size
            ? users.get(value)
            : value === password
              ? { name: "局域网", role: "editor" as const, login: true }
              : undefined;
          if (error || !user) return res.redirect(303, "/?invalid");
          for (const [key, item] of sessions)
            if (item.expires <= Date.now()) sessions.delete(key);
          const key = randomBytes(32).toString("hex");
          sessions.set(key, { access: user, expires: Date.now() + 43200000 });
          res.cookie("flowhub", key, { httpOnly: true, sameSite: "strict" });
          res.redirect(303, "/");
        },
      );
    }
    if (!web || req.path !== "/" || req.method !== "GET")
      return void res.status(401).json({ message: "请先登录" });
    res.send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>FlowHub · 登录</title>
    <style>body{background:#f1f3fd;font:16px sans-serif;color:#151729}
    form{max-width:320px;margin:15vh auto;background:white;padding:32px;border-radius:16px;display:grid;gap:16px}
    input,button{font:inherit;padding:12px;border:1px solid #ccd0e3;border-radius:8px;min-width:0}
    button{background:#713afa;color:white;cursor:pointer}</style>
    <form method="post" action="/login"><h2>FlowHub</h2>
    <label for="password">${users.size ? "个人访问口令" : "局域网访问口令"}</label>
    <input id="password" name="password" type="password" required autofocus>
    ${"invalid" in req.query ? "口令错误，请重试" : ""}
    <button>进入工作区</button></form></html>`);
  };
  return {
    handle,
    generatedPassword:
      !users.size && !process.env.LAN_PASSWORD ? password : undefined,
  };
}
