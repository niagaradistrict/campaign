// Campaign email, sent through Resend (https://resend.com).
// The Resend key and each email's wording and on/off switch are managed in the office (Settings).
// The defaults below are what an email says until someone edits it there.
// Images load from https://westside2027.com/email/, which nginx serves even while the site shows "coming soon".

const SITE = process.env.PUBLIC_URL || "https://westside2027.com";
const FROM = process.env.EMAIL_FROM || "Zayas for Niagara <niagaradistrict@westside2027.com>";
const REPLY_TO = process.env.EMAIL_REPLY_TO || "niagaradistrict@westside2027.com";

const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dollars = n => "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const firstName = name => String(name || "").trim().split(/\s+/)[0] || "";

// Each email: what it is, the words someone can edit, and their defaults. {first_name} and {inviter} are filled in when sent.
const TEMPLATES = {
  pledge_thanks: {
    label: "Thanks for pledging",
    when: "Sent to a person right after they pledge to sign the petition.",
    canTurnOff: true,
    vars: ["{first_name}"],
    subject: "Thanks for pledging to sign",
    fields: [
      { k: "preheader", label: "Preview line (shown after the subject in most inboxes)", def: "The campaign will bring the petition to you when signing opens in 2027." },
      { k: "heading", label: "Heading", def: "Thank you, {first_name}." },
      { k: "intro", label: "Opening paragraph", long: true, def: "Your pledge to sign the petition is in. To be on the ballot in the 2027 Democratic primary for Buffalo Common Council, Zayas needs signatures from enrolled Democrats who live in the Niagara District. You are now one of them." },
      { k: "step1_title", label: "Step 1", def: "You pledged" },
      { k: "step1_text", label: "Step 1 detail", def: "Done. Thank you." },
      { k: "step2_title", label: "Step 2", def: "The campaign brings the petition to you" },
      { k: "step2_text", label: "Step 2 detail", def: "When signing opens in 2027, the campaign will reach out to set a time and place." },
      { k: "step3_title", label: "Step 3", def: "You sign in person, in ink" },
      { k: "step3_text", label: "Step 3 detail", def: "A pledge is not a signature. The petition itself has to be signed by hand." },
      { k: "carry_note", label: "Note for people who can collect signatures (only they see it)", long: true, def: "You said you can help collect signatures. The campaign will be in touch about that too." },
      { k: "share_heading", label: "Share heading", def: "Ask a neighbor to pledge" },
      { k: "share_text", label: "Share paragraph", long: true, def: "Every pledge from the district is a signature the campaign can count on. Forward this email, or send the pledge page to someone who lives on your block." },
      { k: "button", label: "Button", def: "Share the pledge" },
    ],
    why: "You're getting this because you pledged at westside2027.com.",
  },
  rsvp_confirm: {
    label: "RSVP confirmation",
    when: "Sent to a person right after they RSVP to an event on the site. The event's day, time and place are filled in, and a calendar file is attached.",
    canTurnOff: true,
    vars: ["{first_name}", "{event}"],
    subject: "You're on the list: {event}",
    fields: [
      { k: "preheader", label: "Preview line (shown after the subject in most inboxes)", def: "The day, time and place are inside, with a calendar file." },
      { k: "heading", label: "Heading", def: "You're on the list, {first_name}." },
      { k: "intro", label: "Opening paragraph", long: true, def: "Thanks for the RSVP. Here are the details." },
      { k: "button", label: "Button", def: "Add to calendar" },
      { k: "change_note", label: "Note under the button", long: true, def: "Plans changed, or bringing more people? Reply to this email and the campaign will update the list." },
    ],
    why: "You're getting this because you sent an RSVP at westside2027.com.",
  },
  donation_thanks: {
    label: "Thanks for giving",
    when: "Sent to a donor once their gift comes in from ActBlue. The office checks ActBlue every two hours, so it can arrive a few hours after the gift. ActBlue sends its own receipt right away; that one can't be turned off.",
    canTurnOff: true,
    vars: ["{first_name}", "{amount}"],
    subject: "Thank you for your gift",
    fields: [
      { k: "preheader", label: "Preview line (shown after the subject in most inboxes)", def: "Your gift to West Side for Zayas came through." },
      { k: "heading", label: "Heading", def: "Thank you, {first_name}." },
      { k: "intro", label: "Opening paragraph", long: true, def: "Your gift of {amount} to West Side for Zayas came through. This campaign is paid for by neighbors." },
      { k: "receipt_note", label: "Note under the gift's details (amount, date and receipt number are filled in above it)", long: true, def: "ActBlue takes the payment and has sent your receipt in a separate email. Keep that one for your records." },
      { k: "next_heading", label: "Second heading", def: "Pledge to sign the petition" },
      { k: "next_text", label: "Second paragraph", long: true, def: "Enrolled Democrats in the Niagara District can sign the petition that puts Matthew on the June 2027 primary ballot. Pledge now, and we will bring the petition to you when signing opens." },
      { k: "button", label: "Button", def: "Pledge to sign" },
    ],
    why: "You're getting this because you gave to West Side for Zayas through ActBlue.",
  },
  team_invite: {
    label: "Team invite",
    when: "Sent when an admin invites someone to the office. Always on: invites need it.",
    canTurnOff: false,
    vars: ["{first_name}", "{inviter}"],
    subject: "You're invited to the Zayas for Niagara office",
    fields: [
      { k: "preheader", label: "Preview line", def: "Set your password to get started. The link works for 7 days." },
      { k: "heading", label: "Heading", def: "Join the campaign office" },
      { k: "intro", label: "Opening paragraph", long: true, def: "{inviter} invited you to the office for Zayas for Niagara. The office is where the campaign team sees sign-ups, pledges, donations and endorsements, and runs the website." },
      { k: "button", label: "Button", def: "Set your password" },
      { k: "note", label: "Small print under the button", long: true, def: "The link works once, for 7 days. If it has expired, ask {inviter} to send a new one." },
    ],
    why: "You're getting this because someone on the campaign invited you to its office.",
  },
};

