"use strict";
// Map: a map's picture with every container on it, one very different icon per kind, each kind switched on and off.
const KINDS = [["chest", "Chests"], ["rare", "Rare chests"], ["ammo", "Ammo boxes"], ["produce", "Produce boxes"], ["fishing", "Fishing barrels"], ["cash", "Cash registers"]];
const MP = { key: null, data: null, img: null, z: 1, ox: 0, oy: 0, S: 700, off: new Set(store.get("mapoff", [])), tool: "pan", shape: null, drawing: false };

// Each kind has its own shape and colour, so they stay apart even when only a few pixels wide. `s` = half the icon's size.
function drawContainer(x, cx, cy, s, kind) {
  x.save(); x.translate(cx, cy); x.scale(s / 10, s / 10);
  x.lineJoin = x.lineCap = "round"; x.lineWidth = 1.6; x.strokeStyle = "#0b0d14";
  const path = (pts, fill) => { x.beginPath(); pts.forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b)); x.closePath(); x.fillStyle = fill; x.fill(); x.stroke(); };
  const dot = (a, b, r, fill) => { x.beginPath(); x.arc(a, b, r, 0, 7); x.fillStyle = fill; x.fill(); x.stroke(); };
  if (kind === "chest") {          // gold treasure chest with a domed lid
    x.beginPath(); x.moveTo(-9, -1); x.bezierCurveTo(-9, -11, 9, -11, 9, -1); x.closePath(); x.fillStyle = "#ffd23f"; x.fill(); x.stroke();
    path([[-9, -1], [9, -1], [9, 8], [-9, 8]], "#d98a12");
    path([[-2.2, -3], [2.2, -3], [2.2, 3], [-2.2, 3]], "#fff3b0");
  } else if (kind === "rare") {    // violet gem
    path([[-6, -9], [6, -9], [10, -2], [0, 10], [-10, -2]], "#c23cff");
    x.strokeStyle = "#f3d6ff"; x.lineWidth = 1.1; x.beginPath(); x.moveTo(-10, -2); x.lineTo(10, -2); x.moveTo(-6, -9); x.lineTo(-3, -2); x.lineTo(0, 10); x.lineTo(3, -2); x.lineTo(6, -9); x.stroke();
  } else if (kind === "ammo") {    // three brass bullets
    for (const a of [-6.5, 0, 6.5]) { x.beginPath(); x.moveTo(a - 2.8, 9); x.lineTo(a - 2.8, -3); x.quadraticCurveTo(a - 2.4, -9, a, -10); x.quadraticCurveTo(a + 2.4, -9, a + 2.8, -3); x.lineTo(a + 2.8, 9); x.closePath(); x.fillStyle = "#e8eef7"; x.fill(); x.stroke(); x.fillStyle = "#7d8797"; x.fillRect(a - 2, 4, 4, 3.6); }
  } else if (kind === "produce") { // red apple with a leaf
    x.beginPath(); x.moveTo(0, -4); x.bezierCurveTo(12, -11, 13, 8, 4, 10); x.quadraticCurveTo(0, 8, -4, 10); x.bezierCurveTo(-13, 8, -12, -11, 0, -4); x.closePath(); x.fillStyle = "#ff3b3b"; x.fill(); x.stroke();
    path([[0, -5], [2, -10], [8, -11], [5, -6]], "#46d24a");
  } else if (kind === "fishing") { // cyan fish
    path([[-10, -7], [-3, 0], [-10, 7]], "#25d8f5");
    x.beginPath(); x.ellipse(2, 0, 8.5, 6, 0, 0, 7); x.fillStyle = "#25d8f5"; x.fill(); x.stroke();
    dot(6, -1.5, 1.4, "#0b0d14");
  } else {                         // green banknote
    path([[-10, -6.5], [10, -6.5], [10, 6.5], [-10, 6.5]], "#2fbf62");
    dot(0, 0, 4.2, "#d9ffe4"); x.fillStyle = "#12602f"; x.font = "bold 7px system-ui"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("$", 0, 0.4);
  }
  x.restore();
}
function kindIcon(kind) {
  const c = document.createElement("canvas"); c.width = c.height = 48; drawContainer(c.getContext("2d"), 24, 24, 21, kind);
  return c.toDataURL();
}

