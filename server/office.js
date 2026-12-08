// Zayas for Niagara: the campaign office (/office.html).
// People (sign-ups, pledges, donors, endorsers, joined by email), donations for reporting, endorsements.
// Every route here needs the x-editor-key header (the same EDITOR_KEY as the News editor).
// Map reports are not here: they live in the map's own service and database (westsidebuffalo).

const METHODS = ["actblue", "check", "cash", "card", "in_kind", "other"];
const CTYPES = ["individual", "organization", "llc", "pac", "union", "other"];
const ESTATUS = ["new", "confirmed", "listed", "declined"];

module.exports = function office({ pool, json, readBody, clean }) {
  const text = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
  const day = v => { const s = String(v || "").trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s)) ? s : null; };
  const money = v => { const n = Number(String(v == null ? "" : v).replace(/[$,\s]/g, "")); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
  const body = async (req, limit) => { try { return JSON.parse(await readBody(req, limit) || "{}") || {}; } catch { return null; } };

  function readDonation(b) {
    const d = {
      received_on: day(b.received_on), amount: money(b.amount), fee: money(b.fee || 0),
      method: METHODS.includes(b.method) ? b.method : "other", source_ref: clean(b.source_ref, 80),
      contributor_type: CTYPES.includes(b.contributor_type) ? b.contributor_type : "individual",
      first_name: clean(b.first_name, 80), last_name: clean(b.last_name, 80), org_name: clean(b.org_name, 200),
      address: clean(b.address, 200), city: clean(b.city, 80), state: clean(b.state, 20).toUpperCase(), zip: clean(b.zip, 12),
      email: clean(b.email, 200).toLowerCase(), phone: clean(b.phone, 40), employer: clean(b.employer, 120), occupation: clean(b.occupation, 120),
      in_kind_description: text(b.in_kind_description, 500), refunded: !!b.refunded, refunded_on: b.refunded ? day(b.refunded_on) : null,
      notes: text(b.notes, 2000),
    };
    if (!d.received_on) return { error: "Enter the date the gift was received." };
    if (!(d.amount > 0)) return { error: "Enter an amount above zero." };
    if (!(d.fee >= 0)) return { error: "The fee should be zero or more." };
    if (d.contributor_type === "individual" ? !(d.first_name || d.last_name) : !d.org_name) return { error: "Enter who the gift is from." };
    return { d };
  }
  const COLS = ["received_on", "amount", "fee", "method", "source_ref", "contributor_type", "first_name", "last_name", "org_name", "address", "city",
    "state", "zip", "email", "phone", "employer", "occupation", "in_kind_description", "refunded", "refunded_on", "notes"];

  return async function route(req, res, url) {
    const p = url.pathname, q = url.searchParams;

    // Overview numbers and the latest activity.
    if (req.method === "GET" && p === "/api/office/summary") {
      const r = await pool.query(`select
        (select count(*) from signups)::int signups,
        (select count(*) from signups where volunteer)::int volunteers,
        (select count(distinct lower(email)) from pledges where says_democrat)::int pledges,
        (select count(distinct lower(email)) from pledges where can_carry)::int carriers,
        (select count(*) from pledges where signed_at is not null)::int signed,
        (select count(*) from endorsements where status = 'new')::int endorse_new,
        (select count(*) from endorsements where status = 'listed')::int endorse_listed,
        (select coalesce(sum(amount), 0) from donations where not refunded)::float raised,
        (select coalesce(sum(fee), 0) from donations where not refunded)::float fees,
        (select count(*) from donations where not refunded)::int gifts,
        (select count(distinct coalesce(nullif(lower(email), ''), lower(first_name || ' ' || last_name || org_name))) from donations where not refunded)::int donors`);
      const a = await pool.query(`select * from (
          select 'signup' kind, created_at at, name, case when volunteer then 'Joined, can volunteer' else 'Joined' end what from signups
          union all select 'pledge', created_at, name, case when can_carry then 'Pledged, can collect signatures' else 'Pledged to sign' end from pledges where says_democrat or can_carry
          union all select 'endorse', created_at, coalesce(nullif(org, ''), name), 'Sent an endorsement' from endorsements
          union all select 'donation', created_at, coalesce(nullif(org_name, ''), trim(first_name || ' ' || last_name)), 'Gave $' || amount from donations
        ) x order by at desc limit 15`);
      return json(res, 200, { totals: r.rows[0], recent: a.rows });
    }

    // Everyone who has reached the campaign, joined by email.
    if (req.method === "GET" && p === "/api/office/people") {
      const [s, pl, d, e, n] = await Promise.all([
        pool.query("select id, created_at, name, email, phone, address, block, volunteer from signups order by created_at"),
        pool.query("select id, created_at, name, email, phone, address, says_democrat, can_carry, in_district, enrolled_dem, signed_at from pledges order by created_at"),
        pool.query("select id, received_on, amount::float, refunded, first_name, last_name, org_name, email, phone, address, city, state, zip, employer, occupation from donations order by received_on"),
        pool.query("select id, created_at, kind, org, name, title, email, phone, address, status from endorsements order by created_at"),
        pool.query("select email, notes from contact_notes"),
      ]);
      const people = new Map();
      const get = (email, name) => {
        const k = String(email || "").toLowerCase().trim() || "name:" + String(name || "").toLowerCase();
        if (!people.has(k)) people.set(k, { key: k, email: k.startsWith("name:") ? "" : k, name: "", phone: "", address: "", first: null, last: null,
          tags: {}, given: 0, block: [], signups: [], pledges: [], donations: [], endorsements: [], notes: "" });
        return people.get(k);
      };
      const touch = (x, at, name, phone, address) => {
        const t = new Date(at).toISOString();
        if (!x.first || t < x.first) x.first = t;
        if (!x.last || t >= x.last) { x.last = t; if (name) x.name = name; if (phone) x.phone = phone; if (address) x.address = address; }
        if (!x.name && name) x.name = name; if (!x.phone && phone) x.phone = phone; if (!x.address && address) x.address = address;
      };
      for (const r of s.rows) { const x = get(r.email, r.name); touch(x, r.created_at, r.name, r.phone, r.address); x.signups.push(r); x.tags.joined = 1; if (r.volunteer) x.tags.volunteer = 1; if (r.block) x.block.push(r.block); }
      for (const r of pl.rows) { const x = get(r.email, r.name); touch(x, r.created_at, r.name, r.phone, r.address); x.pledges.push(r); if (r.says_democrat) x.tags.pledged = 1; if (r.can_carry) x.tags.carrier = 1; if (r.signed_at) x.tags.signed = 1; }
      for (const r of d.rows) {
        const nm = r.org_name || `${r.first_name} ${r.last_name}`.trim();
        const x = get(r.email, nm); touch(x, r.received_on, nm, r.phone, [r.address, r.city, r.state, r.zip].filter(Boolean).join(", "));
        x.donations.push(r); if (!r.refunded) { x.given += r.amount; x.tags.donor = 1; }
      }
      for (const r of e.rows) { const x = get(r.email, r.name); touch(x, r.created_at, r.name, r.phone, r.address); x.endorsements.push(r); x.tags.endorser = 1; }
      for (const r of n.rows) if (people.has(r.email)) people.get(r.email).notes = r.notes;
      const list = [...people.values()].sort((a, b) => (b.last || "").localeCompare(a.last || ""));
      for (const x of list) x.given = Math.round(x.given * 100) / 100;
      return json(res, 200, { people: list });
    }
    if (req.method === "PUT" && p === "/api/office/notes") {
      const b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      const email = clean(b.email, 200).toLowerCase(); if (!email) return json(res, 400, { error: "Notes are kept by email address; this person has none." });
      await pool.query(`insert into contact_notes (email, notes) values ($1, $2) on conflict (email) do update set notes = $2, updated_at = now()`, [email, text(b.notes, 5000)]);
      return json(res, 200, { ok: true });
    }
    let m = p.match(/^\/api\/office\/pledges\/(\d+)$/);
    if (req.method === "PUT" && m) {
      const b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      const tri = v => v === true || v === false ? v : null;
      const r = await pool.query("update pledges set in_district = $2, enrolled_dem = $3, signed_at = $4 where id = $1 returning id",
        [m[1], tri(b.in_district), tri(b.enrolled_dem), day(b.signed_at)]);
      return r.rowCount ? json(res, 200, { ok: true }) : json(res, 404, { error: "No such pledge." });
    }

    // Donations.
    if (req.method === "GET" && p === "/api/office/donations") {
      const r = await pool.query(`select id, ${COLS.join(", ")}, created_at, updated_at from donations order by received_on desc, id desc`);
      for (const x of r.rows) { x.amount = Number(x.amount); x.fee = Number(x.fee); }
      return json(res, 200, { donations: r.rows });
    }
    if (req.method === "POST" && p === "/api/office/donations/import") {
      const b = await body(req, 5 * 1024 * 1024); if (!b || !Array.isArray(b.rows)) return json(res, 400, { error: "That could not be read." });
      let added = 0, skipped = 0; const errors = [];
      const c = await pool.connect();
      try {
        await c.query("begin");
        for (const [i, row] of b.rows.slice(0, 20000).entries()) {
          const { d, error } = readDonation(row);
          if (error) { errors.push(`Row ${i + 2}: ${error}`); continue; }
          const r = await c.query(`insert into donations (${COLS.join(", ")}) values (${COLS.map((_, j) => "$" + (j + 1)).join(", ")})
            on conflict (method, source_ref) where source_ref <> '' do nothing returning id`, COLS.map(k => d[k]));
          if (r.rowCount) added++; else skipped++;
        }
        await c.query("commit");
      } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
      return json(res, 200, { added, skipped, errors: errors.slice(0, 50), errorCount: errors.length });
    }
    m = p.match(/^\/api\/office\/donations(?:\/(\d+))?$/);
    if (m && (req.method === "POST" && !m[1] || req.method === "PUT" && m[1])) {
      const b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      const { d, error } = readDonation(b); if (error) return json(res, 400, { error });
      try {
        const r = m[1]
          ? await pool.query(`update donations set ${COLS.map((k, j) => `${k} = $${j + 2}`).join(", ")}, updated_at = now() where id = $1 returning id`, [m[1], ...COLS.map(k => d[k])])
          : await pool.query(`insert into donations (${COLS.join(", ")}) values (${COLS.map((_, j) => "$" + (j + 1)).join(", ")}) returning id`, COLS.map(k => d[k]));
        return r.rowCount ? json(res, 200, { id: r.rows[0].id }) : json(res, 404, { error: "No such donation." });
      } catch (e) {
        if (e.code === "23505") return json(res, 400, { error: "A gift with that receipt or check number is already recorded." });
        throw e;
      }
    }
    if (req.method === "DELETE" && m && m[1]) {
      await pool.query("delete from donations where id = $1", [m[1]]);
      return json(res, 200, { ok: true });
    }

    // Event RSVPs: every event that takes them or has any, with its list.
    if (req.method === "GET" && p === "/api/office/rsvps") {
      const ev = await pool.query(`select id, slug, title, event_start, event_end, location, status, take_rsvps from news_posts
        where kind = 'event' and (take_rsvps or exists (select 1 from event_rsvps r where r.post_id = news_posts.id)) order by event_start desc nulls last`);
      const rs = await pool.query(`select id, post_id, created_at, updated_at, name, email, phone, guests, wants_updates from event_rsvps order by created_at`);
      return json(res, 200, { events: ev.rows.map(e => ({ ...e, rsvps: rs.rows.filter(r => String(r.post_id) === String(e.id)) })) });
    }
    m = p.match(/^\/api\/office\/rsvps\/(\d+)$/);
    if (req.method === "DELETE" && m) {
      const r = await pool.query("delete from event_rsvps where id = $1", [m[1]]);
      return r.rowCount ? json(res, 200, { ok: true }) : json(res, 404, { error: "No such RSVP." });
    }

    // Endorsements.
    if (req.method === "GET" && p === "/api/office/endorsements") {
      const r = await pool.query(`select id, created_at, kind, org, name, title, email, phone, address, statement, may_list, authorized, status, notes,
        list_group, list_name, list_what, list_quote from endorsements order by created_at desc`);
      return json(res, 200, { endorsements: r.rows });
    }
    m = p.match(/^\/api\/office\/endorsements\/(\d+)$/);
    if (req.method === "PUT" && m) {
      const b = await body(req); if (!b) return json(res, 400, { error: "That could not be read." });
      if (!ESTATUS.includes(b.status)) return json(res, 400, { error: "Unknown status." });
      const g = ["org", "biz", "people"].includes(b.list_group) ? b.list_group : "";
      const L = { name: clean(b.list_name, 200), what: clean(b.list_what, 200), quote: text(b.list_quote, 600) };
      if (b.status === "listed") {
        const cur = await pool.query("select may_list from endorsements where id = $1", [m[1]]);
        if (cur.rows.length && !cur.rows[0].may_list) return json(res, 400, { error: "They did not agree to be listed. Confirm it with them in writing first." });
        if (!g || !L.name) return json(res, 400, { error: "To list it, choose the group and the name shown on the site." });
      }
      const r = await pool.query(`update endorsements set status = $2, notes = $3, list_group = $4, list_name = $5, list_what = $6, list_quote = $7
        where id = $1 returning id`, [m[1], b.status, text(b.notes, 2000), g, L.name, L.what, L.quote]);
      return r.rowCount ? json(res, 200, { ok: true }) : json(res, 404, { error: "No such endorsement." });
    }
    return json(res, 404, { error: "Not found" });
  };
};
