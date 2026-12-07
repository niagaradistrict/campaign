// The office's Assets tab: social media, print and brand files the team keeps in one place (the agenda,
// the yard sign, link previews, story images, logos).
//
// Files are stored in ASSETS_DIR, which nginx does not serve: every download goes through the office's
// sign-in. Uploading a new file to an existing asset keeps the old one as an earlier version.
// Thumbnails: sharp for images, pdftoppm (poppler) for the first page of a PDF. Video and other files get none.
//
// Also used by add-asset.js, which adds a file from the command line (how the first assets were loaded).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

const ASSETS_DIR = path.resolve(process.env.ASSETS_DIR || path.join(__dirname, "asset-files"));
const MAX_BYTES = 250 * 1024 * 1024;
const CATEGORIES = ["social", "print", "brand", "other"];
// What can be uploaded. view: the browser may open it in a tab; everything else is a download.
const TYPES = {
  pdf: { mime: "application/pdf", view: true },
  png: { mime: "image/png", view: true, image: true }, jpg: { mime: "image/jpeg", view: true, image: true },
  jpeg: { mime: "image/jpeg", view: true, image: true }, webp: { mime: "image/webp", view: true, image: true },
  gif: { mime: "image/gif", view: true, image: true }, svg: { mime: "image/svg+xml", image: true },
  heic: { mime: "image/heic" }, tif: { mime: "image/tiff" }, tiff: { mime: "image/tiff" },
  mp4: { mime: "video/mp4", view: true }, mov: { mime: "video/quicktime", view: true }, m4v: { mime: "video/mp4", view: true },
  mp3: { mime: "audio/mpeg", view: true }, wav: { mime: "audio/wav" },
  ai: { mime: "application/postscript" }, eps: { mime: "application/postscript" }, psd: { mime: "image/vnd.adobe.photoshop" },
  indd: { mime: "application/x-indesign" }, idml: { mime: "application/vnd.adobe.indesign-idml-package" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  key: { mime: "application/x-iwork-keynote-sffkey" }, pages: { mime: "application/x-iwork-pages-sffpages" },
  zip: { mime: "application/zip" }, txt: { mime: "text/plain" }, csv: { mime: "text/csv" },
};
const extOf = name => (String(name).toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || "";
const run = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { timeout: 60000 }, (e, out) => e ? no(e) : ok(String(out))));
const thumbPath = stored => path.join(ASSETS_DIR, "thumbs", stored.replace(/\.[^.]+$/, "") + ".webp");

let sharp = null; try { sharp = require("sharp"); } catch {}

// Size, pages and a thumbnail for a stored file. Never throws: a file without a preview is still kept.
async function inspect(file, ext, stored) {
  const out = { width: null, height: null, pages: null, has_thumb: false };
  fs.mkdirSync(path.join(ASSETS_DIR, "thumbs"), { recursive: true });
  try {
    if (ext === "pdf") {
      const info = await run("pdfinfo", [file]);
      const pg = info.match(/^Pages:\s+(\d+)/m), sz = info.match(/^Page size:\s+([\d.]+) x ([\d.]+) pts/m);
      if (pg) out.pages = Number(pg[1]);
      if (sz) { out.width = Math.round(Number(sz[1])); out.height = Math.round(Number(sz[2])); }
      const base = path.join(ASSETS_DIR, "thumbs", "tmp-" + crypto.randomBytes(4).toString("hex"));
      await run("pdftoppm", ["-png", "-f", "1", "-l", "1", "-scale-to", "720", "-singlefile", file, base]);
      if (sharp) { await sharp(base + ".png").webp({ quality: 82 }).toFile(thumbPath(stored)); out.has_thumb = true; }
      fs.rmSync(base + ".png", { force: true });
    } else if (sharp && TYPES[ext] && (TYPES[ext].image || ext === "tif" || ext === "tiff" || ext === "heic")) {
      const m = await sharp(file, { limitInputPixels: 400e6 }).metadata();
      out.width = m.width || null; out.height = m.height || null;
      await sharp(file, { limitInputPixels: 400e6 }).rotate().resize(720, 720, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toFile(thumbPath(stored));
      out.has_thumb = true;
    }
  } catch (e) { console.error("[assets] preview", stored, e.message); }
  return out;
}

// Add a file (already on disk at tmp) to an asset, creating the asset when assetId is empty.
async function ingest(pool, { tmp, name, assetId, title, category, notes, by }) {
  const ext = extOf(name);
  if (!TYPES[ext]) { fs.rmSync(tmp, { force: true }); throw Object.assign(new Error("That kind of file can't be kept here: " + (ext ? "." + ext : "no file type") + "."), { status: 400 }); }
  const bytes = fs.statSync(tmp).size;
  if (!bytes) { fs.rmSync(tmp, { force: true }); throw Object.assign(new Error("That file is empty."), { status: 400 }); }
  const client = await pool.connect();
  try {
    await client.query("begin");
    let id = assetId;
    if (id) {
      const r = await client.query("update assets set updated_at = now() where id = $1 returning id", [id]);
      if (!r.rows.length) throw Object.assign(new Error("That asset is gone."), { status: 404 });
    } else {
      const t = String(title || "").trim().slice(0, 160) || name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim().slice(0, 160);
      const r = await client.query("insert into assets (title, category, notes, created_by) values ($1,$2,$3,$4) returning id",
        [t, CATEGORIES.includes(category) ? category : "other", String(notes || "").trim().slice(0, 2000), by || ""]);
      id = r.rows[0].id;
    }
    const stored = `${id}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
    fs.renameSync(tmp, path.join(ASSETS_DIR, stored));
    const m = await inspect(path.join(ASSETS_DIR, stored), ext, stored);
    const f = await client.query(`insert into asset_files (asset_id, original_name, stored_name, ext, bytes, width, height, pages, has_thumb, uploaded_by)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [id, String(name).slice(0, 200), stored, ext, bytes, m.width, m.height, m.pages, m.has_thumb, by || ""]);
    await client.query("commit");
    return { asset: Number(id), file: Number(f.rows[0].id) };
  } catch (e) {
    await client.query("rollback").catch(() => {});
    fs.rmSync(tmp, { force: true });
    throw e;
  } finally { client.release(); }
}

