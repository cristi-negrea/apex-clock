// Apex Clock: pull open Sales Orders from Zoho Books into the jobs list.
// POST { code, action: "sync" }            -> reads open sales orders, updates jobs
// POST { code, action: "connect", grant }  -> swaps a Zoho Self Client grant code for a refresh token
// Zoho client ID/secret: admin Settings page (or secrets ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET)
const ORG = Deno.env.get("ZOHO_ORG_ID") ?? "754195897"; // Apex Group Ltd
const ACCOUNTS = Deno.env.get("ZOHO_ACCOUNTS_URL") ?? "https://accounts.zoho.com";
import { config, out, rpc, CORS } from "./config.ts";

let CFG: Record<string, string> = {};
async function token(params: Record<string, string>) {
  const r = await fetch(`${ACCOUNTS}/oauth/v2/token`, {
    method: "POST",
    body: new URLSearchParams({ client_id: CFG.zoho_client_id, client_secret: CFG.zoho_client_secret, ...params }),
  });
  return await r.json();
}

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

const TOK = /\b(SG-\d{4,6}|SO-\d{4,6}|QX\d{5,7}|APX\d{2,5})\b/gi;
const toks = (s: string) => [...new Set((s.match(TOK) ?? []).map((x) => x.toUpperCase()))];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Job = { zoho_id: string; number: string; ref?: string; stock?: unknown };
async function zget(url: string, H: RequestInit) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, H);
    if (r.status === 429) { await sleep(2000 * (i + 1)); continue; }
    const d = await r.json();
    if (d.code !== 0) throw new Error(d.code === 57 || /scope|authori/i.test(d.message ?? "") ? "zoho_scope" : (d.message ?? "zoho_api_failed"));
    return d;
  }
  throw new Error("zoho_rate_limited");
}
async function stockScan(api: string, H: RequestInit, jobs: Job[]): Promise<string | null> {
  // token -> job (SO number first, then the quote / APX numbers in the SO reference)
  const byTok = new Map<string, Job>();
  for (const j of jobs) for (const k of [j.number.toUpperCase(), ...toks(j.ref ?? "")]) if (!byTok.has(k)) byTok.set(k, j);
  // every inventory item bought for an open job, whether it is still in the warehouse or already delivered to site
  const matched: { item_id: string; name: string; sku: string; qty: number; stamp: string; job: Job }[] = [];
  for (let page = 1; page <= 60; page++) {
    const d = await zget(`${api}/books/v3/items?organization_id=${ORG}&filter_by=Status.Active&per_page=200&page=${page}`, H);
    for (const it of d.items ?? []) {
      if (it.item_type !== "inventory") continue;
      const qty = Number(it.actual_available_stock ?? 0); // physical stock now
      const sku = clean(it.sku), name = clean(it.name);
      const order = [...toks(sku).filter((x) => /^S[GO]-/.test(x)), ...toks(name).filter((x) => x.startsWith("SG-")), ...toks(name + " " + sku).filter((x) => x.startsWith("QX")),
        ...toks(name + " " + sku).filter((x) => x.startsWith("APX")), ...toks(name).filter((x) => x.startsWith("SO-"))];
      const job = order.map((k) => byTok.get(k)).find(Boolean);
      if (job) matched.push({ item_id: String(it.item_id), name, sku, qty: qty > 0 ? qty : 0, stamp: String(it.stock_last_modified_time ?? it.last_modified_time ?? ""), job });
    }
    if (!d.page_context?.has_more_page) break;
  }
  // 1) landed cost of everything bought for the job: supplier bills (in KYD) plus the landed costs
  //    (freight, duty, ...) allocated to those bill lines. Cached per item; re-read when its stock moves and weekly,
  //    so landed costs added to an old bill still come in.
  const week = Math.floor(Date.now() / (7 * 864e5));
  const key = (s: { stamp: string }) => `v2|${s.stamp}|${week}`;
  const cache = new Map<string, { stamp: string; value: number | null; billed_qty: number | null }>();
  if (matched.length) for (const c of (await rpc("clock_service_item_cache", { p_ids: matched.map((s) => s.item_id) })) ?? []) cache.set(c.item_id, c);
  const fresh: unknown[] = [], billCache = new Map<string, any>();
  let calls = 0, billsOk = true;
  // delivered items first: they have no stock-on-hand value to fall back on
  for (const s of [...matched].sort((a, b) => a.qty - b.qty)) {
    const c = cache.get(s.item_id);
    if (c && c.stamp === key(s)) continue;
    if (!billsOk || calls > 70) continue; // stay well under Zoho's per-minute limit; the rest fill in on the next sync
    let value = 0, billed = 0, bl: any;
    try { bl = await zget(`${api}/books/v3/bills?organization_id=${ORG}&item_id=${s.item_id}&per_page=50`, H); calls++; }
    catch (_e) { billsOk = false; continue; } // no access to bills
    for (const b of bl.bills ?? []) {
      let full = billCache.get(b.bill_id);
      if (!full) { full = (await zget(`${api}/books/v3/bills/${b.bill_id}?organization_id=${ORG}`, H)).bill; full._landed = await landed(api, H, full); calls++; billCache.set(b.bill_id, full); await sleep(300); }
      const fx = Number(full.exchange_rate) || 1;
      for (const li of full.line_items ?? []) if (String(li.item_id) === s.item_id) {
        value += Number(li.item_total ?? 0) * fx + (full._landed.get(String(li.line_item_id)) ?? 0); billed += Number(li.quantity ?? 0);
      }
    }
    const row = { item_id: s.item_id, stamp: key(s), value: Math.round(value * 100) / 100, billed_qty: billed };
    cache.set(s.item_id, row); fresh.push(row);
    await sleep(300);
  }
  if (fresh.length) await rpc("clock_service_item_cache_set", { p_rows: fresh });
  // 2) fallback for stock still on hand that has no bill value yet: Zoho's inventory valuation (landed asset value)
  let report: Map<string, number> | null = null;
  const need = matched.filter((s) => !(cache.get(s.item_id)?.billed_qty));
  if (need.length) { try { report = await valuation(api, H); } catch (_e) { report = null; } }
  for (const s of matched) {
    const c = cache.get(s.item_id);
    let v: number | null = null, src = "landed";
    if (c?.billed_qty) v = Number(c.value);
    else if (report?.get(s.item_id)) { v = report.get(s.item_id)!; src = "valuation"; }
    else if (s.qty <= 0) continue; // delivered/used item with no bill: nothing to count
    const st = (s.job.stock ??= { value: 0, items: [] as unknown[], in_stock: false }) as { value: number; items: unknown[]; in_stock: boolean };
    st.items.push({ id: s.item_id, name: s.name, sku: s.sku, qty: s.qty, value: v == null ? null : Math.round(v * 100) / 100, src });
    st.value = Math.round((st.value + (v ?? 0)) * 100) / 100;
    if (s.qty > 0) st.in_stock = true;
  }
  return billsOk ? null : "no_value_access";
}

