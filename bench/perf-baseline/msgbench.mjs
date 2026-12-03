// Scenario A: STOMP messaging. Usage:
//   node msgbench.mjs --users 50 --room-size 10 --rate 1 --warmup 5 --duration 30 --label A
// Every user logs in through the real OAuth flow, joins a PUBLIC room, subscribes to the room topic and sends
// TEXT frames to /app/chat.sendMessage at --rate msg/s. Delivery is verified at every receiver (tempId match).
import fs from 'node:fs';
import { login, api, wsToken, Stomp, hex8, sleep, now, summarize, pool, csvAppend } from './lib.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const N = +arg('users', 10), R = +arg('room-size', 10), rate = +arg('rate', 1);
const warmup = +arg('warmup', 5), duration = +arg('duration', 30), drain = +arg('drain', 8);
const label = arg('label', 'A'), outDir = arg('out', new URL('./results/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const salt = hex8(Math.floor(Math.random() * 0xffffffff));

const t0 = now();
const users = await pool(Array.from({ length: N }, (_, i) => i), 10, async (i) => {
  const u = await login(salt + hex8(i)); u.idx = i; return u;
});
const loginSec = (now() - t0) / 1000;

// Rooms of size R: user (k*R) creates, the rest join.
const roomOf = new Array(N);
for (let g = 0; g * R < N; g++) {
  const owner = users[g * R];
  const c = await api(owner, 'POST', '/api/v1/rooms', { roomType: 'PUBLIC', roomName: `bench-${label}-${salt}-${g}`, maxUsers: Math.max(R, 2) });
  if (c.status !== 201) throw new Error('room create ' + c.status + JSON.stringify(c.body).slice(0, 200));
  const id = c.body.data.id;
  roomOf[g * R] = id;
  await pool(users.slice(g * R + 1, g * R + R), 10, async (u) => {
    const j = await api(u, 'POST', `/api/v1/rooms/${id}/members/me`);
    if (j.status !== 204) throw new Error('join ' + j.status);
    roomOf[u.idx] = id;
  });
}
const roomMembers = new Map();
users.forEach((u) => { const r = roomOf[u.idx]; (roomMembers.get(r) ?? roomMembers.set(r, []).get(r)).push(u.idx); });

// Connections (token consumption is single-use, so fetch a fresh token per socket).
const connectMs = [];
let connectFail = 0;
const stomps = await pool(users, 10, async (u) => {
  const s = new Stomp(); s.u = u;
  try { connectMs.push(await s.connect(await wsToken(u), u.jar.header())); } catch (e) { connectFail++; s.dead = true; console.error('connect fail', u.idx, String(e).slice(0, 120)); }
  return s;
});

const sent = new Map();               // tempId -> { t, room, measured }
const received = new Map();           // tempId -> Set(receiver idx)
const lat = [];                       // delivery latency ms (measured window only)
const ownLat = [];                    // sender's own echo latency (ack-equivalent)
let dupes = 0, errorFrames = 0, unknownMsgs = 0;
const errorSamples = [];
for (const s of stomps) {
  if (s.dead) continue;
  s.subscribe(`/topic/rooms/${roomOf[s.u.idx]}`, (f, tr) => {
    const id = f.body.match(/"tempId":"([^"]+)"/)?.[1];
    const rec = id && sent.get(id);
    if (!rec) { unknownMsgs++; return; }
    let set = received.get(id); if (!set) received.set(id, set = new Set());
    if (set.has(s.u.idx)) { dupes++; return; }
    set.add(s.u.idx);
    if (rec.measured) { const d = tr - rec.t; lat.push(d); if (rec.sender === s.u.idx) ownLat.push(d); }
  });
  s.subscribe('/user/queue/errors', (f) => { errorFrames++; if (errorSamples.length < 3) errorSamples.push(f.body.slice(0, 200)); });
}
await sleep(1500); // let SUBSCRIBEs settle before the first SEND

// Harness health: event-loop lag.
let maxLag = 0, lagSum = 0, lagN = 0, last = now();
const lagTimer = setInterval(() => { const t = now(); const l = t - last - 50; last = t; maxLag = Math.max(maxLag, l); lagSum += l; lagN++; }, 50);

const live = stomps.filter((s) => !s.dead);
const interval = 1000 / rate;
const start = now() + 500;
const measureFrom = start + warmup * 1000, measureTo = measureFrom + duration * 1000;
let seq = 0, sendCount = 0, sendMeasured = 0;
const timers = live.map((s) => {
  const phase = Math.random() * interval; let k = 0;
  return new Promise((resolve) => {
    const tick = () => {
      const planned = start + phase + k * interval;
      if (planned > measureTo) return resolve();
      const t = now();
      const id = `b${salt}-${s.u.idx}-${seq++}`;
      const measured = t >= measureFrom;
      sent.set(id, { t, sender: s.u.idx, room: roomOf[s.u.idx], measured });
      sendCount++; if (measured) sendMeasured++;
      s.send('/app/chat.sendMessage', { roomId: roomOf[s.u.idx], content: 'x'.repeat(40), messageType: 'TEXT', tempId: id });
      k++;
      setTimeout(tick, Math.max(0, start + phase + k * interval - now()));
    };
    setTimeout(tick, Math.max(0, start + phase - now()));
  });
});
await Promise.all(timers);
await sleep(drain * 1000);
clearInterval(lagTimer);

// Verification: every measured message must reach every connected member of its room exactly once.
let expected = 0, got = 0, missingMsgs = 0;
const liveIdx = new Set(live.map((s) => s.u.idx));
for (const [id, rec] of sent) {
  if (!rec.measured) continue;
  const members = roomMembers.get(rec.room).filter((i) => liveIdx.has(i));
  expected += members.length;
  const g = received.get(id)?.size ?? 0; got += g;
  if (g < members.length) missingMsgs++;
}
live.forEach((s) => s.disconnect());
const d = summarize(lat), o = summarize(ownLat);
const row = {
  label, users: N, roomSize: R, ratePerUser: rate, warmupS: warmup, durationS: duration,
  connectFail, connectP50: summarize(connectMs).p50, loginSec,
  sentMeasured: sendMeasured, sendRate: sendMeasured / duration,
  expectedDeliveries: expected, delivered: got, missingDeliveries: expected - got, messagesWithMissing: missingMsgs,
  dupes, errorFrames, deliveredPerSec: got / duration,
  p50: d.p50, p95: d.p95, p99: d.p99, max: d.max, ownP50: o.p50, ownP95: o.p95, ownP99: o.p99,
  harnessMaxLagMs: maxLag, harnessMeanLagMs: lagSum / Math.max(1, lagN), salt,
  startEpochMs: Date.now() - (now() - measureFrom) - 0, endEpochMs: Date.now() - (now() - measureTo),
};
const f = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(2)) : v);
const header = Object.keys(row).join(',');
await csvAppend(outDir + 'messaging.csv', header, Object.values(row).map(f).join(','));
console.log(JSON.stringify(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, f(v)]))));
if (errorSamples.length) console.log('error samples', errorSamples);
process.exit(0);
