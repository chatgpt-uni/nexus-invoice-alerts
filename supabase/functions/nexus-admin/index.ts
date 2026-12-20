// NEXUS — nexus-admin
// Super-admin only: add sign-in accounts, change role, reset password, deactivate / reactivate.
// V1.7: also "forgot" — anyone can ask for a reset link for an active @univariety.com NEXUS account; it is emailed
// to that address only (through the Gmail script), and the answer never says whether the account exists.
// Uses the service role key, which Supabase provides to functions automatically (never sent to the browser).
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { ...CORS, "Content-Type": "application/json" } });
const EMAIL = /^[^\s@]+@univariety\.com$/;
const SITE = "https://nexus-invoicealerts.netlify.app";
const FORGOT_OK = "If this is an active NEXUS login, a reset link has been emailed to it. The link works once and expires in 1 hour.";

export async function handle(req: Request, env: (k: string) => string | undefined = (k) => Deno.env.get(k), make = createClient): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ ok: false, error: "Use POST" });
  try {
    // V1.7 "Forgot password?" — no sign-in needed
    const pre = await req.clone().json().catch(() => ({} as Record<string, unknown>));
    if (pre.action === "forgot") return await forgot(String(pre.email || "").trim().toLowerCase(), env, make);
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return reply({ ok: false, error: "Not signed in" });
    const admin = make(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { data: u, error: ue } = await admin.auth.getUser(token);
    if (ue || !u?.user) return reply({ ok: false, error: "Your session has expired — sign in again." });
    const { data: me } = await admin.from("profiles").select("role, active").eq("id", u.user.id).maybeSingle();
    if (!me || !me.active || me.role !== "super") return reply({ ok: false, error: "Only the super admin can manage users." });

    let b: Record<string, unknown>;
    try { b = await req.json(); } catch { return reply({ ok: false, error: "Bad request" }); }
    const action = String(b.action || "");
    const email = String(b.email || "").trim().toLowerCase();
    const list = async () => (await admin.from("profiles").select("email, name, role, active, must_change").order("name")).data || [];

    if (action === "list") return reply({ ok: true, profiles: await list() });
    // V1.7 NEXUS API keys (read-only access for other systems). The key is shown once; only its SHA-256 hash is kept.
    const keyList = async () => {
      const { data: ks } = await admin.from("nexus_api_keys").select("id, name, prefix, created_by, created_at, revoked_at, revoked_by, last_used_at").order("created_at", { ascending: false });
      const { data: lg } = await admin.from("nexus_api_log").select("key_id, at, resource, ok, rows, note").order("at", { ascending: false }).limit(50);
      return { keys: ks || [], log: lg || [] };
    };
    if (action === "keys") return reply({ ok: true, ...(await keyList()) });
    if (action === "key-create") {
      const name = String(b.name || "").trim().slice(0, 60);
      if (!name) return reply({ ok: false, error: "Give the key a name (e.g. Argus)." });
      const raw = crypto.getRandomValues(new Uint8Array(32));
      const key = "nxk_" + btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map(x => x.toString(16).padStart(2, "0")).join("");
      const { error } = await admin.from("nexus_api_keys").insert({ name, prefix: key.slice(0, 10), key_hash: hash, created_by: u.user.email });
      if (error) return reply({ ok: false, error: "Couldn’t save the key: " + error.message });
      return reply({ ok: true, key, ...(await keyList()) });
    }
    if (action === "key-revoke") {
      const id = String(b.id || "");
      const { error } = await admin.from("nexus_api_keys").update({ revoked_at: new Date().toISOString(), revoked_by: u.user.email }).eq("id", id).is("revoked_at", null);
      if (error) return reply({ ok: false, error: error.message });
      return reply({ ok: true, ...(await keyList()) });
    }
    if (!EMAIL.test(email)) return reply({ ok: false, error: "Login must be an @univariety.com email address." });

    if (action === "create") {
      const name = String(b.name || "").trim(), role = String(b.role || ""), password = String(b.password || "");
      if (!name) return reply({ ok: false, error: "Enter the name." });
      if (role !== "admin") return reply({ ok: false, error: "Role must be Admin." });
      if (password.length < 8) return reply({ ok: false, error: "Temporary password must be at least 8 characters." });
      const { data: ex } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
      if (ex) return reply({ ok: false, error: "An account with this email already exists." });
      const { data: cu, error: ce } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
      if (ce || !cu?.user) return reply({ ok: false, error: "Could not create the login: " + (ce?.message || "unknown error") });
      const { error: pe } = await admin.from("profiles").insert({ id: cu.user.id, email, name, role, active: true, must_change: true });
      if (pe) { await admin.auth.admin.deleteUser(cu.user.id); return reply({ ok: false, error: "Could not save the profile: " + pe.message }); }
      return reply({ ok: true, profiles: await list() });
    }

    const { data: t } = await admin.from("profiles").select("id, role").eq("email", email).maybeSingle();
    if (!t) return reply({ ok: false, error: "No NEXUS account with this email." });
    if (t.role === "super") return reply({ ok: false, error: "The super admin account can't be changed here." });

    if (action === "role") {
      const role = String(b.role || "");
      if (role !== "admin") return reply({ ok: false, error: "Role must be Admin." });
      const { error } = await admin.from("profiles").update({ role }).eq("id", t.id);
      if (error) return reply({ ok: false, error: error.message });
    } else if (action === "password") {
      const password = String(b.password || "");
      if (password.length < 8) return reply({ ok: false, error: "Temporary password must be at least 8 characters." });
      const { error } = await admin.auth.admin.updateUserById(t.id, { password });
      if (error) return reply({ ok: false, error: error.message });
      await admin.from("profiles").update({ must_change: true }).eq("id", t.id);
    } else if (action === "active") {
      const active = !!b.active;
      const { error } = await admin.auth.admin.updateUserById(t.id, { ban_duration: active ? "none" : "876000h" });
      if (error) return reply({ ok: false, error: error.message });
      await admin.from("profiles").update({ active }).eq("id", t.id);
    } else return reply({ ok: false, error: "Unknown action" });

    return reply({ ok: true, profiles: await list() });
  } catch (e) {
    return reply({ ok: false, error: "User service error: " + ((e as Error)?.message || String(e)) });
  }
}

