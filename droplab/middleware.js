// Runs before every request to droplab.fncslab.com: nothing is served without a valid cookie.
// fncslab.com signs a one-minute ticket for listed Google accounts (fngameanalyzer/droplab.py) and posts it to
// /api/enter; both sides share DROPLAB_SECRET. Fails closed: without the secret nobody gets in.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { next } from '@vercel/functions';

export const config = { runtime: 'nodejs' };

const SITE = 'https://fncslab.com/#/droplab';
const COOKIE = 'droplab';
const HOURS = 12;

const sign = (body, secret) => createHmac('sha256', secret).update(body).digest('base64url');

// token -> payload, only if the signature, the kind (ticket or cookie) and the expiry all hold
export function check(token, kind, secret, now = Date.now()) {
  const [body, sig, extra] = String(token || '').split('.');
  if (!secret || !body || !sig || extra !== undefined) return null;
  const want = Buffer.from(sign(body, secret)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.k === kind && p.exp * 1000 > now ? p : null;
  } catch (e) { return null; }
}

export function make(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

const page = (status, text) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Droplab</title>
<body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0c0b14;color:#e9e7f5;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:20px">
<div><h1 style="margin:0 0 8px">Drop<span style="color:#a78bfa">lab</span></h1><p>${text}</p><p><a style="color:#a78bfa" href="${SITE}">Continue through FNCS Lab</a></p></div>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

const MAIN = 'https://fncslab.com/api/public/party/';
async function party(request, url, token) {
  const get = request.method === 'GET';
  if (!get && request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  try {
    const r = await fetch(MAIN + url.pathname.split('/').pop() + url.search, {
      method: request.method,
      headers: { 'content-type': 'application/json', 'x-droplab-cookie': token },
      body: get ? undefined : (await request.text()).slice(0, 20000),
      signal: AbortSignal.timeout(8000),
    });
    return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'The squad could not be reached. Try again.' }), { status: 502, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
}

export default async function middleware(request) {
  const secret = (process.env.DROPLAB_SECRET || '').trim();
  const url = new URL(request.url);
  if (!secret) return page(503, 'Droplab is closed: sign-in is not set up.');

  if (url.pathname === '/api/enter') {
    if (request.method !== 'POST') return Response.redirect(SITE, 302);
    let ticket = '';
    try { ticket = (await request.formData()).get('ticket'); } catch (e) { /* not a form: refused below */ }
    const t = check(ticket, 'ticket', secret);
    if (!t) return page(403, 'That sign-in pass was not accepted or has expired.');
    // never past the end of a trial or a paid month (t.end), and at most HOURS
    const now = Math.floor(Date.now() / 1000);
    const exp = Math.min(now + HOURS * 3600, Number(t.end) || Infinity);
    // a squad pass opens Droplab with that squad
    const squad = /^[A-Z0-9]{4,12}$/.test(String(t.party || '')) ? `/#party=${t.party}` : '/';
    return new Response(null, {
      status: 303,
      headers: {
        location: squad,
        'cache-control': 'no-store',
        'set-cookie': `${COOKIE}=${make({ k: 'cookie', sub: t.sub, exp }, secret)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.max(0, exp - now)}`,
      },
    });
  }

  const found = (request.headers.get('cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(COOKIE + '='));
  const token = found ? found.slice(COOKIE.length + 1) : '';
  if (token && check(token, 'cookie', secret)) {
    // squad calls go to the main site, which checks the same cookie and keeps the squads
    if (/^\/api\/party\/[a-z]{3,10}$/.test(url.pathname)) return party(request, url, token);
    return next();
  }
  // a visitor opening the page is sent to sign in; files are simply refused
  if (url.pathname === '/') return Response.redirect(SITE, 302);
  return page(401, 'Sign in to open Droplab.');
}
