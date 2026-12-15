#!/usr/bin/env node
/* How often each 5-card hand can be made from a dealt hand (part 15).
 * Usage: node tools/rarity5.js [deals] [extra]   extra = cards added from the middle (0 = a plain 17-card hand).
 * "clean" = can be made without breaking a bomb (a rank held 4+ times). Flush / straight flush are counted
 * for comparison with poker even though the app ignores suits. */
'use strict';
const fs = require('fs'), path = require('path');
const { Engine: E } = new Function('module', fs.readFileSync(path.join(__dirname, '..', 'js', 'engine.js'), 'utf8') + '\nreturn { Engine };')({});
const DEALS = +process.argv[2] || 200000, EXTRA = +(process.argv[3] || 0);
let st = 12345; const rnd = () => { st = (st + 0x6D2B79F5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const deck = E.buildDeck();
const WIN = []; // straight windows as rank lists (A low or high; 2 sits between A and 3)
const POS = [14, 15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; // A,2,3..K,A
for (let i = 0; i + 5 <= POS.length; i++) WIN.push(POS.slice(i, i + 5));
const keys = ['straight', 'straightClean', 'flush', 'fullhouse', 'fullhouseClean', 'quad1', 'straightflush', 'fiveKind', 'anyBomb'];
const hit = Object.fromEntries(keys.map(k => [k, 0]));
const n = 17 + EXTRA;
for (let d = 0; d < DEALS; d++) {
  const h = E.shuffle(deck, rnd).slice(0, n);
  const cnt = new Array(18).fill(0), suit = {}, rs = {};
  for (const c of h) { cnt[c.p]++; if (c.p < 16) { suit[c.suit] = (suit[c.suit] || 0) + 1; (rs[c.suit] || (rs[c.suit] = new Set())).add(c.p); } }
  const has = p => cnt[p] > 0, clean = p => cnt[p] > 0 && cnt[p] < 4;
  const f = {};
  f.straight = WIN.some(w => w.every(has));
  f.straightClean = WIN.some(w => w.every(clean));
  f.flush = Object.values(suit).some(v => v >= 5);
  f.straightflush = Object.keys(rs).some(s => WIN.some(w => w.every(p => rs[s].has(p))));
  const R = []; for (let p = 3; p <= 15; p++) R.push(p);
  const trip = R.filter(p => cnt[p] >= 3), pair = R.filter(p => cnt[p] >= 2);
  f.fullhouse = trip.some(t => pair.some(q => q !== t));
  f.fullhouseClean = R.some(t => cnt[t] === 3 && R.some(q => q !== t && (cnt[q] === 2 || cnt[q] === 3)));
  const quad = R.filter(p => cnt[p] >= 4);
  f.quad1 = quad.length > 0 && h.length > 4; // any 4 + any other card
  f.fiveKind = R.some(p => cnt[p] >= 5);
  f.anyBomb = quad.length > 0 || (cnt[16] + cnt[17] >= 2);
  for (const k of keys) if (f[k]) hit[k]++;
}
const out = {}; for (const k of keys) out[k] = +(100 * hit[k] / DEALS).toFixed(2);
console.log(JSON.stringify({ deals: DEALS, cards: n, pct: out }));
