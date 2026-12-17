// Apex Clock: pull open Sales Orders from Zoho Books into the jobs list.
// POST { code, action: "sync" }            -> reads open sales orders, updates jobs
// POST { code, action: "connect", grant }  -> swaps a Zoho Self Client grant code for a refresh token
// Secrets: ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET (optional ZOHO_ORG_ID, ZOHO_ACCOUNTS_URL)
const ORG = Deno.env.get("ZOHO_ORG_ID") ?? "754195897"; // Apex Group Ltd
const ACCOUNTS = Deno.env.get("ZOHO_ACCOUNTS_URL") ?? "https://accounts.zoho.com";
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error((body && body.message) || `database error ${r.status}`);
  return body;
}

async function token(params: Record<string, string>) {
  const r = await fetch(`${ACCOUNTS}/oauth/v2/token`, {
    method: "POST",
    body: new URLSearchParams({
      client_id: Deno.env.get("ZOHO_CLIENT_ID") ?? "",
      client_secret: Deno.env.get("ZOHO_CLIENT_SECRET") ?? "",
      ...params,
    }),
  });
  return await r.json();
}

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return out({ error: "post_only" }, 405);
  let body: { code?: string; action?: string; grant?: string };
  try { body = await req.json(); } catch { return out({ error: "bad_request" }, 400); }

  try {
    const login = await rpc("clock_admin_login", { p_code: body.code ?? "" });
    if (login.error) return out({ error: login.error }, 401);
    if (!Deno.env.get("ZOHO_CLIENT_ID") || !Deno.env.get("ZOHO_CLIENT_SECRET")) return out({ error: "zoho_not_setup" });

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
      const jobs: { zoho_id: string; number: string; name: string }[] = [];
      for (let page = 1; page <= 20; page++) {
        const r = await fetch(`${api}/books/v3/salesorders?organization_id=${ORG}&filter_by=Status.Open&per_page=200&page=${page}`,
          { headers: { Authorization: `Zoho-oauthtoken ${t.access_token}` } });
        const d = await r.json();
        if (d.code !== 0) return out({ error: "zoho_api_failed", detail: d.message ?? null });
        for (const so of d.salesorders ?? []) {
          const name = [clean(so.salesorder_number), clean(so.customer_name), clean(so.reference_number)].filter(Boolean).join(" · ");
          jobs.push({ zoho_id: String(so.salesorder_id), number: clean(so.salesorder_number), name });
        }
        if (!d.page_context?.has_more_page) break;
      }
      const res = await rpc("clock_admin_sync_jobs", { p_code: body.code, p_jobs: jobs });
      return out(res);
    }
    return out({ error: "bad_action" }, 400);
  } catch (e) {
    return out({ error: "server_error", detail: String((e as Error).message ?? e) }, 500);
  }
});
