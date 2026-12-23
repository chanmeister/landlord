#!/usr/bin/env node
/* Bot regression tests (v3.43). Fixed positions from bug reports and earlier strategy tweaks, each with the play the
 * bot must (or must not) make, so later ai.js changes can't silently undo an earlier fix.
 * Usage: node tools/bottest.js [filter] [repo]    (VERBOSE=1 prints every pick + why; SEEDS=n runs each case n times)
 * Cases live in tools/bottest-cases.js. Run before every bot-logic release; add a case for every bot fix.
 * Look-ahead is off (rules only), Math.random is seeded, so results are deterministic. */
'use strict';
const fs = require('fs'), path = require('path');
const R = process.argv[3] || path.join(__dirname, '..');
const src = f => fs.readFileSync(path.join(R, 'js', f), 'utf8');
const { Engine, AI, Game } = new Function('module', src('engine.js') + '\n' + src('ai.js') + '\n' + src('game.js') + '\nreturn {Engine,AI,Game};')({});
AI.LOOK.on = false;
const stub = 'const Store={get:(k,d)=>d,set(){}};const PlayMode={};const document={};const window={addEventListener(){}};const UI={};const $=()=>null;';
const History = new Function('Engine', 'Game', stub + src('history.js') + '\nreturn History;')(Engine, Game);
const DEF = eval(src('bots.js').match(/const DEFAULTS = (\[\[[\s\S]*?\]\])/)[1]);
const prof = n => { const b = DEF.find(d => d[0].toLowerCase() === String(n).replace(/[- ]bot$/i, '').toLowerCase()); return b ? { style: b[1], aggr: (b[2] - 5) / 5 } : { style: 'balanced', aggr: 0 }; };

