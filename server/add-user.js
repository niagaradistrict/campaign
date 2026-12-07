// Create an office login, or set a new password for one that exists.
//   node add-user.js someone@example.com "Their Name"
// Asks for the password twice; nothing is shown as you type. Needs DATABASE_URL, like the server.
//   node add-user.js someone@example.com --disable     turns a login off and signs it out everywhere
const readline = require("readline");
const { Pool } = require("pg");
const { hashPassword } = require("./auth");

const [email, second] = process.argv.slice(2);
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { console.error('Usage: node add-user.js email@example.com "Name"'); process.exit(1); }
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

function ask(q) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.startsWith(q)) process.stdout.write(s); };   // don't echo what is typed
    rl.question(q, a => { rl.close(); process.stdout.write("\n"); resolve(a); });
  });
}

(async () => {
  const e = email.toLowerCase();
  if (second === "--disable") {
    const r = await pool.query("update office_users set disabled = true where email = $1 returning id", [e]);
    if (r.rowCount) await pool.query("delete from office_sessions where user_id = $1", [r.rows[0].id]);
    console.log(r.rowCount ? `Turned off ${e}.` : `No login for ${e}.`);
    return pool.end();
  }
  const pw = await ask("Password (at least 12 characters): ");
  if (pw.length < 12) { console.error("Too short. Nothing was changed."); process.exit(1); }
  if (await ask("Same password again: ") !== pw) { console.error("The two didn't match. Nothing was changed."); process.exit(1); }
  const r = await pool.query(`insert into office_users (email, name, password_hash, role) values ($1, $2, $3, 'admin')
    on conflict (email) do update set password_hash = excluded.password_hash, disabled = false, name = coalesce(nullif(excluded.name, ''), office_users.name)
    returning (xmax = 0) as created, id`, [e, second || "", hashPassword(pw)]);
  await pool.query("delete from office_sessions where user_id = $1", [r.rows[0].id]);   // a new password signs out old sessions
  console.log(r.rows[0].created ? `Created an admin login for ${e}.` : `Set a new password for ${e}.`);
  await pool.end();
})().catch(err => { console.error(err.message); process.exit(1); });
