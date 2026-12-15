// Zayas for Niagara: sign-up service.
// Also POST /api/endorse (the /endorsements page), stored in endorsements for review.
// One form on the site since 2026-12-06: the join form (POST /api/join) now carries the pledge. The older pledge route
// (POST /api/pledge) still works. Originally two forms: the join form (POST /api/join) and the petition pledge
// (POST /api/pledge), both stored in the campaign's own database. The pages themselves are static files served by nginx.
// Kept apart from every Diversely system on purpose: own folder, own database,
// own database user. Supporter data never touches a business database.
//
// The campaign office (/office): people, donations, endorsements, in office.js, behind the same key.
// Also the News section: GET /api/news (published), and /api/news-admin/* for the editor page (/news-editor).
// The office and the editor need a signed-in office user (auth.js; logins made with add-user.js).
//
// Env: DATABASE_URL (required), PORT (default 3011),
//      MAP_API + MAP_REVIEW_KEY (the map's reports service and its REVIEW_KEY, so the office can review map reports),
//      COOKIE_SECURE=1 in production (sign-in cookie only over https),
//      MEDIA_DIR (where news photos are saved; nginx serves it at /media/),
//      ASSETS_DIR (the office's Assets files; private, never served by nginx; see assets.js),
//      STATS_DATABASE_URL + STATS_WEBSITE_ID (optional: the campaign's own Umami database, read-only, for the Overview's Website panel; see stats.js),
//      ACTBLUE_* are not needed here: the ActBlue credential is saved in the office (Settings → Connections); see actblue.js,
//      STATIC_DIR (optional, local testing only: also serve the site's files from this folder).
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const PORT = Number(process.env.PORT) || 3011;
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });

