// Aggregates results/*.csv into results/summary-*.csv (per config: median and min-max over repetitions).
import fs from 'node:fs';
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const parse = (f) => { const [h, ...r] = fs.readFileSync(f, 'utf8').trim().split('\n'); const k = h.split(','); return r.map((l) => Object.fromEntries(l.split(',').map((v, i) => [k[i], v]))); };
const group = (rows, keyFn) => { const m = new Map(); rows.forEach((r) => { const k = keyFn(r); (m.get(k) ?? m.set(k, []).get(k)).push(r); }); return m; };
const fmt = (rows, f) => { const v = rows.map((r) => +r[f]); return `${med(v).toFixed(0)} (${Math.min(...v).toFixed(0)}-${Math.max(...v).toFixed(0)})`; };
let out = '';
const m = parse('results/messaging.csv').filter((r) => /^(A|D)/.test(r.label));
out += '| config | users | room | msg/s/user | sent msg/s | delivered/s | missing | dupes | errors | p50 ms | p95 ms | p99 ms | runs |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
for (const [k, rs] of group(m, (r) => r.label.replace(/-r\d$/, ''))) out += `| ${k} | ${rs[0].users} | ${rs[0].roomSize} | ${rs[0].ratePerUser} | ${med(rs.map((r) => +r.sendRate)).toFixed(1)} | ${med(rs.map((r) => +r.deliveredPerSec)).toFixed(0)} | ${rs.reduce((s, r) => s + +r.missingDeliveries, 0)} | ${rs.reduce((s, r) => s + +r.dupes, 0)} | ${rs.reduce((s, r) => s + +r.errorFrames, 0)} | ${fmt(rs, 'p50')} | ${fmt(rs, 'p95')} | ${fmt(rs, 'p99')} | ${rs.length} |\n`;
out += '\n';
const p = parse('results/presence.csv');
out += '| config | users | ops/s (churn) | storm: all CONNECTED ms | CONNECTED p50 / p95 / p99 ms | online-event propagation p50 / p95 / p99 ms | users with exactly 1 online + 1 offline | dup | missing | runs |\n|---|---|---|---|---|---|---|---|---|---|\n';
for (const [k, rs] of group(p, (r) => r.label.replace(/-r\d$/, ''))) out += `| ${k} | ${rs[0].users} | ${rs[0].opsPerSec ? fmt(rs, 'opsPerSec') : '-'} | ${rs[0].stormAllConnectedMs ? fmt(rs, 'stormAllConnectedMs') : '-'} | ${fmt(rs, 'connectedP50')} / ${fmt(rs, 'connectedP95')} / ${fmt(rs, 'connectedP99')} | ${fmt(rs, 'onlinePropP50')} / ${fmt(rs, 'onlinePropP95')} / ${fmt(rs, 'onlinePropP99')} | ${rs.reduce((s, r) => s + Math.min(+r.usersExactlyOneOnline, +r.usersExactlyOneOffline), 0)}/${rs.reduce((s, r) => s + +r.users, 0)} | ${rs.reduce((s, r) => s + +r.dupOnline + +r.dupOffline, 0)} | ${rs.reduce((s, r) => s + +r.missingOnline + +r.missingOffline, 0)} | ${rs.length} |\n`;
fs.writeFileSync('results/summary.md', out); console.log(out);
