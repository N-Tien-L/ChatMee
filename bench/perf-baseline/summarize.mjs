// Aggregates <in>/messaging.csv and <in>/presence.csv into a markdown summary (per config: median and min-max over
// repetitions). Usage: node summarize.mjs --out results/summary-<label>.md [--in results] [--force]
// --out is required and an existing file is never overwritten without --force, so a committed baseline
// (results/summary.md for JDK 17, results/summary-jdk25.md) cannot be replaced by accident.
import fs from 'node:fs';
import path from 'node:path';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const inDir = arg('in', 'results'), outFile = arg('out');
if (!outFile) { console.error('usage: node summarize.mjs --out results/summary-<label>.md [--in results] [--force]'); process.exit(2); }
if (fs.existsSync(outFile) && !process.argv.includes('--force')) { console.error(`${outFile} exists; pass --force to overwrite`); process.exit(2); }
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const parse = (f) => { const [h, ...r] = fs.readFileSync(f, 'utf8').trim().split('\n'); const k = h.split(','); return r.map((l) => Object.fromEntries(l.split(',').map((v, i) => [k[i], v]))); };
const group = (rows, keyFn) => { const m = new Map(); rows.forEach((r) => { const k = keyFn(r); (m.get(k) ?? m.set(k, []).get(k)).push(r); }); return m; };
const fmt = (rows, f) => { const v = rows.map((r) => +r[f]); return `${med(v).toFixed(0)} (${Math.min(...v).toFixed(0)}-${Math.max(...v).toFixed(0)})`; };
let out = '';
const m = parse(path.join(inDir, 'messaging.csv')).filter((r) => /^(A|D)/.test(r.label));
out += '| config | users | room | msg/s/user | sent msg/s | delivered/s | missing | dupes | errors | p50 ms | p95 ms | p99 ms | runs |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
for (const [k, rs] of group(m, (r) => r.label.replace(/-r\d$/, ''))) out += `| ${k} | ${rs[0].users} | ${rs[0].roomSize} | ${rs[0].ratePerUser} | ${med(rs.map((r) => +r.sendRate)).toFixed(1)} | ${med(rs.map((r) => +r.deliveredPerSec)).toFixed(0)} | ${rs.reduce((s, r) => s + +r.missingDeliveries, 0)} | ${rs.reduce((s, r) => s + +r.dupes, 0)} | ${rs.reduce((s, r) => s + +r.errorFrames, 0)} | ${fmt(rs, 'p50')} | ${fmt(rs, 'p95')} | ${fmt(rs, 'p99')} | ${rs.length} |\n`;
out += '\n';
const p = parse(path.join(inDir, 'presence.csv'));
out += '| config | users | ops/s (churn) | storm: all CONNECTED ms | CONNECTED p50 / p95 / p99 ms | online-event propagation p50 / p95 / p99 ms | users with exactly 1 online + 1 offline | dup | missing | runs |\n|---|---|---|---|---|---|---|---|---|---|\n';
for (const [k, rs] of group(p, (r) => r.label.replace(/-r\d$/, ''))) out += `| ${k} | ${rs[0].users} | ${rs[0].opsPerSec ? fmt(rs, 'opsPerSec') : '-'} | ${rs[0].stormAllConnectedMs ? fmt(rs, 'stormAllConnectedMs') : '-'} | ${fmt(rs, 'connectedP50')} / ${fmt(rs, 'connectedP95')} / ${fmt(rs, 'connectedP99')} | ${fmt(rs, 'onlinePropP50')} / ${fmt(rs, 'onlinePropP95')} / ${fmt(rs, 'onlinePropP99')} | ${rs.reduce((s, r) => s + Math.min(+r.usersExactlyOneOnline, +r.usersExactlyOneOffline), 0)}/${rs.reduce((s, r) => s + +r.users, 0)} | ${rs.reduce((s, r) => s + +r.dupOnline + +r.dupOffline, 0)} | ${rs.reduce((s, r) => s + +r.missingOnline + +r.missingOffline, 0)} | ${rs.length} |\n`;
fs.writeFileSync(outFile, out); console.log(out);
