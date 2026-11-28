"use strict";
// Pro: what this visitor has, the locked areas, the pricing page and the Droplab trial. The server enforces all of it
// (fngameanalyzer/paywall.py); this file only shows it.
let PLAN = { paywall: false }, PLAN_AT = 0, PLAN_FOR = "";
async function loadPlan(force) {
  const t = sessionOk() ? SESSION.token : "";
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

// buttons that leave for Stripe's page
async function toStripe(btn, url, body, msg) {
  btn.disabled = true; msg.textContent = "";
  const r = await post(url, body);
  if (r.url && r.url.startsWith("https://checkout.stripe.com/")) location.href = r.url;
  else { btn.disabled = false; msg.textContent = r.error || "Could not open the payment page."; }
}

function trialCard() {
  const t = PLAN.trial || {};
  if (PLAN.pro) return "";
  let body;
  if (t.active_until) body = `<p>Your trial is running until <b>${fmt(t.active_until)}</b>.</p><a class="btn" href="#/droplab">Open Droplab</a>`;
  else if (t.why_not) body = `<p class="mut">${esc(t.why_not)}</p>`;
  else if (!t.card) body = `<p>24 hours of Droplab, free. First verify a card on Stripe's page: <b>nothing is charged</b> and it never turns into a subscription. One trial per person, network, browser and card.</p><button id="tcard">Verify a card</button>`;
  else body = `<p>Card verified. The 24 hours start when you press the button.</p><button id="tstart">Start my free day</button>`;
  return `<div class="card"><div class="hd"><h2>Droplab free trial</h2></div>${body}<p class="small err" id="tmsg" role="alert"></p></div>`;
}
function bindTrial() {
  if ($("#tcard")) $("#tcard").onclick = e => toStripe(e.target, "/api/trial/card", {}, $("#tmsg"));
  if ($("#tstart")) $("#tstart").onclick = async e => {
    e.target.disabled = true;
    const r = await post("/api/trial/start");
    if (r.ok) { await loadPlan(true); location.hash = "#/droplab"; } else { e.target.disabled = false; $("#tmsg").textContent = r.error || "Could not start."; }
  };
}

// Droplab without access (the ticket was refused)
function droplabOffer() {
  app.innerHTML = head("Droplab", "Glide planner for the Battle Royale map. Part of Pro.") + trialCard() + `<div class="card"><a class="btn" href="#/plans">See Pro</a></div>`;
  bindTrial();
}

// the live part of the pricing page (the text around it is in pages.js)
async function plansPanel(arg) {
  const el = $("#planbox"); if (!el || !sessionOk()) return;
  await loadPlan(true);
  const box = $("#planbox"); if (!box) return;
  if (!PLAN.paywall) { box.innerHTML = '<div class="card"><b>Payments are not open yet.</b> Everything is unlocked for now, except Droplab, which is by invitation.</div>'; return; }
  const note = arg === "thanks" && !PLAN.pro ? "Thank you. Your payment is being confirmed; this page updates in a few seconds." : arg === "card" && !(PLAN.trial || {}).card ? "Checking your card; this page updates in a few seconds." : "";
  const mine = PLAN.free_access ? "Your account has free access to everything." : PLAN.plan === "life" ? "You have Pro for life. Thank you." : PLAN.plan === "month" ? `You have monthly Pro. ${PLAN.ending ? "It ends" : "Next renewal"} around <b>${fmt(PLAN.until - 86400)}</b>.` : `Free uses left: <b>${PLAN.left.cutoff}</b> upcoming or live tournament${PLAN.left.cutoff === 1 ? "" : "s"}, <b>${PLAN.left.rotation}</b> rotation match${PLAN.left.rotation === 1 ? "" : "es"}.`;
  const canBuy = !PLAN.free_access && PLAN.plan !== "life";
  box.innerHTML = `${note ? `<div class="card">${note}</div>` : ""}<div class="card">${mine}${PLAN.plan === "month" && !PLAN.ending ? ' <button class="sec" id="pcancel">Cancel renewal</button>' : ""}<p class="small err" id="pmsg" role="alert"></p></div>
    ${canBuy ? `<label class="agree"><input type="checkbox" id="pagree"><span class="small">I agree to the <a href="#/terms">Terms</a>. I am 18 or older, or my parent or guardian has agreed and is paying. I want access immediately and understand that <b>there are no refunds</b>, and that I give up any cancellation period where the law allows that.</span></label>
    <div class="chips" style="margin-bottom:16px">${PLAN.plan === "month" ? "" : `<button data-buy="month">Pro monthly · ${money(PLAN.prices.month)}</button>`}<button data-buy="life">Pro for life · ${money(PLAN.prices.life)} once</button></div>` : ""}
    ${trialCard()}`;
  $$("#planbox [data-buy]").forEach(b => b.onclick = () => toStripe(b, "/api/checkout", { plan: b.dataset.buy, agree: $("#pagree").checked }, $("#pmsg")));
  if ($("#pcancel")) $("#pcancel").onclick = async e => {
    if (e.target.dataset.sure !== "1") { e.target.dataset.sure = "1"; e.target.textContent = "Press again to cancel renewal"; return; }
    e.target.disabled = true;
    const r = await post("/api/subscription/cancel");
    if (r.ok) plansPanel(); else { e.target.disabled = false; $("#pmsg").textContent = r.error || "Could not cancel."; }
  };
  bindTrial();
  if (note) setTimeout(() => { if ($("#planbox") && location.hash === "#/plans/" + arg) plansPanel(arg); }, 4000);
}