// The saved wording for an email, with defaults filled in.
function withDefaults(key, saved) {
  const t = TEMPLATES[key], f = (saved && saved.fields) || {};
  const fields = {};
  for (const x of t.fields) fields[x.k] = typeof f[x.k] === "string" ? f[x.k] : x.def;
  return { subject: saved && saved.subject ? saved.subject : t.subject, fields };
}

function fill(s, vars) {
  let out = String(s || "");
  if (!vars.first_name) out = out.replace(/,?\s*\{first_name\}/g, "");
  return out.replace(/\{(first_name|inviter|event|amount)\}/g, (_, k) => vars[k] || "");
}

const F = "Georgia, 'Times New Roman', serif", S = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

// The campaign's email frame: navy header with the flag, the red band, cream page, navy footer with the disclaimer.
// Tables and inline styles only, so it holds up in Gmail, Outlook and phone mail apps.
function frame({ preheader, body, why }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only"><title>Zayas for Niagara</title></head>
<body style="margin:0;padding:0;background:#FBF8F1;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#FBF8F1;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FBF8F1;">
<tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;">
    <tr><td style="background:#12233F;padding:26px 32px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;padding-right:14px;"><img src="${SITE}/email/flag.png?v=2" width="26" height="44" alt="" style="display:block;border:0;"></td>
        <td style="vertical-align:middle;font-family:${F};font-size:26px;line-height:1.1;color:#FBF8F1;font-weight:700;">Zayas <span style="font-weight:400;font-style:italic;">for Niagara</span></td>
      </tr></table>
    </td></tr>
    <tr><td style="height:6px;line-height:6px;font-size:0;background:#FBF8F1;">&nbsp;</td></tr>
    <tr><td style="height:10px;line-height:10px;font-size:0;background:#C8102E;">&nbsp;</td></tr>
    <tr><td style="background:#ffffff;padding:36px 32px 34px;font-family:${S};font-size:17px;line-height:1.6;color:#12233F;">
      ${body}
    </td></tr>
    <tr><td style="background:#12233F;padding:24px 32px;font-family:${S};font-size:13px;line-height:1.6;color:#d5dbe6;">
      <div style="margin-bottom:10px;"><span style="display:inline-block;font-family:${F};font-size:17px;line-height:1.2;color:#FBF8F1;font-weight:700;padding-bottom:5px;border-bottom:3px solid #C8102E;">Zayas <span style="font-weight:400;font-style:italic;">for Niagara</span></span></div>
      Buffalo Common Council &middot; Niagara District &middot; 2027 primary<br>
      Questions? Reply to this email or write to <a href="mailto:${REPLY_TO}" style="color:#FBF8F1;">${REPLY_TO}</a>.<br>
      ${why ? esc(why) + "<br>" : ""}
      <span style="color:#FBF8F1;font-weight:600;">Paid for by West Side for Zayas</span>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}
const para = (t, style) => `<p style="margin:0 0 ${style || "24px"};">${esc(t).replace(/\n/g, "<br>")}</p>`;
const button = (href, label) => `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#C8102E;border-radius:6px;">
        <a href="${esc(href)}" style="display:inline-block;padding:13px 24px;font-family:${S};font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;">${esc(label)}</a>
      </td></tr></table>`;

