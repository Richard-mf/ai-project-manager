import nodemailer from "nodemailer";
import type { DatabaseSync } from "node:sqlite";
import {
  assess,
  day,
  distance,
  participants,
  phase,
  today,
  type Plan,
} from "../core/portfolio.ts";
import type { Entry } from "../core/model.ts";
export function setupGateway(
  db: DatabaseSync,
  plans: () => Plan[],
  entries: () => Entry[],
) {
  const addresses: Record<string, string> = JSON.parse(
    process.env.FLOW_CONTACTS || "{}",
  );
  const { SMTP_HOST, SMTP_FROM, SMTP_USER, SMTP_PASSWORD } = process.env;
  const transport =
    SMTP_HOST && SMTP_FROM && SMTP_USER && SMTP_PASSWORD
      ? nodemailer.createTransport({
          host: SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 465),
          secure: true,
          auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
        })
      : null;
  function schedule(date = today()) {
    const all = plans(),
      items = entries();
    for (const p of all) {
      const stage = phase(p, date);
      if (stage === "待规划" || p.snapshotStatus || !p.start || !p.end) continue;
      const days = distance(p.start, date);
      if (!Number.isFinite(days)) continue;
      let event = "",
        label = "";
      if (stage === "已完成") {
        event = "done";
        label = "项目完成";
      } else if (stage === "已规划") {
        if (days >= 0 || -days > p.lead) continue;
        event = "prepare:" + p.start;
        label = "启动预告";
      } else {
        if (days < 0) continue;
        const period = p.interval ? Math.floor(days / p.interval) : 0;
        event = period
          ? "report:" + today(Date.parse(p.start) + period * p.interval * day)
          : "start:" + p.start;
        label = period ? "进展同步" : "项目启动";
      }
      const { health, related } = assess(p, items, all, date);
      const subject = p.name + " · " + label + " · " + date;
      const body = [
        p.goal,
        "负责人：" + p.owner + "　优先级：" + p.priority,
        p.start + " 至 " + p.end,
        (p.progress == null ? "进度未填报" : "确认进度：" + p.progress + "%") + "　" + health,
        p.note,
        ...related
          .slice(0, 5)
          .map(
            (e) => e.source + " · " + e.title + "：" + e.summary.slice(0, 180),
          ),
      ]
        .filter(Boolean)
        .join("\n");
      for (const person of participants(p)) {
        const address = Object.hasOwn(addresses, person)
          ? addresses[person]
          : "";
        const status = transport && address ? "待发送" : "仅站内";
        const result = db
          .prepare("INSERT OR IGNORE INTO notifications VALUES(?,?,?,?,?,?,?)")
          .run(p.name, event, person, subject, body, status, Date.now());
        if (!result.changes) continue;
        db.prepare(
          "INSERT OR IGNORE INTO entries VALUES(NULL,'项目通知',?,?,?,?,?)",
        ).run(p.name, subject, p.owner, body, Date.now());
        db.prepare(
          "INSERT OR IGNORE INTO receipts(entry,person,sent) SELECT id,?,? FROM entries WHERE source='项目通知' AND project=? AND title=? AND author=? AND summary=?",
        ).run(person, Date.now(), p.name, subject, p.owner, body);
      }
    }
  }
  db.exec("UPDATE notifications SET status='需核查' WHERE status='发送中'");
  let sending = false;
  async function deliver() {
    if (!transport || sending) return;
    sending = true;
    try {
      for (const row of db
        .prepare(
          "SELECT rowid,* FROM notifications WHERE status='待发送' LIMIT 20",
        )
        .all()) {
        const address = addresses[String(row.person)];
        if (
          !address ||
          !db
            .prepare(
              "UPDATE notifications SET status='发送中' WHERE rowid=? AND status='待发送'",
            )
            .run(row.rowid).changes
        )
          continue;
        let status = "需核查";
        try {
          await transport.sendMail({
            from: SMTP_FROM,
            to: address,
            subject: String(row.subject),
            text: String(row.body),
          });
          status = "已发邮件";
        } catch {
          console.error("邮件投递需核查", row.rowid);
        }
        db.prepare("UPDATE notifications SET status=? WHERE rowid=?").run(
          status,
          row.rowid,
        );
      }
    } finally {
      sending = false;
    }
  }

  return { schedule, deliver };
}
