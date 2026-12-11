"use strict";
// Pro: what this visitor has, the locked areas, the pricing page and the Droplab trial. The server enforces all of it
// (fngameanalyzer/paywall.py); this file only shows it.
let PLAN = { paywall: false }, PLAN_AT = 0, PLAN_FOR = "";
async function loadPlan(force) {
  const t = sessionOk() ? SESSION.token : "";
  if (t) await claimInvite();
  if (force || t !== PLAN_FOR || Date.now() - PLAN_AT > 60000) {
    const d = t ? await j("/api/plan").catch(() => null) : null;
    PLAN = d && !d.error ? d : { paywall: false }; PLAN_FOR = t; PLAN_AT = d && !d.error ? Date.now() : 0;
  }
  return PLAN;
}
const isPro = () => !PLAN.paywall || !!PLAN.pro;
const isOpen = (kind, id) => isPro() || (PLAN[kind] || []).includes(id);
const money = cents => "$" + (cents % 100 ? (cents / 100).toFixed(2) : cents / 100);
const post = (url, body) => j(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) }).catch(() => ({ error: "Could not reach the site." }));

// someone opened an invite link (/?ref=code): keep the code until they are signed in, then hand it to the server once
(() => {
  const q = new URLSearchParams(location.search), code = q.get("ref");
  if (!code) return;
  if (/^[a-z0-9]{4,16}$/i.test(code)) store.set("ref", code);
  q.delete("ref");
  history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash);
})();
let CLAIMING = null;
function claimInvite() {
  const code = store.get("ref", "");
  if (!code) return null;
  return CLAIMING || (CLAIMING = post("/api/referral/claim", { code }).then(r => {
    if (r.ok || (r.error && r.error !== "Could not reach the site.")) store.set("ref", "");
    CLAIMING = null;
  }));
}

// the Invite page: your link, the reward you picked and what it has earned
async function invitePage() {
  app.innerHTML = head("Invite friends", "Earn when a friend you invite pays for Pro.") + '<div id="invbox"><p class="mut">Loading…</p></div>';
  const d = await j("/api/referral").catch(() => ({ error: "Could not reach the site." }));
  const box = $("#invbox"); if (!box) return;
  if (d.error) { box.innerHTML = `<p class="err">${esc(d.error)}</p>`; return; }
  const link = location.origin + "/?ref=" + d.code;
  const share = "I use FNCS Lab to see cutoff predictions. I earn a reward if you buy through my link: " + link;
  const stat = (label, value) => `<div class="inv-stat"><span>${label}</span><b>${value}</b></div>`;
  const choice = (id, title, text) => `<button type="button" class="inv-opt ${d.reward === id ? "on" : ""}" data-reward="${id}" aria-pressed="${d.reward === id}"><b>${title}</b><span>${text}</span></button>`;
  const free = d.free.until ? `Free Pro runs until <b>${fmt(d.free.until)}</b>.` : d.free.saved_days ? `<b>${d.free.saved_days} free days</b> saved. They start when your monthly plan stops renewing.` : "";
  box.innerHTML = `${d.paywall ? "" : '<p class="mut">Payments are not open yet, so nothing can be earned yet. Your link already works.</p>'}
    <section class="inv-card"><h2>Your link</h2><div class="inv-link"><input id="invlink" readonly value="${esc(link)}" aria-label="Your invite link"><button id="invcopy">Copy link</button><button class="sec" id="invshare">Copy message</button></div>
      <p class="small">Say that you earn from the link whenever you share it. It is required.</p></section>
    <section class="inv-card"><h2>Your reward</h2><div class="inv-opts">
      ${choice("month", "Free month", "30 days of Pro for each friend who pays.")}
      ${choice("cash", Math.round(d.share * 100) + "% cash", `${money(d.per_month)} for each monthly payment they make, ${money(d.per_life)} if they buy lifetime. Paid from ${money(d.minimum)}.`)}</div>
      ${d.adult ? "" : '<label class="agree"><input type="checkbox" id="invadult"><span>For cash: I am 18 or older and agree to the referral rules in the <a href="#/terms">Terms</a>.</span></label>'}
      ${d.lifetime && d.reward === "month" ? "<p class=\"small\">You already have Pro for life, so free months add nothing. Pick cash if you are 18 or older.</p>" : ""}
      <p class="small">Cash: any payout fees come out of your payment, and you report and pay your own taxes.</p>
      <p class="small">A change applies to friends who pay after it.</p><p class="small err" id="invmsg" role="alert"></p></section>
    <section class="inv-card"><h2>Results</h2><div class="inv-stats">${stat("Friends who paid", d.friends)}${stat("Free months earned", d.months)}${stat("Waiting (" + d.hold_days + " days)", money(d.cash.waiting))}${stat("Ready", money(d.cash.ready))}${stat("Paid to you", money(d.cash.paid))}</div>
      ${free ? `<p>${free}</p>` : ""}${d.cash.ready >= d.minimum ? "<p>Your balance is due. We send it through Stripe to the email on your account.</p>" : ""}</section>`;
  const copy = (btn, text) => navigator.clipboard.writeText(text).then(() => { btn.textContent = "Copied"; }, () => { $("#invlink").select(); });
  $("#invcopy").onclick = e => copy(e.target, link);
  $("#invshare").onclick = e => copy(e.target, share);
  $$("#invbox [data-reward]").forEach(b => b.onclick = async () => {
    const r = await post("/api/referral/choice", { reward: b.dataset.reward, adult: !!($("#invadult") && $("#invadult").checked) });
    if (r.ok) invitePage(); else $("#invmsg").textContent = r.error || "Could not save.";
  });
}

