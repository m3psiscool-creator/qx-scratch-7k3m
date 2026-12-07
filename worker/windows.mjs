// Prints the tournament windows the scheduled worker should work on next, one id per line.
// Replays are only kept for about 4 weeks, so: finished NAE and EU windows (NAC up to season 43) from the last 27 days, those with the fewest landings first (newest first among equals).
//   env: ADMIN_KEY (required: the site only answers signed-in visitors and the owner key), SITE
//   node windows.mjs [count=4] [cap=3000]
const SITE = process.env.SITE || 'https://fn-game-analyzer.vercel.app';
const count = Number(process.argv[2] || 4), cap = Number(process.argv[3] || 1e9);
const j = async (p) => {
  const r = await fetch(SITE + p, { headers: { 'x-admin-key': process.env.ADMIN_KEY || '' } });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body || body.error) throw new Error(`${p}: ${(body && body.error) || r.status}`);
  return body;
};
const [wins, have] = await Promise.all([j('/api/windows'), j('/api/drops/events')]);
const now = Date.now() / 1000;
// a window the worker already read to the end is skipped (windows with downloads that kept failing come back after 3 days)
const finished = (w) => { const c = (have[w.window_id] || {}).complete; return !!c && (!c.failed || now - c.at < 3 * 86400); };
// owner's choice: EU and North America (NAE from season 44, NAC before), never Arena tournaments (their downloads keep failing)
const tracked = (w) => /_(EU|NAE|NAC)$/i.test(w.window_id) && !/arena/i.test(w.window_id);
// Scheduled runs work only on days with a tournament (EU or North America East), counted in Central time. GitHub often starts
// hours late, so the small hours still count as the day before.
if (process.env.TOURNAMENT_DAYS_ONLY) {
  const day = (s) => new Date(s * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const today = day(now - 6 * 3600);
  if (!wins.some((w) => tracked(w) && (day(w.begin) === today || day(w.end) === today))) {
    console.error(`no tournament on ${today}: nothing to read today`);
    process.exit(0);
  }
}
const list = wins
  .filter((w) => tracked(w) && w.final && w.end > now - 27 * 86400 && w.end < now - 1800 && !finished(w) && ((have[w.window_id] || {}).landings || 0) < cap)
  .sort((a, b) => ((have[a.window_id] || {}).landings || 0) - ((have[b.window_id] || {}).landings || 0) || b.end - a.end)
  .slice(0, count);
for (const w of list) console.log(w.window_id);