async function forgot(email: string, env: (k: string) => string | undefined, make: typeof createClient): Promise<Response> {
  if (!EMAIL.test(email)) return reply({ ok: false, error: "Enter your @univariety.com email address." });
  const admin = make(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: p } = await admin.from("profiles").select("id, name, active").eq("email", email).maybeSingle();
  if (!p || !p.active) return reply({ ok: true, message: FORGOT_OK });          // same answer: never reveal who has an account
  // at most one link every 5 minutes per account
  const key = "pwreset/" + p.id;
  const { data: last } = await admin.from("nexus_kv").select("value").eq("path", key).maybeSingle();
  if (last && last.value && Date.now() - Number((last.value as Record<string, unknown>).at || 0) < 5 * 60 * 1000) return reply({ ok: true, message: FORGOT_OK });
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: SITE + "/" } });
  if (error || !link?.properties?.action_link) return reply({ ok: false, error: "Couldn’t create the reset link. Ask the super admin to set a new password for you." });
  // send the link through NEXUS's own address (/sb), so it works on networks that block supabase.co
  const action = link.properties.action_link.replace(/^https:\/\/[^/]+/, SITE + "/sb");
  const url = env("NEXUS_SCRIPT_URL"), secret = env("NEXUS_SCRIPT_SECRET");
  if (!url || !secret) return reply({ ok: false, error: "Email isn’t set up on the server. Ask the super admin to set a new password for you." });
  const body = `Hi ${p.name || ""},\n\nSomeone (hopefully you) asked to reset your NEXUS password.\n\nOpen this link to choose a new password. It works once and expires in 1 hour:\n${action}\n\nIf you didn't ask for this, ignore this email — your password stays the same.\n\nNEXUS · Client Success Operations, Univariety`;
  try {
    const r = await fetch(url, { method: "POST", body: JSON.stringify({ action: "system", kind: "password-reset", to: email, body, secret, user: email }), redirect: "follow" });
    const j = await r.json().catch(() => ({ ok: false }));
    if (!j.ok) return reply({ ok: false, error: "Couldn’t send the reset email. Ask the super admin to set a new password for you." });
  } catch { return reply({ ok: false, error: "Couldn’t reach the email service. Ask the super admin to set a new password for you." }); }
  await admin.from("nexus_kv").upsert([{ path: key, value: { at: Date.now() } }], { onConflict: "path" });
  return reply({ ok: true, message: FORGOT_OK });
}

// start the function (tests import this file with NEXUS_TEST set, so the server is not started)
if (!(globalThis as Record<string, unknown>).NEXUS_TEST) Deno.serve((req) => handle(req));
