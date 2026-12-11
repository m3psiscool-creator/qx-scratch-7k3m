// Droplab page: the version lock, the interactive map and its overlays. The flight model is in planner.js.
(function () {
  const $ = (id) => document.getElementById(id);
  const MAX_ZOOM = 24;
  const MAX_AGE_DAYS = 30;   // data older than this is not trusted even if the version still matches
  const COLORS = { dive: '#a78bfa', opening: '#38bdf8', glide: '#38bdf8', cut: '#f59e0b', second: '#38bdf8' };
  const PHASES = { dive: 'Skydive', opening: 'Glider opening', glide: 'Gliding', cut: 'Cut: falling', second: 'Second deploy' };
  const BUS = '#2f8cff';
  let meta, surface, base, hd, pois = [];
  let gameMap = null;      // the in-game map picture, loaded the first time it is asked for
  let picture = 'detailed';
  try { if (localStorage.getItem('droplab.map') === 'game') picture = 'game'; } catch (e) { /* storage blocked: start detailed */ }
  let target = null, bus = [], flights = [];   // flights holds the one drop for this target and bus route
  let hover = null;    // mouse position over the map, in screen pixels
  let scrub = null;    // distance along the flight that is being inspected
  const view = { x: 0, y: 0, z: 1 };   // map fraction at the top-left corner of the screen, and zoom

  function closed(reason) {
    $('app').hidden = true; $('closed').hidden = false; $('why').textContent = reason; $('closed-title').textContent = meta && meta.closed ? 'Closed while updating' : 'Droplab is closed'; $('status').textContent = meta && meta.closed ? 'Closed while updating' : 'Closed';
  }
  const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };

  // Fails closed: without a confirmed live version that this data was measured on, nothing is shown.
  async function start() {
    let live;
    try {
      meta = await (await fetch('data/meta.json', { cache: 'no-store' })).json();
      if (meta.closed) return closed(meta.closed);   // switched off by hand, for example while the map is rebuilt for a new season
      const r = await fetch('https://fortnite-api.com/v2/aes', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      live = /Release-(\d+\.\d+)/.exec((await r.json()).data.build)[1];
    } catch (e) { return closed('The live game version could not be checked. Try again in a few minutes.'); }
    // fortnite-api.com can lag behind a new season for a day or two: a version OLDER than the measured data cannot be the live
    // game (the data came from the installed game), so it is accepted; a NEWER or unknown version closes the page
    const num = (v) => { const [a, b] = v.split('.').map(Number); return a * 1000 + b; };
    if (!meta.builds.includes(live)) {
      if (num(live) < Math.min(...meta.builds.map(num))) live = meta.builds[meta.builds.length - 1];
      else return closed(`Fortnite is on version ${live}. The map data here was measured on ${meta.builds.join(' and ')}.`);
    }
    const age = (Date.now() - Date.parse(meta.measured)) / 864e5;
    if (!(age <= MAX_AGE_DAYS)) return closed(`The map data was measured on ${meta.measured} and has not been re-checked since.`);
    try {
      const res = await fetch(`data/surface.bin?v=${meta.measured}`);
      if (!res.ok) throw new Error(res.status);
      surface = Droplab.makeSurface(await res.arrayBuffer(), meta);
      hd = await (await fetch('data/hd/hd.json', { cache: 'no-cache' })).json();
      base = await load(`data/hd/base.jpg?v=${hd.v}`);
    } catch (e) { return closed('The map data could not be loaded. Reload the page.'); }
    try { pois = await (await fetch(`data/pois.json?v=${meta.measured}`)).json(); } catch (e) { pois = []; }   // names are a bonus: the planner works without them
    $('status').textContent = `Battle Royale · version ${live} · data measured ${meta.measured}`;
    $('app').hidden = false;
    hint(); render(); resize(); home(); showPicture(picture);
    initParty();
  }

  // ---- screen and map coordinates ----
  const cv = $('map'), ctx = cv.getContext('2d');
  let W = 1, H = 1;
  // the part of the screen that the panel does not cover
  function free() {
    const p = $('panel'), side = p.offsetWidth < W * 0.7;
    return side ? { w: W - p.offsetWidth - 24, h: H } : { w: W, h: H - p.offsetHeight };
  }
  let fit = 1;   // pixels the whole map takes at zoom 1
  const K = () => fit * view.z;
  const frac = (p) => ({ x: (p.x - meta.view.x0) / meta.view.size, y: (p.y - meta.view.y0) / meta.view.size });
  const toScreen = (p) => { const f = frac(p); return { x: (f.x - view.x) * K(), y: (f.y - view.y) * K() }; };
  const toWorld = (sx, sy) => ({ x: meta.view.x0 + (sx / K() + view.x) * meta.view.size, y: meta.view.y0 + (sy / K() + view.y) * meta.view.size });
  // the bus keeps going in the direction you pointed: from a through p out to the edge of the map
  function extend(a, p) {
    const dx = p.x - a.x, dy = p.y - a.y, L = Math.hypot(dx, dy);
    if (!L) return p;
    const x1 = meta.view.x0 + meta.view.size, y1 = meta.view.y0 + meta.view.size;
    const t = Math.min(dx > 0 ? (x1 - a.x) / dx : dx < 0 ? (meta.view.x0 - a.x) / dx : Infinity, dy > 0 ? (y1 - a.y) / dy : dy < 0 ? (meta.view.y0 - a.y) / dy : Infinity);
    return { x: a.x + dx * Math.max(1, t), y: a.y + dy * Math.max(1, t) };
  }
  const inMap = (p) => { const f = frac(p); return f.x >= 0 && f.y >= 0 && f.x <= 1 && f.y <= 1; };
  function clampView() {   // the middle of the visible area always stays on the map
    const a = free(), k = K(), cx = Math.max(0, Math.min(1, view.x + a.w / 2 / k)), cy = Math.max(0, Math.min(1, view.y + a.h / 2 / k));
    view.x = cx - a.w / 2 / k; view.y = cy - a.h / 2 / k;
  }
  function centre(fx, fy, z) { view.z = Math.max(1, Math.min(MAX_ZOOM, z)); const a = free(); view.x = fx - a.w / 2 / K(); view.y = fy - a.h / 2 / K(); clampView(); draw(); }
  const home = () => centre(0.5, 0.5, 1);
  function zoomAt(f, sx, sy) {
    const wx = view.x + sx / K(), wy = view.y + sy / K();
    view.z = Math.max(1, Math.min(MAX_ZOOM, view.z * f)); view.x = wx - sx / K(); view.y = wy - sy / K(); clampView(); draw();
  }
  function resize() {
    const d = window.devicePixelRatio || 1;
    W = cv.clientWidth; H = cv.clientHeight; cv.width = Math.round(W * d); cv.height = Math.round(H * d); ctx.setTransform(d, 0, 0, d, 0, 0);
    const a = free(); fit = Math.max(200, Math.min(a.w, a.h));
    clampView(); draw(); drawProfile();
  }

  // ---- map pictures: an overview plus sharper tiles for whatever the screen needs ----
  const cache = new Map();   // tile address -> image, least recently used first
  const KEEP = 160;
  let queued = false;
  const draw = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; paint(); }); } };
  function tile(src) {
    let t = cache.get(src);
    if (t) cache.delete(src);
    else { t = new Image(); t.onload = draw; t.src = src; }
    cache.set(src, t);
    return t;
  }
  function paintMap() {
    const k = K(), left = -view.x * k, top = -view.y * k;
    ctx.fillStyle = hd.sea; ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingQuality = 'high';
    // the in-game picture while it is selected and ready, otherwise the detailed one
    if (picture === 'game' && gameMap) ctx.drawImage(gameMap, left, top, k, k);
    else { ctx.drawImage(base, left, top, k, k); paintTiles(k, left, top); }
    // the map's edge melts into the open sea around it
    const soft = k * 0.07, edge = (x, y, w, h, x0, y0, x1, y1) => {
      const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, hd.sea); g.addColorStop(1, hd.sea + '00'); ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    };
    edge(left - 1, top, soft, k, left, 0, left + soft, 0); edge(left + k - soft + 1, top, soft, k, left + k, 0, left + k - soft, 0);
    edge(left, top - 1, k, soft, 0, top, 0, top + soft); edge(left, top + k - soft + 1, k, soft, 0, top + k, 0, top + k - soft);
  }
  function paintTiles(k, left, top) {
    const need = k * (window.devicePixelRatio || 1);
    if (need <= hd.base * 1.1) return;
    const count = hd.levels.find((n) => n * hd.tile >= need * 0.85) || hd.levels[hd.levels.length - 1];
    const each = k / count;
    const range = (start, length) => [Math.max(0, Math.floor(start * count)), Math.min(count - 1, Math.floor((start + length / k) * count))];
    const [x0, x1] = range(view.x, W), [y0, y1] = range(view.y, H);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = tile(`data/hd/${count}/${x}_${y}.webp?v=${hd.v}`);
      // a hair larger than the square, so no seams show between neighbours
      if (t.complete && t.naturalWidth) ctx.drawImage(t, left + x * each, top + y * each, each + 0.6, each + 0.6);
    }
    while (cache.size > KEEP) cache.delete(cache.keys().next().value);
  }

  // ---- which map picture ----
  async function showPicture(name) {
    picture = name;
    try { localStorage.setItem('droplab.map', name); } catch (e) { /* not remembered */ }
    $('v-detail').setAttribute('aria-pressed', name === 'detailed'); $('v-game').setAttribute('aria-pressed', name === 'game');
    draw();
    if (name !== 'game' || gameMap) return;
    try { gameMap = await load(`data/map.jpg?v=${meta.measured}`); draw(); }
    catch (e) { showPicture('detailed'); $('hint').textContent = 'The in-game map could not be loaded.'; }
  }
  $('v-detail').onclick = () => showPicture('detailed');
  $('v-game').onclick = () => showPicture('game');

  // ---- angles ----
  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  // the in-game compass: the map is north up, so north is up the screen, east is right
  const heading = (a, b) => (Math.round(Math.atan2(b.x - a.x, a.y - b.y) * 180 / Math.PI) + 360) % 360;
  const facing = (h) => DIRS[Math.round(h / 45) % 8];
  const m = (v) => `${Math.round(v / 100)} m`;

  // ---- drawing ----
  function pill(x, y, text, edge) {
    ctx.font = '600 12px system-ui'; const w = ctx.measureText(text).width + 14;
    const left = Math.max(4, Math.min(W - w - 4, x));
    ctx.beginPath(); ctx.roundRect(left, y - 11, w, 22, 6); ctx.fillStyle = 'rgba(12,11,20,.9)'; ctx.fill();
    if (edge) { ctx.lineWidth = 1.5; ctx.strokeStyle = edge; ctx.stroke(); }
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(text, left + 7, y + 1);
  }
  function dot(p, color, r, label, up) {
    const q = toScreen(p);
    ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, 7); ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#0c0b14'; ctx.stroke();
    if (label) pill(q.x + r + 5, q.y + (up || 0), label, color);
  }
  function stroke(p, q, color, width, dash) {
    ctx.beginPath(); ctx.setLineDash(dash || []); ctx.lineCap = 'round'; ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); ctx.setLineDash([]); ctx.lineCap = 'butt';
  }
  const line = (a, b, color, width) => stroke(toScreen(a), toScreen(b), color, width);
  function arrows(p, q, gap, size) {   // white chevrons along a line, pointing from p to q
    const dx = q.x - p.x, dy = q.y - p.y, L = Math.hypot(dx, dy);
    if (L < 20) return;
    const angle = Math.atan2(dy, dx);
    const seen = (v, max) => v > -20 && v < max + 20;
    for (let s = gap * 0.6; s < L - 6; s += gap) {
      const x = p.x + dx * s / L, y = p.y + dy * s / L;
      if (!seen(x, W) || !seen(y, H)) continue;
      ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
      ctx.beginPath(); ctx.moveTo(-size * 0.55, -size * 0.75); ctx.lineTo(size * 0.45, 0); ctx.lineTo(-size * 0.55, size * 0.75);
      ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.restore();
    }
  }
  function busLine(p, q) { stroke(p, q, 'rgba(8,20,45,.6)', 9); stroke(p, q, BUS, 6); arrows(p, q, 26, 4.5); }
  const along = (f, s) => ({ x: f.from.x + (f.to.x - f.from.x) * (f.D ? s / f.D : 0), y: f.from.y + (f.to.y - f.from.y) * (f.D ? s / f.D : 0) });
  // height, phase and view of the target at a distance along a flight
  function at(f, s) {
    const step = f.path.find((p) => p.s >= s) || f.path[f.path.length - 1], p = along(f, s);
    const above = step.z - surface(p.x, p.y), left = f.D - s;
    return { p, s, z: step.z, phase: step.phase, above, left };
  }

  function compass(h) {   // a compass strip like the game's, centred on the heading to hold
    const a = free(), width = Math.min(420, a.w - 24), cx = a.w / 2, px = width / 120;
    const y = 14;
    ctx.save();
    ctx.beginPath(); ctx.roundRect(cx - width / 2, y, width, 40, 10); ctx.fillStyle = 'rgba(12,11,20,.82)'; ctx.fill(); ctx.clip();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let d = Math.ceil((h - 60) / 5) * 5; d <= h + 60; d += 5) {
      const x = cx + (d - h) * px, v = (d + 360) % 360;
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(x - 0.5, y + 4, 1, v % 15 ? 4 : 8);
      if (v % 15) continue;
      const name = v % 45 ? String(v) : DIRS[v / 45];
      ctx.font = v % 45 ? '11px system-ui' : '700 13px system-ui'; ctx.fillStyle = v % 45 ? '#a7a3bf' : '#fff'; ctx.fillText(name, x, y + 25);
    }
    ctx.restore();
    ctx.beginPath(); ctx.moveTo(cx - 6, y - 4); ctx.lineTo(cx + 6, y - 4); ctx.lineTo(cx, y + 6); ctx.closePath(); ctx.fillStyle = '#ef4444'; ctx.fill();
    ctx.textAlign = 'left'; ctx.font = '600 12px system-ui'; pill(cx - (ctx.measureText(`${h}°`).width + 14) / 2, y + 54, `${h}°`, '#ef4444');
  }

  // place names: the named places always, the small landmarks once you are zoomed in; a label that would sit on another is skipped
  function names() {
    const taken = [];
    ctx.font = '700 13px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const big of [true, false]) {
      if (!big && view.z < 3) break;
      ctx.font = big ? '700 13px system-ui' : '600 11px system-ui';
      for (const p of pois) {
        if (p.big !== big) continue;
        const q = toScreen(p), w = ctx.measureText(p.name).width, x = q.x - w / 2, y = q.y;
        if (x + w < 0 || x > W || y < -10 || y > H + 10) continue;
        if (taken.some((r) => x < r[2] && x + w > r[0] && y - 8 < r[3] && y + 8 > r[1])) continue;
        taken.push([x - 2, y - 8, x + w + 2, y + 8]);
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(8,10,20,.85)'; ctx.strokeText(p.name, x, y);
        ctx.fillStyle = big ? '#fff' : '#e4e1f5'; ctx.fillText(p.name, x, y);
      }
    }
  }

  function paint() {
    if (!base) return;
    paintMap();
    names();
    paintSquad();
    const f = flights[0];
    if (bus.length === 2) busLine(toScreen(bus[0]), toScreen(bus[1]));
    else if (bus.length === 1 && hover) {
      const p = toScreen(bus[0]), dx = hover.x - p.x, dy = hover.y - p.y, L = Math.hypot(dx, dy);
      if (L > 4) {
        const far = { x: hover.x + dx / L * (W + H), y: hover.y + dy / L * (W + H) };
        stroke(hover, far, 'rgba(47,140,255,.75)', 4, [2, 12]);
        busLine(p, toScreen(extend(bus[0], toWorld(hover.x, hover.y))));
        pill(hover.x + 16, hover.y + 18, `Bus heading ${heading(bus[0], toWorld(hover.x, hover.y))}° · click to set`, BUS);
      }
    }
    if (bus.length) { dot(bus[0], BUS, 9, 'Bus in', -16); if (bus[1]) dot(bus[1], BUS, 9, 'Bus out', -16); }
    if (f) {
      line(f.from, f.to, 'rgba(12,11,20,.8)', 8);   // one dark edge under all the coloured pieces
      let prev = f.from;
      for (let i = 0; i < f.path.length; i += 2) { const p = along(f, f.path[i].s); line(prev, p, COLORS[f.path[i].phase], 4); prev = p; }
      line(prev, f.to, COLORS.glide, 4);
      dot(f.from, '#fff', 7, `Jump: compass ${heading(f.from, f.to)}°`, -16);
      if (f.mark.early) dot(f.mark.early, '#fff', 5, scrub === null ? 'Open glider' : '', -14);
      if (f.mark.cut) dot(f.mark.cut, COLORS.cut, 5, scrub === null ? 'Cut' : '', 14);
      if (f.mark.deploy) dot(f.mark.deploy, COLORS.glide, 7, scrub === null ? 'Deploy point' : '', 14);
    }
    if (target) { const q = toScreen(target); ctx.beginPath(); ctx.arc(q.x, q.y, 11, 0, 7); ctx.lineWidth = 4; ctx.strokeStyle = '#0c0b14'; ctx.stroke(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke(); dot(target, '#ef4444', 4); }
    if (f) compass(heading(f.from, f.to));
    if (f && scrub !== null) {
      const s = at(f, scrub), q = toScreen(s.p);
      ctx.beginPath(); ctx.arc(q.x, q.y, 8, 0, 7); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
      pill(q.x + 14, q.y + 26, `${PHASES[s.phase]} · ${m(s.above)} up · ${m(s.left)} to go`, COLORS[s.phase]);
    }
  }

  // ---- side view ----
  const PROFILE_H = 130;
  function drawProfile() {
    const c = $('profile'), f = flights[0];
    c.hidden = !f; if (!f) return;
    const d = window.devicePixelRatio || 1, w = c.clientWidth, h = PROFILE_H;
    c.width = w * d; c.height = h * d;
    const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0);
    const D = Math.max(f.D, 100), top = Droplab.M.busZ;
    const X = (s) => 12 + (s / D) * (w - 24), Y = (z) => h - 18 - (Math.max(0, z) / top) * (h - 34);
    g.beginPath(); g.moveTo(X(0), h - 18);
    for (let i = 0; i <= 120; i++) { const s = f.D * i / 120, p = along(f, s); g.lineTo(X(s), Y(surface(p.x, p.y))); }
    g.lineTo(X(f.D), h - 18); g.closePath(); g.fillStyle = '#2f5d46'; g.fill();
    let a = { s: 0, z: top };
    g.lineWidth = 2.5;
    for (const p of f.path) { g.beginPath(); g.moveTo(X(a.s), Y(a.z)); g.lineTo(X(p.s), Y(p.z)); g.strokeStyle = COLORS[p.phase] || '#fff'; g.stroke(); a = p; }
    if (scrub !== null) { const s = at(f, scrub); g.fillStyle = '#fff'; g.fillRect(X(s.s) - 0.5, 8, 1, h - 26); g.beginPath(); g.arc(X(s.s), Y(s.z), 4, 0, 7); g.fill(); }
    g.fillStyle = '#a7a3bf'; g.font = '11px system-ui';
    g.fillText(`${Math.round(top / 100)} m`, 12, 12); g.textAlign = 'right'; g.fillText(`${Math.round(f.D / 100)} m across`, w - 12, h - 5); g.textAlign = 'left';
  }

  // ---- panel: how to use the planner, then how to fly the drop. The only angle it talks about is the compass heading ----
  // how to hold the skydive, from the fall speed the plan uses
  function diveWords(f) {
    if (f.fall >= 5990) return ['Dive straight down', 'Look straight down and let yourself drop. Do not push forward.'];
    if (f.fall > 4500) return ['Dive steeply', 'Hold forward and look mostly down, so you fall fast while still moving toward the target.'];
    if (f.fall > 4000) return ['Dive forward', 'Hold forward and dive as steeply as you can without losing forward speed.'];
    return ['Stretch the dive', 'Hold forward and keep the dive shallow, so you fall slowly and travel as far as possible.'];
  }
  const secs = (t) => (t < 0.5 ? 'right away' : `${t.toFixed(1)} seconds`);
  const list = (items) => `<ol class="howto">${items.map(([key, color, title, text]) =>
    `<li${key ? ` data-step="${key}"` : ''} style="--c:${color}">${key ? `<button>${title}</button>` : `<b>${title}</b>`}<p>${text}</p></li>`).join('')}</ol>`;
  function intro() {
    return '<h2>How to use Droplab</h2>' + list([
      [null, '#ef4444', 'Pick your landing spot', 'Click the exact place on the map where you want to land.'],
      [null, BUS, 'Mark where the bus starts', 'Open the map in your match. Click the first point on the bus route where you are able to jump.'],
      [null, BUS, 'Point along the bus route', 'Click a little way along the route, even just 50 m past the first point. The bus line extends itself across the map and your plan appears here.'],
      [null, '#a78bfa', 'Fine-tune', 'Drag the target or either end of the bus line to adjust. Scroll or pinch to zoom, drag the map to move it. Redraw bus keeps your target; Start over clears everything.'],
    ]);
  }
  function guide(f) {
    const h = heading(f.from, f.to), k = f.mark, [dive, how] = diveWords(f), steps = [];
    const away = (p) => `about <b>${m(p.left)}</b> from the target`;
    steps.push([null, '#a78bfa', 'Before the match starts', `Put a map marker on your landing spot. Your compass heading for this drop is <b class="hdg">${h}° (${facing(h)})</b>.`]);
    steps.push(['from', '#fff', 'Jump', `Start counting when the bus reaches <b>Bus in</b>, the moment you are first able to jump. Jump ${f.busTime < 0.5 ? '<b>right away</b>' : `after <b>${secs(f.busTime)}</b>`}, turn until your compass reads <b>${h}°</b> and keep that heading. ${dive}: ${how.charAt(0).toLowerCase()}${how.slice(1)}`]);
    if (k.early) steps.push(['early', '#fff', 'Open the glider early', `This target is too far to reach by diving to the deploy point, so press your glider button when you are <b>${m(k.early.above)}</b> above the ground, ${away(k.early)}, and glide toward your marker.`]);
    if (k.deploy) steps.push(['deploy', COLORS.glide, 'Deploy point', k.early
      ? `You pass the deploy point, <b>${m(k.deploy.above)}</b> above the ground and ${away(k.deploy)}, with the glider already out. Then cut it, as in the next step.`
      : `This is where the game opens the glider by itself, <b>${m(k.deploy.above)}</b> above the ground and ${away(k.deploy)}. Get yourself to this point diving and press nothing: the game forces the glider out here.`]);
    if (k.cut) steps.push(['cut', COLORS.cut, 'Cut the glider', `Let the glider open fully, then cut it as soon as you can (about 1.5 seconds after it is out): press the glider button when you are <b>${m(k.cut.above)}</b> above the ground, ${away(k.cut)}. Keep your heading and fall; the game forces the glider out again about 15 m above the ground and you land on your marker.`]);
    return `<h2>How to fly this drop</h2><p class="sum">You touch down about <b>${f.total.toFixed(1)} s</b> after <b>Bus in</b>, ${m(f.D)} from where you jump. Click a step to see it on the map.</p>${list(steps)}`;
  }
  // The default panel is just three things: the compass angle, where to look, and the total glide
  // time. Everything else (jump timing, step-by-step, side view) sits behind "Advanced options".
  let advanced = false;
  function summary(f) {
    const h = heading(f.from, f.to), [dive, how] = diveWords(f);
    const dial = `<svg class="dial" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18"/><path style="transform:rotate(${h}deg)" d="M20 5 L27 26 L20 21 L13 26Z"/></svg>`;
    return '<h2>Your drop</h2><div class="hero">'
      + `<div class="tile angle"><span class="stat-l">Direction</span><div class="row">${dial}<b class="stat-v">${h}°</b></div><span class="stat-s">${facing(h)} on your compass</span></div>`
      + `<div class="tile"><span class="stat-l">Total time</span><b class="stat-v">${f.total.toFixed(1)}<small>s</small></b><span class="stat-s">${m(f.D)} from the jump</span></div>`
      + `<div class="tile wide"><span class="stat-l">Where to look</span><b class="look">${dive}</b><span class="stat-s">${how}</span></div>`
      + `</div><label class="adv"><input type="checkbox" id="adv"${advanced ? ' checked' : ''}><span class="track"></span>Advanced options</label>`;
  }
  function render() {
    const f = flights[0];
    let html;
    if (f) {
      html = summary(f) + (advanced ? guide(f) : '');
      if (surface(target.x, target.y) <= 0) html += '<p class="warn">The target is in the water.</p>';
    } else html = (target && bus.length === 2 ? '<p class="warn">That target cannot be reached from this bus route. Move the target or redraw the bus.</p>' : '') + intro();
    $('result').innerHTML = html;
    $('extra').hidden = !(f && advanced);
    drawProfile(); draw(); renderSquad();
  }
  function hint() {
    $('redo').hidden = !bus.length; $('clear').hidden = !target;
    $('hint').textContent = !target ? '1 of 3: click where you want to land.'
      : bus.length === 0 ? '2 of 3: click where the bus route starts (the first place you can jump).'
        : bus.length === 1 ? '3 of 3: click a little way along the bus route (50 m is enough) and it extends to the edge of the map. Esc cancels.'
          : 'Drag the target or either end of the bus line to adjust.';
  }
  function solve() {
    flights = []; scrub = null;
    if (target && bus.length === 2) {
      const f = Droplab.withBus(surface, bus[0], bus[1], target, { manual: true });
      if (f) flights = [f];
    }
    squadSolve(); hint(); render();
    if (party && !remote) queuePush();
  }

  // the order: where to land, then the two ends of the bus route; after that a click moves the target
  function tap(sx, sy) {
    const p = toWorld(sx, sy);
    if (!inMap(p)) return;
    if (target && bus.length < 2) {
      if (bus.length === 1 && Math.hypot(p.x - bus[0].x, p.y - bus[0].y) < 3000) return;
      bus.push(bus.length === 1 ? extend(bus[0], p) : p);
    } else target = p;
    solve();
  }

  // ---- pointer: drag a marker, drag the map, pinch or wheel to zoom, click to choose ----
  const pointers = new Map(); let moved = 0, pinch = 0, drag = null, dragQueued = false;
  const local = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function handleAt(p, reach) {
    const list = [];
    if (target) list.push({ get: () => target, set: (v) => { target = v; } });
    if (bus.length === 2) for (const i of [0, 1]) list.push({ get: () => bus[i], set: (v) => { if (Math.hypot(v.x - bus[1 - i].x, v.y - bus[1 - i].y) >= 5000) bus[i] = v; } });
    return list.find((h) => { const q = toScreen(h.get()); return Math.hypot(q.x - p.x, q.y - p.y) <= reach; }) || null;
  }
  // distance along the flight under the pointer, if the pointer is on its line
  function onFlight(p) {
    const f = flights[0];
    if (!f || !f.D) return null;
    const a = toScreen(f.from), b = toScreen(f.to), dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    if (!L2) return null;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
    return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) < 12 ? t * f.D : null;
  }
  function inspect(s) { if (s !== scrub) { scrub = s; drawProfile(); } }
  const reachOf = (e) => (e.pointerType === 'mouse' ? 14 : 24);
  cv.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    cv.setPointerCapture(e.pointerId); const p = local(e); pointers.set(e.pointerId, p);
    if (pointers.size === 1) { moved = 0; drag = handleAt(p, reachOf(e)); } else { moved = 99; pinch = 0; drag = null; }
  });
  cv.addEventListener('pointermove', (e) => {
    const p = local(e), old = pointers.get(e.pointerId);
    if (!old) {
      if (e.pointerType !== 'mouse') return;
      hover = p; inspect(onFlight(p));
      cv.style.cursor = handleAt(p, 14) ? 'grab' : 'crosshair';
      return draw();
    }
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomAt(d / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinch = d; return;
    }
    hover = p; moved += Math.abs(p.x - old.x) + Math.abs(p.y - old.y);
    if (moved <= 6) return;
    if (drag) {
      cv.style.cursor = 'grabbing';
      const w = toWorld(p.x, p.y); if (inMap(w)) drag.set(w);
      if (!dragQueued) { dragQueued = true; requestAnimationFrame(() => { dragQueued = false; solve(); }); }
    } else { view.x -= (p.x - old.x) / K(); view.y -= (p.y - old.y) / K(); clampView(); draw(); }
  });
  cv.addEventListener('pointerup', (e) => {
    const had = pointers.delete(e.pointerId);
    if (had && !pointers.size) { if (moved <= 6) { const p = local(e); tap(p.x, p.y); } drag = null; }
    if (e.pointerType !== 'mouse') hover = null;
  });
  cv.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); drag = null; });
  cv.addEventListener('pointerleave', () => { if (!pointers.size) { hover = null; inspect(null); draw(); } });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const p = local(e); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, p.x, p.y); }, { passive: false });
  const middle = () => { const a = free(); return [a.w / 2, a.h / 2]; };
  $('zin').onclick = () => zoomAt(1.5, ...middle());
  $('zout').onclick = () => zoomAt(1 / 1.5, ...middle());
  $('zfit').onclick = home;

  // side view: move along it to see that moment on the map
  const profile = $('profile');
  const scrubFrom = (e) => {
    const f = flights[0]; if (!f) return;
    const r = profile.getBoundingClientRect();
    inspect(Math.max(0, Math.min(1, (e.clientX - r.left - 12) / (r.width - 24))) * f.D); draw();
  };
  profile.addEventListener('pointerdown', scrubFrom);
  profile.addEventListener('pointermove', scrubFrom);
  profile.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { inspect(null); draw(); } });

  $('result').addEventListener('change', (e) => {
    if (e.target.id !== 'adv') return;
    advanced = e.target.checked;
    render();
  });

  // a step in the list shows its place on the map
  $('result').addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]'), f = flights[0]; if (!b || !f) return;
    const key = b.dataset.step, mark = f.mark[key];
    scrub = mark ? mark.s : 0;
    const p = frac(along(f, scrub)); centre(p.x, p.y, Math.max(view.z, 6)); drawProfile();
  });


  // ---- squad: up to four players share one bus route and each marks their own landing spot ----
  // The squads live on fncslab.com; this site's middleware forwards /api/party/* with the sign-in cookie.
  const PKEY = 'droplab.party', SITE = 'https://fncslab.com/';
  const newOpts = { bus: true, drops: true };
  let party = null, pollT = null, pushT = null, pushing = false, remote = false, sentBus = '[]', squadF = [], squadMsg = '';
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const busKey = (b) => JSON.stringify(b.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]));
  async function sq(path, body) {
    try {
      const r = await fetch('/api/party/' + path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 401) return { error: 'Your Droplab session ended. Open Droplab again from FNCS Lab.' };
      return await r.json();
    } catch (e) { return { error: 'Could not reach the squad. Check your connection.', offline: true }; }
  }
  const fatal = (r) => r.error && !r.offline && !/went wrong/i.test(r.error);
  function forget() { try { localStorage.removeItem(PKEY); } catch (e) { /* storage blocked */ } }
  function lost(msg) {
    party = null; squadF = []; squadMsg = msg ? esc(msg) : ''; forget();
    clearInterval(pollT); pollT = null; clearTimeout(pushT); pushT = null;
    renderSquad(); draw();
  }
  async function initParty() {
    let code = (/party=([A-Za-z0-9]{4,12})/.exec(location.hash) || [])[1] || '';
    if (code) history.replaceState(null, '', location.pathname + location.search);
    else { try { code = localStorage.getItem(PKEY) || ''; } catch (e) { /* storage blocked */ } }
    code = code.toUpperCase();
    if (!code) return renderSquad();
    const r = await sq('join', { code });
    if (r.error) {
      forget();
      squadMsg = r.need === 'discord' ? `Connect Discord to join this room: <a href="${SITE}#/join/${esc(code)}">open the invite link</a>.` : esc(r.error);
      return renderSquad();
    }
    enter(r);
  }
  function enter(s) {
    party = s; squadMsg = '';
    try { localStorage.setItem(PKEY, s.code); } catch (e) { /* storage blocked */ }
    const mine = s.members.find((m) => m.id === s.me);
    if (s.share_bus && s.bus.length === 2) bus = s.bus.map((p) => ({ ...p }));   // a room that already has a route keeps it
    if (s.share_drops && mine && mine.target) target = { ...mine.target };
    sentBus = busKey(s.bus);
    remote = true; solve(); remote = false;
    queuePush();   // whatever you had drawn before joining goes to the others
    clearInterval(pollT); pollT = setInterval(poll, 3000);
  }
  // teammates' flights on the shared bus route
  function squadSolve() {
    squadF = [];
    if (!party) return;
    for (const mem of party.members) {
      if (mem.id === party.me || !mem.target || !party.share_bus) continue;
      squadF.push({ id: mem.id, f: bus.length === 2 ? Droplab.withBus(surface, bus[0], bus[1], mem.target, { manual: true }) : null });
    }
  }
  function queuePush() { if (!pushT) pushT = setTimeout(flush, 300); }
  async function flush() {
    pushT = null;
    if (!party) return;
    const body = { code: party.code };
    if (party.share_drops) body.target = target;
    if (party.share_bus && bus.length !== 1 && busKey(bus) !== sentBus) body.bus = bus;
    pushing = true;
    const sent = body.bus ? busKey(bus) : sentBus;
    const r = await sq('mark', body);
    pushing = false;
    if (!party) return;
    if (fatal(r)) return lost(r.error);
    if (r.error) return;
    sentBus = sent;
    if (!pushT) merge(r);
  }
  async function poll() {
    if (!party || document.hidden || pushT || pushing) return;
    const r = await sq(`state?code=${party.code}&since=${party.rev}`);
    if (!party || r.same || r.offline) return;
    if (fatal(r)) return lost(r.error);
    if (!r.error) merge(r);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  // take in the server's view: other people's spots always; the bus route unless you are in the middle of drawing or moving it
  function merge(s) {
    party = s;
    const theirs = busKey(s.bus);
    if (party.share_bus && !pushT && !pushing && !drag && bus.length !== 1 && theirs !== busKey(bus)) {
      bus = s.bus.map((p) => ({ ...p })); sentBus = theirs;
      remote = true; solve(); remote = false;
    } else { squadSolve(); renderSquad(); draw(); }
  }
  function paintSquad() {
    if (!party) return;
    for (const mem of party.members) {
      if (mem.id === party.me || !mem.target) continue;
      const f = (squadF.find((x) => x.id === mem.id) || {}).f;
      if (f) { line(f.from, f.to, 'rgba(12,11,20,.7)', 6); line(f.from, f.to, mem.color, 3); dot(f.from, mem.color, 5); }
      dot(mem.target, mem.color, 7, mem.name, -14);
    }
  }
  function renderSquad() {
    const el = $('squad'); if (!el) return;
    const msg = squadMsg ? `<p class="sq-msg">${squadMsg}</p>` : '';
    const opt = (id, label, on, off) => `<label class="opt"><input type="checkbox" id="${id}"${on ? ' checked' : ''}${off ? ' disabled' : ''}><span class="track"></span>${label}</label>`;
    if (!party) {
      el.innerHTML = `<div class="sq-off"><div><b>Room</b><span>Plan with teammates. Lasts 4 hours.</span></div><button id="sq-new">Start a room</button></div>`
        + `<div class="sq-opts">${opt('o-bus', 'Share bus route', newOpts.bus)}${opt('o-drops', 'Share landing spots', newOpts.drops)}</div>${msg}`;
      return;
    }
    const link = `${SITE}#/join/${party.code}`;
    const left = Math.max(0, party.exp - Date.now() / 1000), time = left >= 3600 ? `${Math.floor(left / 3600)} h ${Math.floor(left % 3600 / 60)} min` : `${Math.max(1, Math.ceil(left / 60))} min`;
    const rows = party.members.map((mem) => {
      const you = mem.id === party.me, f = you ? flights[0] : (squadF.find((x) => x.id === mem.id) || {}).f, spot = you ? target : mem.target;
      const info = !party.share_drops && !you ? '' : f ? `${heading(f.from, f.to)}° · ${f.total.toFixed(1)} s` : !spot ? 'No landing spot yet' : !party.share_bus && !you ? 'Landing spot shared' : bus.length === 2 ? 'Out of reach' : 'Waiting for the bus route';
      return `<li${spot && (you || party.share_drops) ? ' data-go="' + esc(mem.id) + '"' : ''}><i style="background:${esc(mem.color)}"></i><span>${esc(mem.name)}${you ? '<em>you</em>' : ''}${mem.host ? '<em>host</em>' : ''}</span><span class="inf">${info}</span>${party.host && !you ? `<button class="x" data-kick="${esc(mem.id)}" title="Remove from room">✕</button>` : '<span></span>'}</li>`;
    }).join('');
    const shares = party.host ? `<div class="sq-opts">${opt('o-bus', 'Share bus route', party.share_bus)}${opt('o-drops', 'Share landing spots', party.share_drops)}</div>`
      : `<p class="sq-note">This room shares: ${[party.share_bus && 'the bus route', party.share_drops && 'landing spots'].filter(Boolean).join(' and ') || 'nothing, only who is here'}.</p>`;
    el.innerHTML = `<div class="sq-on"><div class="sq-h"><b>Room</b><span>${party.members.length} of ${party.max} players · deletes in ${time}</span><button id="sq-leave" class="ghost">${party.host ? 'Delete room' : 'Leave'}</button></div>`
      + `<ul class="sq-list">${rows}</ul>${shares}<div class="sq-link"><input id="sq-url" readonly value="${esc(link)}" aria-label="Invite link"><button id="sq-copy">Copy invite</button></div>`
      + `<p class="sq-note">Invitees sign in with Google, connect a Discord account that is 30+ days old, and get Droplab for 4 hours, until the room is deleted.</p></div>${msg}`;
  }
  $('squad').addEventListener('click', async (e) => {
    const t = e.target;
    if (t.id === 'o-bus' || t.id === 'o-drops') {
      const key = t.id === 'o-bus' ? 'bus' : 'drops';
      if (!party) { newOpts[key] = t.checked; return; }
      const r = await sq('settings', { code: party.code, ['share_' + key]: t.checked });
      if (fatal(r)) return lost(r.error);
      if (!r.error) { merge(r); queuePush(); }
      return;
    }
    if (t.id === 'sq-new') {
      t.disabled = true; const r = await sq('create', { share_bus: newOpts.bus, share_drops: newOpts.drops });
      if (r.error) { squadMsg = esc(r.error); return renderSquad(); }
      enter(r);
    } else if (t.id === 'sq-leave') {
      if (!party) return;
      t.disabled = true; await sq('leave', { code: party.code }); lost('');
    } else if (t.id === 'sq-copy') {
      const url = $('sq-url').value;
      try { await navigator.clipboard.writeText(url); } catch (err) { $('sq-url').select(); document.execCommand('copy'); }
      t.textContent = 'Copied'; setTimeout(() => { t.textContent = 'Copy invite'; }, 1500);
    } else if (t.dataset.kick) {
      const r = await sq('kick', { code: party.code, who: t.dataset.kick });
      if (fatal(r)) lost(r.error); else if (!r.error) merge(r);
    } else {
      const row = t.closest('[data-go]');
      if (!row) return;
      const mem = row.dataset.go === party.me ? { target } : party.members.find((x) => x.id === row.dataset.go);
      if (mem && mem.target) { const p = frac(mem.target); centre(p.x, p.y, Math.max(view.z, 4)); }
    }
  });

  $('redo').onclick = () => { bus = []; solve(); };
  $('clear').onclick = () => { target = null; if (!party) bus = []; solve(); };
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && bus.length === 1) { bus = []; solve(); } });
  // the panel changes height with its content, which moves the free part of a phone screen
  window.addEventListener('resize', () => { if (!$('app').hidden) resize(); });
  start();
})();
