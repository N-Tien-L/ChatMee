// Scenario B: presence registry via real STOMP connect/disconnect.
//   node presbench.mjs --mode storm|churn --users 50 --duration 30 --hold 300 --gap 400 --label B
// An observer connection subscribes /topic/presence. Every transition is counted per user.
// Correctness oracle: each user reconnects within the 10 s grace window, so a user must produce exactly ONE
// online=true event (first connect) and exactly ONE online=false event (after the final disconnect + grace).
import { login, api, wsToken, Stomp, hex8, sleep, now, summarize, pool, csvAppend } from './lib.mjs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const mode = arg('mode', 'storm'), U = +arg('users', 50), duration = +arg('duration', 30);
const hold = +arg('hold', 300), gap = +arg('gap', 400), label = arg('label', 'B'), settle = +arg('settle', 32);
const outDir = arg('out', new URL('./results/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const salt = hex8(Math.floor(Math.random() * 0xffffffff));

const all = await pool(Array.from({ length: U + 1 }, (_, i) => i), 10, async (i) => {
  const u = await login(salt + hex8(i));
  u.id = u.userId; u.idx = i; return u;
});
const observer = all[0], users = all.slice(1);
if (!users.every((u) => u.id)) throw new Error('could not resolve user ids from /api/v1/auth/me');
const byId = new Map(users.map((u) => [u.id, u]));

// Presence events are filtered per viewer (PresenceSubscriptionInterceptor): the observer must share a room with every user.
const rm = await api(observer, 'POST', '/api/v1/rooms', { roomType: 'PUBLIC', roomName: `bench-presence-${salt}`, maxUsers: 1000 });
if (rm.status !== 201) throw new Error('room create ' + rm.status);
await pool(users, 10, async (u) => { const j = await api(u, 'POST', `/api/v1/rooms/${rm.body.data.id}/members/me`); if (j.status !== 204) throw new Error('join ' + j.status); });
const ob = new Stomp();
await ob.connect(await wsToken(observer), observer.jar.header());
const online = new Map(), offline = new Map(), onlineAt = new Map(); // userId -> count / first time
ob.subscribe('/topic/presence', (f, tr) => {
  let e; try { e = JSON.parse(f.body); } catch { return; }
  if (!byId.has(e.userId)) return;
  const m = e.online ? online : offline;
  m.set(e.userId, (m.get(e.userId) ?? 0) + 1);
  if (e.online) { (onlineAt.get(e.userId) ?? onlineAt.set(e.userId, []).get(e.userId)).push(tr); }
  else { (offAt.get(e.userId) ?? offAt.set(e.userId, []).get(e.userId)).push(tr); }
});
const offAt = new Map();
await sleep(1000);

const connLat = [], tokenLat = [], propLat = [];
let connectFail = 0, ops = 0;
const lastConnectedAt = new Map();
const finalDisconnectAt = new Map();

async function connectOnce(u) {
  const t = now();
  const token = await wsToken(u); tokenLat.push(now() - t);
  const s = new Stomp();
  try {
    const ms = await s.connect(token, u.jar.header());
    connLat.push(ms); ops++;
    if (!u.firstConnected) u.firstConnected = now();
    lastConnectedAt.set(u.id, now());
    return s;
  } catch (e) { connectFail++; return null; }
}

const t0 = now();
let phaseStart, phaseEnd;
if (mode === 'storm') {
  // Pre-fetch nothing: tokens are single-use and 60 s TTL, so fetch immediately before the simultaneous connect.
  const tokens = await Promise.all(users.map((u) => wsToken(u)));
  phaseStart = now();
  const socks = await Promise.all(users.map(async (u, i) => {
    const s = new Stomp();
    try { const ms = await s.connect(tokens[i], u.jar.header()); connLat.push(ms); ops++; u.firstConnected = now(); return s; }
    catch { connectFail++; return null; }
  }));
  const allConnectedMs = now() - phaseStart;
  await sleep(2000);
  const dStart = now();
  socks.forEach((s, i) => { if (s) { finalDisconnectAt.set(users[i].id, now()); s.disconnect(); ops++; } });
  phaseEnd = now();
  console.log(`storm: ${users.length} connects in ${allConnectedMs.toFixed(0)} ms (until last CONNECTED); disconnect issue ${(phaseEnd - dStart).toFixed(0)} ms`);
  globalThis.stormMs = allConnectedMs;
} else {
  phaseStart = now();
  const endAt = phaseStart + duration * 1000;
  await Promise.all(users.map(async (u, i) => {
    await sleep(Math.random() * 300);
    let s = null;
    while (now() < endAt) {
      s = await connectOnce(u);
      if (!s) { await sleep(gap); continue; }
      await sleep(hold);
      if (now() >= endAt) break;
      finalDisconnectAt.set(u.id, now()); s.disconnect(); ops++; s = null; await sleep(gap);
    }
    if (s) { finalDisconnectAt.set(u.id, now()); s.disconnect(); ops++; }
  }));
  phaseEnd = now();
}
const phaseSec = (phaseEnd - phaseStart) / 1000;
// Presence propagation: CONNECTED received -> observer sees online=true.
for (const u of users) { const a = onlineAt.get(u.id)?.[0], c = u.firstConnected; if (a && c) propLat.push(a - c); }
await sleep(settle * 1000); // grace (10 s) + sweep period (15 s) + margin

let okOnline = 0, okOffline = 0, dupOn = 0, dupOff = 0, missOn = 0, missOff = 0;
for (const u of users) {
  const on = online.get(u.id) ?? 0, off = offline.get(u.id) ?? 0;
  if (on === 1) okOnline++; else if (on > 1) dupOn += on - 1; else missOn++;
  if (off === 1) okOffline++; else if (off > 1) dupOff += off - 1; else missOff++;
}
const offDelay = [];
for (const u of users) { const a = offAt.get(u.id)?.[0], d = finalDisconnectAt.get(u.id); if (a && d) offDelay.push(a - d); }
const remaining = (await api(observer, 'GET', '/api/v1/online-users')).body;
ob.disconnect();
const c = summarize(connLat), p = summarize(propLat), tk = summarize(tokenLat), od = summarize(offDelay);
const row = {
  label, mode, users: U, durationS: mode === 'churn' ? duration : '', holdMs: mode === 'churn' ? hold : '', gapMs: mode === 'churn' ? gap : '',
  connectFail, ops, opsPerSec: mode === 'churn' ? ops / phaseSec : '', stormAllConnectedMs: globalThis.stormMs ?? '',
  connectedP50: c.p50, connectedP95: c.p95, connectedP99: c.p99, tokenP50: tk.p50, tokenP95: tk.p95,
  onlinePropP50: p.n ? p.p50 : '', onlinePropP95: p.n ? p.p95 : '', onlinePropP99: p.n ? p.p99 : '', onlinePropN: p.n,
  usersExactlyOneOnline: okOnline, usersExactlyOneOffline: okOffline, dupOnline: dupOn, dupOffline: dupOff, missingOnline: missOn, missingOffline: missOff,
  offlineDelayP50ms: od.n ? od.p50 : '', offlineDelayP95ms: od.n ? od.p95 : '', offlineDelayMax: od.n ? od.max : '',
  salt, startEpochMs: Date.now() - (now() - phaseStart), endEpochMs: Date.now() - (now() - phaseEnd),
};
const f = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(2)) : v);
await csvAppend(path.join(outDir, 'presence.csv'), Object.keys(row).join(','), Object.values(row).map(f).join(','));
console.log(JSON.stringify(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, f(v)]))));
console.log('onlineUsersAfterSettle(REST status/len)=', typeof remaining === 'object' ? JSON.stringify(remaining).slice(0, 120) : remaining);
process.exit(0);