// Inventory valuation report -> item_id => asset value (KYD). Reads the report whatever its row layout.
async function valuation(api: string, H: RequestInit) {
  const map = new Map<string, number>();
  const today = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  const walk = (o: any) => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== "object") return;
    const id = o.item_id ?? o.itemid;
    const val = o.asset_value ?? o.inventory_asset_value ?? o.stock_value ?? o.item_value;
    if (id != null && val != null && !isNaN(Number(val))) map.set(String(id), Number(val));
    for (const k in o) if (o[k] && typeof o[k] === "object") walk(o[k]);
  };
  for (let page = 1; page <= 40; page++) {
    const d = await zget(`${api}/books/v3/reports/inventoryvaluation?organization_id=${ORG}&to_date=${today}&filter_by=TransactionDate.CustomDate&per_page=500&page=${page}`, H);
    walk(d);
    if (!d.page_context?.has_more_page) break;
    await sleep(300);
  }
  if (!map.size) throw new Error("valuation_empty");
  return map;
}

// landed costs allocated to a bill's lines: line_item_id => amount in KYD. Each landed cost is entered on its own
// bill (freight, customs, ...), in that bill's currency, so it is converted with that bill's exchange rate.
const fxCache = new Map<string, number>();
async function billFx(api: string, H: RequestInit, id: unknown) {
  if (id == null) return 1;
  if (!fxCache.has(String(id))) {
    try { fxCache.set(String(id), Number((await zget(`${api}/books/v3/bills/${id}?organization_id=${ORG}`, H)).bill?.exchange_rate) || 1); await sleep(300); }
    catch (_e) { return 1; }
  }
  return fxCache.get(String(id))!;
}
async function landed(api: string, H: RequestInit, bill: any) {
  const m = new Map<string, number>();
  const put = (id: unknown, amt: unknown, fx: number) => { if (id == null || amt == null || isNaN(Number(amt))) return; m.set(String(id), (m.get(String(id)) ?? 0) + Number(amt) * fx); };
  const lineOf = (x: any) => x.bill_item_id ?? x.line_item_id ?? x.bill_line_item_id;
  const amtOf = (x: any) => x.allocated_amount ?? x.amount;
  const add = (lc: any, fx: number) => {
    const allocs = lc?.cost_allocations ?? lc?.allocations;
    if (Array.isArray(allocs)) { for (const a of allocs) put(lineOf(a), amtOf(a), fx); return true; }
    if (lc && lineOf(lc) != null) { put(lineOf(lc), amtOf(lc), fx); return true; }
    return false;
  };
  for (const lc of [...(bill.allocated_landed_costs ?? []), ...(bill.landed_costs ?? bill.landedcosts ?? [])]) {
    const fx = lc?.reference_entity_type === "bill" ? await billFx(api, H, lc.reference_entity_id) : 1;
    if (add(lc, fx)) continue;
    if (!lc?.landed_cost_id) continue;
    try { add((await zget(`${api}/books/v3/bills/${bill.bill_id}/landedcosts/${lc.landed_cost_id}?organization_id=${ORG}`, H)).landed_cost, fx); await sleep(300); } catch (_e) { /* keep the supplier cost */ }
  }
  return m;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return out({ error: "post_only" }, 405);
  let body: { code?: string; action?: string; grant?: string; token?: string; item_id?: string };
  try { body = await req.json(); } catch { return out({ error: "bad_request" }, 400); }

  try {
    CFG = await config();
    const byCron = !body.code && !!body.token && body.token === CFG.report_token;
    if (!byCron) {
      const login = await rpc("clock_admin_login", { p_code: body.code ?? "" });
      if (login.error) return out({ error: login.error }, 401);
    }
    if (!CFG.zoho_client_id || !CFG.zoho_client_secret) return out({ error: "zoho_not_setup" });

    if (body.action === "connect") {
      const t = await token({ grant_type: "authorization_code", code: clean(body.grant) });
      if (!t.refresh_token) return out({ error: "zoho_grant_failed", detail: t.error ?? null });
      await rpc("clock_zoho_refresh_set", { p_token: t.refresh_token });
      return out({ ok: true });
    }

    if (body.action === "sync") {
      const refresh = await rpc("clock_zoho_refresh_get");
      if (!refresh) return out({ error: "zoho_not_connected" });
      const t = await token({ grant_type: "refresh_token", refresh_token: refresh });
      if (!t.access_token) return out({ error: "zoho_token_failed", detail: t.error ?? null });
      const api = t.api_domain ?? "https://www.zohoapis.com";
      const jobs: { zoho_id: string; number: string; name: string; total: number | null; ref?: string; stock?: unknown }[] = [];
      const H = { headers: { Authorization: `Zoho-oauthtoken ${t.access_token}` } };
      for (let page = 1; page <= 20; page++) {
        const r = await fetch(`${api}/books/v3/salesorders?organization_id=${ORG}&filter_by=Status.Open&per_page=200&page=${page}`,
          { headers: { Authorization: `Zoho-oauthtoken ${t.access_token}` } });
        const d = await r.json();
        if (d.code !== 0) return out({ error: "zoho_api_failed", detail: d.message ?? null });
        for (const so of d.salesorders ?? []) {
          const name = [clean(so.salesorder_number), clean(so.customer_name), clean(so.reference_number)].filter(Boolean).join(" · ");
          jobs.push({ zoho_id: String(so.salesorder_id), number: clean(so.salesorder_number), name, total: typeof so.total === "number" ? so.total : null, ref: clean(so.reference_number) });
        }
        if (!d.page_context?.has_more_page) break;
      }
      // ---- job materials in physical stock (item name / SKU carries the SO number or the quote number)
      let stockErr: string | null = null;
      let valueNote: string | null = null;
      try { valueNote = await stockScan(api, H, jobs); } catch (e) { stockErr = String((e as Error).message ?? e); }
      const res = await rpc("clock_service_sync_jobs", { p_jobs: jobs.map(({ ref: _r, ...j }) => j), p_with_stock: !stockErr });
      return out({ ...res, stock_error: stockErr, value_note: valueNote });
    }
    if (body.action === "probe" && body.item_id) { // read-only check of where an item's landed value comes from
      const refresh = await rpc("clock_zoho_refresh_get");
      const t = await token({ grant_type: "refresh_token", refresh_token: refresh });
      const api = t.api_domain ?? "https://www.zohoapis.com", H = { headers: { Authorization: `Zoho-oauthtoken ${t.access_token}` } };
      const r: Record<string, unknown> = {};
      try { r.valuation = (await valuation(api, H)).get(String(body.item_id)) ?? null; } catch (e) { r.valuation_error = String((e as Error).message ?? e); }
      try {
        const bl = await zget(`${api}/books/v3/bills?organization_id=${ORG}&item_id=${body.item_id}&per_page=5`, H);
        const bills: unknown[] = [];
        for (const x of bl.bills ?? []) {
          const b = (await zget(`${api}/books/v3/bills/${x.bill_id}?organization_id=${ORG}`, H)).bill;
          bills.push({ number: b.bill_number, fx: b.exchange_rate, allocated_landed_costs: b.allocated_landed_costs, landed: Object.fromEntries(await landed(api, H, b)),
            lines: (b.line_items ?? []).filter((l: any) => String(l.item_id) === String(body.item_id)).map((l: any) => ({ id: l.line_item_id, total: l.item_total, qty: l.quantity, keys: Object.keys(l) })) });
        }
        r.bills = bills;
      } catch (e) { r.bill_error = String((e as Error).message ?? e); }
      return out(r);
    }
    return out({ error: "bad_action" }, 400);
  } catch (e) {
    return out({ error: "server_error", detail: String((e as Error).message ?? e) }, 500);
  }
});
