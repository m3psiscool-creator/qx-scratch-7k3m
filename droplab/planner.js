// Droplab's flight model and solver. Pure functions: the page and the tests use the same code.
// Units: world units (1 = 1 cm) and seconds. Every number below was measured on real drops in tournament replays
// of this season (Release 43.10 / 43.11); the cut and second deploy were measured on 107 drops in 44.00 replays.
(function (root) {
  const M = {
    busZ: 80000,          // height you leave the bus at
    busSpeed: 7480,       // bus, per second (44.00: regression of exit positions against exit times in 13 matches, 7300-7510; it was 5340 on 43.11)
    run: 1800,            // fastest horizontal speed, same skydiving and gliding
    // skydive: [fall speed, horizontal speed] pairs that real players hold (straight down is the last one)
    dive: [[2100, 1800], [3400, 1800], [4400, 1800], [4775, 1625], [5190, 1350], [5530, 1000], [5790, 500], [6000, 0]],
    accel: 2800,          // how fast fall speed builds up
    autoOpen: 10500,      // height above the surface where the glider starts to pull out by itself
    autoOpenSecs: 0.9,    // ...and how long until it is fully open
    glideFall: 500,
    maxDeploy: 20000,     // the deploy point may never be further than this from the target: further out you are shot down
    cutAfter: 1.5,        // fastest you can cut the glider again after it has opened (replays: never faster than about 1.5 s)
    cutFall: 4000,        // fall speed after cutting: it builds up at `accel` and stops here
    redeploy: 1500,       // the game forces the glider out a second time this far above the ground...
    redeploySecs: 0.6,    // ...and it takes this long to slow you down to the glide fall speed
    slack: 0.3,           // seconds: a later jump point that is at most this much slower than the fastest one is preferred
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

  // seconds from cutting the glider at `h` above the ground to touching down: fall faster and faster up to cutFall, then the
  // second forced deploy brakes the last stretch
  function cutTime(h) {
    const d = Math.max(0, h - M.redeploy), ta = (M.cutFall - M.glideFall) / M.accel, da = (M.cutFall + M.glideFall) / 2 * ta;
    const t = d <= da ? (-M.glideFall + Math.sqrt(M.glideFall * M.glideFall + 2 * M.accel * d)) / M.accel : ta + (d - da) / M.cutFall;
    return t + M.redeploySecs;
  }

  // One flight in a straight line from `from` (at bus height) to `to`. You dive at `fall`; when you are autoOpen above the
  // surface the game forces the glider out (the deploy point, mark.deploy). You glide, then cut the glider as soon as that
  // still lands you on the target (never sooner than cutAfter), fall fast, and the game forces the glider out again just
  // above the ground. openAt above autoOpen means opening it by hand higher up (mark.early), for targets too far to dive to.
  // Returns null if it comes down short of the target.
  function fly(surface, from, to, fall, openAt, wantPath) {
    const dx = to.x - from.x, dy = to.y - from.y, D = Math.hypot(dx, dy), ux = D ? dx / D : 0, uy = D ? dy / D : 0;
    const run = runFor(fall), open = Math.max(M.autoOpen, openAt || 0);
    let s = 0, z = M.busZ, vz = 100, vh = 0, t = 0, phase = 'dive', since = 0, brakeFrom = 0;
    const path = wantPath ? [] : null, mark = {};
    const here = () => ({ x: from.x + ux * s, y: from.y + uy * s });
    const note = (name, h) => { if (!mark[name]) { const p = here(); mark[name] = { t, s, x: p.x, y: p.y, z, above: h, left: D - s }; } };
    while (t < 200) {
      const p = here(), h = z - surface(p.x, p.y);
      if (h <= 0) {
        if (D - s > REACH) return null;
        note('land', 0);
        if (mark.deploy && mark.deploy.left > M.maxDeploy) return null;
        if (path) path.push({ t, s, z, phase, ground: z - h });
        return { time: t, D, mark, path };
      }
      // the deploy point: where the game forces the glider out (autoOpen above the surface), whether or not the player
      // already opened it higher up
      if (h <= M.autoOpen) note('deploy', h);
      if (phase === 'dive' && h <= open) { phase = 'opening'; since = 0; brakeFrom = vz; if (open > M.autoOpen) note('early', h); }
      else if (phase === 'opening' && since >= M.autoOpenSecs) { phase = 'glide'; since = 0; }
      else if (phase === 'glide' && h <= M.autoOpen && since >= M.cutAfter && D - s <= M.run * cutTime(h)) { phase = 'cut'; since = 0; note('cut', h); }
      if (phase === 'cut' && h <= M.redeploy) { phase = 'second'; since = 0; brakeFrom = vz; note('redeploy', h); }

      let max = M.run;
      if (phase === 'dive') { vz = Math.min(fall, vz + M.accel * DT); max = run; }
      else if (phase === 'opening') vz = brakeFrom + (M.glideFall - brakeFrom) * Math.min(1, since / M.autoOpenSecs);
      else if (phase === 'cut') vz = Math.min(M.cutFall, Math.max(vz, M.glideFall) + M.accel * DT);
      else if (phase === 'second') vz = brakeFrom + (M.glideFall - brakeFrom) * Math.min(1, since / M.redeploySecs);
      else vz = M.glideFall;
      vh = Math.min(max, vh + M.accel * DT);
      s = Math.min(D, s + vh * DT);
      z -= vz * DT; t += DT; since += DT;
      if (path) path.push({ t, s, z, phase, ground: surface(from.x + ux * s, from.y + uy * s) });
    }
    return null;
  }

  const FALLS = [6000, 5900, 5790, 5660, 5530, 5360, 5190, 4980, 4775, 4590, 4400, 4150, 3900, 3650, 3400, 3000, 2600, 2100];
  const SCAN_FALLS = [4400, 3400, 2100];   // dives tried while looking for how high a far target needs the glider opened

  // The dive that lands soonest at one deploy height. Among equally fast ones it keeps the one closest to a full-speed
  // steep dive, which is the easiest to repeat.
  function bestDive(surface, from, to, openAt, falls) {
    let best = null;
    for (const fall of falls) {
      const r = fly(surface, from, to, fall, openAt, false);
      if (!r) continue;
      const score = r.time + Math.abs(fall - M.full) * 2e-5;
      if (!best || score < best.score) best = { score, fall, time: r.time };
    }
    return best;
  }

  // Fastest way from a jump point to the target.
  // opts.manual false: you never touch the glider, it opens by itself when you get too low (autoOpen above the surface).
  // opts.manual true: you may open it higher up. opts.openAt (world units above the surface) fixes that height; leave it out
  // and the solver uses the lowest height that still reaches the target.
  function bestFrom(surface, from, to, opts) {
    opts = opts || {};
    const D = Math.hypot(to.x - from.x, to.y - from.y);
    if (D > (M.busZ - surface(to.x, to.y)) * M.run / M.glideFall + M.run * 5) return null;   // further than gliding the whole way
    let openAt = M.autoOpen, best;
    if (opts.manual && opts.openAt > M.autoOpen) { openAt = opts.openAt; best = bestDive(surface, from, to, openAt, FALLS); }
    else {
      best = bestDive(surface, from, to, openAt, FALLS);
      if (!best && opts.manual) {   // too far for that: open the glider higher up, as low as still reaches
        let lo = openAt, hi = 0;
        for (let h = openAt + 2000; h <= M.busZ && !hi; h += 2000) { if (bestDive(surface, from, to, h, SCAN_FALLS)) hi = h; else lo = h; }
        if (hi) {
          while (hi - lo > 250) { const mid = (lo + hi) / 2; if (bestDive(surface, from, to, mid, SCAN_FALLS)) hi = mid; else lo = mid; }
          openAt = hi; best = bestDive(surface, from, to, openAt, FALLS);
        }
      }
    }
    if (!best) return null;
    const r = fly(surface, from, to, best.fall, openAt, true);
    return Object.assign(r, { fall: best.fall, openAt, manual: openAt > M.autoOpen, from, to, angle: Math.round(Math.atan2(best.fall, runFor(best.fall)) * 180 / Math.PI) });
  }

  // With the bus: the jump point on the bus line (from a to b) that puts you on the ground soonest, counted from the
  // moment the bus is at a.
  function withBus(surface, a, b, to, opts) {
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
      const r = bestFrom(surface, from, to, opts);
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
    // the best jump point is flat (a few tenths of a second over tens of metres): take the latest one that is about as fast, which
    // is the steeper, shorter and more repeatable drop, instead of leaving the bus early for a shallow glide
    const fast = best.total + M.slack;
    for (let d = best.busDist + 200; d <= L; d += 200) {
      const from = { x: a.x + ux * d, y: a.y + uy * d }, r = bestFrom(surface, from, to, opts);
      if (!r || d / M.busSpeed + r.time > fast) break;
      best = Object.assign(r, { total: d / M.busSpeed + r.time, busDist: d, busTime: d / M.busSpeed });
    }
    return best;
  }

  const api = { M, runFor, makeSurface, fly, bestFrom, withBus };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Droplab = api;
})(typeof window !== 'undefined' ? window : globalThis);
