#!/usr/bin/env node
/* Merge sim.js outputs and print a readable summary. Usage: node tools/sim-summary.js a.json b.json ... */
'use strict';
const fs = require('fs');
const parts = process.argv.slice(2).map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const add = (a, b) => { for (const k in b) { if (typeof b[k] === 'number') a[k] = (a[k] || 0) + b[k]; else if (Array.isArray(b[k])) a[k] = (a[k] || []).concat(b[k]); else if (b[k] && typeof b[k] === 'object') add(a[k] || (a[k] = {}), b[k]); } return a; };
const s = parts.reduce((a, p) => add(a, p), {});
const pct = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '-';
const pad = (x, n) => String(x).padStart(n);
console.log(`Games ${s.games}  (auto-wins at 2: ${s.autoWins}, ${pct(s.autoWins, s.games)})  avg plays/hand ${(s.plays / (s.games - s.autoWins)).toFixed(1)}  cpu ${(s.totalMs / 1000 / 60).toFixed(1)} min`);
console.log('\nBot      games   pts/game  win%   bids  bidWin%  avgK  partnerWin%  tenantWin%  wentOut  bombs/game');
const rows = Object.entries(s.bots).map(([n, b]) => ({ n, ...b, ppg: b.pts / b.games })).sort((x, y) => y.ppg - x.ppg);
for (const b of rows) console.log(`${b.n.padEnd(7)}${pad(b.games, 7)}${pad(b.ppg.toFixed(3), 10)}${pad(pct(b.wins, b.games), 7)}${pad(pct(b.bids, b.games), 7)}${pad(pct(b.bidWins, b.bids), 9)}${pad(b.bids ? (b.kSum / b.bids).toFixed(2) : '-', 6)}${pad(pct(b.partnerWins, b.partner), 13)}${pad(pct(b.tenantWins, b.tenant), 12)}${pad(pct(b.wentOut, b.games), 9)}${pad((b.bombs / b.games).toFixed(2), 12)}`);
console.log('\nBid  hands   share  landlords win');
for (const [bid, v] of Object.entries(s.byBid).sort((a, b) => a[0] - b[0])) console.log(`${pad(bid, 3)}${pad(v.n, 8)}${pad(pct(v.n, s.games), 8)}${pad(pct(v.lWins, v.n), 15)}`);
console.log('\nMiddle cards kept by bidder:', Object.entries(s.kDist).map(([k, v]) => `${k}:${pct(v, s.games - s.autoWins)}`).join('  '));
const leads = Object.values(s.comboFirst).reduce((a, x) => a + x, 0);
console.log('Leads by type:', Object.entries(s.comboFirst).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(v, leads)}`).join(', '));
console.log('\nAnomalies:', JSON.stringify(s.anomalies));
for (const x of s.samples || []) console.log(`- ${x.kind}: ${x.note}\n  ${x.code}`);
