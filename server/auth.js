// Zayas for Niagara: sign-in for the campaign office and the News editor.
// Email + password. Passwords are stored only as scrypt hashes. A sign-in lasts a fixed 12 hours
// (it is not extended by use), in an HttpOnly, SameSite=Strict cookie. Accounts come from an admin's
// invite in Settings (settings.js), or on the server with `node add-user.js`. There is no open sign-up.
const crypto = require("crypto");

const COOKIE = "wz_session";
const HOURS = 12;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${key.toString("base64")}`;
}
function checkPassword(pw, stored) {
  const [alg, N, r, p, salt, key] = String(stored || "").split("$");
  if (alg !== "scrypt") return false;
  const want = Buffer.from(key, "base64");
  const got = crypto.scryptSync(pw, Buffer.from(salt, "base64"), want.length, { N: +N, r: +r, p: +p });
  return crypto.timingSafeEqual(got, want);
}
// Run when an email is unknown too, so a wrong email takes as long as a wrong password.
const DUMMY = hashPassword(crypto.randomBytes(12).toString("hex"));
const sha = t => crypto.createHash("sha256").update(t).digest("hex");

module.exports = function auth({ pool, json, readBody, clean }) {
  // Failed sign-ins: 10 per connection or 10 per email in 15 minutes, then refused for a while.
  const fails = new Map();
  const ipOf = req => String(req.headers["x-real-ip"] || req.socket.remoteAddress);
  const recent = k => (fails.get(k) || []).filter(t => Date.now() - t < 15 * 60 * 1000);
  const blocked = (...ks) => ks.some(k => recent(k).length >= 10);
  const fail = (...ks) => { for (const k of ks) fails.set(k, [...recent(k), Date.now()]); if (fails.size > 5000) fails.clear(); };

  function cookies(req) {
    return Object.fromEntries(String(req.headers.cookie || "").split(";").map(c => c.trim().split("=")).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join("="))]));
  }
  const secure = req => process.env.COOKIE_SECURE === "1" || req.headers["x-forwarded-proto"] === "https";
  function setCookie(req, res, value, maxAge) {
    res.setHeader("Set-Cookie", `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure(req) ? "; Secure" : ""}`);
  }

  // The signed-in user, or null.
  async function user(req) {
    const token = cookies(req)[COOKIE];
    if (!token || !/^[A-Za-z0-9_-]{40,}$/.test(token)) return null;
    const r = await pool.query(`select u.id, u.email, u.name, u.role from office_sessions s join office_users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now() and not u.disabled`, [sha(token)]);
    return r.rows[0] || null;
  }

  // Writes must come from this site: a cross-site page can't send JSON here without permission,
  // and an Origin header, when the browser sends one, has to match.
  function sameSite(req) {
    if (req.method === "GET" || req.method === "HEAD") return true;
    const o = req.headers.origin;
    if (o) { try { if (new URL(o).host !== req.headers.host) return false; } catch { return false; } }
    return true;
  }

  // Sign a user in: a new 12-hour session and its cookie. Used by the sign-in form and by accepting an invite.
  async function startSession(req, res, userId) {
    const token = crypto.randomBytes(32).toString("base64url");
    await pool.query(`insert into office_sessions (token_hash, user_id, expires_at, ip, user_agent) values ($1, $2, now() + interval '${HOURS} hours', $3, $4)`,
      [sha(token), userId, clean(ipOf(req), 60), clean(req.headers["user-agent"], 300)]);
    await pool.query("update office_users set last_login_at = now() where id = $1", [userId]);
    await pool.query("delete from office_sessions where expires_at < now() - interval '7 days'");
    setCookie(req, res, token, HOURS * 3600);
  }

  async function route(req, res, url) {
    const p = url.pathname;
    if (req.method === "POST" && p === "/api/office/login") {
      if (!sameSite(req)) return json(res, 403, { error: "Not allowed." });
      let b; try { b = JSON.parse(await readBody(req, 4000) || "{}"); } catch { return json(res, 400, { error: "That could not be read." }); }
      const email = clean(b.email, 200).toLowerCase(), pw = String(b.password || "").slice(0, 200), ip = ipOf(req);
      if (blocked(ip, "e:" + email)) return json(res, 429, { error: "Too many tries. Wait 15 minutes and try again." });
      const r = await pool.query("select id, password_hash from office_users where email = $1 and not disabled", [email]);
      const ok = checkPassword(pw, r.rows[0] ? r.rows[0].password_hash : DUMMY) && !!r.rows[0];
      if (!ok) { fail(ip, "e:" + email); return json(res, 401, { error: "That email and password don't match." }); }
      await startSession(req, res, r.rows[0].id);
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && p === "/api/office/logout") {
      const token = cookies(req)[COOKIE];
      if (token) await pool.query("delete from office_sessions where token_hash = $1", [sha(token)]);
      setCookie(req, res, "", 0);
      return json(res, 200, { ok: true });
    }
    return false;
  }

  return { user, route, sameSite, hashPassword, startSession, blocked, fail, ipOf };
};
module.exports.hashPassword = hashPassword;
