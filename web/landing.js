"use strict";
// Signed-out home and site sign-in (Google). The rest of the site is only shown to signed-in visitors.
let SESSION = store.get("sess", null);   // { token, user: {name, first, picture} }
function sessionOk() {
  if (!SESSION || !SESSION.token) return false;
  try { const p = JSON.parse(atob(SESSION.token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))); return p.exp * 1000 > Date.now(); } catch (e) { return false; }
}
function applySessionUi() {
  const out = !sessionOk();
  document.body.classList.toggle("signedout", out);
  const so = $("#signout"); if (so) so.hidden = out;
}
function setSession(r) {
  SESSION = { token: r.token, user: r.user }; store.set("sess", SESSION); applySessionUi();
  const next = sessionStorage.getItem("after") || "#/"; sessionStorage.removeItem("after");
  if ((location.hash || "#/") === next) route(); else location.hash = next;   // changing the address runs the router itself
}
function signOut() { SESSION = null; store.set("sess", null); applySessionUi(); location.hash = "#/"; route(); }
// a session the server no longer accepts (changed secret, expired) is dropped
async function checkSession() {
  if (!sessionOk()) return;
  try { const r = await fetch("/api/auth/me", { headers: { authorization: "Bearer " + SESSION.token } }); if (r.status === 401) signOut(); } catch (e) { /* offline: keep */ }
}

const SCRIPTS = {};
// one shared promise per script: a second caller waits for the same load instead of assuming it has finished
function loadScriptOnce(src) {
  return SCRIPTS[src] || (SCRIPTS[src] = new Promise((ok, no) => {
    const s = document.createElement("script");
    const fail = () => { clearTimeout(late); s.remove(); delete SCRIPTS[src]; no(new Error("could not load " + src)); };
    const late = setTimeout(fail, 12000);
    s.src = src; s.async = true; s.onload = () => { clearTimeout(late); ok(); }; s.onerror = fail; document.head.appendChild(s);
  }));
}

let GREADY = null;
function googleReady() {
  return GREADY || (GREADY = (async () => {
    const c = await j("/api/auth/config");
    if (c.error) throw new Error(c.error);
    if (!c.google_client_id) throw new Error("unset");
    await loadScriptOnce("https://accounts.google.com/gsi/client");
    google.accounts.id.initialize({ client_id: c.google_client_id, callback: onGoogle });
  })().catch(e => { GREADY = null; throw e; }));   // a failed attempt is never remembered: the next one starts over
}
function signinMessage(text) {
  const m = $("#lp-msg"); if (m) m.textContent = text;
  const top = $("#topin"); if (!top) return;
  let box = $("#topmsg");
  if (!box) { box = document.createElement("div"); box.id = "topmsg"; box.setAttribute("role", "alert"); box.onclick = () => box.remove(); top.appendChild(box); }
  box.textContent = text;
}
async function onGoogle(resp) {
  try {
    const r = await fetch("/api/auth/google", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ credential: resp.credential }) });
    const d = await r.json();
    if (d.token) { const box = $("#topmsg"); if (box) box.remove(); setSession(d); } else signinMessage(d.error || "Sign-in failed. Try again.");
  } catch (e) { signinMessage("Sign-in failed. Check your connection and try again."); }
}
// browsers built into other apps: Google refuses to sign people in there
const IN_APP = /Discord|Instagram|FBAN|FBAV|TikTok|musical_ly|Snapchat|Line\/|; wv\)/i.test(navigator.userAgent);
const GHELP = IN_APP ? "Google sign-in does not work inside this app. Open fncslab.com in Chrome or Safari."
  : "Google sign-in did not load. Allow accounts.google.com in your ad blocker, or try another browser.";

// every .gslot gets Google's own button, drawn visibly: the one in the top bar and the ones on the page
async function googleSlots() {
  if (sessionOk()) return;
  const look = getComputedStyle(document.documentElement).colorScheme.includes("dark") ? "filled_black" : "outline";
  const todo = () => $$(".gslot").filter(s => s.dataset.look !== look);
  todo().filter(s => !s.dataset.look && !("top" in s.dataset)).forEach(s => { s.innerHTML = '<div class="lp-note">Loading Google sign-in…</div>'; });
  try { await googleReady(); } catch (e) {
    const why = e.message === "unset" ? "Google sign-in is being set up. Check back soon." : GHELP;
    todo().forEach(s => {
      if ("top" in s.dataset) { s.innerHTML = '<button type="button" class="btn">Sign in</button>'; s.firstChild.onclick = async () => { signinMessage("Loading Google sign-in…"); try { await googleReady(); const box = $("#topmsg"); if (box) box.remove(); googleSlots(); } catch (x) { signinMessage(why); } }; }
      else { s.innerHTML = `<div class="lp-note">${why} <button type="button" class="btn">Try again</button></div>`; s.querySelector("button").onclick = googleSlots; }
    });
    return;
  }
  todo().forEach(s => {
    const top = "top" in s.dataset, box = document.createElement("div");
    s.dataset.look = look; s.innerHTML = ""; s.appendChild(box);
    google.accounts.id.renderButton(box, top ? { type: "standard", theme: look, size: "medium", text: "signin", shape: "pill" }
      : { type: "standard", theme: look, size: "large", text: "continue_with", shape: "pill", width: 280 });
    if (IN_APP && !top) s.insertAdjacentHTML("beforeend", `<div class="lp-note">${GHELP}</div>`);
  });
}

