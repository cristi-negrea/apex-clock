export const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
export async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error((body && body.message) || `database error ${r.status}`);
  return body;
}
// Values saved in the admin Settings page win; Edge Function secrets are the fallback.
export async function config(): Promise<Record<string, string>> {
  const c = (await rpc("clock_service_config")) ?? {};
  const env = (k: string) => Deno.env.get(k) ?? "";
  return {
    zoho_client_id: c.zoho_client_id || env("ZOHO_CLIENT_ID"),
    zoho_client_secret: c.zoho_client_secret || env("ZOHO_CLIENT_SECRET"),
    smtp_user: c.smtp_user || env("SMTP_USER"),
    smtp_pass: c.smtp_pass || env("SMTP_PASS"),
    report_to: c.report_to || "",
    report_token: c.report_token || "",
  };
}
