// Runs the replay parser with a time limit. Some replays make it spin forever; without a limit one such file froze every
// scheduled run until GitHub cancelled it. The parser prints one JSON line per file as it finishes, so after a hang or a
// crash the first file without a line is the bad one: it is skipped and the rest are parsed again.
import { execFile } from 'node:child_process';
import { basename } from 'node:path';

const BASE_MS = Number(process.env.PARSE_BASE_MS || 60000), PER_FILE_MS = Number(process.env.PARSE_FILE_MS || 15000);
const MAX_HANGS = 2;   // a window whose replays keep hanging is given up, so the run can move on to the next one
let hangs = 0;

// Not spawnSync: blocking the event loop for minutes left dead network connections behind, and the next upload failed.
const exec = (args, timeout) => new Promise((done) => execFile(process.env.DOTNET || 'dotnet', args, {
  encoding: 'utf8', maxBuffer: 1 << 29, timeout, killSignal: 'SIGKILL',
  env: { ...process.env, TRACKS: '1' },   // TRACKS=1: also print every player's path
}, (error, stdout, stderr) => done({ error, stdout, stderr })));

export async function parseReplays(files) {
  const results = [], bad = [];
  let left = [...files];
  while (left.length) {
    const run = await exec([process.env.LANDINGS_DLL, ...left], BASE_MS + PER_FILE_MS * left.length);
    const seen = new Set();
    for (const line of (run.stdout || '').split('\n')) {
      try { const r = JSON.parse(line.replace(/^﻿/, '')); if (r && r.file) { results.push(r); seen.add(r.file); } } catch (e) { /* empty or cut off */ }
    }
    if (!run.error) break;
    const rest = left.filter((f) => !seen.has(basename(f)));
    const hung = run.error.killed && run.error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
    if (!rest.length) break;
    bad.push({ file: rest[0], why: hung ? 'parser took too long' : `parser failed ${(run.stderr || String(run.error || '')).slice(0, 200)}` });
    console.warn(`skip ${basename(rest[0])}: ${bad[bad.length - 1].why}`);
    if (hung && ++hangs >= MAX_HANGS) throw new Error(`the parser hung on ${hangs} replays: giving up on this window`);
    left = rest.slice(1);
  }
  return { results, bad };
}