// Rank text <-> p: 3..10, J Q K A 2, sj (small/black joker, 16), BJ (big/red joker, 17).
const RN = { J: 11, Q: 12, K: 13, A: 14, 2: 15, sj: 16, BJ: 17 };
const rk = t => RN[t] || +t;
const P = c => c.map(x => x.p === 16 ? 'sj' : x.p === 17 ? 'BJ' : ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' }[x.p] || x.p));
const norm = s => s.trim().split(/\s+/).map(rk).sort((a, b) => a - b).join(' ');
const show = c => c ? P(c.cards).join(' ') : 'pass';

const codeOf = c => { const f = path.join(__dirname, '..', c); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').match(/LL[123]-\S+/)[0] : c; };

// The position before play number `at` of a game code (same numbering as tools/rp.js).
function fromCode(code, at) {
  const rec = History.fromCode(codeOf(code));
  const g = Game.create({ dir: rec.dir, firstBidder: rec.firstBidder });
  g.hands = rec.hands.map(h => h.slice().sort((a, b) => a.p - b.p || a.id - b.id)); g.kitty = rec.kitty.slice();
  for (const b of rec.bids) Game.placeBid(g, b.seat, b.amount);
  if (g.phase === 'kitty') Game.applyKitty(g, rec.k);
  for (let i = 0; i < at; i++) {
    const pl = rec.plays[i];
    const res = Game.play(g, pl.seat, pl.ids ? pl.ids.map(id => g.hands[pl.seat].find(c => c.id === id)) : null);
    if (!res.ok) throw new Error('illegal play ' + i + ': ' + res.err);
  }
  const s = rec.plays[at].seat;
  return ctxOf(g, s, rec.names);
}
function ctxOf(g, s, names) {
  const counts = {}, maxBid = {};
  for (let x = 0; x < 6; x++) { counts[x] = g.hands[x].length; maxBid[x] = 0; }
  for (const b of g.bids) if (b.amount) maxBid[b.seat] = Math.max(maxBid[b.seat], b.amount);
  const seen = [], history = [];
  for (const e of g.played) { const ps = e.combo ? e.combo.cards.map(c => c.p) : null; if (ps) seen.push(...ps); history.push({ seat: e.seat, ps }); }
  return { hand: g.hands[s], target: g.target, lastSeat: g.lastSeat, me: s, bidder: g.bidder, teamOf: x => Game.team(g, x), counts, order: Game.orderAfter(g, s),
    maxBid, seen, history, profile: prof(names[s]), names };
}

// A hand-built position. o = { seats: [{name, team 'L'|'T', hand 'K K 3' | n cards}], me, bidder, bid, target: 'cards', lastSeat,
//   seen: 'ranks already played', history: [[seat, 'cards'|null], ...] }. Seats act in index order (0 -> 1 -> ... -> 5 -> 0).
let nextId = 5000;
const cards = t => t.trim().split(/\s+/).map(x => ({ id: nextId++, p: rk(x), suit: rk(x) >= 16 ? 'J' : 'S' }));
function built(o) {
  const names = o.seats.map(x => x.name);
  const hands = o.seats.map(x => typeof x.hand === 'number' ? Array.from({ length: x.hand }, () => ({ id: nextId++, p: 3, suit: 'S' })) : cards(x.hand));
  const counts = {}, maxBid = {};
  hands.forEach((h, i) => { counts[i] = h.length; maxBid[i] = 0; });
  maxBid[o.bidder] = o.bid || 3;
  const order = []; for (let k = 1; k < 6; k++) { const t = (o.me + k) % 6; if (counts[t] > 0) order.push(t); }
  const history = (o.history || []).map(([seat, c]) => ({ seat, ps: c ? c.trim().split(/\s+/).map(rk) : null }));
  const seen = (o.seen ? o.seen.trim().split(/\s+/).map(rk) : []).concat(...history.filter(h => h.ps).map(h => h.ps));
  const target = o.target ? Engine.classify(cards(o.target)) : null;
  return { hand: hands[o.me].sort((a, b) => a.p - b.p), target, lastSeat: o.target ? o.lastSeat : null, me: o.me, bidder: o.bidder,
    teamOf: x => o.seats[x].team, counts, order, maxBid, seen, history, profile: o.profile || prof(names[o.me]), names };
}

// Seeded Math.random (some branches gamble).
function seed(n) { let x = (n * 2654435761) >>> 0 || 1; Math.random = () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; }

function check(exp, r, ctx) {
  const c = r.play, txt = show(c), errs = [];
  if ('play' in exp && (exp.play === 'pass' ? c : !c || norm(txt) !== norm(exp.play))) errs.push(`expected ${exp.play}`);
  if (exp.notPass && !c) errs.push('expected a play, got pass');
  if (exp.not && [].concat(exp.not).some(n => n === 'pass' ? !c : c && norm(txt) === norm(n))) errs.push(`must not play ${exp.not}`);
  if (exp.type && (!c || c.type !== exp.type)) errs.push(`expected type ${exp.type}`);
  if (exp.n && (!c || c.cards.length !== exp.n)) errs.push(`expected ${exp.n} cards`);
  if (exp.maxRank && c && Math.max(...c.cards.map(x => x.p)) > rk(exp.maxRank)) errs.push(`no card above ${exp.maxRank}`);
  if (exp.noBomb && c && Engine.isBomb(c)) errs.push('must not bomb');
  if (exp.why && !exp.why.test(r.why || '')) errs.push(`why should match ${exp.why}`);
  if (exp.test && !exp.test(c, r, ctx)) errs.push('custom test failed');
  return errs;
}

const cases = require(path.join(__dirname, 'bottest-cases.js'))({ fromCode, built, Engine, AI, Game, History, prof, rk, cards });
const filter = process.argv[2] && process.argv[2] !== 'all' ? process.argv[2].toLowerCase() : null;
const SEEDS = +process.env.SEEDS || 3;
let pass = 0, fail = 0;
for (const t of cases) {
  if (filter && !t.name.toLowerCase().includes(filter)) continue;
  let errs = [], got = '', why = '';
  for (let k = 1; k <= SEEDS && !errs.length; k++) {
    try {
      seed(k);
      if (t.bid) { const b = t.bid(); got = String(b.got); if (!b.ok) errs.push(b.err); }
      else {
        const ctx = t.ctx();
        // lookAhead: true on a case runs it with look-ahead on, 120 deals (as in the live game).
        const la = !!t.lookAhead, minD = AI.LOOK.minDeals; AI.LOOK.on = la; if (la) AI.LOOK.minDeals = 120;
        const r = AI.choosePlay(ctx, { lookAhead: la, ms: la ? 1e9 : undefined }); AI.LOOK.on = false; AI.LOOK.minDeals = minD;
        got = show(r.play); why = r.why || '';
        errs = check(t.expect, r, ctx);
      }
    } catch (e) { errs.push('ERROR ' + e.message); }
  }
  if (errs.length) { fail++; console.log(`FAIL ${t.name}: got ${got} (${errs.join('; ')})\n     why: ${why.slice(0, 200)}\n     ${t.note || ''}`); }
  else { pass++; if (process.env.VERBOSE) console.log(`ok   ${t.name}: ${got} | ${why.slice(0, 140)}`); }
}
// A code saved with bots' reasons (v3.56) must always load: fails if WHY_PRIMER or the coder in history.js changes.
if (!goldenOk()) { fail++; console.log('FAIL golden code: the bots\' reasons no longer decode (never change WHY_PRIMER or Coder in history.js; add a new code version)'); } else pass++;
function goldenOk() {
  const g = JSON.parse(fs.readFileSync(path.join(__dirname, 'why-golden.json'), 'utf8'));
  try { return JSON.stringify(History.fromCode(g.code).why) === JSON.stringify(g.why); } catch (e) { return false; }
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