// a blurred stand-in with the way to open it: "cutoff" and "rotation" cost a free use, "pro" needs Pro
function lockBox(el, kind, id, what) {
  if (!el) return;
  const left = (PLAN.left || {})[kind] || 0, word = kind === "cutoff" ? "tournament" : "match";
  const body = kind !== "pro" && left > 0
    ? `<p>${what}.</p><button class="use">Use 1 free ${word} (${left} of ${PLAN.free_uses} left)</button><p class="small">Opens this ${word} for your account for good. Free uses do not refill${kind === "cutoff" ? "; finished tournaments never need one" : ""}.</p><a class="small" href="#/plans">Or get Pro for everything</a>`
    : `<p>${what}${kind === "pro" ? " are part of Pro" : ". Your free uses are used up"}.</p><a class="btn" href="#/plans">See Pro · ${money(PLAN.prices.month)} a month or ${money(PLAN.prices.life)} once</a>`;
  el.innerHTML = `<div class="lock"><div class="lock-blur" aria-hidden="true">${[40, 65, 52, 80, 58, 92, 70, 48, 75, 60].map(h => `<i style="height:${h}%"></i>`).join("")}</div><div class="lock-card"><h3>Locked</h3>${body}<p class="small err" role="alert"></p></div></div>`;
  const b = el.querySelector(".use");
  if (b) b.onclick = async () => {
    b.disabled = true;
    const r = await post("/api/unlock", { kind, id });
    if (r.ok) { await loadPlan(true); route(); } else { b.disabled = false; el.querySelector("[role=alert]").textContent = r.error || "Could not unlock."; }
  };
}

// buttons that leave for another company's approval page
async function leaveFor(btn, url, body, msg, prefix) {
  btn.disabled = true; msg.textContent = "";
  const r = await post(url, body);
  if (r.url && r.url.startsWith(prefix)) location.href = r.url;
  else { btn.disabled = false; msg.textContent = r.error || "Could not open the page."; }
}

