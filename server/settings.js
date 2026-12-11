// The office's Settings tab (admins only): team members and invites, saved connections (API keys),
// and the wording and on/off switch of each automatic email.
//
// Keys are stored encrypted (AES-256-GCM) with SETTINGS_SECRET from the server's settings file, so the
// database alone doesn't reveal them. The office only ever shows the last few characters of a saved key.
// Invites: a 7-day, single-use link. The person sets their own password; nobody else ever sees it.
const crypto = require("crypto");

const SITE = process.env.PUBLIC_URL || "https://westside2027.com";
const sha = t => crypto.createHash("sha256").update(t).digest("hex");
const ROLES = ["admin", "staff"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Connections the office can hold. env is the older server-file setting, used until a key is saved here.
const CONNECTIONS = {
  resend_api_key: { group: "email", label: "Resend key", what: "From resend.com. Use a send-only key.", env: "RESEND_API_KEY", check: v => /^re_[A-Za-z0-9_]{10,}$/.test(v) ? "" : "A Resend key starts with re_." },
  actblue_client_uuid: { group: "actblue_report", label: "Client UUID", what: "First half of the credential, from Admin → API Credentials in ActBlue.", env: "ACTBLUE_CLIENT_UUID",
    check: v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? "" : "The client UUID looks like 928759de-17a4-11eb-adc1-0242ac120002. Paste the UUID here and the secret in the row below." },
  actblue_client_secret: { group: "actblue_report", label: "Client secret", what: "Second half of the credential. ActBlue shows it once, when the credential is made.", env: "ACTBLUE_CLIENT_SECRET",
    check: v => v.length >= 12 && !/\s/.test(v) ? "" : "Paste the client secret ActBlue showed when the credential was made." },
  actblue_webhook_user: { group: "actblue_notice", label: "Username", what: "A username you make up. Enter the same one in ActBlue when you create the webhook.", env: "ACTBLUE_WEBHOOK_USER", noun: "username",
    check: v => /^[^\s:]{4,80}$/.test(v) ? "" : "Use 4 or more characters, with no spaces or colons." },
  actblue_webhook_password: { group: "actblue_notice", label: "Password", what: "A long password you make up, used only for this. Enter the same one in ActBlue.", env: "ACTBLUE_WEBHOOK_PASSWORD", noun: "password",
    check: v => v.length >= 16 && !/\s/.test(v) ? "" : "Use 16 or more characters, with no spaces." },
};
// How the Connections section groups them: one card per service, connected once every key in it is saved.
const GROUPS = [
  { key: "email", label: "Email", what: "Sends the campaign's emails through Resend: invites, and thanks for pledging, RSVPs and gifts." },
  { key: "actblue_report", label: "ActBlue report", what: "Reads ActBlue's report every two hours and brings gifts, fees and refunds into the Donations tab. It can only read." },
  { key: "actblue_notice", label: "ActBlue instant notices", what: "ActBlue tells the office the moment a gift is made, so it shows in Donations and the thank-you email goes out right away. In ActBlue, create a webhook of type \"ActBlue Default\" with the address below and this username and password.",
    address: SITE + "/api/office/actblue/webhook" },
];

function cipherKey() {
  const hex = process.env.SETTINGS_SECRET || "";
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("The server is missing SETTINGS_SECRET, so keys can't be saved yet.");
  return Buffer.from(hex, "hex");
}
function encrypt(text) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", cipherKey(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}
function decrypt(stored) {
  const [v, iv, tag, enc] = String(stored).split(":");
  if (v !== "v1") return "";
  const d = crypto.createDecipheriv("aes-256-gcm", cipherKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}

// Read side, used by email.js and the routes below.
function makeStore(pool, TEMPLATES) {
  const cache = new Map();
  async function secret(name) {
    const hit = cache.get(name);
    if (hit && Date.now() - hit.at < 30000) return hit.v;
    const r = await pool.query("select value from app_settings where key = $1 and secret", [name]);
    let v = "";
    if (r.rows[0] && r.rows[0].value) { try { v = decrypt(r.rows[0].value); } catch (e) { console.error("[settings] can't read", name, e.message); } }
    if (!v && CONNECTIONS[name] && CONNECTIONS[name].env) v = process.env[CONNECTIONS[name].env] || "";
    cache.set(name, { v, at: Date.now() });
    return v;
  }
  async function template(key) {
    const r = await pool.query("select enabled, subject, fields, updated_by, updated_at from email_templates where key = $1", [key]);
    const row = r.rows[0] || { enabled: false, subject: "", fields: {} };
    if (!TEMPLATES[key].canTurnOff) row.enabled = true;
    return row;
  }
  return { secret, template, forget: name => cache.delete(name) };
}

module.exports = function settings({ pool, json, readBody, clean, auth, email, store }) {
  const T = email.TEMPLATES;
  const body = async req => { try { return JSON.parse(await readBody(req, 40000) || "{}"); } catch { return null; } };
  const tok = () => crypto.randomBytes(32).toString("base64url");

  async function inviteSend(inv, token, by) {
    const m = await email.build("team_invite", { name: inv.name, inviter: by.name || by.email, link: SITE + "/office?invite=" + token });
    await email.send({ to: inv.email, ...m });
  }
  async function activeAdmins(exceptId) {
    const r = await pool.query("select count(*)::int n from office_users where role = 'admin' and not disabled and id <> $1", [exceptId || 0]);
    return r.rows[0].n;
  }

  // Before sign-in: open an invite link and set a password.
  async function publicRoute(req, res, url) {
    const p = url.pathname;
    if (req.method === "GET" && p === "/api/office/invite") {
      const t = String(url.searchParams.get("token") || "");
      const r = /^[A-Za-z0-9_-]{40,}$/.test(t) ? await pool.query(
        "select email, name, expires_at > now() as live, accepted_at is not null as used, revoked_at is not null as revoked from office_invites where token_hash = $1", [sha(t)]) : { rows: [] };
      const i = r.rows[0];
      if (!i || i.revoked) return json(res, 404, { error: "This invite link isn't valid. Ask the campaign for a new one." });
      if (i.used) return json(res, 410, { error: "This invite has already been used. Sign in with your email and password." });
      if (!i.live) return json(res, 410, { error: "This invite has expired. Ask the campaign to send a new one." });
      return json(res, 200, { email: i.email, name: i.name });
    }
    if (req.method === "POST" && p === "/api/office/invite/accept") {
      if (!auth.sameSite(req)) return json(res, 403, { error: "Not allowed." });
      const ip = auth.ipOf(req);
      if (auth.blocked(ip)) return json(res, 429, { error: "Too many tries. Wait 15 minutes and try again." });
      const b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      const t = String(b.token || ""), pw = String(b.password || "").slice(0, 200), name = clean(b.name, 120);
      if (pw.length < 12) return json(res, 400, { error: "Use at least 12 characters for your password." });
      const client = await pool.connect();
      try {
        await client.query("begin");
        const r = await client.query(`select id, email, role, name from office_invites where token_hash = $1 and accepted_at is null and revoked_at is null and expires_at > now() for update`, [sha(t)]);
        const inv = r.rows[0];
        if (!inv) { await client.query("rollback"); auth.fail(ip); return json(res, 410, { error: "This invite isn't valid any more. Ask the campaign for a new one." }); }
        const u = await client.query(`insert into office_users (email, name, password_hash, role) values ($1, $2, $3, $4)
          on conflict (email) do update set password_hash = excluded.password_hash, name = excluded.name, role = excluded.role, disabled = false returning id`,
          [inv.email.toLowerCase(), name || inv.name, auth.hashPassword(pw), inv.role]);
        await client.query("delete from office_sessions where user_id = $1", [u.rows[0].id]);
        await client.query("update office_invites set accepted_at = now() where id = $1", [inv.id]);
        await client.query("commit");
        await auth.startSession(req, res, u.rows[0].id);
        console.log("[settings] invite accepted by", inv.email);
        return json(res, 200, { ok: true });
      } catch (e) { await client.query("rollback").catch(() => {}); throw e; } finally { client.release(); }
    }
    return false;
  }

  // Signed in, admins only.
  async function route(req, res, url, who) {
    const p = url.pathname;
    if (!p.startsWith("/api/office/settings")) return false;
    if (who.role !== "admin") return json(res, 403, { error: "Only an admin can change settings." });
    let m;

    if (req.method === "GET" && p === "/api/office/settings") {
      const users = (await pool.query("select id, email, name, role, disabled, created_at, last_login_at from office_users order by disabled, lower(name), email")).rows;
      const invites = (await pool.query(`select id, email, name, role, invited_by, created_at, expires_at, expires_at < now() as expired
        from office_invites where accepted_at is null and revoked_at is null and created_at > now() - interval '30 days' order by created_at desc`)).rows;
      const saved = Object.fromEntries((await pool.query("select key, hint, updated_by, updated_at from app_settings where secret")).rows.map(r => [r.key, r]));
      const connections = Object.entries(CONNECTIONS).map(([key, c]) => ({
        key, group: c.group, noun: c.noun || "key", label: c.label, what: c.what,
        saved: !!saved[key], hint: saved[key] ? saved[key].hint : "", updated_by: saved[key] ? saved[key].updated_by : "", updated_at: saved[key] ? saved[key].updated_at : null,
        fromServerFile: !saved[key] && !!(c.env && process.env[c.env]),
      }));
      const emails = [];
      for (const key of Object.keys(T)) {
        const t = await store.template(key), w = email.withDefaults(key, t);
        emails.push({ key, label: T[key].label, when: T[key].when, canTurnOff: T[key].canTurnOff, vars: T[key].vars, enabled: t.enabled,
          subject: w.subject, fields: w.fields, defaults: { subject: T[key].subject, fields: Object.fromEntries(T[key].fields.map(f => [f.k, f.def])) },
          spec: T[key].fields.map(f => ({ k: f.k, label: f.label, long: !!f.long })), updated_by: t.updated_by || "", updated_at: t.updated_at || null });
      }
      return json(res, 200, { me: who, users, invites, connections, groups: GROUPS, emails, canSaveKeys: /^[0-9a-f]{64}$/i.test(process.env.SETTINGS_SECRET || "") });
    }

    // Team
    if (req.method === "POST" && p === "/api/office/settings/invites") {
      const b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      const inv = { email: clean(b.email, 200).toLowerCase(), name: clean(b.name, 120), role: ROLES.includes(b.role) ? b.role : "staff" };
      if (!EMAIL.test(inv.email)) return json(res, 400, { error: "Enter a valid email address." });
      const ex = await pool.query("select disabled from office_users where email = $1", [inv.email]);
      if (ex.rows[0] && !ex.rows[0].disabled) return json(res, 409, { error: inv.email + " already has access." });
      await pool.query("update office_invites set revoked_at = now() where lower(email) = $1 and accepted_at is null and revoked_at is null", [inv.email]);
      const token = tok();
      const r = await pool.query(`insert into office_invites (email, name, role, token_hash, invited_by, expires_at) values ($1,$2,$3,$4,$5, now() + interval '7 days') returning id`,
        [inv.email, inv.name, inv.role, sha(token), who.email]);
      const link = SITE + "/office?invite=" + token;
      try { await inviteSend(inv, token, who); return json(res, 200, { id: r.rows[0].id, sent: true, link }); }
      catch (e) { return json(res, 200, { id: r.rows[0].id, sent: false, link, error: e.message }); }
    }
    if (req.method === "POST" && (m = p.match(/^\/api\/office\/settings\/invites\/(\d+)\/resend$/))) {
      const r = await pool.query("select * from office_invites where id = $1 and accepted_at is null and revoked_at is null", [m[1]]);
      const inv = r.rows[0]; if (!inv) return json(res, 404, { error: "That invite is gone." });
      const token = tok();
      await pool.query("update office_invites set token_hash = $2, expires_at = now() + interval '7 days', invited_by = $3, created_at = now() where id = $1", [inv.id, sha(token), who.email]);
      const link = SITE + "/office?invite=" + token;
      try { await inviteSend(inv, token, who); return json(res, 200, { sent: true, link }); }
      catch (e) { return json(res, 200, { sent: false, link, error: e.message }); }
    }
    if (req.method === "DELETE" && (m = p.match(/^\/api\/office\/settings\/invites\/(\d+)$/))) {
      await pool.query("update office_invites set revoked_at = now() where id = $1 and accepted_at is null", [m[1]]);
      return json(res, 200, { ok: true });
    }
    if (req.method === "PUT" && (m = p.match(/^\/api\/office\/settings\/users\/(\d+)$/))) {
      const id = Number(m[1]), b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      const r = await pool.query("select id, role, disabled from office_users where id = $1", [id]);
      const u = r.rows[0]; if (!u) return json(res, 404, { error: "No such person." });
      const role = ROLES.includes(b.role) ? b.role : u.role, disabled = typeof b.disabled === "boolean" ? b.disabled : u.disabled;
      if (id === Number(who.id) && (disabled || role !== "admin")) return json(res, 400, { error: "You can't turn off or demote yourself. Ask another admin." });
      if ((role !== "admin" || disabled) && u.role === "admin" && !u.disabled && await activeAdmins(id) === 0) return json(res, 400, { error: "The office needs at least one admin." });
      await pool.query("update office_users set role = $2, disabled = $3 where id = $1", [id, role, disabled]);
      if (disabled) await pool.query("delete from office_sessions where user_id = $1", [id]);
      console.log("[settings]", who.email, "set user", id, role, disabled ? "off" : "on");
      return json(res, 200, { ok: true });
    }

    // Connections
    if ((m = p.match(/^\/api\/office\/settings\/connections\/([a-z_]+)$/)) && CONNECTIONS[m[1]]) {
      const key = m[1], c = CONNECTIONS[key];
      if (req.method === "DELETE") {
        await pool.query("delete from app_settings where key = $1", [key]); store.forget(key);
        console.log("[settings]", who.email, "removed", key);
        return json(res, 200, { ok: true });
      }
      if (req.method === "PUT") {
        const b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
        const v = String(b.value || "").trim();
        const bad = c.check ? c.check(v) : (v ? "" : "Paste the key.");
        if (bad) return json(res, 400, { error: bad });
        let enc; try { enc = encrypt(v); } catch (e) { return json(res, 500, { error: e.message }); }
        await pool.query(`insert into app_settings (key, value, secret, hint, updated_by, updated_at) values ($1,$2,true,$3,$4,now())
          on conflict (key) do update set value = excluded.value, secret = true, hint = excluded.hint, updated_by = excluded.updated_by, updated_at = now()`,
          [key, enc, v.slice(-4), who.email]);
        store.forget(key);
        console.log("[settings]", who.email, "saved", key);
        return json(res, 200, { ok: true });
      }
    }

    // Emails
    if ((m = p.match(/^\/api\/office\/settings\/emails\/([a-z_]+)(\/preview|\/test)?$/)) && T[m[1]]) {
      const key = m[1], t = T[key];
      const b = req.method === "GET" ? {} : await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      const draft = { subject: clean(b.subject, 200), fields: {} };
      for (const f of t.fields) if (typeof (b.fields || {})[f.k] === "string") draft.fields[f.k] = String(b.fields[f.k]).slice(0, 2000);
      const sample = key === "pledge_thanks" ? { name: (who.name || "Maria Lopez"), carry: true }
        : key === "rsvp_confirm" ? { name: (who.name || "Maria Lopez"), guests: 2, event: { slug: "example-event", title: "Coffee with Matthew on Grant Street",
            event_start: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10) + "T15:00:00Z", event_end: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10) + "T17:00:00Z", location: "220 Grant Street, Buffalo" } }
        : key === "donation_thanks" ? { name: (who.name || "Maria Lopez"), amount: 25, day: new Date().toISOString().slice(0, 10), ref: "AB123456789" }
        : { name: "Maria Lopez", inviter: who.name || who.email, link: SITE + "/office?invite=example" };
      if (req.method === "POST" && m[2] === "/preview") return json(res, 200, await email.build(key, sample, draft));
      if (req.method === "POST" && m[2] === "/test") {
        const msg = await email.build(key, sample, draft);
        try { await email.send({ to: who.email, ...msg, subject: "[Test] " + msg.subject }); return json(res, 200, { ok: true, to: who.email }); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === "PUT" && !m[2]) {
        const enabled = t.canTurnOff ? !!b.enabled : true;
        await pool.query(`insert into email_templates (key, enabled, subject, fields, updated_by, updated_at) values ($1,$2,$3,$4,$5,now())
          on conflict (key) do update set enabled = excluded.enabled, subject = excluded.subject, fields = excluded.fields, updated_by = excluded.updated_by, updated_at = now()`,
          [key, enabled, draft.subject || t.subject, JSON.stringify(draft.fields), who.email]);
        console.log("[settings]", who.email, "saved email", key, enabled ? "on" : "off");
        return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { error: "Not found." });
  }

  return { route, publicRoute };
};
module.exports.makeStore = makeStore;
module.exports.CONNECTIONS = CONNECTIONS;
