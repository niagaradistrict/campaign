// Add a file to the office's Assets tab from the command line.
//   node add-asset.js --title "Agenda" --category print --notes "..." [--asset 3] path/to/file.pdf
// Needs DATABASE_URL (and ASSETS_DIR in production), as the server does. --asset adds a new version to that asset.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
const { ingest, ASSETS_DIR } = require("./assets");

const a = process.argv.slice(2), opt = {}; let file = "";
for (let i = 0; i < a.length; i++) { if (a[i].startsWith("--")) opt[a[i].slice(2)] = a[++i]; else file = a[i]; }
if (!file || !fs.existsSync(file)) { console.error("Give the path of a file to add."); process.exit(1); }
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  fs.mkdirSync(path.join(ASSETS_DIR, "tmp"), { recursive: true });
  const tmp = path.join(ASSETS_DIR, "tmp", crypto.randomBytes(8).toString("hex"));
  fs.copyFileSync(file, tmp);
  const r = await ingest(pool, { tmp, name: opt.name || path.basename(file), assetId: opt.asset || null, title: opt.title, category: opt.category, notes: opt.notes, by: opt.by || "" });
  console.log("asset", r.asset, "file", r.file);
  await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