function trialCard() {
  const t = PLAN.trial || {};
  if (PLAN.pro || !PLAN.trial) return "";
  let text, action = "";
  if (t.active_until) { text = `Running until <b>${fmt(t.active_until)}</b>.`; action = '<a class="btn" href="#/droplab">Open Droplab</a>'; }
  else if (t.why_not) text = esc(t.why_not);
  else if (t.verify) { text = "24 hours of Droplab, free. Connect Discord to show you are one real person (the account must be 30 days old). No payment details."; action = '<button id="tdiscord">Connect Discord</button>'; }
  else { text = "24 hours of Droplab, free, starting when you press the button. No payment details. One per person."; action = '<button id="tstart">Start my free day</button>'; }
  return `<div class="trial"><div><h2>Try Droplab free</h2><p>${text}</p><p class="small err" id="tmsg" role="alert"></p></div>${action}</div>`;
}
function bindTrial() {
  if ($("#tdiscord")) $("#tdiscord").onclick = e => leaveFor(e.target, "/api/trial/discord/link", {}, $("#tmsg"), "https://discord.com/");
  if ($("#tstart")) $("#tstart").onclick = async e => {
    e.target.disabled = true;
    const r = await post("/api/trial/start");
    if (r.ok) { await loadPlan(true); location.hash = "#/droplab"; } else { e.target.disabled = false; $("#tmsg").textContent = r.error || "Could not start."; }
  };
}

// Droplab without access (the ticket was refused)
function droplabOffer() {
  app.innerHTML = head("Droplab", "Glide planner for the Battle Royale map. Part of Pro.") + trialCard() + '<p><a class="btn sec" href="#/plans">See Pro</a></p>';
  bindTrial();
}

