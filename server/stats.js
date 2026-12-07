// Zayas for Niagara: website visitor numbers for the office's Overview tab.
// Reads the campaign's own Umami database (umami_campaign) through a read-only role. Nothing here writes.
// Env: STATS_DATABASE_URL and STATS_WEBSITE_ID. Without them the route answers { off: true } and the panel stays hidden.

const { Pool } = require("pg");
const TZ = "America/New_York";

module.exports = function stats({ json }) {
  const site = process.env.STATS_WEBSITE_ID, conn = process.env.STATS_DATABASE_URL;
  const pool = site && conn ? new Pool({ connectionString: conn, max: 2 }) : null;
  if (pool) pool.on("error", () => {});
  const OWN = /(^|\.)westside2027\.com$/;
  const SOURCES = [[/instagram/, "Instagram"], [/facebook|fb\.me|fb\.com/, "Facebook"], [/google\./, "Google"], [/(^|\.)t\.co$|twitter|x\.com$/, "X"],
    [/bing\./, "Bing"], [/duckduckgo/, "DuckDuckGo"], [/linkedin|lnkd\.in/, "LinkedIn"], [/nextdoor/, "Nextdoor"], [/reddit/, "Reddit"]];
  const sourceName = d => { if (!d) return "Direct or unknown"; const m = SOURCES.find(s => s[0].test(d)); return m ? m[1] : d.replace(/^www\./, ""); };

  return async function route(req, res, url) {
    if (req.method !== "GET" || url.pathname !== "/api/office/stats") return false;
    if (!pool) return json(res, 200, { off: true });
    const days = [7, 28, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 28;
    // The period is whole days in Buffalo time, ending today.
    const W = `website_id = $1 and created_at >= ((now() at time zone '${TZ}')::date - ($2::int - 1)) at time zone '${TZ}'`;
    const PREV = `website_id = $1 and created_at >= ((now() at time zone '${TZ}')::date - (2 * $2::int - 1)) at time zone '${TZ}'
      and created_at < ((now() at time zone '${TZ}')::date - ($2::int - 1)) at time zone '${TZ}'`;
    const a = [site, days], one = async (sql) => (await pool.query(sql, a)).rows;
    const tot = w => `select count(*) filter (where event_type = 1)::int views, count(distinct visit_id)::int visits, count(distinct session_id)::int people from website_event where ${w}`;
    try {
      const [now, prev, daily, pages, refs, devices, events, asks] = await Promise.all([
        one(tot(W)), one(tot(PREV)),
        one(`select to_char(d, 'YYYY-MM-DD') as day, coalesce(v.visits, 0)::int visits from generate_series((now() at time zone '${TZ}')::date - ($2::int - 1), (now() at time zone '${TZ}')::date, interval '1 day') d
             left join (select (created_at at time zone '${TZ}')::date as day, count(distinct visit_id) as visits from website_event where ${W} group by 1) v on v.day = d::date order by d`),
        one(`select split_part(url_path, '#', 1) path, count(*)::int views, count(distinct session_id)::int people from website_event where ${W} and event_type = 1 group by 1 order by 2 desc limit 12`),
        one(`select coalesce(referrer_domain, '') domain, count(distinct visit_id)::int visits from website_event where ${W} and event_type = 1 group by 1`),
        one(`select coalesce(nullif(s.device, ''), 'unknown') device, count(distinct e.session_id)::int people from website_event e join session s on s.session_id = e.session_id where e.${W.replace(/created_at/g, "e.created_at")} group by 1 order by 2 desc`),
        one(`select event_name name, count(*)::int n, count(distinct session_id)::int people from website_event where ${W} and event_type = 2 and event_name is not null group by 1 order by 2 desc`),
        one(`select e.event_name name, d.string_value ask, count(*)::int n from website_event e join event_data d on d.website_event_id = e.event_id and d.data_key = 'ask'
             where e.${W.replace(/created_at/g, "e.created_at")} and e.event_name in ('agenda-popup', 'agenda-click') group by 1, 2 order by 3 desc`),
      ]);
      const src = {};
      for (const r of refs) { if (OWN.test(r.domain)) continue; const n = sourceName(r.domain); src[n] = (src[n] || 0) + r.visits; }
      const sources = Object.entries(src).map(([name, visits]) => ({ name, visits })).sort((x, y) => y.visits - x.visits).slice(0, 8);
      return json(res, 200, { days, now: now[0], prev: prev[0], daily, pages, sources, devices, events, asks });
    } catch (e) {
      console.error("stats:", e.message);
      return json(res, 200, { error: "The visitor numbers could not be read just now." });
    }
  };
};