async function mapPage(key) {
  MP.data = MP.img = null; MP.z = 1; MP.ox = MP.oy = 0;
  app.innerHTML = `<div class="ph"><div><h1>Map</h1><p>Every chest and container on the map. Switch the kinds on and off, scroll to zoom, drag to move.</p></div></div><div id="mpbody">${skel(1, 400)}</div>`;
  const list = await j("/api/drops/maps");
  if (!$("#mpbody")) return;
  if (list.error) { $("#mpbody").innerHTML = `<div class="card err">${esc(list.error)}</div>`; return; }
  MP.key = list.maps.some(m => m.key === key) ? key : list.maps[0].key;
  $("#mpbody").innerHTML = `<div class="card"><div class="chips">${list.maps.map(m => `<a href="#/map/${encodeURIComponent(m.key)}"><button class="chip ${m.key === MP.key ? "on" : ""}">${esc(m.name)}</button></a>`).join("")}</div></div><div id="mpview"></div>`;
  await loadPlan();
  if (!$("#mpview")) return;
  if (!isPro()) { lockBox($("#mpview"), "pro", "", "Chest, ammo box and container positions on every map"); return; }
  $("#mpview").innerHTML = skel(1, 400);
  const asked = MP.key, d = await j("/api/drops/mapdata?map=" + encodeURIComponent(asked));
  if (!$("#mpview") || asked !== MP.key) return;
  if (d.error) { $("#mpview").innerHTML = `<div class="card err">${esc(d.error)}</div>`; return; }
  MP.data = d;
  const n = {}; d.sites.forEach(s => { n[s.cls] = (n[s.cls] || 0) + 1; });
  const have = KINDS.filter(([k]) => n[k]);
  $("#mpview").innerHTML = `<div class="card"><div class="chips" id="mpkinds">${have.map(([k, l]) => `<button class="chip mp-kind ${MP.off.has(k) ? "" : "on"}" data-k="${k}" aria-pressed="${!MP.off.has(k)}"><img src="${kindIcon(k)}" alt="">${l} <small>${nf(n[k])}</small></button>`).join("")}
      ${have.length ? '<button class="chip" id="mpall">All</button><button class="chip" id="mpnone">None</button>' : ""}</div></div>
    <div class="card dr-mapcard mp-card"><div class="chips" style="margin-bottom:8px"><button class="chip" id="mpzi" title="Zoom in">＋</button><button class="chip" id="mpzo" title="Zoom out">－</button><button class="chip" id="mpreset">Reset view</button><span class="mut" style="margin:0 4px">|</span><button class="chip mp-tool on" data-t="pan">Move</button><button class="chip mp-tool" data-t="box">Draw box</button><button class="chip mp-tool" data-t="free">Draw area</button><button class="chip" id="mpclear">Clear</button></div>
      <div class="dr-canvas"><canvas id="mpc"></canvas></div>
      <div id="mparea" class="mp-area small" style="margin-top:10px">${d.sites.length ? "Pick Draw box or Draw area, then drag on the map to count what is inside." : ""}</div>
      <div class="small" style="margin-top:8px" id="mphover">${d.sites.length ? "Move over an icon to see what it is." : "No containers are known for this map yet. They are added as tournament replays are read."}</div>
      <div class="small mut" style="margin-top:4px">${esc(d.credit)}</div></div>`;
  const sync = () => { $$(".mp-kind").forEach(b => { const on = !MP.off.has(b.dataset.k); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }); store.set("mapoff", [...MP.off]); mapDraw(); };
  $$(".mp-kind").forEach(b => b.onclick = () => { MP.off.has(b.dataset.k) ? MP.off.delete(b.dataset.k) : MP.off.add(b.dataset.k); sync(); });
  if (have.length) { $("#mpall").onclick = () => { MP.off.clear(); sync(); }; $("#mpnone").onclick = () => { KINDS.forEach(([k]) => MP.off.add(k)); sync(); }; }
  $("#mpzi").onclick = () => mapZoom(0.5, 0.5, 1.5); $("#mpzo").onclick = () => mapZoom(0.5, 0.5, 1 / 1.5);
  $("#mpreset").onclick = () => { MP.z = 1; MP.ox = MP.oy = 0; mapDraw(); };
  $$(".mp-tool").forEach(b => b.onclick = () => { MP.tool = b.dataset.t; $$(".mp-tool").forEach(x => x.classList.toggle("on", x === b)); const c = $("#mpc"); c.style.cursor = MP.tool === "pan" ? "grab" : "crosshair"; });
  $("#mpclear").onclick = () => { MP.shape = null; mapArea(); mapDraw(); };
  mapBind();
  const im = new Image(); im.onload = () => { if (MP.data === d) { MP.img = warp(im, d.fit); mapDraw(); } }; im.src = d.image;
}
function mapSize() {
  const c = $("#mpc"), w = Math.min(900, c.parentElement.clientWidth || 700), r = window.devicePixelRatio || 1;
  MP.S = w; c.style.width = c.style.height = w + "px"; c.width = c.height = Math.round(w * r); c.getContext("2d").setTransform(r, 0, 0, r, 0, 0);
}
const mapClamp = () => { MP.z = clamp(MP.z, 1, 16); MP.ox = clamp(MP.ox, 1 - MP.z, 0); MP.oy = clamp(MP.oy, 1 - MP.z, 0); };
function mapZoom(fx, fy, k) { const u = (fx - MP.ox) / MP.z, v = (fy - MP.oy) / MP.z; MP.z = clamp(MP.z * k, 1, 16); MP.ox = fx - u * MP.z; MP.oy = fy - v * MP.z; mapClamp(); mapDraw(); }
const iconSize = () => clamp(3.6 * Math.sqrt(MP.z) * MP.S / 800, 3, 13);
function mapDraw() {
  const c = $("#mpc"); if (!c || !MP.data) return;
  const x = c.getContext("2d"), S = MP.S, px = MP.ox * S, py = MP.oy * S, W = S * MP.z, s = iconSize();
  x.clearRect(0, 0, S, S); x.fillStyle = cssv("--sf2"); x.fillRect(0, 0, S, S);
  if (MP.img) x.drawImage(MP.img, px, py, W, W);
  // common kinds first, so the rare ones stay on top
  for (const kind of ["ammo", "produce", "fishing", "cash", "chest", "rare"]) {
    if (MP.off.has(kind)) continue;
    for (const p of MP.data.sites) {
      if (p.cls !== kind) continue;
      const sx = px + p.x * W, sy = py + p.y * W;
      if (sx > -14 && sy > -14 && sx < S + 14 && sy < S + 14) drawContainer(x, sx, sy, kind === "rare" ? s * 1.25 : s, kind);
    }
  }
  const sh = MP.shape;
  if (sh && sh.pts.length > 1) {
    x.beginPath(); sh.pts.forEach(([u, v], i) => { const a = px + u * W, b = py + v * W; i ? x.lineTo(a, b) : x.moveTo(a, b); }); x.closePath();
    x.fillStyle = "rgba(124,108,255,.16)"; x.fill(); x.lineWidth = 2; x.strokeStyle = "#a89cff"; x.setLineDash(MP.drawing ? [6, 5] : []); x.stroke(); x.setLineDash([]);
  }
}
// the shape in map coordinates (0-1 of the picture): a box is stored as its four corners
const mapIn = (pts, u, v) => { let ins = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [a, b] = pts[i], [c, d] = pts[j]; if ((b > v) !== (d > v) && u < (c - a) * (v - b) / (d - b) + a) ins = !ins; } return ins; };
function mapArea() {
  const el = $("#mparea"); if (!el || !MP.data) return;
  const sh = MP.shape;
  if (!sh || sh.pts.length < 3) { el.innerHTML = MP.data.sites.length ? "Pick Draw box or Draw area, then drag on the map to count what is inside." : ""; return; }
  const n = {}; let tot = 0;
  for (const p of MP.data.sites) if (mapIn(sh.pts, p.x, p.y)) { n[p.cls] = (n[p.cls] || 0) + 1; tot++; }
  const rows = KINDS.map(([k, l]) => `<div class="mp-ar"><img src="${kindIcon(k)}" alt="" width="22" height="22"><span>${l}</span><b>${nf(n[k] || 0)}</b></div>`).join("");
  el.innerHTML = `<div class="mp-arh"><b>Inside your area</b><span class="mut">${nf(tot)} containers</span></div><div class="mp-arg">${rows}</div>
    <div class="small mut" style="margin-top:6px">Counts include every kind, whether or not it is switched on above. Metal, brick and wood are not in the data: replays do not list harvestable props, only containers.</div>`;
}
function mapBind() {
  const c = $("#mpc"); mapSize(); mapDraw(); c.style.cursor = "grab"; c.style.touchAction = "none";
  let drag = null;
  const pos = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const hover = (mx, my) => {
    let best = null, near = iconSize() + 5;
    for (const p of MP.data.sites) { if (MP.off.has(p.cls)) continue; const d = Math.hypot((MP.ox + p.x * MP.z) * MP.S - mx, (MP.oy + p.y * MP.z) * MP.S - my); if (d < near) { near = d; best = p; } }
    const el = $("#mphover"); if (!el || !MP.data.sites.length) return;
    el.innerHTML = best ? `<b>${esc((KINDS.find(k => k[0] === best.cls) || ["", best.cls])[1])}</b>${MP.data.rated ? ` · opened early in ${pc(best.rate, 0)} of matches` : ""}` : "Move over an icon to see what it is.";
  };
  const uv = (x, y) => [clamp((x / MP.S - MP.ox) / MP.z, 0, 1), clamp((y / MP.S - MP.oy) / MP.z, 0, 1)];
  let draw = null;
  c.onpointerdown = e => {
    c.setPointerCapture(e.pointerId); const [x, y] = pos(e);
    if (MP.tool !== "pan") { const p = uv(x, y); draw = { p0: p }; MP.drawing = true; MP.shape = { pts: [p, p, p, p], free: MP.tool === "free" }; if (MP.tool === "free") MP.shape.pts = [p]; mapDraw(); return; }
    drag = { x, y, ox: MP.ox, oy: MP.oy };
  };
  c.onpointermove = e => {
    const [x, y] = pos(e);
    if (draw) { const p = uv(x, y), a = draw.p0; if (MP.shape.free) { const l = MP.shape.pts[MP.shape.pts.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > .003 / MP.z) MP.shape.pts.push(p); } else MP.shape.pts = [[a[0], a[1]], [p[0], a[1]], [p[0], p[1]], [a[0], p[1]]]; mapDraw(); return; }
    if (!drag) return hover(x, y); MP.ox = drag.ox + (x - drag.x) / MP.S; MP.oy = drag.oy + (y - drag.y) / MP.S; mapClamp(); mapDraw(); };
  c.onpointerup = c.onpointercancel = e => { if (draw) { draw = null; MP.drawing = false; if (MP.shape && MP.shape.pts.length < 3) MP.shape = null; mapArea(); mapDraw(); return; } if (drag) { const [x, y] = pos(e); hover(x, y); } drag = null; };
  c.onwheel = e => { e.preventDefault(); const [x, y] = pos(e); mapZoom(x / MP.S, y / MP.S, e.deltaY < 0 ? 1.25 : 0.8); };
}
window.addEventListener("resize", () => { if ($("#mpc")) { mapSize(); mapDraw(); } });