// ---------------------------------------------------------------- the signed-out page
function landing() {
  destroyCharts(); document.title = "FNCS Lab";
  const FEAT = [["target", "Strategy plan", "Points to aim for, checkpoints for each game, finisher profiles and a safety margin."], ["map", "Dropspots", "Landing heatmaps and which drops qualified, for every map."], ["pin", "Chest positions", "Chests marked in Dropspots, with how often each is opened early."], ["route", "Rotations", "Pick a tournament and a player, then replay each game's drop and rotations."], ["layers", "Contest rate", "How often two or more teams landed in the same place, for any area you draw."], ["gauge", "Accuracy log", "Every prediction scored against the real cutoff, so you know how far to trust it."]];
  const STRIP = ["Cutoff predictions", "Contest rate", "Landing heatmaps", "Chest positions", "Rotations", "Storm circles", "Finisher profiles", "Safety margin", "Games that fit", "Accuracy log", "Live leaderboards", "FNCS · Cash Cups · Skin Cups"];
  const VS = [["Picking a drop", "Landing where you always land", "Heatmaps of where qualifying teams landed, and how contested each spot was"], ["Knowing the cutoff", "Guessing from last week", "A live Low / Likely / Safe range for your rank"], ["Pacing a window", "Playing until you are tired", "Points to aim for after every game and how many games still fit"], ["Reviewing", "Remembering how it felt", "Drops and rotations replayed from the real match"], ["Trusting the numbers", "Hoping", "Every prediction scored against the real result"]];
  app.innerHTML = `<div class="lp">
  <section class="lp-flow" id="lpflow" aria-label="Where to land, and where the cut line will be">
   <div class="fl-stage">
    <div class="fl-h">
      <div class="fl-dark"></div><canvas id="flc" aria-hidden="true"></canvas>
      <div class="fl-hc">
        <div class="fl-eye">FNCS · Cash Cups · Skin Cups · Arenas · NAE &amp; EU</div>
        <h1>Land where teams <em>actually</em> qualify.</h1>
        <p class="fl-lead">Heatmaps from real tournament replays: where qualifying teams dropped, and how many other teams landed there too.</p>
        <div class="gslot"></div>
        <p class="small" id="lp-msg" style="margin-top:10px;color:var(--bad)"></p>
        <p class="small fl-fine">Free to start. Sign in once with Google. <a href="#/plans" style="margin-left:8px">Pricing</a> <a href="#/how" style="margin-left:8px">See how it works</a></p>
      </div>
      <div class="fl-pins" aria-hidden="true">
        <div class="fl-pin" data-x=".24" data-y=".42"><b>1</b><span>Highest qualify rate<em>41% contested</em></span></div>
        <div class="fl-pin" data-x=".70" data-y=".30"><b>2</b><span>Busiest spot<em>78% contested</em></span></div>
        <div class="fl-pin" data-x=".40" data-y=".80"><b>3</b><span>Quiet landing<em>12% contested</em></span></div>
      </div>
      <button class="fl-cue" type="button" id="flcue" aria-label="Scroll down">Scroll<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button>
      <div class="fl-note">Example map. Real maps come from Epic replays.</div>
    </div>
    <div class="fl-g">
      <div class="fl-gt">
        <div class="lp-eye">Predictions</div>
        <h2>Know where the cut line will land.</h2>
        <p class="lp-sub">A live Low / Likely / Safe cutoff for any rank from 1 to 10,000, a points plan for every game, and the drops that qualified.</p>
        <div class="gslot" style="margin-top:24px"></div>
        <p class="small" style="margin-top:12px">Free to start. No Epic login needed. <a href="#/how" style="margin-left:8px">How the numbers are made</a></p>
      </div>
      <div class="fl-card" aria-label="Example prediction for a tournament">
        <div class="fc-top"><span class="fc-chip">EU Trios Cash Cup</span><span class="fc-chip a">Event 2 · 62% played</span></div>
        <h3>Top 500 looks within reach</h3>
        <p class="fc-sub">The cutoff is expected to settle a little above where it is today.</p>
        <svg class="fc-chart" viewBox="0 0 440 168" role="img" aria-label="Cutoff so far, with the expected range to the end of the window">
          <defs>
            <linearGradient id="fcfan" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="var(--ac)" stop-opacity=".30"/><stop offset="1" stop-color="var(--ac)" stop-opacity=".12"/></linearGradient>
            <linearGradient id="fcobs" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="var(--ac)" stop-opacity=".35"/><stop offset="1" stop-color="var(--ac)"/></linearGradient>
          </defs>
          <g stroke="var(--line)" stroke-width="1"><path d="M0 40H382M0 90H382M0 140H382"/></g>
          <path d="M20 128C80 122 130 108 170 98S240 82 268 78" fill="none" stroke="url(#fcobs)" stroke-width="3.5" stroke-linecap="round"/>
          <path d="M268 78C300 72 330 64 382 40L382 66C340 74 300 78 268 78Z" fill="url(#fcfan)"/>
          <path d="M268 78C300 72 336 62 382 52" fill="none" stroke="var(--ac)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/>
          <path d="M20 78H268" stroke="var(--mut)" stroke-opacity=".5" stroke-width="1" stroke-dasharray="3 5"/>
          <text x="20" y="70">cut line today</text>
          <circle cx="268" cy="78" r="12" fill="var(--ac)" fill-opacity=".16"/><circle cx="268" cy="78" r="5.5" fill="var(--tx)" stroke="var(--sf)" stroke-width="2.5"/>
          <text x="268" y="106" text-anchor="middle">now</text>
          <text x="392" y="44">Safe</text><text x="392" y="57" style="fill:var(--ac);font-weight:600">Likely</text><text x="392" y="70">Low</text>
          <text x="20" y="160">start</text><text x="382" y="160" text-anchor="end">end of window</text>
        </svg>
        <div class="fc-vals"><div class="v"><span>Low</span><b>516</b></div><div class="v m"><span>Most likely</span><b>524</b></div><div class="v"><span>Safe</span><b>534</b></div></div>
        <p class="fc-foot">Example numbers. The cutoff only moves up as games finish.</p>
      </div>
    </div>
   </div>
  </section>

  <section class="lp-video" aria-label="FNCS Lab announcement video">
    <video controls playsinline preload="none" poster="/media/fncs-lab-announcement.jpg" width="1920" height="1080">
      <source src="/media/fncs-lab-announcement.mp4" type="video/mp4">
    </video>
  </section>

  <div class="lp-strip" aria-hidden="true"><div class="lp-track">${[...STRIP, ...STRIP].map(t => `<span>${t}</span>`).join("")}</div></div>

  <section class="lp-sec" id="lp-try">
    <div class="lp-eye">Try it, no account needed</div>
    <h2>Four questions the site answers during a tournament</h2>
    <p class="lp-sub">Move the sliders. These are small versions of the real tools, with example numbers.</p>
    <div class="lp-try">
      <div class="card" id="s1"><h3>Will I make the cutoff?</h3><p class="small">Top 500, 10 games, projected cutoff 520 points.</p>
        <div class="lp-ctl"><label for="s1p">Points so far</label><input id="s1p" type="range" min="0" max="500" value="260" step="5"><output id="s1po"></output>
          <label for="s1g">Games played</label><input id="s1g" type="range" min="1" max="9" value="5"><output id="s1go"></output></div>
        <div class="lp-res"><div class="big" id="s1r"></div><div class="small" id="s1s"></div><div class="lp-bar"><i id="s1b"></i></div></div></div>
      <div class="card" id="s2"><h3>How many games can I still fit?</h3><p class="small">A game ends when you do, so dying early frees the clock for another.</p>
        <div class="lp-ctl"><label for="s2t">Time left</label><input id="s2t" type="range" min="10" max="180" value="75" step="5"><output id="s2to"></output>
          <label for="s2p">Typical finish</label><select id="s2p"><option value="13">Out early (13 min)</option><option value="19" selected>Mid-game (19 min)</option><option value="25">Deep run (25 min)</option></select><span></span></div>
        <div class="lp-res"><div class="big" id="s2r"></div><div class="small" id="s2s"></div></div></div>
      <div class="card" id="s3"><h3>Where should I land?</h3><p class="small" id="s3p">Loading real landing data from a recent tournament…</p>
        <div id="s3w"><div class="lp-skel"></div></div></div>
      <div class="card" id="s4"><h3>Which play style fits my goal?</h3><p class="small">How past finishers who reached Top 500 got their points.</p>
        <div class="lp-prof" id="s4b" role="group" aria-label="Play style"></div><div class="lp-rows" id="s4r"></div><div class="lp-res" id="s4s"></div></div>
    </div>
  </section>

  <section class="lp-sec">
    <div class="lp-eye">Playing with and without it</div>
    <h2>The same hours, with a plan</h2>
    <div class="lp-vs"><div class="h"></div><div class="h">Without FNCS Lab</div><div class="h us">With FNCS Lab</div>${VS.map(([k, a, b]) => `<div class="k">${k}</div><div class="a">${a}</div><div class="b">${b}</div>`).join("")}</div>
  </section>

  <section class="lp-sec" id="lp-features">
    <div class="lp-eye">Inside, after you sign in</div>
    <h2>One part of the tournament at a time</h2>
    <p class="lp-sub">Everything for the live window, built from every cup that came before.</p>
    <div class="lp-feats">${FEAT.map(([ic, t, d]) => `<div class="lp-feat"><div class="ic">${icon(ic)}</div><b>${t}</b><span>${d}</span></div>`).join("")}</div>
  </section>

  <section class="lp-sec">
    <div class="lp-eye">Questions before you sign in</div>
    <h2>Good to know</h2>
    ${faqBlock(FAQ.slice(0, 6))}
    <p class="small" style="margin-top:14px"><a href="#/faq">All questions</a> · <a href="#/how">How the numbers are made</a> · <a href="#/about">About</a></p>
  </section>

  <section class="lp-final"><h2>Get the cutoff before your next cup</h2><p class="lp-sub" style="margin-inline:auto">Sign in with Google and start free.</p><div class="gslot" style="display:flex;justify-content:center;margin-top:20px"></div></section>
  ${pubFoot()}</div>`;
  googleSlots(); landingFlow(); landingScenarios(); landingReveal(); realMap();
}

