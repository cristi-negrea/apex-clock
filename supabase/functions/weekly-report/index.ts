// Apex Clock weekly hours email. Called by pg_cron on Fridays at 5 PM Cayman ({ token }),
// or from the admin page ({ code, test: true }) to send one now.
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { config, out, rpc, CORS } from "./config.ts";
import { hoursReport, periodRange, toCSV, caymanDay } from "./report.js";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fmtDay = (ymd: string) => new Date(ymd + "T17:00:00Z").toLocaleDateString("en-US", { timeZone: "America/Cayman", weekday: "short", month: "short", day: "numeric" });
const h = (x: number) => x.toFixed(2);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let body: { token?: string; code?: string; test?: boolean };
  try { body = await req.json(); } catch { return out({ error: "bad_request" }, 400); }
  try {
    const cfg = await config();
    if (body.code) {
      const login = await rpc("clock_admin_login", { p_code: body.code });
      if (login.error) return out({ error: login.error }, 401);
    } else if (!body.token || body.token !== cfg.report_token) {
      return out({ error: "bad_token" }, 401);
    }
    if (!cfg.smtp_user || !cfg.smtp_pass) return out({ error: "email_not_setup" });
    const to = cfg.report_to.split(/[,;\s]+/).filter((x) => x.includes("@"));
    if (!to.length) return out({ error: "email_no_recipients" });

    const today = caymanDay(Date.now());
    const [from] = periodRange("week", today);
    const data = await rpc("clock_report_data", { p_from: `${from}T00:00:00-05:00`, p_to: new Date().toISOString() });
    const tn = (id: number) => (data.techs.find((t: any) => t.id === id) || {}).name || "?";
    const sn = (id: number) => (data.subs.find((t: any) => t.id === id) || {}).name || "?";
    const r = hoursReport(data, { from, to: today }, { tech: tn, sub: sn });
    const flagged = r.rows.filter((x: any) => x.flag);

    const th = 'style="text-align:left;padding:6px 8px;border-bottom:1px solid #ddd;font-size:12px;color:#6b7785"';
    const td = 'style="padding:6px 8px;border-bottom:1px solid #eee"';
    const tdn = 'style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right"';
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#17212b;max-width:720px">
      <h2 style="margin:0 0 4px">Apex Clock · weekly hours</h2>
      <p style="margin:0 0 16px;color:#6b7785">${fmtDay(from)} – ${fmtDay(today)}</p>
      <p><b>Total ${h(r.tech + r.sub)} h</b> · techs ${h(r.tech)} h · sub-contractors ${h(r.sub)} h</p>
      <h3>By person</h3>
      <table style="border-collapse:collapse;width:100%"><tr><th ${th}>Name</th><th ${th}>Role</th><th ${th}>Days</th><th ${th}>Hours</th><th ${th}>To check</th></tr>
      ${r.byPerson.map((p: any) => `<tr><td ${td}>${esc(p.name)}</td><td ${td}>${p.role}</td><td ${tdn}>${p.days}</td><td ${tdn}>${h(p.hours)}</td><td ${tdn}>${p.issues || ""}</td></tr>`).join("") || `<tr><td ${td} colspan="5">No hours recorded.</td></tr>`}</table>
      <h3>By job</h3>
      <table style="border-collapse:collapse;width:100%"><tr><th ${th}>Job</th><th ${th}>Tech h</th><th ${th}>Sub h</th><th ${th}>Total</th></tr>
      ${r.byJob.map((j: any) => `<tr><td ${td}>${esc(j.job)}</td><td ${tdn}>${h(j.tech)}</td><td ${tdn}>${h(j.sub)}</td><td ${tdn}>${h(j.total)}</td></tr>`).join("") || `<tr><td ${td} colspan="4">No hours recorded.</td></tr>`}</table>
      ${flagged.length ? `<h3>To check (${flagged.length})</h3><ul>${flagged.map((x: any) => `<li>${fmtDay(x.day)} · ${esc(x.name)} · ${esc(x.job)} · ${esc(x.flag)}</li>`).join("")}</ul>` : ""}
      <p style="color:#6b7785;font-size:12px;margin-top:20px">Detail by day is attached as a CSV. Fix punches in the admin page: https://clock.apexgroup.ky/admin</p></div>`;
    const csv = "\uFEFF" + toCSV([["Date", "Name", "Role", "With tech", "Job", "Hours", "Check"]].concat(
      r.rows.map((x: any) => [x.day, x.name, x.role, x.tech || "", x.job, x.hours == null ? "" : x.hours.toFixed(2), x.flag])));

    const client = new SMTPClient({ connection: { hostname: Deno.env.get("SMTP_HOST") ?? "smtp.zoho.com", port: 465, tls: true, auth: { username: cfg.smtp_user, password: cfg.smtp_pass } } });
    await client.send({
      from: `Apex Clock <${cfg.smtp_user}>`, to,
      subject: `${body.test ? "[Test] " : ""}Weekly hours ${fmtDay(from)} – ${fmtDay(today)}: ${h(r.tech + r.sub)} h`,
      content: `Weekly hours ${from} to ${today}. Total ${h(r.tech + r.sub)} h. See the HTML version and the attached CSV.`,
      html,
      attachments: [{ filename: `hours_${from}_${today}.csv`, content: csv, encoding: "text", contentType: "text/csv" }],
    });
    await client.close();
    await rpc("clock_service_mark_sent");
    return out({ ok: true, to, from, until: today, total: r.tech + r.sub });
  } catch (e) {
    return out({ error: "server_error", detail: String((e as Error).message ?? e) }, 500);
  }
});
