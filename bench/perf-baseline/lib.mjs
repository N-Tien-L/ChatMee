// Isolated benchmark helpers. Not part of the application. No app code is imported.
// Uses the `ws` package already installed under frontend/node_modules (no new dependency added to the repo).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../frontend/package.json'));
export const WebSocket = require('ws');

export const BASE = process.env.BENCH_BASE ?? 'http://127.0.0.1:8200';
export const ORIGIN = 'http://127.0.0.1:3200';
const OAUTH_CALLBACK_ORIGIN = 'http://127.0.0.1:3200';
const LOOPBACK = /^http:\/\/127\.0\.0\.1:\d+$/;
if (!LOOPBACK.test(BASE)) throw new Error('bench refuses non-loopback targets');

export const now = () => performance.now();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function pct(sorted, p) {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}
export function summarize(values) {
  const s = [...values].sort((a, b) => a - b);
  return { n: s.length, p50: pct(s, 50), p95: pct(s, 95), p99: pct(s, 99), max: s.length ? s[s.length - 1] : NaN };
}

class Jar {
  constructor() { this.c = new Map(); }
  absorb(res) {
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i).trim(); const v = kv.slice(i + 1).trim();
      if (/;\s*Max-Age=0/i.test(sc) || v === '') this.c.delete(k); else this.c.set(k, v);
    }
  }
  header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join('; '); }
  get(k) { return this.c.get(k); }
}

/** Real OAuth2 authorization-code flow against the repo's loopback OAuth fixture (LocalOAuthProvider). */
export async function login(fixtureHex16, account = 'alice') {
  const jar = new Jar();
  const t0 = now();
  const hop = async (url, rewrite) => {
    const res = await fetch(url, { redirect: 'manual', headers: { cookie: jar.header() } });
    jar.absorb(res);
    return res;
  };
  let res = await hop(`${BASE}/oauth2/authorization/github`);
  let loc = res.headers.get('location');
  if (res.status !== 302 || !loc) throw new Error(`authorize start failed: ${res.status}`);
  if (!LOOPBACK.test(new URL(loc).origin)) throw new Error('bench refuses a non-loopback OAuth provider');
  res = await hop(`${loc}&account=${account}&fixture=${fixtureHex16}`);
  loc = res.headers.get('location');
  if (res.status !== 302 || !loc?.startsWith(OAUTH_CALLBACK_ORIGIN)) throw new Error(`provider failed: ${res.status}`);
  res = await hop(BASE + loc.slice(OAUTH_CALLBACK_ORIGIN.length));
  if (res.status !== 302) throw new Error(`callback failed: ${res.status}`);
  const me = await api({ jar }, 'GET', '/api/v1/auth/me');
  if (me.status !== 200) throw new Error(`/me failed: ${me.status}`);
  const userId = me.body?.data?.user?.id;
  if (!userId) throw new Error('/me returned no data.user.id');
  return { jar, userId, loginMs: now() - t0 };
}

export async function api(user, method, p, body) {
  const headers = { cookie: user.jar.header(), 'content-type': 'application/json', accept: 'application/json' };
  const xsrf = user.jar.get('XSRF-TOKEN');
  if (xsrf) headers['x-xsrf-token'] = decodeURIComponent(xsrf);
  const res = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  user.jar.absorb(res);
  let parsed = null;
  try { parsed = await res.json(); } catch { /* empty body */ }
  return { status: res.status, body: parsed };
}

export async function wsToken(user) {
  let r = await api(user, 'POST', '/api/v1/auth/ws-token');
  if (r.status === 403) r = await api(user, 'POST', '/api/v1/auth/ws-token'); // first call may only set XSRF cookie
  if (r.status !== 200) throw new Error(`ws-token ${r.status} ${JSON.stringify(r.body)?.slice(0, 120)}`);
  return r.body.token;
}

/** Minimal STOMP 1.2 client over a raw WebSocket. */
export class Stomp {
  constructor() { this.ws = null; this.subs = new Map(); this.onError = () => {}; this.closed = false; this.errors = []; }
  connect(token, cookieHeader) {
    return new Promise((resolve, reject) => {
      const t0 = now();
      const ws = new WebSocket(BASE.replace('http', 'ws') + '/ws', { headers: { Origin: ORIGIN, Cookie: cookieHeader } });
      this.ws = ws; let done = false;
      const fail = (e) => { if (!done) { done = true; reject(e); } };
      ws.on('open', () => this.#send('CONNECT', { 'accept-version': '1.2', host: 'localhost', 'heart-beat': '0,0', 'X-WS-Token': token }));
      ws.on('message', (data) => {
        const frame = parse(data.toString());
        if (!frame) return;
        if (frame.cmd === 'CONNECTED' && !done) { done = true; resolve(now() - t0); }
        else if (frame.cmd === 'MESSAGE') this.subs.get(frame.headers.subscription)?.(frame, now());
        else if (frame.cmd === 'ERROR') { this.errors.push(frame.body.slice(0, 200) || frame.headers.message); fail(new Error('STOMP ERROR ' + (frame.headers.message ?? ''))); }
      });
      ws.on('error', fail);
      ws.on('close', (code) => { this.closed = true; this.closeCode = code; fail(new Error('closed before CONNECTED code=' + code)); });
    });
  }
  subscribe(dest, handler) { const id = `s${this.subs.size}`; this.subs.set(id, handler); this.#send('SUBSCRIBE', { id, destination: dest }); }
  send(dest, obj) { this.#send('SEND', { destination: dest, 'content-type': 'application/json' }, JSON.stringify(obj)); }
  disconnect() { try { this.#send('DISCONNECT', {}); } catch { /* ignore */ } try { this.ws.close(); } catch { /* ignore */ } }
  #send(cmd, headers, body = '') {
    const h = Object.entries(headers).map(([k, v]) => `${k}:${v}`).join('\n');
    this.ws.send(`${cmd}\n${h}\n\n${body}\0`);
  }
}
function parse(raw) {
  const s = raw.replace(/\0$/, '');
  if (s.trim() === '') return null;
  const i = s.indexOf('\n\n');
  const head = (i < 0 ? s : s.slice(0, i)).split('\n');
  const headers = {};
  for (const l of head.slice(1)) { const j = l.indexOf(':'); if (j > 0 && !(l.slice(0, j) in headers)) headers[l.slice(0, j)] = l.slice(j + 1); }
  return { cmd: head[0], headers, body: i < 0 ? '' : s.slice(i + 2) };
}

export async function pool(items, size, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}
export const hex8 = (n) => n.toString(16).padStart(8, '0');
export const csvAppend = async (file, header, row) => {
  const fs = await import('node:fs');
  if (!fs.existsSync(file)) fs.writeFileSync(file, header + '\n');
  fs.appendFileSync(file, row + '\n');
};