// Hero: the Dropspots map (dark) folds into one point that opens into the prediction card (soft).
// Page scroll sets the target; the picture eases toward it (damped), so a flick of the wheel still moves smoothly.
// Small screens get the plain stacked layout. Reduced motion keeps the scroll-driven picture (it only moves when the visitor scrolls) but without easing; Windows turns it on whenever "Animation effects" is off.
let lpFlowOff = null;
function landingFlow() {
  if (lpFlowOff) { lpFlowOff(); lpFlowOff = null; }
  const wrap = $("#lpflow"); if (!wrap) return;
  const stage = $(".fl-stage", wrap), cv = $("#flc", wrap), dark = $(".fl-dark", wrap), hc = $(".fl-hc", wrap), pins = $(".fl-pins", wrap), cue = $("#flcue", wrap), note = $(".fl-note", wrap), g = $(".fl-g", wrap), gt = $(".fl-gt", wrap), card = $(".fl-card", wrap);
  const rm = matchMedia("(prefers-reduced-motion: reduce)"), mq = [matchMedia("(max-width: 900px)")], pinEls = $$(".fl-pin", wrap);
  // heat spots: x = share of the width, y = share of the map area (the part of the hero under the text), r = share of that area's height
  const SP = [[.30, .42, .22, "255,150,110"], [.66, .36, .24, "255,100,80"], [.44, .78, .17, "150,130,255"], [.70, .74, .17, "255,110,90"], [.14, .60, .15, "150,130,255"], [.86, .58, .15, "165,140,255"], [.52, .22, .13, "175,150,255"]];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), ease = t => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t;
  let W = 0, H = 0, anim = false, raf = 0, cur = 0, last = 0;
  const ring = (cx, cy, r, sx, sy, seed) => { const p = []; for (let i = 0; i <= 120; i++) { const a = i / 120 * Math.PI * 2, w = 1 + .16 * Math.sin(a * 3 + seed) + .09 * Math.sin(a * 5 - seed * 1.7) + .05 * Math.sin(a * 9 + seed * 2.3); p.push([cx + Math.cos(a) * r * sx * w, cy + Math.sin(a) * r * sy * w]); } return p; };
  const trace = (x, p) => { x.beginPath(); p.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1])); x.closePath(); };
  const size = () => { const r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2); W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); cv.getContext("2d").setTransform(d, 0, 0, d, 0, 0); };
  const draw = (t1, t2, t3) => {
    const x = cv.getContext("2d"); x.clearRect(0, 0, W, H);
    const sr = cv.getBoundingClientRect(), cr = card.getBoundingClientRect(), F = [cr.left - sr.left + cr.width / 2, cr.top - sr.top + cr.height / 2];
    // the map area starts under the headline block (so the sign-in button never sits on the picture) and runs off the bottom and both sides
    const top = Math.min(H * .62, hc.offsetHeight + 28), bot = H - 84, AH = Math.max(120, bot - top), my = f => top + f * AH, land = 1 - t1;
    const cx = W * .5, cy = my(.5), RX = Math.min(W * .3, AH * 1.15), RY = AH * .34;
    if (land > .01) {   // the island contracts toward the card while it fades
      const k = 1 - .85 * t1, ox = mix(cx, F[0], t1), oy = mix(cy, F[1], t1);
      x.globalAlpha = Math.pow(land, .7);
      trace(x, ring(ox, oy, k, RX, RY, 3)); x.fillStyle = "rgba(70,80,170,.30)"; x.fill(); x.strokeStyle = "rgba(165,155,255,.55)"; x.lineWidth = 1.5; x.stroke();
      trace(x, ring(ox, oy, k * .62, RX, RY, 5)); x.strokeStyle = "rgba(165,155,255,.28)"; x.stroke();
      trace(x, ring(ox, oy, k * .3, RX, RY, 7)); x.stroke();
      x.globalAlpha = land;
      x.setLineDash([3, 9]); x.strokeStyle = "rgba(255,255,255,.45)"; x.lineWidth = 1.3; x.beginPath(); x.moveTo(W * .08, my(.12)); x.lineTo(W * .92, my(.95)); x.stroke(); x.setLineDash([]);
      x.strokeStyle = "rgba(120,200,255,.5)"; x.lineWidth = 1.5; x.beginPath(); x.arc(W * .56, cy, AH * .3, 0, 7); x.stroke();
      x.fillStyle = "rgba(120,200,255,.85)"; x.font = '500 10px "IBM Plex Mono",ui-monospace,monospace'; x.fillText("STORM CIRCLE", W * .56 + AH * .12, cy - AH * .27); x.fillStyle = "rgba(255,255,255,.6)"; x.fillText("BUS", W * .08, my(.12) - 8);
      x.globalAlpha = 1;
    }
    SP.forEach(([sx, sy, r, col], i) => {   // heat spots leave one after another and run into the card
      const e = ease(clamp(t1 * 1.25 - i * .04)), px = mix(sx * W, F[0], e), py = mix(my(sy), F[1], e), rad = AH * r * mix(1, .4, e), a = mix(.8, .55, e) * (1 - t3);
      if (a <= .01) return;
      const gr = x.createRadialGradient(px, py, 0, px, py, rad); gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`); x.fillStyle = gr; x.fillRect(px - rad, py - rad, rad * 2, rad * 2);
      if (t2 > 0) {
        const ox = sx * W, oy = my(sy), qx = mix(ox, F[0], .2), qy = Math.min(oy, F[1]) - H * .14;
        x.strokeStyle = `rgba(139,125,255,${.28 * t2 * (1 - t3 * .8)})`; x.lineWidth = 1.2; x.beginPath(); x.moveTo(ox, oy); x.quadraticCurveTo(qx, qy, F[0], F[1]); x.stroke();
        for (let j = 0; j < 10; j++) { const u = clamp(t2 * 1.7 - j * .075); if (u <= 0 || u >= 1) continue; const bx = (1 - u) * (1 - u) * ox + 2 * (1 - u) * u * qx + u * u * F[0], by = (1 - u) * (1 - u) * oy + 2 * (1 - u) * u * qy + u * u * F[1]; x.fillStyle = `rgba(${col},${.85 * (1 - t3)})`; x.beginPath(); x.arc(bx, by, 2.3 - u, 0, 7); x.fill(); }
      }
    });
    if (t3 > 0) { x.lineWidth = 1.2; for (let k = 0; k < 6; k++) { trace(x, ring(F[0], F[1], 1, W * (.16 + k * .085), H * (.2 + k * .075), 2 + k * 1.7)); x.strokeStyle = `rgba(139,125,255,${(.2 - k * .028) * t3})`; x.stroke(); } }
    pinEls.forEach(p => { p.style.left = (+p.dataset.x * W) + "px"; p.style.top = my(+p.dataset.y) + "px"; p.style.display = AH < 200 ? "none" : ""; });
    if (t2 > 0 && t3 < 1) { const gr = x.createRadialGradient(F[0], F[1], 0, F[0], F[1], 240); gr.addColorStop(0, `rgba(139,125,255,${.4 * t2 * (1 - t3)})`); gr.addColorStop(1, "rgba(139,125,255,0)"); x.fillStyle = gr; x.fillRect(F[0] - 240, F[1] - 240, 480, 480); }
  };
  const target = () => { const r = wrap.getBoundingClientRect(), span = r.height - stage.offsetHeight, top = $(".top").offsetHeight; return span > 0 ? clamp((top - r.top) / span) : 0; };
  const paint = p => {
    const t1 = ease(clamp(p / .45)), t2 = ease(clamp((p - .22) / .5)), t3 = ease(clamp((p - .5) / .5)), hop = 1 - ease(clamp(p / .26)), pn = 1 - ease(clamp(p / .2));
    const kids = [...gt.children];
    if (anim) {
      hc.style.opacity = hop; hc.style.transform = `translateY(${-(1 - hop) * 46}px)`; hc.style.filter = hop < 1 ? `blur(${(1 - hop) * 8}px)` : ""; hc.style.pointerEvents = hop > .4 ? "auto" : "none";
      pins.style.opacity = cue.style.opacity = note.style.opacity = pn; dark.style.opacity = 1 - ease(clamp((p - .3) / .45));
      kids.forEach((el, i) => { const t = ease(clamp((p - .58 - i * .045) / .3)); el.style.opacity = t; el.style.transform = `translateY(${(1 - t) * 30}px)`; el.style.filter = t < 1 ? `blur(${(1 - t) * 6}px)` : ""; });
      card.style.opacity = t3; card.style.transform = `translateY(${(1 - t3) * 26}px) scale(${.7 + .3 * t3})`; card.style.filter = t3 < 1 ? `blur(${(1 - t3) * 8}px)` : "";
      g.style.pointerEvents = t3 > .6 ? "auto" : "none";
    } else for (const el of [hc, pins, cue, note, dark, card, gt, g, ...kids]) el.style.opacity = el.style.transform = el.style.filter = el.style.pointerEvents = "";
    draw(anim ? t1 : 0, anim ? t2 : 0, anim ? t3 : 0);
  };
  const frame = ts => {
    raf = 0;
    if (!document.body.contains(wrap)) { off(); return; }
    anim = !mq.some(m => m.matches); wrap.classList.toggle("static", !anim);
    const r = cv.getBoundingClientRect(); if (r.width !== W || r.height !== H) size();
    const t = anim ? target() : 0, dt = last ? Math.min(60, ts - last) : 16; last = ts;
    cur = rm.matches ? t : cur + (t - cur) * (1 - Math.exp(-dt / 130));   // damped follow (none with reduced motion: the picture then just follows the scroll bar)
    if (Math.abs(t - cur) < .0008) cur = t;
    paint(cur);
    if (cur !== t) raf = requestAnimationFrame(frame); else last = 0;
  };
  const ask = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const off = () => { removeEventListener("scroll", ask); removeEventListener("resize", ask); mq.forEach(m => m.removeEventListener("change", ask)); if (raf) cancelAnimationFrame(raf); };
  cue.onclick = () => window.scrollBy({ top: stage.offsetHeight * 1.1, behavior: "smooth" });
  addEventListener("scroll", ask, { passive: true }); addEventListener("resize", ask); mq.forEach(m => m.addEventListener("change", ask));
  let ro = null; if ("ResizeObserver" in window) { ro = new ResizeObserver(ask); ro.observe(hc); }   // the sign-in button loads late and changes the text block height
  const off2 = off; lpFlowOff = () => { off2(); if (ro) ro.disconnect(); };
  size(); ask();
}

function landingScenarios() {
  const CUT = 520, TOTAL = 10;
  const s1 = () => {
    const p = +$("#s1p").value, g = +$("#s1g").value; $("#s1po").textContent = p; $("#s1go").textContent = g;
    const proj = Math.round(p + (TOTAL - g) * (p / g) * 0.92), chance = Math.round(100 / (1 + Math.exp(-1.7 * (proj - CUT) / 34)));
    $("#s1r").innerHTML = `${chance}% <span class="${chance >= 60 ? "good" : chance >= 35 ? "warn" : "bad"}" style="font-size:1rem;font-weight:650">${chance >= 60 ? "on track" : chance >= 35 ? "close" : "behind"}</span>`;
    $("#s1s").textContent = `On this pace you finish near ${proj} points. Expected cutoff ${CUT} (480–560).`; $("#s1b").style.width = chance + "%";
  };
  const s2 = () => {
    const t = +$("#s2t").value, m = +$("#s2p").value, n = Math.min(Math.ceil(t / m), 6);
    $("#s2to").textContent = t + " min"; $("#s2r").textContent = n + (n === 1 ? " game" : " games");
    $("#s2s").textContent = `About ${t} minutes at ${m} per game. From 300 points you would need ${Math.round((CUT - 300) / n * 10) / 10} per game to reach ${CUT}.`;
  };
  const COLS = "ABCDEFGHIJ", heat = []; let seed = 7, sel = -1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) { const dx = (c - 5.3) / 3.8, dy = (r - 4.4) / 3.4, land = dx * dx + dy * dy < 1.15, base = land ? Math.max(0, 1 - (dx * dx + dy * dy) * .55) : 0; const teams = land ? Math.round(base * 60 + rnd() * 14) : 0; heat.push({ land, teams, q: land ? Math.round(38 + rnd() * 36 - (teams > 40 ? 8 : 0)) : 0 }); }
  const best = heat.map((h, i) => ({ ...h, i })).filter(h => h.land && h.teams >= 18).sort((a, b) => b.q - a.q)[0];
  const s3 = () => {
    if (sel < 0) sel = best.i;
    const g = $("#s3g"); g.innerHTML = "";
    heat.forEach((h, i) => { const b = document.createElement("button"); b.type = "button"; b.disabled = !h.land; b.className = "lp-sq"; b.style.background = h.land ? `color-mix(in srgb,var(--ac) ${Math.round((.12 + Math.min(h.teams, 60) / 60 * .85) * 100)}%,var(--sf2))` : "var(--sf3)"; b.style.opacity = h.land ? 1 : .45; b.setAttribute("aria-label", COLS[i % 10] + (Math.floor(i / 10) + 1)); b.setAttribute("aria-pressed", i === sel); b.onclick = () => { sel = i; s3(); }; g.appendChild(b); });
    const h = heat[sel], name = COLS[sel % 10] + (Math.floor(sel / 10) + 1);
    $("#s3r").innerHTML = `<div class="small">Square</div><div class="big">${name}</div><div class="small">${h.teams} teams landed here</div><div class="small">${h.q}% of them qualified</div><div class="lp-bar"><i style="width:${h.q}%"></i></div>${sel === best.i ? '<div class="small good" style="margin-top:4px">Best qualify rate among busy squares</div>' : ""}`;
  };
  const STY = { Fragger: { place: 9.1, elims: 4.6, per: [["Elims", 64], ["Placement", 36]], txt: "Highest ceiling, but 4 in 10 runs end below the cutoff." }, Balanced: { place: 5.8, elims: 2.4, per: [["Elims", 44], ["Placement", 56]], txt: "Most finishers who reached Top 500 played this way." }, Placement: { place: 3.2, elims: 1.1, per: [["Elims", 22], ["Placement", 78]], txt: "Steady points, but needs a deep run in most games." } };
  let sty = "Balanced";
  const s4 = () => {
    $("#s4b").innerHTML = Object.keys(STY).map(k => `<button type="button" aria-pressed="${k === sty}" data-k="${k}">${k}</button>`).join("");
    $$("#s4b button").forEach(b => b.onclick = () => { sty = b.dataset.k; s4(); });
    const s = STY[sty];
    $("#s4r").innerHTML = s.per.map(([l, v]) => `<div class="r"><span>${l}</span><div class="lp-bar" style="margin:0"><i style="width:${v}%"></i></div><b>${v}%</b></div>`).join("");
    $("#s4s").innerHTML = `<div class="big">Place ${s.place} · ${s.elims} elims</div><div class="small">Average per game. ${s.txt}</div>`;
  };
  ["s1p", "s1g"].forEach(i => $("#" + i).oninput = s1); ["s2t", "s2p"].forEach(i => $("#" + i).oninput = s2);
  s1(); s2(); s4(); window.lpGridFallback = () => { $("#s3w").innerHTML = '<div class="lp-map"><div class="lp-grid" id="s3g" role="group" aria-label="Map grid"></div><div class="lp-res" id="s3r"></div></div>'; $("#s3p").textContent = "Brighter squares had more qualifying teams (example island)."; s3(); };
}

// the boxes ease in one after another as they scroll into view (not all at once); skipped for reduced motion
function landingReveal() {
  const items = $$(".lp-try .card, .lp-feat, .lp-vs");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window);
  if (calm) return;
  items.forEach(el => el.classList.add("rv"));
  const groups = new Map();
  const io = new IntersectionObserver(es => {
    es.filter(e => e.isIntersecting).forEach((e, i) => {
      const el = e.target; io.unobserve(el);
      el.style.transitionDelay = (i * 160) + "ms";
      requestAnimationFrame(() => el.classList.add("in"));
    });
  }, { threshold: 0.15, rootMargin: "0px 0px -8% 0px" });
  items.forEach(el => io.observe(el));
}

// "Where should I land?" on a real map: aggregate landing data of a recent tournament (public, no player names)
async function realMap() {
  const w = $("#s3w"); if (!w) return;
  let d; try { const r = await fetch("/api/public/demo"); d = await r.json(); } catch (e) { d = null; }
  if (!d || d.error || !d.map || !d.map.image || !$("#s3w")) { if (window.lpGridFallback && $("#s3w")) window.lpGridFallback(); return; }
  const im = new Image(); im.crossOrigin = "anonymous";
  const ready = new Promise((ok, no) => { im.onload = ok; im.onerror = no; }); im.src = d.map.image;
  try { await ready; } catch (e) { if ($("#s3w")) window.lpGridFallback(); return; }
  if (!$("#s3w")) return;
  const pic = d.map.fit && typeof warp === "function" ? warp(im, d.map.fit) : im;
  $("#s3p").innerHTML = `Real data: <b>${esc(d.name)}</b> (${esc(d.region)}), ${nf(d.landings)} landings. Tap a numbered area. Blue = teams that finished top ${nf(d.top)}.`;
  $("#s3w").innerHTML = `<div class="lp-realmap"><canvas id="s3c" aria-label="Map with the busiest landing areas"></canvas></div><div class="lp-spots" id="s3l"></div><div class="lp-res" id="s3r"></div>`;
  const cv = $("#s3c"), S = Math.min(640, cv.parentElement.clientWidth || 480), R = window.devicePixelRatio || 1;
  cv.width = cv.height = Math.round(S * R);
  const heat = (sparse, lo, hi) => {
    const n = d.grid.size, c = document.createElement("canvas"); c.width = c.height = n; const x = c.getContext("2d"), imd = x.createImageData(n, n);
    const cs = sparse.map(s => s[1]).sort((a, b) => a - b), top = cs.length ? cs[Math.min(cs.length - 1, Math.floor(cs.length * 0.985))] : 1;
    sparse.forEach(([cell, cnt]) => { const a = Math.min(1, Math.sqrt(cnt / Math.max(1, top))); imd.data.set([lo[0] + (hi[0] - lo[0]) * a, lo[1] + (hi[1] - lo[1]) * a, lo[2] + (hi[2] - lo[2]) * a, Math.round(255 * Math.min(1, .4 + .75 * a))], cell * 4); });
    x.putImageData(imd, 0, 0); return c;
  };
  const hAll = heat(d.grid.all, [255, 214, 40], [255, 40, 30]), hQ = heat(d.grid.q, [40, 225, 255], [30, 70, 255]);
  const spots = d.spots, best = spots.reduce((b, s, i) => (s.qualifier_share > spots[b].qualifier_share ? i : b), 0);
  let sel = best;
  const draw = () => {
    const x = cv.getContext("2d"); x.setTransform(R, 0, 0, R, 0, 0); x.clearRect(0, 0, S, S);
    x.drawImage(pic, 0, 0, S, S); x.fillStyle = "rgba(8,10,16,.38)"; x.fillRect(0, 0, S, S);
    x.imageSmoothingEnabled = true; x.filter = `blur(${S / 150}px)`; x.globalAlpha = .85; x.drawImage(hAll, 0, 0, S, S); x.drawImage(hQ, 0, 0, S, S); x.filter = "none"; x.globalAlpha = 1;
    const p = spots[sel];
    x.save(); x.beginPath(); x.rect(0, 0, S, S); x.arc(p.x * S, p.y * S, p.r * S, 0, 7); x.fillStyle = "rgba(4,6,12,.5)"; x.fill("evenodd"); x.restore();
    spots.forEach((s, i) => { const cx = s.x * S, cy = s.y * S, on = i === sel; x.beginPath(); x.arc(cx, cy, on ? 15 : 12, 0, 7); x.fillStyle = on ? "#fff" : "rgba(20,24,40,.92)"; x.fill(); x.lineWidth = 2; x.strokeStyle = on ? "#7c6cff" : "#fff"; x.stroke();
      x.fillStyle = on ? "#14172a" : "#fff"; x.font = "700 13px system-ui"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(i + 1, cx, cy + 1); });
    x.beginPath(); x.arc(p.x * S, p.y * S, p.r * S, 0, 7); x.setLineDash([6, 4]); x.lineWidth = 2; x.strokeStyle = "#fff"; x.stroke(); x.setLineDash([]);
  };
  const info = () => {
    const s = spots[sel], ct = s.contest == null ? null : Math.round(s.contest * 100), cls = ct == null ? "" : ct >= 60 ? "bad" : ct >= 30 ? "warn" : "good";
    $("#s3l").innerHTML = spots.map((q, i) => `<button type="button" class="lp-sp" aria-pressed="${i === sel}" data-i="${i}">${i + 1}</button>`).join("");
    $$("#s3l button").forEach(b => b.onclick = () => { sel = +b.dataset.i; draw(); info(); });
    $("#s3r").innerHTML = `<div class="small">Area ${sel + 1}</div><div class="big">${Math.round(s.qualifier_share * 100)}% qualified</div>
      <div class="small">${Math.round(s.share_of_landings * 100)}% of all landings · ${Math.round(s.avg_points)} points per game</div>
      <div class="small">Contest rate <b class="${cls}">${ct == null ? "–" : ct + "%"}</b>${s.contest_estimated ? " (estimated)" : ""}: share of games where two or more teams landed here</div>
      <div class="lp-bar"><i style="width:${Math.round(s.qualifier_share * 100)}%"></i></div>${sel === best ? '<div class="small good" style="margin-top:4px">Best qualify rate of the busy areas</div>' : ""}`;
  };
  cv.onclick = e => { const r = cv.getBoundingClientRect(), u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height; let bi = -1, bd = 0.09; spots.forEach((s, i) => { const dd = Math.hypot(s.x - u, s.y - v); if (dd < bd) { bd = dd; bi = i; } }); if (bi >= 0) { sel = bi; draw(); info(); } };
  cv.style.cursor = "pointer"; draw(); info();
}