const clean = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// At most 5 sign-ups per address in 10 minutes.
const seen = new Map();
function tooMany(ip) {
  const now = Date.now(), list = (seen.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  list.push(now); seen.set(ip, list);
  if (seen.size > 5000) seen.clear();
  return list.length > 5;
}

function readBody(req, limit = 20000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function page(res, status, title, text, back = "/#join", es = false) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html lang="${es ? "es" : "en"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<body style="font:17px/1.6 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#12233F;max-width:34em;margin:15vh auto;padding:0 24px">
<h1 style="font-family:Georgia,serif">${title}</h1><p>${text}</p><p><a href="${back}" style="color:#1F6FB2">${es ? "Volver al formulario" : "Back to the form"}</a></p>`);
}

// ── News ────────────────────────────────────────────────────────────────────
const MEDIA_DIR = path.resolve(process.env.MEDIA_DIR || path.join(__dirname, "media"));
const STATIC_DIR = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : "";
// The office's "Public site" switch. nginx shows the coming-soon page unless the site-open file exists.
const SITE_STATE_DIR = path.resolve(process.env.SITE_STATE_DIR || path.join(__dirname, "site-state"));
function siteState() {
  let last = {};
  try { last = JSON.parse(fs.readFileSync(path.join(SITE_STATE_DIR, "site-state.json"), "utf8")); } catch {}
  return { open: fs.existsSync(path.join(SITE_STATE_DIR, "site-open")), by: last.by || "", at: last.at || "" };
}
async function siteRoute(req, res, who) {
  if (req.method === "GET") return json(res, 200, siteState());
  if (req.method !== "PUT") return json(res, 405, { error: "Not allowed." });
  if (who.role !== "admin") return json(res, 403, { error: "Only an admin can open or close the site." });
  let b = {}; try { b = JSON.parse(await readBody(req)) || {}; } catch {}
  if (typeof b.open !== "boolean") return json(res, 400, { error: "Say whether the site should be open." });
  fs.mkdirSync(SITE_STATE_DIR, { recursive: true });
  const flag = path.join(SITE_STATE_DIR, "site-open");
  if (b.open) fs.writeFileSync(flag, "open\n"); else fs.rmSync(flag, { force: true });
  fs.writeFileSync(path.join(SITE_STATE_DIR, "site-state.json"), JSON.stringify({ open: b.open, by: who.email, at: new Date().toISOString() }));
  console.log("[site]", b.open ? "opened" : "closed", "by", who.email);
  return json(res, 200, siteState());
}
const NEWS_KINDS = ["update", "article", "event", "link"];   // link: a story from elsewhere, linked out
function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
const slugify = t => String(t || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "post";
// The editor is the only author, but keep scripts and inline handlers out of stored pages anyway.
const safeHtml = h => String(h || "").slice(0, 200000)
  .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
  .replace(/<\/?(script|style|iframe|object|embed|form|input|button|meta|link)\b[^>]*>/gi, "")
  .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
  .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
const okUrl = u => { u = clean(u, 500); return /^(https?:\/\/|\/)[^\s"'<>]*$/.test(u) ? u : ""; };
const when = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toISOString() : null; };
const LIST = "id, slug, kind, title, summary, hero, event_start, event_end, location, rsvp_url, take_rsvps, link_url, source, status, published_at, updated_at";

async function uniqueSlug(base, id) {
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const r = await pool.query("select id from news_posts where slug = $1", [slug]);
    if (!r.rows.length || String(r.rows[0].id) === String(id || "")) return slug;
  }
}
function readPost(b) {
  const kind = NEWS_KINDS.includes(b.kind) ? b.kind : "update";
  return {
    kind, title: clean(b.title, 200), summary: clean(b.summary, 400), hero: okUrl(b.hero), body: safeHtml(b.body_html),
    start: kind === "event" ? when(b.event_start) : null, end: kind === "event" ? when(b.event_end) : null,
    location: kind === "event" ? clean(b.location, 200) : "", rsvp: kind === "event" ? okUrl(b.rsvp_url) : "", takeRsvps: kind === "event" && !!b.take_rsvps,
    link: kind === "link" ? okUrl(b.link_url) : "", source: kind === "link" ? clean(b.source, 120) : "",
    status: b.status === "published" ? "published" : "draft",
  };
}

// An event as calendar-file text. Used by the "Add to calendar" button and attached to RSVP confirmations.
function eventIcs(e) {
  const site = (process.env.PUBLIC_URL || "https://westside2027.com").replace(/\/+$/, "");
  const utc = d => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const txt = v => String(v || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
  const fold = l => l.replace(/(.{1,73})/g, "$1\r\n ").replace(/\r\n $/, "");   // lines stay under 75 characters
  const end = e.event_end || new Date(new Date(e.event_start).getTime() + 3600e3);
  const link = site + "/news/" + e.slug;
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zayas for Niagara//Events//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    "UID:" + e.slug + "@westside2027.com", "DTSTAMP:" + utc(e.updated_at || Date.now()), "DTSTART:" + utc(e.event_start), "DTEND:" + utc(end),
    "SUMMARY:" + txt(e.title), e.location ? "LOCATION:" + txt(e.location) : "", "DESCRIPTION:" + txt([e.summary, link].filter(Boolean).join("\n")), "URL:" + link,
    "END:VEVENT", "END:VCALENDAR"].filter(Boolean).map(fold).join("\r\n") + "\r\n";
}

async function news(req, res, url) {
  const p = url.pathname;
  // Public: published posts only.
  if (req.method === "GET" && p === "/api/news") {
    const kind = NEWS_KINDS.includes(url.searchParams.get("kind")) ? url.searchParams.get("kind") : null;
    const r = await pool.query(`select ${LIST} from news_posts where status = 'published' and ($1::text is null or kind = $1)
      order by published_at desc limit 200`, [kind]);
    return json(res, 200, { posts: r.rows });
  }
  // An event as a calendar file (.ics), for the "Add to calendar" button. Phones and desktop calendars open it directly.
  const cal = p.match(/^\/api\/news\/([a-z0-9-]{1,90})\/event\.ics$/);
  if (req.method === "GET" && cal) {
    const e = (await pool.query(`select ${LIST} from news_posts where slug = $1 and status = 'published' and kind = 'event' and event_start is not null`, [cal[1]])).rows[0];
    if (!e) return json(res, 404, { error: "Not found" });
    const ics = eventIcs(e);
    res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `inline; filename="${e.slug}.ics"`, "Cache-Control": "no-cache" });
    return res.end(ics);
  }
  let m = p.match(/^\/api\/news\/([a-z0-9-]{1,90})$/);
  if (req.method === "GET" && m) {
    const r = await pool.query(`select ${LIST}, body_html from news_posts where slug = $1 and status = 'published'`, [m[1]]);
    return r.rows.length ? json(res, 200, { post: r.rows[0] }) : json(res, 404, { error: "Not found" });
  }
  if (!p.startsWith("/api/news-admin")) return false;

  // Editor: everything below needs the key.
  if (!(await auth.user(req))) return json(res, 401, { error: "Sign in again." });
  if (!auth.sameSite(req)) return json(res, 403, { error: "Not allowed." });
  if (req.method === "GET" && p === "/api/news-admin") {
    const r = await pool.query(`select ${LIST} from news_posts order by coalesce(published_at, updated_at) desc limit 500`);
    return json(res, 200, { posts: r.rows });
  }
  if (req.method === "POST" && p === "/api/news-admin/photo") {
    // A photo, already shrunk in the browser, sent as a data URL.
    const b = JSON.parse(await readBody(req, 6 * 1024 * 1024) || "{}");
    const mm = String(b.data || "").match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!mm) return json(res, 400, { error: "Pick a JPEG, PNG or WebP photo." });
    const now = new Date(), dir = path.join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, "0"));
    const name = `${slugify(b.name || "photo").slice(0, 40)}-${crypto.randomBytes(3).toString("hex")}.${mm[1] === "jpeg" ? "jpg" : mm[1]}`;
    fs.mkdirSync(path.join(MEDIA_DIR, dir), { recursive: true });
    fs.writeFileSync(path.join(MEDIA_DIR, dir, name), Buffer.from(mm[2], "base64"), { mode: 0o644 });
    return json(res, 200, { url: `/media/${dir}/${name}` });
  }
  m = p.match(/^\/api\/news-admin\/(\d+)$/);
  if (req.method === "GET" && m) {
    const r = await pool.query(`select ${LIST}, body_html from news_posts where id = $1`, [m[1]]);
    return r.rows.length ? json(res, 200, { post: r.rows[0] }) : json(res, 404, { error: "Not found" });
  }
  if (req.method === "DELETE" && m) {
    await pool.query("delete from news_posts where id = $1", [m[1]]);
    return json(res, 200, { ok: true });
  }
  if ((req.method === "POST" && p === "/api/news-admin") || (req.method === "PUT" && m)) {
    let b; try { b = JSON.parse(await readBody(req, 400000) || "{}"); } catch { return json(res, 400, { error: "That didn't read as a post." }); }
    const x = readPost(b);
    if (!x.title) return json(res, 400, { error: "Give it a title." });
    if (x.kind === "event" && !x.start) return json(res, 400, { error: "An event needs a date and start time." });
    if (x.kind === "link" && !/^https?:\/\//.test(x.link)) return json(res, 400, { error: "A shared link needs the address of the story (https://…)." });
    const id = m ? m[1] : null;
    const slug = await uniqueSlug(slugify(b.slug || x.title), id);
    const args = [slug, x.kind, x.title, x.summary, x.hero, x.body, x.start, x.end, x.location, x.rsvp, x.status, x.link, x.source, x.takeRsvps];
    const r = id
      ? await pool.query(`update news_posts set slug=$1, kind=$2, title=$3, summary=$4, hero=$5, body_html=$6, event_start=$7, event_end=$8,
          location=$9, rsvp_url=$10, status=$11, link_url=$12, source=$13, take_rsvps=$14, published_at = case when $11 = 'published' then coalesce(published_at, now()) else published_at end,
          updated_at=now() where id=$15 returning ${LIST}`, [...args, id])
      : await pool.query(`insert into news_posts (slug, kind, title, summary, hero, body_html, event_start, event_end, location, rsvp_url, status, link_url, source, take_rsvps, published_at)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, case when $11 = 'published' then now() end) returning ${LIST}`, args);
    if (!r.rows.length) return json(res, 404, { error: "Not found" });
    return json(res, 200, { post: r.rows[0] });
  }
  return json(res, 404, { error: "Not found" });
}

const officeRoute = require("./office")({ pool, json, readBody, clean });
const auth = require("./auth")({ pool, json, readBody, clean });
const settingsMod = require("./settings");
const store = settingsMod.makeStore(pool, require("./email").TEMPLATES);
const email = require("./email")({ store });
const settings = settingsMod({ pool, json, readBody, clean, auth, email, store });
const assetsRoute = require("./assets").routes({ pool, json, readBody, clean });
const statsRoute = require("./stats")({ json });
const actblueRoute = require("./actblue")({ pool, json, store, clean, email, readBody });

// The office reviews map reports through here, so the map's own key stays on the server.
function mapProxy(req, res, url) {
  const base = process.env.MAP_API || "http://127.0.0.1:3012", key = process.env.MAP_REVIEW_KEY || "";
  if (!key) return json(res, 503, { error: "The map's review key isn't set on the server (MAP_REVIEW_KEY)." });
  const target = base + url.pathname.replace(/^\/api\/office\/map/, "/api/review") + url.search;
  const up = http.request(target, { method: req.method, headers: { "content-type": "application/json", "x-review-key": key } }, r => {
    // A photo sent with a report comes back as the picture itself; everything else is JSON.
    const photo = r.statusCode === 200 && /^image\/jpeg/.test(r.headers["content-type"] || "");
    res.writeHead(r.statusCode === 401 ? 503 : r.statusCode, { "Content-Type": photo ? "image/jpeg" : "application/json; charset=utf-8", "Cache-Control": photo ? "private, no-store" : "no-store", "X-Content-Type-Options": "nosniff" });
    if (r.statusCode === 401) { r.resume(); return res.end(JSON.stringify({ error: "The map service refused the review key set on the server." })); }
    r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) json(res, 502, { error: "The map service is not running." }); });
  req.pipe(up);
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".pdf": "application/pdf" };
// A post's own page (/news/<slug>). The page file is the same for every post; this fills in the title, description and
// picture in its <head> so a link shared by text or on social media shows the post, not a generic "News" card.
const SITE_URL = (process.env.PUBLIC_URL || "https://westside2027.com").replace(/\/+$/, "");
const POST_PAGE = path.join(process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : path.join(__dirname, "..", "site"), "news-post.html");
const attr = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function eventWhen(p) {
  if (!p.event_start) return "";
  const TZ = "America/New_York", time = d => new Date(d).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).replace(":00", "");
  let t = new Date(p.event_start).toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" }) + ", " + time(p.event_start);
  if (p.event_end) t += " to " + time(p.event_end);
  return t;
}
async function postPage(req, res, url) {
  let html;
  try { html = fs.readFileSync(POST_PAGE, "utf8"); } catch { res.writeHead(404); return res.end("Not found"); }
  const slug = url.pathname.slice(6);
  let post = null;
  try { post = (await pool.query(`select ${LIST} from news_posts where slug = $1 and status = 'published'`, [slug])).rows[0] || null; } catch (e) { console.error("post page:", e.message); }
  if (post) {
    const when = post.kind === "event" ? eventWhen(post) : "";
    const desc = [when, post.kind === "event" ? post.location : "", post.summary].filter(Boolean).join(". ").slice(0, 300) || "News from the Zayas for Niagara campaign.";
    const img = post.hero ? (/^https?:\/\//.test(post.hero) ? post.hero : SITE_URL + post.hero) : SITE_URL + "/og.png?v=2";
    const link = SITE_URL + "/news/" + post.slug;
    const head = `<title>${attr(post.title)} | Zayas for Niagara</title>
<meta name="description" content="${attr(desc)}">
<link rel="canonical" href="${attr(link)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Zayas for Niagara">
<meta property="og:url" content="${attr(link)}">
<meta property="og:title" content="${attr(post.title)}">
<meta property="og:description" content="${attr(desc)}">
<meta property="og:image" content="${attr(img)}">
<meta name="twitter:card" content="summary_large_image">`;
    html = html.replace(/<title>[^<]*<\/title>\s*<meta name="robots" content="noindex">\s*<meta name="description" content="[^"]*">/, () => head);
  }
  res.writeHead(post ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  res.end(html);
}

function serveStatic(url, res) {
  let rel = decodeURIComponent(url.pathname), root = STATIC_DIR;
  if (rel.startsWith("/media/")) { root = MEDIA_DIR; rel = rel.slice(6); }
  else if (/^\/news\/[a-z0-9-]+$/.test(rel)) rel = "/news-post.html";
  if (rel.endsWith("/")) rel += "index.html";
  let file = path.join(root, rel);
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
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
    if (url.pathname.startsWith("/api/news")) { if (await news(req, res, url) !== false) return; }
    if (url.pathname.startsWith("/api/office/")) {
      if (url.pathname === "/api/office/actblue/webhook") return actblueRoute.webhook(req, res);   // ActBlue signs in with its own username and password
      if (await auth.route(req, res, url) !== false) return;
      if (await settings.publicRoute(req, res, url) !== false) return;
      const who = await auth.user(req);
      if (!who) return json(res, 401, { error: "Sign in again." });
      if (!auth.sameSite(req)) return json(res, 403, { error: "Not allowed." });
      if (req.method === "GET" && url.pathname === "/api/office/me") return json(res, 200, { user: who });
      if (await settings.route(req, res, url, who) !== false) return;
      if (url.pathname === "/api/office/site") return siteRoute(req, res, who);
      if (await assetsRoute(req, res, url, who) !== false) return;
      if (await statsRoute(req, res, url) !== false) return;
      if (await actblueRoute(req, res, url, who) !== false) return;
      if (/^\/api\/office\/map(\/|$)/.test(url.pathname)) return mapProxy(req, res, url);
      return await officeRoute(req, res, url);
    }
    if (req.method === "GET" && /^\/news\/[a-z0-9-]{1,90}$/.test(url.pathname)) return await postPage(req, res, url);
    if (STATIC_DIR && !url.pathname.startsWith("/api/")) return serveStatic(url, res);
    // Public: endorsements the campaign has confirmed and listed.
    if (req.method === "GET" && url.pathname === "/api/endorsements") {
      const r = await pool.query(`select list_group as "group", list_name as name, list_what as what, list_quote as quote
        from endorsements where status = 'listed' and may_list and list_name <> '' order by list_name`);
      return json(res, 200, { endorsements: r.rows });
    }
    // Local testing only: pass the map's report routes to the map service, as nginx does in production.
    if (STATIC_DIR && process.env.MAP_API && /^\/api\/(reports|review)(\/|$)/.test(url.pathname)) {
      const up = http.request(process.env.MAP_API + url.pathname + url.search, { method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => k !== "host")) }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      up.on("error", () => { if (!res.headersSent) json(res, 502, { error: "The map service is not running." }); });
      return req.pipe(up);
    }
    if (req.method === "GET" && url.pathname === "/api/health") {
      await pool.query("select 1");
      res.writeHead(200, { "Content-Type": "application/json" }); return res.end('{"ok":true}');
    }
    // RSVP to an event that takes them (the form on the event's page). Sending it again with the same email updates the RSVP.
    if (req.method === "POST" && url.pathname === "/api/rsvp") {
      const ip = clean(req.headers["x-real-ip"] || req.socket.remoteAddress, 60);
      if (tooMany(ip)) return json(res, 429, { error: "Too many RSVPs came from this connection. Try again in a few minutes." });
      let b; try { b = JSON.parse(await readBody(req)) || {}; } catch { return json(res, 400, { error: "That could not be read." }); }
      if (clean(b.website, 200)) return json(res, 200, { ok: true });   // hidden field only bots fill; pretend it worked
      const r = { name: clean(b.name, 120), email: clean(b.email, 200).toLowerCase(), phone: clean(b.phone, 40),
        guests: Math.min(10, Math.max(1, parseInt(b.guests, 10) || 1)), updates: b.updates === true };
      if (!r.name || !EMAIL.test(r.email)) return json(res, 400, { error: "Enter your name and a valid email address." });
      const ev = (await pool.query(`select ${LIST} from news_posts where slug = $1 and status = 'published' and kind = 'event' and take_rsvps
        and coalesce(event_end, event_start) > now()`, [clean(b.slug, 90)])).rows[0];
      if (!ev) return json(res, 404, { error: "This event is not taking RSVPs." });
      const ua = clean(req.headers["user-agent"], 300);
      await pool.query(`insert into event_rsvps (post_id, name, email, phone, guests, wants_updates, ip, user_agent) values ($1,$2,$3,$4,$5,$6,$7,$8)
        on conflict (post_id, lower(email)) do update set name = excluded.name, phone = excluded.phone, guests = excluded.guests,
          wants_updates = event_rsvps.wants_updates or excluded.wants_updates, updated_at = now()`, [ev.id, r.name, r.email, r.phone, r.guests, r.updates, ip, ua]);
      // Ticked "send me campaign updates": add them to the sign-ups once, noting where it came from.
      if (r.updates) await pool.query(`insert into signups (name, email, phone, address, notes, ip, user_agent)
        select $1,$2,$3,'',$4,$5,$6 where not exists (select 1 from signups where lower(email) = $2)`,
        [r.name, r.email, r.phone, "Asked for campaign updates when sending an RSVP for: " + ev.title, ip, ua]);
      email.sendRsvpConfirm({ name: r.name, email: r.email, guests: r.guests, event: ev, ics: eventIcs(ev) });
      return json(res, 200, { ok: true });
    }
    const isPledge = url.pathname === "/api/pledge", isEndorse = url.pathname === "/api/endorse";
    if (req.method !== "POST" || (url.pathname !== "/api/join" && !isPledge && !isEndorse)) { res.writeHead(404); return res.end("Not found"); }

    const ip = clean(req.headers["x-real-ip"] || req.socket.remoteAddress, 60);
    if (tooMany(ip)) return page(res, 429, "Try again in a few minutes", "Too many sign-ups came from this connection.");

    const raw = await readBody(req);
    const type = String(req.headers["content-type"] || "");
    let b = {};
    if (type.includes("application/json")) { try { b = JSON.parse(raw) || {}; } catch { b = {}; } }
    else b = Object.fromEntries(new URLSearchParams(raw));

    // Forms on the Spanish pages (/es/) send lang=es: answer with the Spanish pages and messages.
    const es = b.lang === "es", L = p => (es ? "/es" : "") + p;

    // Hidden field real people never see. Bots fill it; pretend it worked.
    if (clean(b.website, 200)) { res.writeHead(303, { Location: L(isEndorse ? "/endorsed.html" : isPledge ? "/pledged.html" : "/thanks.html") }); return res.end(); }

    // Second bot check (added 2026-12-13 after a run of fake sign-ups): the forms record how many seconds the visitor took.
    // Bots post within a second or two and do not run the page's script. Too fast: pretend it worked, save nothing, send nothing.
    // Missing (scripts off, or a post made straight to this address): say so plainly, in case it is a real person.
    const took = String(b.took == null ? "" : b.took).trim();
    {
      const back = isEndorse ? "/endorsements.html#endorse" : isPledge ? "/pledge" : "/#join";
      if (!/^\d{1,7}$/.test(took)) {
        console.log("signup dropped: no timing field", url.pathname, ip);
        return es ? page(res, 400, "No pudimos recibir el formulario", "Este formulario necesita JavaScript. Actívelo en su navegador, vuelva a cargar la página e inténtelo de nuevo.", "/es" + back, true)
          : page(res, 400, "The form could not be received", "This form needs JavaScript. Turn it on in your browser, reload the page, and try again.", back);
      }
      if (+took < 4) {
        console.log("signup dropped: sent in " + took + "s", url.pathname, ip);
        res.writeHead(303, { Location: L(isEndorse ? "/endorsed.html" : isPledge ? "/pledged.html" : "/thanks.html") }); return res.end();
      }
    }

    // An endorsement from the /endorsements page. Nothing is listed until the campaign confirms it.
    if (isEndorse) {
      const yes = v => ["on", "true", "1", "yes"].includes(String(v).toLowerCase());
      const kind = ["organization", "business", "individual"].includes(b.kind) ? b.kind : "individual";
      const e = { org: kind === "individual" ? "" : clean(b.org, 200), name: clean(b.name, 120), title: clean(b.title, 160),
        email: clean(b.email, 200).toLowerCase(), phone: clean(b.phone, 40), address: clean(b.address, 200),
        statement: String(b.statement == null ? "" : b.statement).trim().slice(0, 2000) };
      if (!e.name || !EMAIL.test(e.email) || (kind !== "individual" && !e.org) || !yes(b.public))
        return es ? page(res, 400, "Falta información", "Escriba su nombre, un correo electrónico válido y el nombre de la organización o el negocio, y acepte aparecer en la lista.", "/es/endorsements#endorse", true)
          : page(res, 400, "Something is missing", "Enter your name, a valid email address, the name of the organization or business, and agree to be listed.", "/endorsements.html#endorse");
      await pool.query(
        `insert into endorsements (kind, org, name, title, email, phone, address, statement, may_list, authorized, ip, user_agent)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [kind, e.org, e.name, e.title, e.email, e.phone, e.address, e.statement, yes(b.public), kind === "individual" ? false : yes(b.authorized),
         ip, clean(req.headers["user-agent"], 300)]);
      res.writeHead(303, { Location: L("/endorsed.html") }); return res.end();
    }

    // Pledge to sign the designating petition (the /pledge page, linked from the policy paper's QR code).
    if (isPledge) {
      const yes = v => ["on", "true", "1", "yes"].includes(String(v).toLowerCase());
      const p = { name: clean(b.name, 120), address: clean(b.address, 200), email: clean(b.email, 200).toLowerCase(), phone: clean(b.phone, 40) };
      if (!p.name || !p.address || !EMAIL.test(p.email))
        return es ? page(res, 400, "Falta información", "Escriba su nombre, la dirección de su casa y un correo electrónico válido.", "/es/pledge", true)
          : page(res, 400, "Something is missing", "Enter your name, your home address, and a valid email address.", "/pledge");
      await pool.query(
        `insert into pledges (name, address, email, phone, says_democrat, can_carry, ip, user_agent)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [p.name, p.address, p.email, p.phone, yes(b.democrat), yes(b.carry), ip, clean(req.headers["user-agent"], 300)]);
      email.sendPledgeThanks({ name: p.name, email: p.email, carry: yes(b.carry) });
      res.writeHead(303, { Location: L("/pledged.html") }); return res.end();
    }

    const row = {
      name: clean(b.name, 120), email: clean(b.email, 200).toLowerCase(), phone: clean(b.phone, 40),
      address: clean(b.address, 200), block: String(b.block == null ? "" : b.block).trim().slice(0, 2000),
      volunteer: ["on", "true", "1", "yes"].includes(String(b.volunteer).toLowerCase()),
    };
    if (!row.name || !row.address || !EMAIL.test(row.email))
      return es ? page(res, 400, "Falta información", "Escriba su nombre, un correo electrónico válido y su dirección.", "/es/#join", true)
        : page(res, 400, "Something is missing", "Enter your name, a valid email address, and your street address.");

    await pool.query(
      `insert into signups (name, email, phone, address, block, volunteer, ip, user_agent)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [row.name, row.email, row.phone, row.address, row.block, row.volunteer, ip, clean(req.headers["user-agent"], 300)]);

    // The join form also carries the petition pledge. A ticked pledge is stored in the pledges table too.
    const on = v => ["on", "true", "1", "yes"].includes(String(v).toLowerCase());
    if (on(b.pledge) || on(b.carry)) {
      await pool.query(
        `insert into pledges (name, address, email, phone, says_democrat, can_carry, ip, user_agent)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [row.name, row.address, row.email, row.phone, on(b.pledge), on(b.carry), ip, clean(req.headers["user-agent"], 300)]);
      if (on(b.pledge)) email.sendPledgeThanks({ name: row.name, email: row.email, carry: on(b.carry) });
    }
    res.writeHead(303, { Location: L(on(b.pledge) ? "/pledged.html" : "/thanks.html") }); res.end();
  } catch (e) {
    console.error("[join]", e.message);
    if (!res.headersSent) page(res, 500, "That didn't go through", "Your sign-up wasn't saved. Try again, or email niagaradistrict@westside2027.com.");
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`[zayas] sign-up service on 127.0.0.1:${PORT}`));
