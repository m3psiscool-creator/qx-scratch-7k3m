// Droplab's flight model and solver. Pure functions: the page and the tests use the same code.
// Units: world units (1 = 1 cm) and seconds. Every number below was measured on real drops in tournament replays
// of this season (Release 43.10 / 43.11).
(function (root) {
  const M = {
    busZ: 80000,          // height you leave the bus at
    busSpeed: 5340,       // bus, per second
    run: 1800,            // fastest horizontal speed, same skydiving and gliding
    // skydive: [fall speed, horizontal speed] pairs that real players hold (straight down is the last one)
    dive: [[2100, 1800], [3400, 1800], [4400, 1800], [4775, 1625], [5190, 1350], [5530, 1000], [5790, 500], [6000, 0]],
    accel: 2800,          // how fast fall speed builds up
    autoOpen: 10500,      // height above the surface where the glider starts to pull out by itself
    autoOpenSecs: 0.9,    // ...and how long until it is fully open
    glideFall: 500,
    cutFall: 4000,        // fastest fall after cutting the glider
    reOpen: 2200,         // after a cut the glider forces itself open again here
    reOpenSecs: 0.8,
    full: 4400,           // steepest dive that still moves forward at full speed
  };
  const DT = 0.05, REACH = 150;   // within 1.5 m counts as on target

  function runFor(fall) {   // horizontal speed that goes with a fall speed
    const d = M.dive;
    if (fall <= d[0][0]) return d[0][1];
    for (let i = 1; i < d.length; i++)
      if (fall <= d[i][0]) { const a = (fall - d[i - 1][0]) / (d[i][0] - d[i - 1][0]); return d[i - 1][1] + a * (d[i][1] - d[i - 1][1]); }
    return d[d.length - 1][1];
  }

  // surface(x, y) -> height of the ground / roof / sea
  function makeSurface(buf, meta) {
    const n = meta.grid.n, step = meta.grid.step, unit = meta.grid.unit, x0 = meta.view.x0, y0 = meta.view.y0, a = new Int16Array(buf);
    if (a.length !== n * n) throw new Error('surface data has the wrong size');
    return function (x, y) {
      const fx = (x - x0) / step, fy = (y - y0) / step;
      if (!(fx >= 0 && fy >= 0 && fx < n - 1 && fy < n - 1)) return 0;
      const i = fx | 0, j = fy | 0, u = fx - i, v = fy - j, k = j * n + i;
      return unit * (a[k] * (1 - u) * (1 - v) + a[k + 1] * u * (1 - v) + a[k + n] * (1 - u) * v + a[k + n + 1] * u * v);
    };
  }

  // One flight in a straight line from `from` (at bus height) to `to`: dive at `fall`, glide for `glide` seconds after the
  // glider opens, cut, and let it reopen near the ground. Returns null if it comes down short of the target.
  // openAt: height above the surface where you open the glider yourself (leave out to let it open by itself).
  function fly(surface, from, to, fall, glide, wantPath, openAt) {
    const dx = to.x - from.x, dy = to.y - from.y, D = Math.hypot(dx, dy), ux = D ? dx / D : 0, uy = D ? dy / D : 0;
    const run = runFor(fall);
    let s = 0, z = M.busZ, vz = 100, vh = 0, t = 0, phase = 'dive', since = 0, brakeFrom = 0;
    const path = wantPath ? [] : null, mark = {};
    const here = () => ({ x: from.x + ux * s, y: from.y + uy * s });
    const note = (name, h) => { if (!mark[name]) { const p = here(); mark[name] = { t, s, x: p.x, y: p.y, z, above: h, left: D - s }; } };
    while (t < 200) {
      const p = here(), h = z - surface(p.x, p.y);
      if (h <= 0) {
        if (D - s > REACH) return null;
        note('land', 0);
        if (path) path.push({ t, s, z, phase, ground: z - h });
        return { time: t, D, mark, path };
      }
      if (phase === 'dive' && h <= Math.max(M.autoOpen, openAt || 0)) { phase = 'opening'; since = 0; brakeFrom = vz; note('deploy', h); }
      else if (phase === 'opening' && since >= M.autoOpenSecs) { phase = 'glide'; since = 0; note('open', h); }
      if (phase === 'glide' && since >= glide && h > M.reOpen) { phase = 'cut'; since = 0; note('cut', h); }
      if (phase === 'cut' && h <= M.reOpen) { phase = 'reopening'; since = 0; brakeFrom = vz; note('redeploy', h); }
      else if (phase === 'reopening' && since >= M.reOpenSecs) { phase = 'final'; since = 0; }

      let max = M.run;
      if (phase === 'dive') { vz = Math.min(fall, vz + M.accel * DT); max = run; }
      else if (phase === 'opening') vz = brakeFrom + (M.glideFall - brakeFrom) * Math.min(1, since / M.autoOpenSecs);
      else if (phase === 'reopening') vz = brakeFrom + (M.glideFall - brakeFrom) * Math.min(1, since / M.reOpenSecs);
      else if (phase === 'cut') vz = Math.min(M.cutFall, vz + M.accel * DT);
      else vz = M.glideFall;
      vh = Math.min(max, vh + M.accel * DT);
      s = Math.min(D, s + vh * DT);
      z -= vz * DT; t += DT; since += DT;
      if (path) path.push({ t, s, z, phase, ground: surface(from.x + ux * s, from.y + uy * s) });
    }
    return null;
  }

  const FALLS = [6000, 5900, 5790, 5660, 5530, 5360, 5190, 4980, 4775, 4590, 4400, 4150, 3900, 3650, 3400, 3000, 2600, 2100];
  // glide times tried: half-second steps, then every tenth of a second just below the first one that works
  const COARSE = (() => { const g = []; for (let i = 0; i <= 48; i++) g.push(i / 2); return g; })();

  const EARLY = [18000, 26000, 34000, 42000, 50000, 58000, 66000, 74000];

  // Fastest way from a given jump point to the target. Among equally fast flights it keeps the one closest to a full-speed
  // steep dive with the shortest glide, which is the easiest to repeat.
  function bestFrom(surface, from, to) {
    const D = Math.hypot(to.x - from.x, to.y - from.y);
    const topFall = surface(to.x, to.y);
    if (D > (M.busZ - topFall) * M.run / M.glideFall + M.run * 5) return null;   // further than gliding the whole way
    let best = null;
    for (const fall of FALLS) {
      for (let k = 0; k < COARSE.length; k++) {
        let g = COARSE[k], r = fly(surface, from, to, fall, g, false);
        if (!r) continue;
        for (let f = Math.max(0, g - 0.9); f < g - 0.01; f += 0.1) { const q = fly(surface, from, to, fall, f, false); if (q) { g = f; r = q; break; } }
        const score = r.time + Math.abs(fall - M.full) * 2e-5 + g * 2e-3;
        if (!best || score < best.score) best = { score, fall, glide: g, time: r.time };
        break;   // a longer glide with the same dive only lands later
      }
    }
    // too far for that: open the glider early, as low as still reaches
    for (let h = 0; !best && h < EARLY.length; h++) {
      const openAt = EARLY[h];
      for (let g = 0; g <= openAt / M.glideFall + 1; g += 1) {
        let r = fly(surface, from, to, M.dive[1][0], g, false, openAt), at = g;
        if (!r) continue;
        for (let f = Math.max(0, g - 0.9); f < g - 0.01; f += 0.1) { const q = fly(surface, from, to, M.dive[1][0], f, false, openAt); if (q) { at = f; r = q; break; } }
        best = { fall: M.dive[1][0], glide: at, openAt, time: r.time };
        break;
      }
    }
    if (!best) return null;
    const r = fly(surface, from, to, best.fall, best.glide, true, best.openAt);
    return Object.assign(r, { fall: best.fall, glide: best.glide, openAt: best.openAt || null, from, to, angle: Math.round(Math.atan2(best.fall, runFor(best.fall)) * 180 / Math.PI) });
  }

  // Target only: for each side you can come from, the flight that holds a full-speed steep dive, cuts as soon as the
  // glider opens, and starts as far out as it can while still reaching the target.
  function approaches(surface, to, count) {
    const out = [];
    for (let k = 0; k < count; k++) {
      const a = k * 2 * Math.PI / count;
      const at = (D) => fly(surface, { x: to.x + Math.cos(a) * D, y: to.y + Math.sin(a) * D }, to, M.full, 0, false);
      let found = 0;
      for (let D = 60000; D >= 0; D -= 1000) if (at(D)) { found = D; for (let E = D + 900; E > D; E -= 100) if (at(E)) { found = E; break; } break; }
      const from = { x: to.x + Math.cos(a) * found, y: to.y + Math.sin(a) * found };
      const r = fly(surface, from, to, M.full, 0, true);
      if (r) out.push(Object.assign(r, { from, to, bearing: a, fall: M.full, glide: 0, angle: Math.round(Math.atan2(M.full, M.run) * 180 / Math.PI) }));
    }
    return out;
  }

  // With the bus: the jump point on the bus line (from a to b) that puts you on the ground soonest, counted from the
  // moment the bus is at a.
  function withBus(surface, a, b, to) {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (!L) return null;
    const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
    let best = null;
    const tried = new Set();
    const test = (d) => {
      d = Math.max(0, Math.min(L, d));
      const key = Math.round(d);
      if (tried.has(key)) return;
      tried.add(key);
      const from = { x: a.x + ux * d, y: a.y + uy * d };
      // skip jump points that cannot beat the best one even flying flat out
      if (best && d / M.busSpeed + Math.hypot(to.x - from.x, to.y - from.y) / M.run >= best.total) return;
      const r = bestFrom(surface, from, to);
      if (!r) return;
      const total = d / M.busSpeed + r.time;
      if (!best || total < best.total) best = Object.assign(r, { total, busDist: d, busTime: d / M.busSpeed });
    };
    const along = (to.x - a.x) * ux + (to.y - a.y) * uy;   // closest point first: it rules out most others
    test(along); test(along - 15000); test(along - 30000);
    for (let d = 0; d <= L; d += 3000) test(d);
    test(L);
    if (!best) return null;
    for (const step of [1000, 300, 100]) { const c = best.busDist; for (let k = -3; k <= 3; k++) test(c + k * step); }
    return best;
  }

  const api = { M, runFor, makeSurface, fly, bestFrom, approaches, withBus };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Droplab = api;
})(typeof window !== 'undefined' ? window : globalThis);