// Discord sends people back to /plans?code=...&state=...; hand that to the server once, then clean the address
async function discordReturn() {
  const q = new URLSearchParams(location.search), code = q.get("code"), state = q.get("state");
  if (!code || !state) return "";
  history.replaceState(null, "", "/#/plans");
  const r = await post("/api/trial/discord", { code, state });
  const back = sessionStorage.getItem("afterDiscord"); sessionStorage.removeItem("afterDiscord");
  if (r.ok && /^#\/join\/[A-Z0-9]{4,12}$/.test(back || "")) RETURN_TO = back;   // came from a squad invite: go back to it
  return r.ok ? "Discord connected. You can start your free day below." : r.error || "Discord could not be connected.";
}

const PRO_CARDS = [
  { id: "free", name: "Free", price: "$0", per: "forever", points: ["Leaderboards, schedule, players and results", "Every finished tournament", "3 upcoming or live tournaments, once", "3 rotation matches, once"] },
  { id: "month", name: "Monthly", price: "$5", per: "per month", points: ["Every prediction and strategy plan", "Every rotation match", "Dropspots heatmaps, contest rate, chests", "Droplab glide planner", "Cancel any time"] },
  { id: "life", name: "Lifetime", price: "$50", per: "paid once", tag: "Best value", points: ["Everything in Monthly", "One payment, no renewals", "Lasts as long as FNCS Lab runs"] }];

// the pricing page: each card is its own button. Drawn for signed-out visitors too.
async function plansPanel(arg) {
  if (!$("#planbox")) return;
  const signed = sessionOk();
  const note = signed ? await discordReturn() : "";
  await loadPlan(true);
  const box = $("#planbox"); if (!box) return;
  const open = signed && PLAN.paywall;
  const gift = signed && !PLAN.plan && !PLAN.free_access && (PLAN.free_time || {}).until;   // earned free time: buying stays possible
  const have = !signed ? "" : PLAN.free_access ? "all" : PLAN.plan || (PLAN.pro && !gift ? "all" : "free");
  const buyable = id => open && id !== "free" && !["all", "life"].includes(have) && have !== id;
  const cta = id => {
    if (!signed) return "Sign in to start";
    if (have === id) return "Your plan";
    if (id === "free") return have === "free" ? "Your plan" : "Included";
    if (!PLAN.paywall) return "Opening soon";
    if (!buyable(id)) return "Included";
    return id === "month" ? "Get monthly →" : "Get lifetime →";
  };
  const status = !signed ? "Start free. Upgrade when you want everything." : !PLAN.paywall ? "Payments are not open yet. Everything is unlocked for now, except Droplab, which is by invitation."
    : arg === "thanks" && !PLAN.pro ? "Thank you. Your payment is being confirmed; this page updates in a few seconds."
    : PLAN.free_access ? "Your account has free access to everything." : gift ? `Free Pro from invites until <b>${fmt(gift)}</b>.` : have === "life" ? "You have Pro for life. Thank you."
    : have === "month" ? `You have monthly Pro. ${PLAN.ending ? "It ends" : "Next renewal"} around <b>${fmt(PLAN.until - 86400)}</b>.`
    : `Free uses left: <b>${PLAN.left.cutoff}</b> tournament${PLAN.left.cutoff === 1 ? "" : "s"} and <b>${PLAN.left.rotation}</b> rotation match${PLAN.left.rotation === 1 ? "" : "es"}.`;
  const anyBuy = buyable("month") || buyable("life");
  box.innerHTML = `<header class="pro-head"><h1>Choose your plan</h1><p>${status}</p>${note ? `<p><b>${esc(note)}</b></p>` : ""}</header>
    <div class="pro-cards">${PRO_CARDS.map(c => `<button type="button" class="pcard ${c.tag ? "best" : ""} ${have === c.id ? "mine" : ""}" data-plan="${c.id}">
      ${c.tag ? `<span class="ptag">${c.tag}</span>` : ""}<span class="pname">${c.name}</span><span class="price">${c.price}<small>${c.per}</small></span>
      <span class="pts">${c.points.map(p => `<span>${p}</span>`).join("")}</span><span class="pgo">${cta(c.id)}</span></button>`).join("")}</div>
    ${anyBuy ? `<label class="agree"><input type="checkbox" id="pagree"><span>I agree to the <a href="#/terms">Terms</a> and am 18+ (or my parent or guardian agrees and is paying). Access starts now and <b>payments are not refunded</b>; where the law allows, I give up any cancellation period.</span></label>` : ""}
    <p class="err pro-msg" id="pmsg" role="alert"></p>
    ${have === "month" && !PLAN.ending ? '<p class="pro-msg"><button class="sec" id="pcancel">Cancel renewal</button></p>' : ""}
    ${trialCard()}
    ${signed ? '<p class="pro-msg"><a href="#/invite">Invite friends: earn a free month or 20% each time one pays</a></p>' : ""}
    <p class="pro-fine">Prices in US dollars; checkout may show your own currency and adds tax where it applies. Purchases are sold through Link, Stripe's checkout service, which is the seller of record. FNCS Lab gives no refunds, except where the law requires one. Free uses are one set per person, network and browser.</p>`;
  $$("#planbox [data-plan]").forEach(b => b.onclick = () => {
    const id = b.dataset.plan, msg = $("#pmsg");
    msg.textContent = "";
    if (!signed) { const g = $(".pg [data-google], .pg .gslot, .pg-cta") || $(".pg section:last-of-type"); if (g) g.scrollIntoView({ behavior: "smooth", block: "center" }); else location.hash = "#/"; return; }
    if (id === "free") { location.hash = "#/"; return; }
    if (!PLAN.paywall) { msg.textContent = "Payments are not open yet."; return; }
    if (!buyable(id)) { msg.textContent = "Your account already has this."; return; }
    const box = $("#pagree");
    if (!box.checked) {
      const l = box.closest("label"); l.classList.remove("nudge"); void l.offsetWidth; l.classList.add("nudge");
      msg.textContent = "Tick the box to agree first, then press the plan again."; box.focus(); return;
    }
    leaveFor(b, "/api/checkout", { plan: id, agree: true }, msg, "https://checkout.stripe.com/");
  });
  if ($("#pcancel")) $("#pcancel").onclick = async e => {
    if (e.target.dataset.sure !== "1") { e.target.dataset.sure = "1"; e.target.textContent = "Press again to cancel renewal"; return; }
    e.target.disabled = true;
    const r = await post("/api/subscription/cancel");
    if (r.ok) plansPanel(); else { e.target.disabled = false; $("#pmsg").textContent = r.error || "Could not cancel."; }
  };
  bindTrial();
  if (arg === "thanks" && PLAN.paywall && !PLAN.pro) setTimeout(() => { if ($("#planbox") && location.hash === "#/plans/thanks") plansPanel(arg); }, 4000);
}
