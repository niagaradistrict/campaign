// Campaign email, sent through Resend (https://resend.com). Nothing sends unless RESEND_API_KEY is set,
// and each email has its own switch in the settings file so it can be approved and turned on separately:
//   EMAIL_PLEDGE_THANKS=1   the "thanks for pledging" email to the person who pledged
// Images load from https://westside2027.com/email/, which nginx serves even while the site shows "coming soon".

const FROM = process.env.EMAIL_FROM || "Zayas for Niagara <niagaradistrict@westside2027.com>";
const REPLY_TO = process.env.EMAIL_REPLY_TO || "niagaradistrict@westside2027.com";
const SITE = process.env.PUBLIC_URL || "https://westside2027.com";

const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const firstName = name => String(name || "").trim().split(/\s+/)[0] || "";

async function send({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { skipped: "no key" };
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject, html, text }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Resend " + r.status + ": " + (d.message || "error"));
  return d;
}

// The campaign's email frame: blue flag header with the red band, cream page, navy footer with the disclaimer.
// Tables and inline styles only, so it holds up in Gmail, Outlook and phone mail apps.
function frame({ preheader, body, why }) {
  const F = "Georgia, 'Times New Roman', serif", S = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only"><title>Zayas for Niagara</title></head>
<body style="margin:0;padding:0;background:#FBF8F1;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#FBF8F1;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FBF8F1;">
<tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;">
    <tr><td style="background:#1F6FB2;padding:26px 32px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;padding-right:14px;"><img src="${SITE}/email/flag.png" width="26" height="44" alt="" style="display:block;border:0;"></td>
        <td style="vertical-align:middle;font-family:${F};font-size:26px;line-height:1.1;color:#FBF8F1;font-weight:700;">Zayas <span style="font-weight:400;font-style:italic;">for Niagara</span></td>
      </tr></table>
    </td></tr>
    <tr><td style="height:6px;line-height:6px;font-size:0;background:#FBF8F1;">&nbsp;</td></tr>
    <tr><td style="height:10px;line-height:10px;font-size:0;background:#C8102E;">&nbsp;</td></tr>
    <tr><td style="background:#ffffff;padding:36px 32px 34px;font-family:${S};font-size:17px;line-height:1.6;color:#12233F;">
      ${body}
    </td></tr>
    <tr><td style="background:#12233F;padding:24px 32px;font-family:${S};font-size:13px;line-height:1.6;color:#d5dbe6;">
      <div style="font-family:${F};font-size:17px;color:#FBF8F1;font-weight:700;margin-bottom:6px;">Zayas <span style="font-weight:400;font-style:italic;">for Niagara</span></div>
      Buffalo Common Council &middot; Niagara District &middot; 2027 primary<br>
      Questions? Reply to this email or write to <a href="mailto:${REPLY_TO}" style="color:#FBF8F1;">${REPLY_TO}</a>.<br>
      ${why ? esc(why) + "<br>" : ""}
      <span style="color:#FBF8F1;font-weight:600;">Paid for by West Side for Zayas</span>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

function pledgeThanks({ name, carry }) {
  const S = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif", F = "Georgia, 'Times New Roman', serif";
  const first = firstName(name), hi = first ? "Thank you, " + esc(first) + "." : "Thank you.";
  const step = (n, title, text) => `<tr>
      <td style="width:34px;vertical-align:top;padding:14px 0;border-top:2px solid #12233F;font-family:${F};font-size:24px;font-weight:700;color:#C8102E;line-height:1.1;">${n}</td>
      <td style="vertical-align:top;padding:14px 0;border-top:2px solid #12233F;"><div style="font-family:${F};font-size:18px;font-weight:700;color:#12233F;line-height:1.3;">${title}</div><div style="font-size:15px;color:#4c5a72;margin-top:2px;">${text}</div></td></tr>`;
  const body = `
      <h1 style="margin:0 0 14px;font-family:${F};font-size:32px;line-height:1.15;color:#12233F;">${hi}</h1>
      <p style="margin:0 0 24px;">Your pledge to sign the petition is in. To be on the ballot in the 2027 Democratic primary for Buffalo Common Council, Zayas needs signatures from enrolled Democrats who live in the Niagara District. You are now one of them.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 26px;">
        ${step(1, "You pledged", "Done. Thank you.")}
        ${step(2, "The campaign brings the petition to you", "When signing opens in 2027, the campaign will reach out to set a time and place.")}
        ${step(3, "You sign in person, in ink", "A pledge is not a signature. The petition itself has to be signed by hand.")}
      </table>
      ${carry ? `<p style="margin:0 0 24px;padding:14px 16px;background:#FBF8F1;border-left:4px solid #1F6FB2;">You said you can help collect signatures. The campaign will be in touch about that too.</p>` : ""}
      <h2 style="margin:0 0 8px;font-family:${F};font-size:22px;line-height:1.2;color:#12233F;">Ask a neighbor to pledge</h2>
      <p style="margin:0 0 18px;">Every pledge from the district is a signature the campaign can count on. Forward this email, or send the pledge page to someone who lives on your block.</p>
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#C8102E;border-radius:6px;">
        <a href="${SITE}/pledge" style="display:inline-block;padding:13px 24px;font-family:${S};font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;">Share the pledge</a>
      </td></tr></table>
      <p style="margin:18px 0 0;font-size:15px;color:#4c5a72;">Or read the agenda at <a href="${SITE}" style="color:#1F6FB2;">westside2027.com</a>.</p>`;
  const text = [
    (first ? "Thank you, " + first + "." : "Thank you."), "",
    "Your pledge to sign the petition is in. To be on the ballot in the 2027 Democratic primary for Buffalo Common Council, Zayas needs signatures from enrolled Democrats who live in the Niagara District. You are now one of them.", "",
    "1. You pledged. Done. Thank you.",
    "2. The campaign brings the petition to you. When signing opens in 2027, the campaign will reach out to set a time and place.",
    "3. You sign in person, in ink. A pledge is not a signature. The petition itself has to be signed by hand.", "",
    ...(carry ? ["You said you can help collect signatures. The campaign will be in touch about that too.", ""] : []),
    "Ask a neighbor to pledge: " + SITE + "/pledge", "",
    "Questions? Reply to this email.",
    "Zayas for Niagara · Buffalo Common Council · Niagara District · 2027 primary",
    "You're getting this because you pledged at westside2027.com.",
    "Paid for by West Side for Zayas",
  ].join("\n");
  return {
    subject: "Thanks for pledging to sign",
    html: frame({ preheader: "The campaign will bring the petition to you when signing opens in 2027.", body, why: "You're getting this because you pledged at westside2027.com." }),
    text,
  };
}

// Called after a pledge is saved. Never throws: a failed email must not lose the pledge.
function sendPledgeThanks(p) {
  if (process.env.EMAIL_PLEDGE_THANKS !== "1" || !p.email) return;
  const m = pledgeThanks(p);
  send({ to: p.email, ...m })
    .then(d => console.log("[email] pledge thanks sent", d.id || d.skipped || ""))
    .catch(e => console.error("[email] pledge thanks failed:", e.message));
}

module.exports = { send, pledgeThanks, sendPledgeThanks };