function removeStored(stored) {
  fs.rmSync(path.join(ASSETS_DIR, stored), { force: true });
  fs.rmSync(thumbPath(stored), { force: true });
}

const LIST = `select a.id, a.title, a.category, a.notes, a.created_by, a.created_at, a.updated_at,
  f.id as file_id, f.original_name, f.ext, f.bytes, f.width, f.height, f.pages, f.has_thumb, f.uploaded_by, f.uploaded_at,
  (select count(*)::int from asset_files x where x.asset_id = a.id) as versions
  from assets a join lateral (select * from asset_files where asset_id = a.id order by id desc limit 1) f on true`;

function routes({ pool, json, readBody, clean }) {
  const body = async req => { try { return JSON.parse(await readBody(req, 8000) || "{}") || {}; } catch { return null; } };

  // Save the request body to a temporary file, refusing anything over MAX_BYTES.
  function receive(req) {
    return new Promise((ok, no) => {
      fs.mkdirSync(path.join(ASSETS_DIR, "tmp"), { recursive: true });
      const tmp = path.join(ASSETS_DIR, "tmp", crypto.randomBytes(8).toString("hex"));
      const out = fs.createWriteStream(tmp); let size = 0, failed = false;
      const fail = e => { if (failed) return; failed = true; out.destroy(); fs.rmSync(tmp, { force: true }); no(e); };
      req.on("data", c => { size += c.length; if (size > MAX_BYTES) { fail(Object.assign(new Error("That file is over 250 MB."), { status: 413 })); req.destroy(); } });
      req.on("error", fail);
      req.pipe(out);
      out.on("finish", () => { if (!failed) ok(tmp); });
      out.on("error", fail);
    });
  }

  return async function assetsRoute(req, res, url, who) {
    const p = url.pathname;
    if (!p.startsWith("/api/office/assets")) return false;
    let m;

    if (req.method === "GET" && p === "/api/office/assets") {
      const r = await pool.query(LIST + " order by a.updated_at desc");
      return json(res, 200, { assets: r.rows, categories: CATEGORIES, types: Object.keys(TYPES) });
    }
    if (req.method === "GET" && (m = p.match(/^\/api\/office\/assets\/(\d+)$/))) {
      const a = await pool.query(LIST + " where a.id = $1", [m[1]]);
      if (!a.rows.length) return json(res, 404, { error: "That asset is gone." });
      const v = await pool.query("select id, original_name, ext, bytes, width, height, pages, has_thumb, uploaded_by, uploaded_at from asset_files where asset_id = $1 order by id desc", [m[1]]);
      return json(res, 200, { asset: a.rows[0], versions: v.rows });
    }

    // Upload. The body is the file itself; ?name= is its file name. With ?asset= it becomes that asset's new version.
    if (req.method === "POST" && p === "/api/office/assets/upload") {
      const q = url.searchParams, name = clean(q.get("name"), 200), assetId = /^\d+$/.test(q.get("asset") || "") ? q.get("asset") : null;
      if (!TYPES[extOf(name)]) { req.resume(); return json(res, 400, { error: "That kind of file can't be kept here." }); }
      if (Number(req.headers["content-length"] || 0) > MAX_BYTES) { req.resume(); return json(res, 413, { error: "That file is over 250 MB." }); }
      try {
        const tmp = await receive(req);
        const r = await ingest(pool, { tmp, name, assetId, title: q.get("title"), category: q.get("category"), notes: q.get("notes"), by: who.email });
        console.log("[assets]", who.email, assetId ? "replaced" : "added", r.asset, name);
        return json(res, 200, r);
      } catch (e) { return json(res, e.status || 500, { error: e.status ? e.message : "The file didn't save. Try again." }); }
    }

    if (req.method === "PUT" && (m = p.match(/^\/api\/office\/assets\/(\d+)$/))) {
      const b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      const title = clean(b.title, 160);
      if (!title) return json(res, 400, { error: "Give it a name." });
      const r = await pool.query("update assets set title = $2, category = $3, notes = $4, updated_at = now() where id = $1 returning id",
        [m[1], title, CATEGORIES.includes(b.category) ? b.category : "other", String(b.notes || "").trim().slice(0, 2000)]);
      return r.rows.length ? json(res, 200, { ok: true }) : json(res, 404, { error: "That asset is gone." });
    }
    if (req.method === "DELETE" && (m = p.match(/^\/api\/office\/assets\/(\d+)$/))) {
      const f = await pool.query("select stored_name from asset_files where asset_id = $1", [m[1]]);
      await pool.query("delete from assets where id = $1", [m[1]]);
      f.rows.forEach(r => removeStored(r.stored_name));
      console.log("[assets]", who.email, "deleted", m[1]);
      return json(res, 200, { ok: true });
    }
    // Remove one earlier version. The current file can't be removed this way: delete the asset instead.
    if (req.method === "DELETE" && (m = p.match(/^\/api\/office\/assets\/files\/(\d+)$/))) {
      const f = await pool.query(`select f.stored_name, f.asset_id, (select max(id) from asset_files where asset_id = f.asset_id) as newest
        from asset_files f where f.id = $1`, [m[1]]);
      const row = f.rows[0]; if (!row) return json(res, 404, { error: "That version is gone." });
      if (String(row.newest) === String(m[1])) return json(res, 400, { error: "That's the current file. Upload a new version first, or delete the asset." });
      await pool.query("delete from asset_files where id = $1", [m[1]]);
      removeStored(row.stored_name);
      return json(res, 200, { ok: true });
    }

    // The file itself (download, or ?view=1 to open it in the browser) and its thumbnail.
    if (req.method === "GET" && (m = p.match(/^\/api\/office\/assets\/files\/(\d+)(\/thumb)?$/))) {
      const f = (await pool.query("select stored_name, original_name, ext, bytes, has_thumb from asset_files where id = $1", [m[1]])).rows[0];
      if (!f) { res.writeHead(404); return res.end("Not found"); }
      if (m[2]) {
        if (!f.has_thumb) { res.writeHead(404); return res.end("Not found"); }
        res.writeHead(200, { "Content-Type": "image/webp", "Cache-Control": "private, max-age=86400" });
        return fs.createReadStream(thumbPath(f.stored_name)).on("error", () => res.end()).pipe(res);
      }
      const file = path.join(ASSETS_DIR, f.stored_name);
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end("Not found"); }
      const view = url.searchParams.get("view") === "1" && TYPES[f.ext] && TYPES[f.ext].view;
      const ascii = f.original_name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
      res.writeHead(200, {
        "Content-Type": (TYPES[f.ext] || {}).mime || "application/octet-stream", "Content-Length": f.bytes,
        "Content-Disposition": `${view ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.original_name)}`,
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        ...(f.ext === "pdf" ? {} : { "Content-Security-Policy": "sandbox" }),   // Chrome won't show a PDF in a sandboxed page
      });
      return fs.createReadStream(file).pipe(res);
    }
    return json(res, 404, { error: "Not found" });
  };
}

module.exports = { routes, ingest, CATEGORIES, ASSETS_DIR };
