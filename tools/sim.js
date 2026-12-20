#!/usr/bin/env node
/* Headless bot-vs-bot simulator for Landlord (part 15).
 * Usage: node tools/sim.js <games> [seed] [lookDeals] [outFile]
 * All 6 seats are bots: 6 of the 8 defaults are drawn each game. Writes a JSON summary (+ anomaly game codes).
 * Loads js/engine.js, js/ai.js, js/game.js and the game-code encoder from js/history.js unchanged. */
'use strict';
const fs = require('fs'), path = require('path');
const JS = path.join(__dirname, '..', 'js');
const src = f => fs.readFileSync(path.join(JS, f), 'utf8');

const GAMES = +process.argv[2] || 1000, SEED = +(process.argv[3] || 1), LOOK_DEALS = +(process.argv[4] || 24);
const OUT = process.argv[5] || null;

// Seeded Math.random so a run can be repeated (the AI calls Math.random directly).
let st = SEED >>> 0;
const rand = () => { st = (st + 0x6D2B79F5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
Math.random = rand;

// Bot list and profile, as in bots.js (Store-free copy of the defaults).
const botsSrc = src('bots.js');
const DEFAULTS = eval(botsSrc.match(/const DEFAULTS = (\[\[[\s\S]*?\]\])/)[1]).map(([name, style, level]) => ({ name, style, level }));
const profile = b => ({ style: b.style, aggr: (b.level - 5) / 5 });

// Game-code encoder lifted out of history.js so codes match the app exactly.
const h = src('history.js');
const toCode = new Function(h.slice(h.indexOf("const PFX = 'LL1-'"), h.indexOf('function fromCode')) + 'return toCode1;')();

const { Engine, AI, Game } = new Function('module', src('engine.js') + '\n' + src('ai.js') + '\n' + src('game.js') + '\nreturn { Engine, AI, Game };')({});
// Look-ahead: fixed deal count instead of a time budget, so results don't depend on machine speed.
Object.assign(AI.LOOK, { minDeals: LOOK_DEALS, maxDeals: LOOK_DEALS, ms: 1e9, on: LOOK_DEALS > 0 });

const stats = {
  games: 0, autoWins: 0, plays: 0, totalMs: 0,
  bots: Object.fromEntries(DEFAULTS.map(b => [b.name, { games: 0, pts: 0, wins: 0, bids: 0, bidWins: 0, partner: 0, partnerWins: 0, tenant: 0, tenantWins: 0, wentOut: 0, bombs: 0, kSum: 0 }])),
  byBid: {}, kDist: {}, comboFirst: {},
  anomalies: { illegal: 0, leadPass: 0, cardCount: 0, scoreSum: 0, stall: 0, error: 0, bombMate: 0, bombMateNotOut: 0 },
  samples: [], mateBombs: [],
};
const sample = (kind, rec, note) => { if (stats.samples.filter(x => x.kind === kind).length < 5) stats.samples.push({ kind, note, code: toCode(rec) }); };

function playOne(gameNo) {
  const order = DEFAULTS.slice().sort(() => rand() - 0.5).slice(0, 6); // 6 of 8, random seats
  const dir = rand() < 0.5 ? 1 : -1, firstBidder = Math.floor(rand() * 6);
  const g = Game.create({ dir, firstBidder, rnd: rand });
  const prof = order.map(profile), names = order.map(b => b.name);
  const rec = { gameNo, when: 0, dir, firstBidder, names, hands: g.initialHands, kitty: g.kitty, bids: g.bids, bidder: null, partner: null, highBid: 0, k: 3, plays: [], winner: null, autoWin: false, scores: {} };
  const flags = [], mb = [];

  // Bidding
  let ph = 'bidding';
  while (ph === 'bidding') { const s = g.turn; ph = Game.placeBid(g, s, AI.bid(g.hands[s], g.highBid, rand, prof[s])); }
  if (ph === 'kitty') {
    const k = Math.max(1, Math.min(5, AI.kittyCount(g.hands[g.bidder], prof[g.bidder]) | 0));
    rec.kitty = g.kitty.slice(); rec.k = k;
    Game.applyKitty(g, k);
    stats.kDist[k] = (stats.kDist[k] || 0) + 1;
    stats.bots[names[g.bidder]].kSum += k;
    // Play
    let n = 0;
    while (g.phase === 'play') {
      if (++n > 1500) { flags.push(['stall', `${n} actions`]); break; }
      const s = g.turn;
      const counts = {}; for (let x = 0; x < 6; x++) counts[x] = g.hands[x].length;
      const maxBid = {}; for (let x = 0; x < 6; x++) maxBid[x] = 0;
      for (const b of g.bids) if (b.amount) maxBid[b.seat] = Math.max(maxBid[b.seat], b.amount);
      const seen = [], history = [];
      for (const e of g.played) { const ps = e.combo ? e.combo.cards.map(c => c.p) : null; if (ps) seen.push(...ps); history.push({ seat: e.seat, ps }); }
      const ctx = { hand: g.hands[s], target: g.target, lastSeat: g.lastSeat, me: s, bidder: g.bidder, teamOf: x => Game.team(g, x), counts, order: Game.orderAfter(g, s), maxBid, seen, history, profile: prof[s], names };
      let r;
      try { r = AI.choosePlay(ctx); } catch (e) { flags.push(['error', String(e && e.stack || e).split('\n').slice(0, 2).join(' | ')]); r = { play: null }; }
      const cards = r && r.play ? r.play.cards : null;
      const tgt = g.target, last = g.lastSeat;
      let res = Game.play(g, s, cards);
      if (!res.ok) {
        flags.push([cards ? 'illegal' : 'leadPass', `${names[s]}: ${res.err}${cards ? ' · ' + cards.map(c => c.p).join(',') : ''}`]);
        res = Game.play(g, s, null);
        if (!res.ok) { // had to lead: play the lowest single
          const lo = g.hands[s][0]; res = Game.play(g, s, [lo]);
        }
      }
      const c = res.combo;
      rec.plays.push({ seat: s, ids: c ? c.cards.map(x => x.id) : null });
      if (c && (c.type === 'bomb' || c.type === 'jokerbomb')) {
        stats.bots[names[s]].bombs++;
        if (tgt && last != null && Game.team(g, last) === Game.team(g, s)) {
          const out = res.event === 'over';
          flags.push([out ? 'bombMate' : 'bombMateNotOut', `${names[s]} bombed teammate ${names[last]}'s ${Engine.describe(tgt)}${out ? ' (went out)' : ''}`]);
          // Every teammate bomb, settled at the end of the game (did the bomber / their team win?).
          mb.push({ g: gameNo, seat: s, bot: names[s], team: Game.team(g, s), mate: names[last], tgt: Engine.describe(tgt), bomb: Engine.describe(c),
            left: g.hands[s].length, mateLeft: g.hands[last].length, out, why: String(r && r.why || '').slice(0, 90), look: /^Looking ahead/.test(r && r.why || '') });
        }
      }
      // A play on a teammate's trick that spends 4+ of a rank (e.g. four + one) also breaks a bomb (bug report g65).
      if (c && !(c.type === 'bomb' || c.type === 'jokerbomb') && tgt && last != null && Game.team(g, last) === Game.team(g, s)) {
        const cnt = {}; for (const x of c.cards) cnt[x.p] = (cnt[x.p] || 0) + 1;
        if (Object.values(cnt).some(v => v >= 4)) mb.push({ g: gameNo, seat: s, bot: names[s], team: Game.team(g, s), mate: names[last], tgt: Engine.describe(tgt),
          bomb: Engine.describe(c) + ' (breaks a bomb)', left: g.hands[s].length, mateLeft: g.hands[last].length, out: res.event === 'over', why: String(r && r.why || '').slice(0, 90), look: /^Looking ahead/.test(r && r.why || '') });
      }
      if (c && !tgt) stats.comboFirst[c.type] = (stats.comboFirst[c.type] || 0) + 1;
    }
    stats.plays += rec.plays.length;
    for (const m of mb) { m.bomberOut = g.winner === m.seat; m.teamWon = g.winner != null && Game.team(g, g.winner) === m.team; stats.mateBombs.push(m); }
  } else stats.autoWins++;

  Object.assign(rec, { bids: g.bids, bidder: g.bidder, partner: g.partner, highBid: g.highBid, winner: g.winner, autoWin: !!g.autoWin, scores: g.scores || {} });

  // Checks
  const left = g.hands.reduce((a, x) => a + x.length, 0), played = g.played.reduce((a, e) => a + (e.combo ? e.combo.cards.length : 0), 0);
  const allIds = new Set([...g.hands.flat(), ...g.played.flatMap(e => e.combo ? e.combo.cards : [])].map(c => c.id));
  if (!g.autoWin && (left + played !== 108 || allIds.size !== 108)) flags.push(['cardCount', `${left}+${played}, ${allIds.size} unique`]);
  if (g.scores) { const sum = Object.values(g.scores).reduce((a, x) => a + x, 0); if (sum !== 0) flags.push(['scoreSum', `sum ${sum}`]); }
  for (const [kind, note] of flags) { stats.anomalies[kind]++; sample(kind, rec, note); }

  if (!g.scores || g.winner == null) return;
  // Tallies
  stats.games++;
  const lWin = Game.team(g, g.winner) === 'L';
  const bb = stats.byBid[g.highBid] || (stats.byBid[g.highBid] = { n: 0, lWins: 0 });
  bb.n++; if (lWin) bb.lWins++;
  for (let s = 0; s < 6; s++) {
    const b = stats.bots[names[s]], t = Game.team(g, s), won = (t === 'L') === lWin;
    b.games++; b.pts += g.scores[s]; if (won) b.wins++;
    if (s === g.bidder) { b.bids++; if (won) b.bidWins++; }
    else if (s === g.partner) { b.partner++; if (won) b.partnerWins++; }
    else { b.tenant++; if (won) b.tenantWins++; }
  }
  if (!g.autoWin) stats.bots[names[g.winner]].wentOut++;
}

const t0 = Date.now();
for (let i = 1; i <= GAMES; i++) playOne(i);
stats.totalMs = Date.now() - t0;
const json = JSON.stringify(stats);
if (OUT) fs.writeFileSync(OUT, json); else console.log(json);
