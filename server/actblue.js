// Zayas for Niagara: brings ActBlue gifts into the office's Donations tab.
// Uses ActBlue's CSV API (read-only reports): ask for a report, wait for it, download it, record each gift once
// by its receipt ID. Refunds found in the refunds report are marked on the gift. Nothing here writes to ActBlue.
//
// The credential (a client UUID and a client secret, made in ActBlue under Admin → API Credentials) is saved by an
// admin in the office's Settings → Connections, encrypted like every other key. Until both are saved this stays off.
// ActBlue keeps a report for two hours, so asking more often than that returns the same rows: the timer runs every
// two hours, and "Sync now" within two hours of the last run may show nothing new.

const API = process.env.ACTBLUE_API || "https://secure.actblue.com/api/v1";
const SINCE = process.env.ACTBLUE_SINCE || "2026-12-01";   // the form was made 2026-12-05
const EVERY = 2 * 60 * 60 * 1000;
const TZ = "America/New_York";

// A CSV into rows of fields. Handles quotes, doubled quotes and line breaks inside a field.
function parseCsv(t) {
  const rows = []; let row = [], f = "", q = false;
  t = String(t).replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(f); f = ""; if (row.length > 1 || row[0] !== "") rows.push(row); row = []; }
    else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
// Column names ActBlue uses, with the alternates its field list gives.
const COLUMNS = {
  receipt: ["receiptid"], lineitem: ["lineitemid"], date: ["date", "paymentdate", "paidat"], amount: ["amount"], fee: ["fee"],
  first: ["donorfirstname"], last: ["donorlastname"], addr1: ["donoraddr1"], addr2: ["donoraddr2"], city: ["donorcity"], state: ["donorstate"], zip: ["donorzip"],
  email: ["donoremail"], phone: ["donorphone"], employer: ["donoremployer"], occupation: ["donoroccupation"], refcode: ["referencecode", "refcode"],
  refundDate: ["refunddate", "refundedat", "refundedon", "daterefunded"],
};
function readReport(csv) {
  const rows = parseCsv(csv); if (!rows.length) return [];
  const head = rows[0].map(norm), at = {};
  for (const [k, names] of Object.entries(COLUMNS)) { const j = names.map(n => head.indexOf(n)).find(i => i >= 0); if (j != null) at[k] = j; }
  if (at.receipt == null && at.lineitem == null) throw new Error("ActBlue's report has no Receipt ID column, so gifts can't be matched.");
  return rows.slice(1).map(r => { const o = {}; for (const k in at) o[k] = String(r[at[k]] || "").trim(); return o; });
}
// "2026-12-10 19:46:50 -0500", "2026-12-10T19:46:50-05:00" or "12/10/2026": the calendar day as written.
function dayOf(s) {
  let m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = String(s || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}
const money = v => { const n = Number(String(v == null ? "" : v).replace(/[$,\s]/g, "")); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
const today = (plus = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(Date.now() + plus * 864e5));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A thank-you email goes only to gifts made in the last few days, so a first sync or a catch-up never writes to old donors.
const THANK_WITHIN_DAYS = 7;
module.exports = function actblue({ pool, json, store, clean, email }) {
  let running = null;

  async function creds() {
    const [id, secret] = await Promise.all([store.secret("actblue_client_uuid"), store.secret("actblue_client_secret")]);
    return id && secret ? { id, secret } : null;
  }
  async function status() {
    const r = await pool.query("select value from app_settings where key = 'actblue_sync' and not secret");
    try { return r.rows[0] ? JSON.parse(r.rows[0].value) : null; } catch { return null; }
  }
  async function saveStatus(s, by) {
    await pool.query(`insert into app_settings (key, value, secret, updated_by, updated_at) values ('actblue_sync', $1, false, $2, now())
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [JSON.stringify(s), by || "timer"]);
  }

  // One report, start to finish. Waits up to four minutes for ActBlue to build it.
  async function report(c, type, from, to) {
    const auth = { Authorization: "Basic " + Buffer.from(c.id + ":" + c.secret).toString("base64"), Accept: "application/json" };
    const made = await fetch(API + "/csvs", { method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ csv_type: type, date_range_start: from, date_range_end: to }) });
    if (made.status === 401 || made.status === 403) throw new Error("ActBlue turned the credential down. Check the client UUID and secret in Settings.");
    if (made.status === 429) throw new Error("ActBlue asked us to slow down. Try again in ten minutes.");
    if (made.status !== 202) { const b = await made.json().catch(() => ({})); throw new Error("ActBlue would not make the report: " + ((b.errors && b.errors[0] && b.errors[0].message) || made.status)); }
    const { id } = await made.json();
    for (let i = 0; i < 80; i++) {
      await sleep(i < 10 ? 1500 : 3000);
      const got = await fetch(API + "/csvs/" + encodeURIComponent(id), { headers: auth });
      if (got.status !== 200) throw new Error("ActBlue's report could not be checked (" + got.status + ").");
      const b = await got.json();
      if (b.download_url) {
        const file = await fetch(b.download_url);   // presigned: no credential on this one
        if (!file.ok) throw new Error("ActBlue's report could not be downloaded (" + file.status + ").");
        return readReport(await file.text());
      }
    }
    throw new Error("ActBlue's report was not ready after four minutes. It will be tried again later.");
  }

  async function run(by) {
    const c = await creds(); if (!c) return { off: true };
    const from = SINCE, to = today(1);
    const out = { at: new Date().toISOString(), ok: true, added: 0, refunded: 0, seen: 0, by: by || "timer" };
    try {
      const paid = await report(c, "paid_contributions", from, to);
      const back = await report(c, "refunded_contributions", from, to);
      const fresh = [];
      const db = await pool.connect();
      try {
        await db.query("begin");
        const put = async (g, refundedOn) => {
          const ref = g.receipt || g.lineitem, day = dayOf(g.date), amount = money(g.amount);
          if (!ref || !day || !(amount > 0)) return 0;
          const fee = money(g.fee || 0);
          const r = await db.query(`insert into donations (received_on, amount, fee, method, source_ref, contributor_type, first_name, last_name, address, city, state, zip, email, phone,
              employer, occupation, refunded, refunded_on, notes)
            values ($1,$2,$3,'actblue',$4,'individual',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
            on conflict (method, source_ref) where source_ref <> '' do nothing returning id`,
            [day, amount, fee >= 0 ? fee : 0, clean(ref, 80), clean(g.first, 80), clean(g.last, 80), clean([g.addr1, g.addr2].filter(Boolean).join(", "), 200), clean(g.city, 80),
              clean(g.state, 20).toUpperCase(), clean(g.zip, 12), clean(g.email, 200).toLowerCase(), clean(g.phone, 40), clean(g.employer, 120), clean(g.occupation, 120),
              !!refundedOn, refundedOn || null, g.refcode ? "Came through the link tagged: " + clean(g.refcode, 80) : ""]);
          if (r.rowCount && !refundedOn && g.email && Date.now() - new Date(day + "T12:00:00Z") < THANK_WITHIN_DAYS * 864e5)
            fresh.push({ ref, email: clean(g.email, 200).toLowerCase(), name: clean(g.first, 80), amount });
          return r.rowCount;
        };
        for (const g of paid) { out.seen++; out.added += await put(g, null); }
        for (const g of back) {
          const ref = g.receipt || g.lineitem; if (!ref) continue;
          const i = fresh.findIndex(f => f.ref === ref); if (i >= 0) fresh.splice(i, 1);   // refunded already: no thank-you
          const on = dayOf(g.refundDate) || today();
          const r = await db.query("update donations set refunded = true, refunded_on = coalesce(refunded_on, $2), updated_at = now() where method = 'actblue' and source_ref = $1 and not refunded returning id", [clean(ref, 80), on]);
          if (r.rowCount) out.refunded++; else out.refunded += await put(g, on);
        }
        await db.query("commit");
      } catch (e) { await db.query("rollback").catch(() => {}); throw e; } finally { db.release(); }
      // Only after the gifts are saved. A gift is thanked once: the next sync finds it already there.
      if (email) for (const g of fresh) if (await email.sendDonationThanks(g)) out.thanked = (out.thanked || 0) + 1;
    } catch (e) {
      out.ok = false; out.error = e.message; console.error("[actblue]", e.message);
    }
    await saveStatus(out, by).catch(e => console.error("[actblue] status:", e.message));
    if (out.ok) console.log("[actblue] sync:", out.seen, "in the report,", out.added, "new,", out.refunded, "refunded,", out.thanked || 0, "thanked");
    return out;
  }
  // One sync at a time; a second request joins the one in flight.
  const sync = by => running || (running = run(by).finally(() => { running = null; }));

  if (!process.env.ACTBLUE_NO_TIMER) {
    setTimeout(() => sync().catch(() => {}), 60 * 1000).unref();
    setInterval(() => sync().catch(() => {}), EVERY).unref();
  }

  return async function route(req, res, url, who) {
    const p = url.pathname;
    if (req.method === "GET" && p === "/api/office/actblue") return json(res, 200, { connected: !!(await creds()), running: !!running, last: await status() });
    if (req.method === "POST" && p === "/api/office/actblue/sync") {
      const r = await sync(who.email);
      if (r.off) return json(res, 400, { error: "ActBlue isn't connected yet. An admin adds the two keys in Settings." });
      return r.ok ? json(res, 200, r) : json(res, 502, { error: r.error });
    }
    return false;
  };
};
module.exports.readReport = readReport;
module.exports.dayOf = dayOf;
