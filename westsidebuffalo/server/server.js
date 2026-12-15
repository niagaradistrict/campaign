// West Side Buffalo corridor map: reports service.
// People add what they know about the business corridors (a missing business, a wrong listing,
// a closed business, an empty storefront, a note). Every report waits for review and only
// approved reports are public. Contact details are optional and never leave this service.
//
// Kept apart from the campaign's sign-up service and from every Diversely system: own folder,
// own database, own database user.
//
// Env: DATABASE_URL (required), PORT (default 3012),
//      REVIEW_KEY (required to review; set it yourself, at least 16 characters),
//      STATIC_DIR (optional, local testing only: also serve the site's files from this folder).
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const PORT = Number(process.env.PORT) || 3012;
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const REVIEW_KEY = String(process.env.REVIEW_KEY || "");
const STATIC_DIR = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : "";

const clean = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const text = (v, max) => String(v == null ? "" : v).replace(/\r/g, "").trim().slice(0, max);
const KINDS = ["add", "fix", "closed", "empty", "note", "photo"];
const CATS = ["food", "shop", "service", "community"];
// The map covers the West Side around the Niagara District; reports from elsewhere are refused.
const BOX = { s: 42.885, n: 42.94, w: -78.925, e: -78.855 };

// At most 12 reports per address in 10 minutes.
const seen = new Map();
function tooMany(ip) {
  const now = Date.now(), list = (seen.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  list.push(now); seen.set(ip, list);
  if (seen.size > 5000) seen.clear();
  return list.length > 12;
}

function readBody(req, max = 20000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > max) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
function isReviewer(req) {
  const given = String(req.headers["x-review-key"] || "");
  if (REVIEW_KEY.length < 16 || given.length !== REVIEW_KEY.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(REVIEW_KEY));
}
// What the public sees of an approved report: no contact details, no ip.
const PHOTOS = "(select coalesce(array_agg(p.name order by p.id), '{}') from report_photos p where p.report_id = reports.id) as photos";
const PUBLIC = "id, kind, place_id, lat, lon, name, cat, type_label, address, note, created_at, " + PHOTOS;

// Photos come with a report: up to 3, already made smaller in the browser and sent as JPEG in base64.
// Only real JPEGs are kept. They are stored in the map's own database, next to the report.
const MAX_PHOTOS = 3, MAX_PHOTO = 1500000;
function photosFrom(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > MAX_PHOTOS) throw new Error("Send up to " + MAX_PHOTOS + " photos.");
  return list.map(x => {
    const buf = Buffer.from(String(x).replace(/^data:image\/jpeg;base64,/, ""), "base64");
    if (buf.length < 200 || buf.length > MAX_PHOTO || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw new Error("One of the photos could not be read. Try another photo.");
    return buf;
  });
}
async function savePhotos(db, reportId, bufs) {
  for (const buf of bufs)
    await db.query("insert into report_photos (report_id, name, bytes) values ($1, $2, $3)", [reportId, crypto.randomBytes(12).toString("hex"), buf]);
}
async function sendPhoto(res, name, approvedOnly) {
  const r = await pool.query(
    `select p.bytes from report_photos p join reports r on r.id = p.report_id where p.name = $1` + (approvedOnly ? ` and r.status = 'approved'` : ``), [name]);
  if (!r.rowCount) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": r.rows[0].bytes.length, "X-Content-Type-Options": "nosniff",
    "Cache-Control": approvedOnly ? "public, max-age=3600" : "private, no-store" });
  res.end(r.rows[0].bytes);
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };
function serveStatic(url, res) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith("/")) rel += "index.html";
  let file = path.join(STATIC_DIR, rel);
  if (!file.startsWith(STATIC_DIR)) { res.writeHead(403); return res.end(); }
  if (!path.extname(file) && fs.existsSync(file + ".html")) file += ".html";
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;

    if (req.method === "GET" && p === "/api/health") { await pool.query("select 1"); return send(res, 200, { ok: true }); }

    // Public: approved reports only.
    if (req.method === "GET" && p === "/api/reports") {
      const r = await pool.query(`select ${PUBLIC} from reports where status = 'approved' order by created_at`);
      return send(res, 200, { reports: r.rows });
    }

    // Public: a photo on an approved report.
    const ph = p.match(/^\/api\/reports\/photo\/([0-9a-f]{24})\.jpg$/);
    if (req.method === "GET" && ph) return sendPhoto(res, ph[1], true);

    // Public: send a report. It is stored as pending.
    if (req.method === "POST" && p === "/api/reports") {
      const ip = clean(req.headers["x-real-ip"] || req.socket.remoteAddress, 60);
      if (tooMany(ip)) return send(res, 429, { error: "Too many reports came from this connection. Try again in a few minutes." });
      let b = {};
      try { b = JSON.parse(await readBody(req, 7000000)) || {}; } catch { return send(res, 400, { error: "That could not be read." }); }
      if (clean(b.website, 200)) return send(res, 200, { ok: true });   // hidden field; bots fill it
      let photos = [];
      try { photos = photosFrom(b.photos); } catch (e) { return send(res, 400, { error: e.message }); }
      const kind = clean(b.kind, 10), lat = Number(b.lat), lon = Number(b.lon);
      if (!KINDS.includes(kind)) return send(res, 400, { error: "Choose what you are adding." });
      if (!(lat > BOX.s && lat < BOX.n && lon > BOX.w && lon < BOX.e)) return send(res, 400, { error: "That spot is outside the map." });
      const row = {
        kind, place_id: clean(b.place_id, 40), lat, lon,
        name: clean(b.name, 120), cat: CATS.includes(b.cat) ? b.cat : "", type_label: clean(b.type_label, 60),
        address: clean(b.address, 160), note: text(b.note, 1000),
        contact_name: clean(b.contact_name, 120), contact: clean(b.contact, 200),
      };
      if (kind === "add" && !row.name) return send(res, 400, { error: "Enter the name of the business." });
      if (kind === "photo" && !photos.length) return send(res, 400, { error: "Choose a photo." });
      if ((kind === "fix" || kind === "closed" || kind === "photo") && !row.place_id) return send(res, 400, { error: "Pick the listing this is about." });
      if ((kind === "note" || kind === "fix") && !row.note && !row.name) return send(res, 400, { error: "Write what should change." });
      const db = await pool.connect();
      try {
        await db.query("begin");
        const ins = await db.query(
          `insert into reports (kind, place_id, lat, lon, name, cat, type_label, address, note, contact_name, contact, ip, user_agent)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
          [row.kind, row.place_id, row.lat, row.lon, row.name, row.cat, row.type_label, row.address, row.note,
           row.contact_name, row.contact, ip, clean(req.headers["user-agent"], 300)]);
        await savePhotos(db, ins.rows[0].id, photos);
        await db.query("commit");
      } catch (e) { await db.query("rollback").catch(() => {}); throw e; } finally { db.release(); }
      return send(res, 200, { ok: true });
    }

    // Review: a photo on any report, waiting or not.
    const rph = p.match(/^\/api\/review\/photo\/([0-9a-f]{24})\.jpg$/);
    if (req.method === "GET" && rph) {
      if (!isReviewer(req)) return send(res, 401, { error: "Review key needed." });
      return sendPhoto(res, rph[1], false);
    }

    // Review: list what is waiting (or another status), with contact details.
    if (req.method === "GET" && p === "/api/review") {
      if (!isReviewer(req)) return send(res, 401, { error: "Review key needed." });
      const status = ["pending", "approved", "rejected"].includes(url.searchParams.get("status")) ? url.searchParams.get("status") : "pending";
      const r = await pool.query(
        `select id, created_at, kind, place_id, lat, lon, name, cat, type_label, address, note, contact_name, contact, status, review_note, ${PHOTOS}
         from reports where status = $1 order by created_at desc limit 500`, [status]);
      const c = await pool.query(`select status, count(*)::int as n from reports group by status`);
      return send(res, 200, { reports: r.rows, counts: Object.fromEntries(c.rows.map(x => [x.status, x.n])) });
    }

    // Review: the campaign adds something to the map itself. Goes up approved.
    if (req.method === "POST" && p === "/api/review/new") {
      if (!isReviewer(req)) return send(res, 401, { error: "Review key needed." });
      let b = {};
      try { b = JSON.parse(await readBody(req)) || {}; } catch { return send(res, 400, { error: "That could not be read." }); }
      const kind = clean(b.kind, 10), lat = Number(b.lat), lon = Number(b.lon);
      if (!["add", "empty", "note"].includes(kind)) return send(res, 400, { error: "Choose what you are adding." });
      if (!(lat > BOX.s && lat < BOX.n && lon > BOX.w && lon < BOX.e)) return send(res, 400, { error: "Put the pin inside the map." });
      const row = [kind, lat, lon, clean(b.name, 120), CATS.includes(b.cat) ? b.cat : "", clean(b.type_label, 60), clean(b.address, 160), text(b.note, 1000)];
      if (kind === "add" && !row[3]) return send(res, 400, { error: "Enter the name of the business." });
      if (kind === "note" && !row[7]) return send(res, 400, { error: "Write the note." });
      const r = await pool.query(
        `insert into reports (kind, lat, lon, name, cat, type_label, address, note, status, reviewed_at, review_note, ip)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'approved',now(),'Added by the campaign','campaign') returning id`, row);
      return send(res, 200, { ok: true, id: r.rows[0].id });
    }

    // Review: approve, reject, or put back to pending. Text can be corrected on the way.
    const m = p.match(/^\/api\/review\/(\d+)$/);
    if (req.method === "POST" && m) {
      if (!isReviewer(req)) return send(res, 401, { error: "Review key needed." });
      let b = {};
      try { b = JSON.parse(await readBody(req)) || {}; } catch { return send(res, 400, { error: "That could not be read." }); }
      const status = clean(b.status, 10);
      if (!["pending", "approved", "rejected"].includes(status)) return send(res, 400, { error: "Unknown status." });
      const sets = ["status = $2", "reviewed_at = now()", "review_note = $3"], vals = [m[1], status, clean(b.review_note, 300)];
      for (const [k, max] of [["name", 120], ["type_label", 60], ["address", 160]])
        if (typeof b[k] === "string") { vals.push(clean(b[k], max)); sets.push(`${k} = $${vals.length}`); }
      if (typeof b.note === "string") { vals.push(text(b.note, 1000)); sets.push(`note = $${vals.length}`); }
      if (CATS.includes(b.cat)) { vals.push(b.cat); sets.push(`cat = $${vals.length}`); }
      const la = Number(b.lat), lo = Number(b.lon);   // a pin moved by the reviewer
      if (b.lat != null && b.lon != null && la > BOX.s && la < BOX.n && lo > BOX.w && lo < BOX.e) { vals.push(la, lo); sets.push(`lat = $${vals.length - 1}`, `lon = $${vals.length}`); }
      const r = await pool.query(`update reports set ${sets.join(", ")} where id = $1 returning id`, vals);
      // Photos the reviewer took off the report are deleted for good.
      const drop = Array.isArray(b.drop_photos) ? b.drop_photos.filter(x => /^[0-9a-f]{24}$/.test(x)) : [];
      if (r.rowCount && drop.length) await pool.query("delete from report_photos where report_id = $1 and name = any($2)", [m[1], drop]);
      return r.rowCount ? send(res, 200, { ok: true }) : send(res, 404, { error: "No such report." });
    }

    if (STATIC_DIR && req.method === "GET") return serveStatic(url, res);
    res.writeHead(404); res.end("Not found");
  } catch (e) {
    console.error("[map]", e.message);
    if (!res.headersSent) send(res, 500, { error: "That didn't go through. Try again." });
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`[westsidebuffalo] reports service on 127.0.0.1:${PORT}`));
