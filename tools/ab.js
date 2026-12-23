#!/usr/bin/env node
/* Paired A/B test of a bot-logic change: the same deals and bids are played out with
 *   base = everyone on A, L = landlords on B (farmers A), T = farmers on B (landlords A).
 * Usage: node tools/ab.js <games> <seed> [<repo A>] [<repo B>] [json options for B's AI] [outFile]
 * e.g. node tools/ab.js 1000 7 . . '{"WINPLAN":{"lead":0.4}}'   (look-ahead off unless LOOK=24 is set; prints one summary) */
'use strict';
const fs = require('fs'), path = require('path');
const [,, G = 200, SEED = 1, RA = '.', RB = '.', OPT = '{}', OUT] = process.argv;
let st = 1;
const rand = () => { st = (st + 0x6D2B79F5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
Math.random = rand;
const load = repo => { const s = f => fs.readFileSync(path.join(repo, 'js', f), 'utf8');
  return new Function('module', s('engine.js') + '\n' + s('ai.js') + '\n' + s('game.js') + '\nreturn { Engine, AI, Game };')({}); };
const A = load(RA), B = load(RB), { Engine: E, Game } = A;
for (const [k, v] of Object.entries(JSON.parse(OPT))) Object.assign(B.AI[k], v);
const DEALS = +(process.env.LOOK || 0); // LOOK=24: look-ahead on with 24 deals (slower)
for (const X of [A, B]) Object.assign(X.AI.LOOK, { minDeals: DEALS, maxDeals: DEALS, ms: 1e9, on: DEALS > 0 });
const DEF = eval(fs.readFileSync(path.join(RA, 'js/bots.js'), 'utf8').match(/const DEFAULTS = (\[\[[\s\S]*?\]\])/)[1]).map(([name, style, level]) => ({ name, style, level }));
const prof = b => ({ style: b.style, aggr: (b.level - 5) / 5 });
let base = []; // the base game's decisions
const mk = () => ({ n: 0, diff: 0, lWin: 0, plays: 0, err: 0, mateBomb: 0, held: { L: [0, 0, 0], T: [0, 0, 0] }, byBid: {} });
const S = { base: mk(), L: mk(), T: mk() }, pairs = { L: [0, 0], T: [0, 0] };

function play(i, mode) {
  st = (+SEED * 1000003 + i) >>> 0;
  const order = DEF.slice().sort(() => rand() - 0.5).slice(0, 6), pr = order.map(prof), names = order.map(b => b.name);
  const g = Game.create({ dir: i % 2 ? 1 : -1, firstBidder: i % 6, rnd: rand });
  let ph = 'bidding'; while (ph === 'bidding') ph = Game.placeBid(g, g.turn, A.AI.bid(g.hands[g.turn], g.highBid, rand, pr[g.turn]));
  if (ph !== 'kitty') return null;
  Game.applyKitty(g, Math.max(1, Math.min(5, A.AI.kittyCount(g.hands[g.bidder], pr[g.bidder]) | 0)));
  const o = S[mode], maxBid = {}; for (let x = 0; x < 6; x++) maxBid[x] = 0;
  for (const b of g.bids) if (b.amount) maxBid[b.seat] = Math.max(maxBid[b.seat], b.amount);
  let n = 0, same = mode !== 'base'; if (!same) base = []; const seen = [], history = [];
  while (g.phase === 'play' && ++n < 1500) {
    const s = g.turn, counts = {}; for (let x = 0; x < 6; x++) counts[x] = g.hands[x].length;
    const ai = Game.team(g, s) === mode ? B.AI : A.AI;
    const ctx = { hand: g.hands[s], target: g.target, lastSeat: g.lastSeat, me: s, bidder: g.bidder, teamOf: x => Game.team(g, x), counts, order: Game.orderAfter(g, s), maxBid, seen: seen.slice(), history: history.slice(), profile: pr[s], names };
    // Until B first plays differently, A's seats replay the base game's decisions (and random stream): same result, faster.
    const rec = same && ai === A.AI && mode !== 'base' ? base[n - 1] : null;
    let r; if (rec) { r = rec.r; st = rec.st; } else try { r = ai.choosePlay(ctx, { lookAhead: DEALS > 0 }); } catch (e) { o.err++; if (o.err < 3) console.error(e.stack.split('\n').slice(0, 3).join(' | ')); r = {}; }
    const last = g.lastSeat, tgt = g.target, ids = r && r.play ? r.play.cards.map(x => x.id).join() : '';
    if (mode === 'base') base.push({ r, st, ids }); else if (same && ids !== base[n - 1].ids) { same = false; o.diff++; }
    let res = Game.play(g, s, r && r.play ? r.play.cards : null);
    if (!res.ok) { o.err++; res = Game.play(g, s, null); if (!res.ok) res = Game.play(g, s, [g.hands[s][0]]); }
    const c = res.combo; if (c) seen.push(...c.cards.map(x => x.p));
    history.push({ seat: s, ps: c ? c.cards.map(x => x.p) : null });
    if (c && E.isBomb(c) && tgt && Game.team(g, last) === Game.team(g, s) && res.event !== 'over') o.mateBomb++;
  }
  const lw = Game.team(g, g.winner) === 'L';
  o.n++; o.plays += n; if (lw) o.lWin++;
  const bb = o.byBid[g.highBid] || (o.byBid[g.highBid] = [0, 0]); bb[0]++; if (lw) bb[1]++;
  // Losers: control cards (2s, jokers, bombs) still unspent, and the low singles/pairs (<= 8) stuck beside them.
  for (let s = 0; s < 6; s++) if (g.hands[s].length && (Game.team(g, s) === 'L') !== lw) {
    const pl = A.AI.plan(g.hands[s]), ctl = pl.filter(c => E.isBomb(c) || c.key[0] >= 15).length, low = pl.filter(c => c.n <= 2 && c.key[0] <= 8 && !E.isBomb(c)).length;
    const h = o.held[Game.team(g, s)]; h[0]++; if (ctl) h[1]++; if (ctl && low) h[2]++;
  }
  return lw ? 1 : 0;
}
function shard(k, of) {
  for (let i = k; i < +G; i += of) {
  const b = play(i, 'base'); if (b == null) continue;
  for (const m of ['L', 'T']) { const w = play(i, m); if (w !== b) pairs[m][(m === 'L' ? w : 1 - w) ? 0 : 1]++; }
  }
}
// Split over the CPU cores, then add the shards up.
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const add = (a, b) => { for (const k in b) if (typeof b[k] === 'object') { a[k] = a[k] || (Array.isArray(b[k]) ? [] : {}); add(a[k], b[k]); } else a[k] = (a[k] || 0) + b[k]; };
if (!isMainThread) { shard(...workerData); parentPort.postMessage({ S, pairs }); }
else { const N = require('os').cpus().length; let left = N;
  for (let k = 0; k < N; k++) new Worker(__filename, { argv: process.argv.slice(2), workerData: [k, N] })
    .on('message', m => { add(S, m.S); add(pairs, m.pairs); if (!--left) report(); }).on('error', e => { throw e; }); }
function report() {
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ opt: OPT, seed: +SEED, S, pairs }));
const pc = x => (100 * x).toFixed(1) + '%';
for (const m of ['base', 'L', 'T']) { const o = S[m]; console.log(m.padEnd(5), 'n', o.n, 'landlords win', pc(o.lWin / o.n), 'plays', (o.plays / o.n).toFixed(1), 'changed', o.diff, 'err', o.err, 'mateBomb', o.mateBomb,
  'losers holding control', ['L', 'T'].map(t => t + ' ' + pc(o.held[t][1] / o.held[t][0]) + ' (+low ' + pc(o.held[t][2] / o.held[t][0]) + ')').join(' ')); }
for (const m of ['L', 'T']) { const [w, l] = pairs[m]; console.log(`B as ${m}: ${w} games gained, ${l} lost, net ${pc((w - l) / S.base.n)}, z ${((w - l) / Math.sqrt(w + l || 1)).toFixed(2)}`); }
}