// Build an email. data: pledge_thanks { name, carry }, team_invite { name, inviter, link }.
function render(key, saved, data) {
  const t = TEMPLATES[key], w = withDefaults(key, saved);
  const vars = { first_name: firstName(data.name), inviter: data.inviter || "The campaign", event: data.event ? data.event.title : "", amount: data.amount != null ? dollars(data.amount) : "" };
  const f = {}; for (const k in w.fields) f[k] = fill(w.fields[k], vars);
  const subject = fill(w.subject, vars);
  let body, text;
  if (key === "pledge_thanks") {
    const step = (n, title, detail) => `<tr>
      <td style="width:34px;vertical-align:top;padding:14px 0;border-top:2px solid #12233F;font-family:${F};font-size:24px;font-weight:700;color:#C8102E;line-height:1.1;">${n}</td>
      <td style="vertical-align:top;padding:14px 0;border-top:2px solid #12233F;"><div style="font-family:${F};font-size:18px;font-weight:700;color:#12233F;line-height:1.3;">${esc(title)}</div><div style="font-size:15px;color:#4c5a72;margin-top:2px;">${esc(detail)}</div></td></tr>`;
    body = `
      <h1 style="margin:0 0 14px;font-family:${F};font-size:32px;line-height:1.15;color:#12233F;">${esc(f.heading)}</h1>
      ${para(f.intro)}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 26px;">
        ${step(1, f.step1_title, f.step1_text)}${step(2, f.step2_title, f.step2_text)}${step(3, f.step3_title, f.step3_text)}
      </table>
      ${data.carry && f.carry_note ? `<p style="margin:0 0 24px;padding:14px 16px;background:#FBF8F1;border-left:4px solid #1F6FB2;">${esc(f.carry_note)}</p>` : ""}
      <h2 style="margin:0 0 8px;font-family:${F};font-size:22px;line-height:1.2;color:#12233F;">${esc(f.share_heading)}</h2>
      ${para(f.share_text, "18px")}
      ${button(SITE + "/pledge", f.button)}
      <p style="margin:18px 0 0;font-size:15px;color:#4c5a72;">Or read the agenda at <a href="${SITE}" style="color:#1F6FB2;">westside2027.com</a>.</p>`;
    text = [f.heading, "", f.intro, "",
      "1. " + f.step1_title + ". " + f.step1_text, "2. " + f.step2_title + ". " + f.step2_text, "3. " + f.step3_title + ". " + f.step3_text, "",
      ...(data.carry && f.carry_note ? [f.carry_note, ""] : []),
      f.share_heading + ": " + SITE + "/pledge", "", f.share_text, ""];
  } else if (key === "rsvp_confirm") {
    const e = data.event, TZ = "America/New_York";
    const time = d => new Date(d).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).replace(":00", "");
    const when = new Date(e.event_start).toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" }) + ", " + time(e.event_start) + (e.event_end ? " to " + time(e.event_end) : "");
    const party = data.guests > 1 ? "RSVP for " + data.guests + " people" : "RSVP for 1 person";
    const page = SITE + "/news/" + e.slug;
    body = `
      <h1 style="margin:0 0 14px;font-family:${F};font-size:32px;line-height:1.15;color:#12233F;">${esc(f.heading)}</h1>
      ${para(f.intro)}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 26px;"><tr><td style="background:#FBF8F1;border-left:6px solid #1F6FB2;padding:16px 20px;">
        <div style="font-family:${F};font-size:21px;font-weight:700;line-height:1.25;color:#12233F;">${esc(e.title)}</div>
        <div style="font-size:17px;font-weight:700;margin-top:8px;">${esc(when)}</div>
        ${e.location ? `<div style="font-size:16px;margin-top:2px;">${esc(e.location)}</div>` : ""}
        <div style="font-size:15px;color:#4c5a72;margin-top:8px;">${esc(party)}</div>
      </td></tr></table>
      ${button(SITE + "/api/news/" + e.slug + "/event.ics", f.button)}
      <p style="margin:18px 0 0;font-size:15px;color:#4c5a72;">${esc(f.change_note)}</p>
      <p style="margin:12px 0 0;font-size:15px;color:#4c5a72;">The event's page: <a href="${esc(page)}" style="color:#1F6FB2;">${esc(page.replace(/^https?:\/\//, ""))}</a></p>`;
    text = [f.heading, "", f.intro, "", e.title, when, e.location || "", party, "", f.button + ": " + SITE + "/api/news/" + e.slug + "/event.ics", "", f.change_note, "", "The event's page: " + page, ""];
  } else if (key === "donation_thanks") {
    // The gift's details, from ActBlue's report. data.day is YYYY-MM-DD.
    const rows = [["Amount", vars.amount]];
    if (data.day) rows.push(["Date", new Date(data.day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" })]);
    if (data.ref) rows.push(["ActBlue receipt number", data.ref]);
    body = `
      <h1 style="margin:0 0 14px;font-family:${F};font-size:32px;line-height:1.15;color:#12233F;">${esc(f.heading)}</h1>
      ${para(f.intro, "18px")}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 26px;"><tr><td style="background:#FBF8F1;border-left:6px solid #1F6FB2;padding:14px 20px;">
        <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:16px;line-height:1.5;">${rows.map(r => `<tr><td style="padding:2px 18px 2px 0;color:#4c5a72;vertical-align:top;">${esc(r[0])}</td><td style="padding:2px 0;font-weight:700;vertical-align:top;overflow-wrap:anywhere;">${esc(r[1])}</td></tr>`).join("")}</table>
        ${f.receipt_note ? `<div style="font-size:15px;color:#4c5a72;margin-top:10px;">${esc(f.receipt_note)}</div>` : ""}
      </td></tr></table>
      <h2 style="margin:0 0 8px;font-family:${F};font-size:22px;line-height:1.2;color:#12233F;">${esc(f.next_heading)}</h2>
      ${para(f.next_text, "18px")}
      ${button(SITE + "/pledge", f.button)}
      <p style="margin:18px 0 0;font-size:15px;color:#4c5a72;">Or read the agenda at <a href="${SITE}" style="color:#1F6FB2;">westside2027.com</a>.</p>`;
    text = [f.heading, "", f.intro, "", ...rows.map(r => r[0] + ": " + r[1]), "", ...(f.receipt_note ? [f.receipt_note, ""] : []), f.next_heading, "", f.next_text, "", f.button + ": " + SITE + "/pledge", ""];
  } else if (key === "team_invite") {
    body = `
      <h1 style="margin:0 0 14px;font-family:${F};font-size:32px;line-height:1.15;color:#12233F;">${esc(f.heading)}</h1>
      ${para(f.intro)}
      ${button(data.link, f.button)}
      <p style="margin:18px 0 0;font-size:15px;color:#4c5a72;">${esc(f.note)}</p>
      <p style="margin:12px 0 0;font-size:13px;color:#4c5a72;overflow-wrap:anywhere;">If the button doesn't work, copy this into your browser: ${esc(data.link)}</p>`;
    text = [f.heading, "", f.intro, "", f.button + ": " + data.link, "", f.note, ""];
  }
  text = text.concat(["Questions? Reply to this email.", "Zayas for Niagara · Buffalo Common Council · Niagara District · 2027 primary", t.why, "Paid for by West Side for Zayas"]).join("\n");
  return { subject, html: frame({ preheader: f.preheader, body, why: t.why }), text };
}

module.exports = function email({ store }) {
  async function send({ to, subject, html, text, attachments }) {
    const key = await store.secret("resend_api_key");
    if (!key) throw new Error("Email isn't set up. Add the Resend key in Settings → Connections.");
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject, html, text, ...(attachments ? { attachments } : {}) }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("Resend said: " + (d.message || r.status));
    return d;
  }
  async function build(key, data, draft) {
    return render(key, draft || await store.template(key), data);
  }
  // Called after a pledge is saved. Never throws: a failed email must not lose the pledge.
  function sendPledgeThanks(p) {
    (async () => {
      const t = await store.template("pledge_thanks");
      if (!t.enabled || !p.email) return;
      const m = render("pledge_thanks", t, p);
      const d = await send({ to: p.email, ...m });
      console.log("[email] pledge thanks sent", d.id || "");
    })().catch(e => console.error("[email] pledge thanks failed:", e.message));
  }
  // Called after an RSVP is saved. Never throws: a failed email must not lose the RSVP.
  function sendRsvpConfirm(r) {
    (async () => {
      const t = await store.template("rsvp_confirm");
      if (!t.enabled || !r.email) return;
      const m = render("rsvp_confirm", t, r);
      const attachments = r.ics ? [{ filename: r.event.slug + ".ics", content: Buffer.from(r.ics, "utf8").toString("base64"), content_type: "text/calendar" }] : undefined;
      const d = await send({ to: r.email, ...m, attachments });
      console.log("[email] rsvp confirmation sent", d.id || "");
    })().catch(e => console.error("[email] rsvp confirmation failed:", e.message));
  }
  // Called by the ActBlue sync for each new gift. Never throws: a failed email must not stop the sync.
  async function sendDonationThanks(g) {
    try {
      const t = await store.template("donation_thanks");
      if (!t.enabled || !g.email) return false;
      const d = await send({ to: g.email, ...render("donation_thanks", t, g) });
      console.log("[email] donation thanks sent", d.id || "");
      return true;
    } catch (e) { console.error("[email] donation thanks failed:", e.message); return false; }
  }
  return { send, build, sendPledgeThanks, sendRsvpConfirm, sendDonationThanks, TEMPLATES, withDefaults };
};
module.exports.TEMPLATES = TEMPLATES;
module.exports.render = render;
