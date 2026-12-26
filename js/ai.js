/* ===== AI: hand planning, bidding, kitty split, play choice (used by bots and the advisor) ===== */
const AI = (() => {
  const E = (typeof Engine !== 'undefined') ? Engine : require('./engine.js');

  // Greedy decomposition of a hand into combos. Returns list of combos.
  // Best split of a hand into plays: try the greedy split, a version that lets 4-of-a-kind be broken up,
  // and versions that take each possible straight first (2 levels deep). Keep whichever costs least.
  const planMemo = new Map();
  function plan(hand, noSplit) {
    const sj = !noSplit && splitJokers(hand);
    const key = hand.map(c => c.p).sort((a, b) => a - b).join(',') + (sj ? '|s' : '') + (view ? '|' + view.seat : ''); // the seat changes what a straight costs (straightCost)
    let hit = planMemo.get(key);
    if (!hit) {
      hit = bestPlan(E.sortCards(hand), 2, sj).map(c => c.cards.map(x => x.p));
      if (planMemo.size > 5000) planMemo.clear();
      planMemo.set(key, hit);
    }
    // Map the cached ranks back onto this hand's actual cards.
    const pool = E.sortCards(hand).slice();
    return hit.map(ps => E.classify(ps.map(p => pool.splice(pool.findIndex(c => c.p === p), 1)[0])));
  }
  /* ---- Bot Plan step 1: the situation. While a bot is choosing a play, `view` holds what it can know:
     unseen cards (not in its hand, not played) and what each opponent has passed on. Plays nobody can
     beat ("sure winners") then cost almost nothing, so a hand is valued by the plays that could lose. ---- */
  let view = null;
  function buildView(ctx) {
    const seenCm = {}; for (const p of ctx.seen || []) seenCm[p] = (seenCm[p] || 0) + 1;
    const mineCm = E.countMap(ctx.hand);
    const u = {}; for (const p of E.ALL_POWERS) u[p] = Math.max(0, E.COPIES(p) - (mineCm[p] || 0) - (seenCm[p] || 0));
    const myTeam = ctx.teamOf(ctx.me);
    const opps = Object.keys(ctx.counts).map(Number).filter(s => s !== ctx.me && ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0);
    // Passes: a player who passed on an opponent's play probably can't beat it (or anything higher of that shape).
    const passed = {}; let cur = null, curSeat = null, id = 0;
    for (const e of ctx.history || []) {
      if (e.ps) { cur = E.classify(e.ps.map(p => ({ p, id: 'h' + id++ }))); curSeat = e.seat; }
      else if (cur && !E.isBomb(cur) && ctx.teamOf(e.seat) !== ctx.teamOf(curSeat)) (passed[e.seat] = passed[e.seat] || []).push(cur);
    }
    // The unseen cards as a pretend hand (up to 4 of each), to ask "could anything out there beat this?"
    const fake = []; for (const p of E.ALL_POWERS) for (let i = 0; i < Math.min(u[p], 4); i++) fake.push({ p, id: 'u' + p + '_' + i, suit: '' });
    return { seat: seatRole(ctx), u, opps, counts: ctx.counts, passed, fake, memo: new Map(), gamble: gambleNow(ctx), aggr: profOf(ctx.profile).aggr };
  }
  // Could any unseen cards make a (non-bomb) play that beats c?
  function unseenCanBeat(c) {
    const k = c.type + c.n + ':' + c.key.join('.');
    if (!view.memo.has(k)) {
      // Work out every non-bomb play the unseen cards could make once per decision, grouped by size.
      if (!view.bySize) {
        view.bySize = {};
        for (const x of E.allPlays(view.fake, null, { allKickers: false })) if (!E.isBomb(x)) (view.bySize[x.n] = view.bySize[x.n] || []).push(x);
      }
      view.memo.set(k, (view.bySize[c.n] || []).some(x => E.beats(x, c)));
    }
    return view.memo.get(k);
  }
  // A sure winner (ignoring bombs): no unseen cards beat it, or every opponent still in can't follow it
  // (too few cards, or they already passed on the same shape at the same rank or higher).
  function isWinner(c, noBet) {
    if (!view || E.isBomb(c)) return false;
    if (!unseenCanBeat(c)) return true;
    // An aggressive player bets that a single high card (or pair) still out isn't in an opponent's hand.
    if (!noBet && view.gamble && (c.type === 'single' || c.type === 'pair')) {
      let n = 0; for (let p = c.key[0] + 1; p <= 17; p++) n += c.type === 'single' ? view.u[p] : (view.u[p] >= 2 && p < 16 ? 1 : 0);
      if (n <= 1) return true;
    }
    return view.opps.every(s => view.counts[s] < c.n ||
      (view.passed[s] || []).some(t => t.type === c.type && t.n === c.n && !E.beats(t, c))); // c is at least as high as what they passed on
  }
  // Part 30 (Vincent, to-do 5): two jokers needn't stay a joker bomb. As a bomb they are one sure trick that also beats
  // bombs; as two singles they are two tricks, so two leads to shed losers, but a bomb can still beat either one.
  // Split when (a) each joker single is a sure single winner, (b) the hand is short of leads: the bomb plan has fewer
  // controls (winners + bombs) than losers - 1, and (c) a bomb in an opponent's hand looks unlikely (aggressive bots
  // accept more risk). Only while playing (view known); bidding and kitty keep the bomb.
  function bombOutChance(only) {
    if (!view) return 1;
    if (only == null && view.bombOut != null) return view.bombOut;
    const N = Math.max(1, E.ALL_POWERS.reduce((t, p) => t + view.u[p], 0));
    const ks = only != null ? [only] : view.opps.map(s => view.counts[s]); // only = one k-card hand (part 39)
    // chance one k-card hand holds >= need of the u unseen copies (hypergeometric, u small)
    const ch = (n, r) => { if (r < 0 || r > n) return 0; let v = 1; for (let i = 0; i < r; i++) v = v * (n - i) / (i + 1); return v; };
    const atLeast = (u, need, k) => { let pr = 0; for (let j = need; j <= Math.min(u, k); j++) pr += ch(u, j) * ch(N - u, k - j) / ch(N, k); return pr; };
    let none = 1;
    for (const p of E.ALL_POWERS) {
      if (p >= 16 || view.u[p] < 4) continue;
      for (const k of ks) none *= 1 - atLeast(view.u[p], 4, k);
    }
    const uj = view.u[E.BJ] + view.u[E.RJ];
    if (uj >= 2) for (const k of ks) none *= 1 - atLeast(uj, 2, k);
    return only != null ? 1 - none : (view.bombOut = 1 - none);
  }
  function splitJokers(hand) {
    if (!view) return false;
    const js = hand.filter(c => c.p >= 16);
    if (js.length < 2 || js.length > 3 || hand.length <= js.length) return false;
    const sg = c => E.classify([c]);
    if (!js.every(c => isWinner(sg(c)))) return false;
    const bp = plan(hand, true);
    const ctl = bp.filter(c => E.isBomb(c) || isWinner(c)).length;
    const losers = bp.length - ctl;
    const a = view.aggr || 0;
    // Enough leads already: the extra lead still helps (bug report g33: Chucky's black joker bomb with both red
    // jokers gone), but split only when a bomb that beats a joker single is even less likely (half the bar).
    if (ctl >= losers - 1) return bombOutChance() <= 0.06 + 0.06 * a;
    return bombOutChance() <= 0.12 + 0.12 * a + (losers - ctl >= 3 ? 0.06 : 0);
  }
  // Shape memory by elimination (part 39). m = {size: evidence} for one player (+ led/followed, - passed).
  // A main size (1, 2, 3, 5 cards) they haven't shown at all gets +0.15 for each main size they've clearly passed
  // on (<= -bar): with singles, pairs and triples passed and no 5-card hand seen, that's what they may be waiting for.
  const MAIN_SIZES = [1, 2, 3, 5];
  function waitPrior(m, bar = 0.3) {
    const neg = MAIN_SIZES.filter(k => (m[k] || 0) <= -bar).length, out = {};
    if (!neg) return out;
    for (const k of MAIN_SIZES) if (!m[k]) out[k] = 0.15 * neg;
    return out;
  }

  // Power of the hands vs how many plays are left (Vincent, g70: Maz broke 88855 for a 2-3-4-5-6 straight she never led).
  // Only while playing (bids and middle cards are valued as before). Straights that a sure winner makes aren't charged.
  // low2: a straight that uses a 2 as its low card gives up a stopper for the weakest straight.
  // orphan: a straight that takes one card of a pair leaves a single to shed (farmers in front of a landlord only).
  // seat: how far a farmer's seat (`seatRole`) moves low2. fullHouse: playing a single from the last pair a triple needs.
  const POWER = { low2: 1, orphan: 0.6, seat: 0.8, fullHouse: 0.8 };
  // A farmer's job by seat, -1 (race) to 1 (defend): in front of the bidder defend, more so at a high bid; in front of the
  // partner defend too, a bit less; right after a landlord, they lead into me, so race: fewer plays matter more.
  function seatRole(ctx) {
    if (ctx.teamOf(ctx.me) !== 'T') return 0;
    const act = (ctx.order || []).filter(s => ctx.counts[s] > 0), next = act[0], prev = act[act.length - 1];
    const bid = (ctx.maxBid && ctx.bidder != null && ctx.maxBid[ctx.bidder]) || 3, big = Math.max(0, Math.min(1, (bid - 3) / 4));
    if (next != null && ctx.teamOf(next) === 'L') return next === ctx.bidder ? 0.6 + 0.4 * big : 0.4 + 0.2 * big;
    return prev != null && ctx.teamOf(prev) === 'L' ? -0.7 : 0;
  }
  // What a straight in the plan costs in power.
  function straightCost(c, pl) {
    const low2 = c.cards.some(x => x.p === 15) && c.cards.some(x => x.p === 3) ? POWER.low2 * (1 + POWER.seat * view.seat) : 0;
    if (view.seat <= 0) return low2;
    const orphans = c.cards.filter(x => { const o = pl.filter(d => d !== c && d.cards.some(y => y.p === x.p)); return o.length === 1 && o[0].n === 1; }).length;
    return low2 + POWER.orphan * view.seat * orphans;
  }
  // Would playing one card of rank p break the last pair that a triple needs for a full house?
  function losesFullHouse(hand, p) {
    const n = Object.entries(E.countMap(hand)).filter(([q]) => q < 16), pairs = n.filter(e => e[1] === 2);
    return pairs.some(e => +e[0] === p) && pairs.length <= n.filter(e => e[1] === 3).length;
  }

  function planCost(pl) {
    let cost = 0;
    for (const c of pl) {
      const top = E.isBomb(c) ? 99 : c.key[0];
      if (isWinner(c)) { cost += 0.25; continue; }
      cost += 1;
      if (view && c.type === 'straight') cost += straightCost(c, pl);
      if (E.isBomb(c)) cost -= 1.2;
      else if (top <= 9 && (c.type === 'single' || c.type === 'pair')) cost += 0.35;
      else if (top >= 15) cost -= 0.4;
      else if (top >= 14) cost -= 0.2;
    }
    return cost;
  }
  function bestPlan(hand, depth, sj) {
    let best = greedyPlan(hand, { splitJ: sj }), bc = planCost(best);
    const consider = pl => { const c = planCost(pl); if (c < bc - 1e-9) { best = pl; bc = c; } };
    const g0 = E.groups(hand);
    if (view) consider(greedyPlan(hand, { splitJ: sj, straights: false }));
    if (Object.keys(g0).some(p => p < 16 && g0[p].length >= 4)) consider(greedyPlan(hand, { keepBombs: false, splitJ: sj }));
    if (depth > 0) {
      for (const r of E.runs(g0, 1, 5)) {
        if (r.filter(p => g0[p].length === 1).length < 1) continue; // a straight should soak up at least one loose card
        const cards = r.map(p => g0[p][0]);
        const ids = new Set(cards.map(c => c.id));
        consider([E.classify(cards), ...bestPlan(hand.filter(c => !ids.has(c.id)), depth - 1, sj)]);
      }
    }
    return best;
  }

  function greedyPlan(hand, { keepBombs = true, splitJ = false, straights = true } = {}) {
    let rest = E.sortCards(hand);
    const out = [];
    const take = cards => {
      const ids = new Set(cards.map(c => c.id));
      rest = rest.filter(c => !ids.has(c.id));
      const c = E.classify(cards);
      if (c) out.push(c);
    };
    let g = E.groups(rest);
    // joker bomb
    const bj = g[E.BJ] || [], rj = g[E.RJ] || [];
    if (splitJ) for (const j of [...rj, ...bj]) take([j]); // two singles (part 30), never re-paired below
    else if (bj.length + rj.length >= 2) take([...rj, ...bj].slice(0, 2));
    // bombs (keep whole)
    g = E.groups(rest);
    for (const p of Object.keys(g).map(Number)) if (p < 16 && g[p].length >= (keepBombs ? 4 : 5)) take(g[p]);
    // straights: prefer ones that consume many singletons
    while (straights) {
      g = E.groups(rest);
      const rs = E.runs(g, 1, 5);
      if (!rs.length) break;
      let best = null, bestScore = -1e9;
      for (const r of rs) {
        const singles = r.filter(p => g[p].length === 1).length;
        const breaks = r.filter(p => g[p].length === 2 || g[p].length === 3).length;
        const sc = singles * 2 - breaks * 1.5 + r.length * 0.1;
        if (sc > bestScore) { bestScore = sc; best = r; }
      }
      if (bestScore < 2) break;
      take(best.map(p => g[p][0]));
    }
    // pair runs
    for (;;) {
      g = E.groups(rest);
      const rs = E.runs(g, 2, 3).filter(r => r.every(p => g[p].length === 2)).sort((a, b) => b.length - a.length);
      if (!rs.length) break;
      take(rs[0].flatMap(p => g[p].slice(0, 2)));
    }
    // triples, pairs, singles
    g = E.groups(rest);
    const trips = [], pairs = [], singles = [];
    for (const p of Object.keys(g).map(Number).sort((a, b) => a - b)) {
      const cs = g[p];
      if (cs.length === 3) trips.push(cs); else if (cs.length === 2) pairs.push(cs); else singles.push(...cs);
    }
    // attach low pairs to triples as full houses
    for (const t of trips) {
      if (pairs.length && pairs[0][0].p < 14) out.push(E.classify([...t, ...pairs.shift()]));
      else out.push(E.classify(t));
    }
    mergeFullHouses(out);
    for (const pr of pairs) out.push(E.classify(pr));
    for (const s of singles) out.push(E.classify([s]));
    return out;
  }

  // Combine full houses whose triples are consecutive into "triples + pairs" runs.
  function mergeFullHouses(out) {
    for (;;) {
      const fh = out.filter(c => c.type === 'fullhouse' || c.type === 'airplanepairs');
      let merged = false;
      for (let i = 0; i < fh.length && !merged; i++) for (let j = 0; j < fh.length && !merged; j++) {
        if (i === j) continue;
        const c = E.classify([...fh[i].cards, ...fh[j].cards]);
        if (c && c.type === 'airplanepairs') {
          out.splice(out.indexOf(fh[i]), 1); out.splice(out.indexOf(fh[j]), 1); out.push(c); merged = true;
        }
      }
      if (!merged) return;
    }
  }

  // Rough "cost" of a hand: number of turns needed, weighted by weakness.
  function handCost(hand) {
    if (!hand.length) return -100;
    return planCost(plan(hand));
  }

  function strength(hand) {
    const cm = E.countMap(hand);
    let s = (cm[17] || 0) * 3 + (cm[16] || 0) * 2 + (cm[15] || 0) * 1.4 + (cm[14] || 0) * 0.8;
    const pl = plan(hand);
    for (const c of pl) if (E.isBomb(c)) s += c.type === 'jokerbomb' ? 2 : 2.5 + (c.n - 4);
    s -= (pl.length - 9) * 0.6;
    return s;
  }

  // Bot personality (Bot Plan step 3). aggr: -1 conservative .. 0 normal .. +1 aggressive.
  // style: 'balanced' | 'defender' (blocks landlords harder) | 'racer' (goes for it sooner as a tenant).
  const DEF_PROF = { aggr: 0, style: 'balanced' };
  const profOf = x => Object.assign({}, DEF_PROF, x || {});
  // Aggressive bots take a gamble on some turns (the more aggressive, the more often). Decided once per decision.
  const gambleNow = ctx => {
    const a = profOf(ctx.profile).aggr; if (a <= 0) return false;
    if (ctx._gamble === undefined) ctx._gamble = Math.random() < a * 0.8;
    return ctx._gamble;
  };
  // The ends of the slider. Level 0 (aggr -1) almost never bids; level 10 (aggr +1) opens on the weakest hands of all
  // (still passing on really weak ones, Vincent), and only goes to 4 or more with something to hope on: a bomb, or 3+ triples
  // that the middle cards could turn into bombs.
  const isMax = a => a >= 0.99, isMin = a => a <= -0.99;
  const bombCount = hand => plan(hand).filter(c => E.isBomb(c)).length;
  const tripleCount = hand => { const cm = E.countMap(hand); return Object.values(cm).filter(n => n === 3).length; };
  const maxDecent = hand => bombCount(hand) >= 1 || tripleCount(hand) >= 3;
  const maxBidFor = s => (s >= 15 ? 7 : s >= 13 ? 6 : s >= 11 ? 5 : s >= 9.5 ? 4 : s >= 7 ? 3 : 0);
  // Level 10's highest bid: the same scale as the other aggressive bots (3 from strength 4.5, or with two bombs), then capped
  // at 3 without something to hope on and taken to at least 5 with it.
  const maxWant = (hand, s) => (maxBidFor(s + 2.5) < 3 && bombCount(hand) < 2 ? 0 : maxDecent(hand) ? Math.max(5, maxBidFor(s + 2.5)) : 3);
  // Bidding keeps going round until everyone else passes. Bots raise one step at a time;
  // strong hands sometimes hold back early to let others commit first.
  function bid(hand, currentBid, rnd = Math.random, profile) {
    const pf = profOf(profile), a = pf.aggr;
    const s = strength(hand);
    let want;
    if (a < 0) {
      // Cautious: very cautious players only bid with two bombs AND strong support (high cards, or a hand that's mostly made).
      const pl = plan(hand), bombs = pl.filter(c => E.isBomb(c)).length;
      const rest = pl.filter(c => !E.isBomb(c)), high = hand.filter(c => c.p >= 14).length;
      const support = rest.length <= 6 || high >= 6;
      if (isMin(a)) want = bombs >= 3 && support ? Math.min(4, maxBidFor(s - 2)) : 0; // even two bombs aren't enough
      else if (-a >= 0.6) want = bombs >= 2 && support ? maxBidFor(s - 1) : 0;
      else want = maxBidFor(s - 3 * -a);
    } else {
      if (isMax(a)) {
        want = maxWant(hand, s);
        return want > currentBid ? Math.max(3, currentBid + 1) : 0;
      }
      // Aggressive: bid on hope (the kitty may fill the gaps), and bid high straight away.
      want = maxBidFor(s + 2.5 * a);
      if (bombCount(hand) >= 2) want = Math.max(want, 3); // a 3 is cheap: two bombs are always worth it (Vincent)
      if (a >= 0.6 && want > currentBid) return Math.max(3, currentBid + 1, Math.min(want, currentBid + 2));
    }
    if (want <= currentBid) return 0;
    if (currentBid === 0 && want >= 5 && a <= 0 && rnd() < 0.3) return 0; // sandbag (aggressive players never do)
    return Math.max(3, currentBid + 1);
  }

  // Developer options → See bots' strategy: the numbers behind a bot's bid and its middle-card split.
  const r1 = x => Math.round(x * 10) / 10;
  function bidWhy(hand, currentBid, profile, amount) {
    const a = profOf(profile).aggr, s = strength(hand);
    const pl = plan(hand), bombs = pl.filter(c => E.isBomb(c)).length;
    let txt = `strength ${r1(s)} (${bombs} bomb${bombs === 1 ? '' : 's'}, ${pl.length} plays to empty)`, want;
    if (isMin(a)) {
      const rest = pl.filter(c => !E.isBomb(c)), high = hand.filter(c => c.p >= 14).length;
      const ok = bombs >= 3 && (rest.length <= 6 || high >= 6);
      want = ok ? Math.min(4, maxBidFor(s - 2)) : 0;
      txt += ok ? ' · lowest level: has 3 bombs and support' : ' · lowest level: won\'t bid without 3 bombs and strong support';
    } else if (isMax(a)) {
      const t = tripleCount(hand), ok = maxDecent(hand);
      want = maxWant(hand, s);
      txt += ` · highest level: counts it as ${r1(s + 2.5)}` + (!want ? ', too weak even for a 3' : ok ? `, and has ${bombs ? bombs + ' bomb' + (bombs > 1 ? 's' : '') : t + ' triples'} so will go higher` : ', but no bomb or 3+ triples to go higher than 3');
    } else if (a < 0 && -a >= 0.6) {
      const rest = pl.filter(c => !E.isBomb(c)), high = hand.filter(c => c.p >= 14).length;
      const ok = bombs >= 2 && (rest.length <= 6 || high >= 6);
      want = ok ? maxBidFor(s - 1) : 0;
      txt += ok ? ' · very cautious: has 2 bombs and support' : ' · very cautious: won\'t bid without 2 bombs and strong support';
    } else if (a < 0) { want = maxBidFor(s - 3 * -a); txt += ` · cautious: counts it as ${r1(s - 3 * -a)}`; }
    else {
      want = maxBidFor(s + 2.5 * a); if (a > 0) txt += ` · aggressive: counts it as ${r1(s + 2.5 * a)}`;
      if (bombs >= 2 && want < 3) { want = 3; txt += ' · two bombs: a 3 is always worth it'; }
    }
    txt += ` → worth up to ${want || 'nothing'}`;
    if (!amount && want > currentBid) txt += ' · held back to let others commit first';
    return txt;
  }
  function kittyWhy(hand, profile, k) {
    const a = profOf(profile).aggr, s = strength(hand);
    return `strength ${r1(s)} → takes ${k} (12+ takes 2, 9+ takes 3, weaker takes 4${isMax(a) ? '; highest level, so always takes all 5' : a > 0 ? '; aggressive, so takes more hoping for bombs and jokers' : ''})`;
  }

  function bidAdvice(hand) {
    const s = strength(hand);
    const max = maxBidFor(s);
    return { strength: Math.round(s * 10) / 10, maxBid: max, plan: plan(hand) };
  }

  // Kitty is face down: bidder only chooses how many to take (1..5).
  function kittyCount(hand, profile) {
    const a = profOf(profile).aggr, s0 = strength(hand);
    if (isMax(a)) return 5; // highest level: takes every middle card
    if (a > 0) return Math.min(5, (s0 >= 12 ? 2 : s0 >= 9 ? 3 : 4) + Math.round(1.6 * a)); // aggressive: take lots, hoping for bombs and jokers
    const s = s0;
    return s >= 12 ? 2 : s >= 9 ? 3 : 4;
  }
  function splitKitty(hand, kitty) {
    let best = null, bestScore = 1e9;
    const n = kitty.length;
    for (let mask = 1; mask < (1 << n) - 1; mask++) {
      const keep = kitty.filter((_, i) => mask & (1 << i));
      const give = kitty.filter((_, i) => !(mask & (1 << i)));
      // own cost after taking; small credit for giving partner high cards
      const highGiven = give.reduce((a, c) => a + (c.p >= 14 ? 0.25 : 0), 0);
      const sc = handCost([...hand, ...keep]) - highGiven + keep.length * 0.02;
      if (sc < bestScore) { bestScore = sc; best = keep; }
    }
    return best;
  }

  function removeCards(hand, cards) {
    const ids = new Set(cards.map(c => c.id));
    return hand.filter(c => !ids.has(c.id));
  }

  /* choosePlay(ctx)
     ctx = { hand, target (combo or null), lastBySeat, me, teamOf(seat)->'L'|'T', counts{seat:n}, order[] (seats after me in turn order) }
     returns combo or null (pass) plus a reason string */
  let lastScored = null;
  function choosePlay(ctx, opts = {}) {
    // Card counting for everyone (Bot Plan step 1), then look-ahead near the end (step 2).
    view = buildView(ctx); lastScored = null;
    try {
      // Vincent: a joker bomb with a red joker can't be beaten (with 4 jokers, a black-only one can't once both reds
      // are seen). If it leaves one play, it's a sure finish: play it on any trick, even a teammate's.
      if (ctx.target && ctx.target.type !== 'jokerbomb') {
        const reds = ctx.hand.filter(c => c.p === E.RJ).length + (ctx.seen || []).filter(p => p === E.RJ).length;
        const jb = E.allPlays(ctx.hand, ctx.target).find(c => c.type === 'jokerbomb' && (c.key[0] >= 1 || reds >= 2) &&
          plan(removeCards(ctx.hand, c.cards)).length <= 1);
        if (jb) return { play: jb, why: 'Nobody can beat this joker bomb: play it, then lead your last play to go out.' };
        // Bug report g69 (Vincent): Maz held 10 + an unbeatable joker bomb + a 9-card straight and put her red joker on a
        // single 6. Shedding the 10 there leaves bomb + one play: a sure finish whether the 10 holds or not.
        if (!E.isBomb(ctx.target)) {
          const jbAny = E.allPlays(ctx.hand).find(c => c.type === 'jokerbomb' && (c.key[0] >= 1 || reds >= 2));
          if (jbAny) {
            const rest = removeCards(ctx.hand, jbAny.cards);
            const shed = E.allPlays(rest, ctx.target).filter(c => !E.isBomb(c) && plan(removeCards(rest, c.cards)).length <= 1)
              .sort((a, b) => a.key[0] - b.key[0])[0];
            if (shed) return { play: shed, why: `Shed your ${E.describe(shed).replace(/^./, x => x.toLowerCase())}: then nobody can beat your joker bomb, and your last play goes out after it.` };
          }
        }
      }
      const r = choosePlayInner(ctx);
      // Part 30: say so when a joker goes as a single because the bomb was split.
      if (r && r.play && r.play.type === 'single' && r.play.key[0] >= 16 && !/joker/i.test(r.why || '') &&
          ctx.hand.filter(c => c.p >= 16).length >= 2 && splitJokers(ctx.hand))
        r.why = `${bombOutChance() < 0.005 ? 'No bomb can still be out' : `A bomb out there looks unlikely (about ${Math.max(1, Math.round(bombOutChance() * 100))}%)`}, so your jokers work better as two single winners than as one bomb: one joker takes this, the other stays for another trick.`;
      if (opts.lookAhead === false || !LOOK.on) return mateBombGuard(ctx, weakFirst(ctx, r));
      return mateBombGuard(ctx, weakFirst(ctx, lookAhead(ctx, r, lastScored, opts) || r));
    } finally { view = null; }
  }

  // Final check on a lead: if the hand also holds a weaker play of the same size that this one beats
  // (e.g. leading 4 Qs + 1 while holding a small full house), lead the weaker one first. If anyone
  // beats it, the stronger play can take the lead back.
  function weakFirst(ctx, r) {
    const c = r && r.play, hand = ctx.hand;
    if (ctx.target || !c || E.isBomb(c) || c.n === hand.length) return r;
    // Only a sure winner (nothing unseen can beat it) can be relied on to take the lead back. An A is not,
    // while 2s and jokers are still out.
    if (!isWinner(c)) return r;
    const used = new Set(c.cards.map(x => x.id));
    const weak = plan(hand).filter(d => !E.isBomb(d) && d.n === c.n && !d.cards.some(x => used.has(x.id)) && E.beats(c, d)).sort((a, b) => a.key[0] - b.key[0])[0];
    if (!weak) return r;
    // Not a small single or pair into an opponent who's nearly out: they could dump cards on it.
    const myTeam = ctx.teamOf(ctx.me);
    const minOpp = Math.min(...Object.keys(ctx.counts).map(Number).filter(s => s !== ctx.me && ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0).map(s => ctx.counts[s]));
    if (weak.n <= 2 && minOpp <= 3 && hand.length > 6) return r;
    return { play: weak, why: weak.n <= 2 && weak.key[0] <= 8 ? onlyLeadWhy(weak, c) : `Lead your weaker ${E.describe(weak)} first: if anyone beats it, your ${E.describe(c)} can take the lead back.` };
  }

  /* ---- Bot Plan step 2: look-ahead. Near the end of a hand, deal the unseen cards out at random many times
     (each player gets the number of cards they hold), play every deal to the end with quick rules, and
     choose the move that wins most often for the bot's team. Bots only use what they've seen. ---- */
  const HELP = { on: true, block: false, leave: true, feed: true, feedNext: false, feedFirst: true };
  // v3.43 free shed on a teammate's low play: gain = how much the shed must improve the hand cost (minus aggr x aggr), fc = landlord follow chance.
  const TSHED = { on: true, gain: 0.4, aggr: 0.15, fc: 0.5 };
  // Winning the lead (part 20b finding 3), tuned with tools/ab.js: landlords only: lead = weight of the lead budget when choosing a lead;
  // hold = how much stronger the rest of a landlord's hand must be before an early bomb.
  const WINPLAN = { lead: 0.2, hold: 1 };
  // v3.58 (bug report g70). SAVE: a farmer keeps 2s/jokers when the bidder plays next on their own partner's trick (min = cards the partner still holds, cover =
  // chance a teammate still takes the trick). TWO: two long hands left, highest risk to lead one and go out with the other.
  // KEEP: look-ahead doesn't swap a spare card for a bomb.
  const SAVE = { on: true, cover: 0.5, min: 10 }, TWO = { on: true, risk: 0.4 }, KEEP = { on: true };
  // v3.63 (bug reports g9, g75). SPLIT: never break a 4+ of a kind for a single/pair/triple that opponents still to act can beat with a chance
  // above hold + aggr x aggr. JBLEAD: don't lead a bomb a bigger one can beat while the rest of the hand can go first.
  // MATEPAIR: a farmer leaves a teammate's pair of `top` or higher alone, and never puts a pair of 2s on any teammate's pair.
  const SPLIT = { on: true, hold: 0.15, aggr: 0.05 }, JBLEAD = { on: true }, MATEPAIR = { on: true, top: 12 };
  // Bug report g87: feeding a teammate on 2 cards with a pair, not at the price of a triple, nor a pair they can't beat (< min).
  const FEED2 = { on: true, min: 0.03 };
  const LOOK = { on: true, ms: 250, maxDeals: 120, minDeals: 24, margin: 0.06, z: 2.5, when: 54 };
  // After taking the lead, can I play out the rest for sure? Every play but one must be a sure winner
  // (the last one takes me out). Bombs left count as winners.
  // If a bomb could still be out there, "sure winners" aren't sure: the bomb must leave just one play.
  // Vincent (10k-game sim after v3.48): spending a bomb on a teammate's trick should be rare, and the bomber had better win.
  // A bomb, or any play that uses cards of a 4+ of a kind (four + one, a straight through it...), on a teammate's trick only
  // goes when it leaves a sure finish; otherwise pass and let the teammate keep the trick.
  function mateBombGuard(ctx, r) {
    const c = r && r.play, t = ctx.target;
    if (!c || !t || ctx.lastSeat == null || ctx.lastSeat === ctx.me || ctx.teamOf(ctx.lastSeat) !== ctx.teamOf(ctx.me)) return r;
    const cnt = {}; for (const x of ctx.hand) if (x.p < 16) cnt[x.p] = (cnt[x.p] || 0) + 1;
    if (!E.isBomb(c) && !c.cards.some(x => cnt[x.p] >= 4)) return r;
    const rest = removeCards(ctx.hand, c.cards);
    if (sureFinish(rest)) return r;
    const reds = rest.filter(x => x.p === E.RJ).length + (ctx.seen || []).filter(p => p === E.RJ).length;
    const jb = E.allPlays(rest).find(b => b.type === 'jokerbomb' && (b.key[0] >= 1 || reds >= 2));
    if (jb && plan(removeCards(rest, jb.cards)).length <= 1) return r;
    // Vincent: the one good block. A landlord on 1-2 cards who could go out over the trick (they act before it comes back):
    // bomb, then lead a shape they can't follow (more cards than they hold), e.g. a 5-card hand.
    const myTeam = ctx.teamOf(ctx.me), back = ctx.order.indexOf(ctx.lastSeat);
    const near = ctx.order.slice(0, back < 0 ? undefined : back).filter(s => ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0 && ctx.counts[s] <= 2);
    if (E.isBomb(c) && near.length && /go out/.test(r.why || '')) {
      const k = Math.max(...near.map(s => ctx.counts[s]));
      const lead = plan(rest).filter(d => !E.isBomb(d) && d.n > k).sort((a, b) => b.n - a.n)[0];
      if (lead) return { play: c, why: `${r.why.replace(/\.$/, '')}, then lead your ${E.describe(lead).replace(/^./, x => x.toLowerCase())}: they can't follow it with ${k === 1 ? 'one card' : 'two cards'}.` };
    }
    return { play: null, why: 'Your teammate holds this trick: don\'t spend a bomb on it unless it wins you the game, so pass.' };
  }
  function sureFinish(rest) {
    if (!rest.length) return true;
    const pl = plan(rest);
    if (pl.length === 1) return true;
    if (unseenBomb()) return false;
    return pl.filter(c => !E.isBomb(c) && !isWinner(c)).length <= 1;
  }
  function unseenBomb() {
    if (!view) return true;
    if ((view.u[16] || 0) + (view.u[17] || 0) >= 2) return true;
    for (let p = 3; p <= 15; p++) if ((view.u[p] || 0) >= 4) return true;
    return false;
  }

  function lookAhead(ctx, base, scored, opts) {
    const counts = ctx.counts, me = ctx.me;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const minOther = Math.min(...Object.keys(counts).map(Number).filter(s => s !== me && counts[s] > 0).map(s => counts[s]));
    if (total > (opts.when || LOOK.when) && minOther > 5 && ctx.hand.length > 5) return null;
    // Candidate moves: the rule-based choice, the next best few, pass, and bombs.
    const cand = [];
    const add = c => { const k = c ? c.cards.map(x => x.id).sort().join() : 'pass'; if (!cand.some(x => x.k === k)) cand.push({ k, c }); };
    add(base.play);
    // Taking a teammate's trick (part 19): the play-outs deal the teammate's hidden cards at random, so they
    // undervalue a teammate who bid big or kept winners. Only look at taking over if it leaves me closer to
    // going out than the teammate, or I can then finish for sure. (The rules' own choice is still weighed.)
    const mateTrick = ctx.target && ctx.lastSeat != null && ctx.teamOf(ctx.lastSeat) === ctx.teamOf(me);
    const takeOk = c => { if (!mateTrick) return true; const rest = removeCards(ctx.hand, c.cards); return sureFinish(rest) || (rest.length < counts[ctx.lastSeat] && !(MATEPAIR.on && ctx.teamOf(me) === 'T' && c.type === 'pair' && (c.key[0] >= 15 || ctx.target.key[0] >= MATEPAIR.top))); };
    for (const x of (scored || []).filter(x => !E.isBomb(x.c) && takeOk(x.c)).slice(0, 4)) add(x.c);
    // Bombing a teammate's trick (part 16): only with near-certainty of finishing. The bomb must take me out,
    // or everything left must be sure winners apart from the last play (which goes out). Otherwise the
    // landlords likely still hold bombs, and the teammate was winning anyway.
    const mateHolds = ctx.target && ctx.lastSeat != null && ctx.teamOf(ctx.lastSeat) === ctx.teamOf(me);
    const bombOk = b => !mateHolds || sureFinish(removeCards(ctx.hand, b.cards));
    // Bug report g70 (Vincent): May bombed a single Q with 6666 while holding a spare 2. The play-outs undervalue keeping the
    // bomb, so when the rules beat an opponent's play with cards I'd play anyway, only bomb instead if that leaves one play.
    const spare = KEEP.on && ctx.target && base.play && !E.isBomb(base.play) && plan(removeCards(ctx.hand, base.play.cards)).length < plan(ctx.hand).length;
    const bombBetter = b => !spare || plan(removeCards(ctx.hand, b.cards)).length <= 1;
    for (const x of (scored || []).filter(x => E.isBomb(x.c) && bombOk(x.c) && bombBetter(x.c)).slice(0, 2)) add(x.c);
    // A trick held by an opponent with 1 card left: beating it is the safe play (else they lead and go out).
    // Cautious and normal players always take it. An aggressive player sometimes gambles that a teammate
    // after them will cover it, and lets look-ahead weigh passing.
    const mustTake = ctx.target && ctx.lastSeat != null && ctx.teamOf(ctx.lastSeat) !== ctx.teamOf(me) && counts[ctx.lastSeat] <= 1
      && !(gambleNow(ctx) && ctx.order.some(s => s !== ctx.lastSeat && ctx.teamOf(s) === ctx.teamOf(me) && counts[s] > 0 && ctx.order.indexOf(s) < ctx.order.indexOf(ctx.lastSeat)));
    if (ctx.target && !mustTake) add(null);
    if (!ctx.target) {
      // Never lead exactly as many cards as a nearly-out opponent holds (one higher play and they're out).
      const myT = ctx.teamOf(me);
      const minO = Math.min(...Object.keys(counts).map(Number).filter(s => s !== me && ctx.teamOf(s) !== myT && counts[s] > 0).map(s => counts[s]));
      if (minO <= 2) for (let i = cand.length - 1; i > 0; i--) if (cand[i].c && cand[i].c.n === minO && cand[i].c.n !== ctx.hand.length) cand.splice(i, 1);
    }
    if (cand.length < 2) return null;
    // The unseen cards, every copy.
    const pool = []; for (const p of E.ALL_POWERS) for (let i = 0; i < view.u[p]; i++) pool.push(p);
    const seats = [me, ...ctx.order];
    const others = ctx.order.filter(s => counts[s] > 0);
    if (pool.length !== others.reduce((a, s) => a + counts[s], 0)) return null; // counts don't add up (shouldn't happen)
    // Passes since the last play on the table.
    let passes = 0; if (ctx.target) for (let i = (ctx.history || []).length - 1; i >= 0 && !ctx.history[i].ps; i--) passes++;
    const myTeam = ctx.teamOf(me);
    const wins = cand.map(() => 0); let deals = 0;
    const res = cand.map(() => []); // per deal: did this move win? (same deals for every move, so moves compare pair by pair)
    const t0 = Date.now(), ms = opts.ms || LOOK.ms;
    const rnd = opts.rnd || Math.random;
    let uid = 0;
    while (deals < LOOK.maxDeals && (deals < LOOK.minDeals || Date.now() - t0 < ms)) {
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
      const hands = {}; let k = 0;
      for (const s of seats) {
        if (s === me) continue;
        hands[s] = pool.slice(k, k + counts[s]).map(p => ({ p, id: 'r' + uid++, suit: '' })); k += counts[s];
      }
      deals++;
      for (let ci = 0; ci < cand.length; ci++) {
        const H = {}; for (const s of seats) H[s] = s === me ? ctx.hand.slice() : hands[s].slice();
        const w = rollout(ctx, H, seats, cand[ci].c, passes) === myTeam; if (w) wins[ci]++; res[ci].push(w);
      }
      if (Date.now() - t0 > ms * 1.5) break;
    }
    const rate = wins.map(w => w / deals);
    let bi = 0; for (let i = 1; i < cand.length; i++) if (rate[i] > rate[bi]) bi = i;
    // Overrule the rules only when the gain is clear, not noise (bug report g46: Jono passed a 9 he should have taken
    // with his J; over 3000 deals the two are level, 43% vs 42%, but 120 deals and the best of 4-5 moves showed +7-13%).
    // Paired test on the deals where the two moves differ (McNemar): the better move must win LOOK.z sd clear.
    let gain = 0, lose = 0; for (let d = 0; d < deals; d++) { if (res[bi][d] && !res[0][d]) gain++; else if (!res[bi][d] && res[0][d]) lose++; }
    const clear = gain - lose >= LOOK.z * Math.sqrt(gain + lose);
    if (bi === 0 || rate[bi] - rate[0] < LOOK.margin || !clear) return { ...base, look: { deals, rate: rate[0] } };
    const pct = x => Math.round(x * 100) + '%';
    const what = c => c ? E.describe(c) : 'passing';
    return { play: cand[bi].c, look: { deals, rate: rate[bi] },
      why: `Looking ahead at ${deals} possible deals of the unseen cards: ${what(cand[bi].c)} wins about ${pct(rate[bi])}, against ${pct(rate[0])} for ${what(cand[0].c)}.` };
  }

  // Play one deal to the end with quick rules. Returns the winning team.
  function rollout(ctx, H, seats, first, passes0) {
    const teamOf = ctx.teamOf, n = seats.length;
    const idx = {}; seats.forEach((s, i) => idx[s] = i);
    let target = ctx.target, lastSeat = ctx.lastSeat, passes = passes0, turn = 0;
    const apply = (s, c) => {
      if (!c) {
        passes++;
        if (passes >= n - 1) { target = null; passes = 0; turn = idx[lastSeat]; return false; }
        turn = (turn + 1) % n; return false;
      }
      const ids = new Set(c.cards.map(x => x.id)); H[s] = H[s].filter(x => !ids.has(x.id));
      target = c; lastSeat = s; passes = 0;
      if (!H[s].length) return true;
      turn = (turn + 1) % n; return false;
    };
    if (apply(seats[0], first)) return teamOf(seats[0]);
    for (let step = 0; step < 400; step++) {
      const s = seats[turn];
      const c = quickPlay(s, H, target, lastSeat, teamOf, seats);
      if (apply(s, c)) return teamOf(s);
    }
    return null;
  }
  // Quick rules for the play-outs: cheap enough to run thousands of times.
  function quickPlay(s, H, target, lastSeat, teamOf, seats) {
    const hand = H[s], my = teamOf(s);
    let oppMin = 99; for (const o of seats) if (teamOf(o) !== my && H[o].length) oppMin = Math.min(oppMin, H[o].length);
    if (!target) {
      const pl = greedyPlan(hand);
      if (pl.length === 1) return pl[0];
      const nb = pl.filter(c => !E.isBomb(c));
      if (!nb.length) return pl[0];
      if (pl.length === 2) return pl.slice().sort((a, b) => (E.isBomb(b) ? 99 : b.key[0]) - (E.isBomb(a) ? 99 : a.key[0]))[0];
      let opts = nb;
      if (oppMin <= 3) { const safe = nb.filter(c => (oppMin <= 2 ? c.n !== oppMin : c.n > oppMin) || c.key[0] >= 14); if (safe.length) opts = safe; }
      return opts.slice().sort((a, b) => a.key[0] - b.key[0] || b.n - a.n)[0];
    }
    if (teamOf(lastSeat) === my) {
      if (hand.length <= 6) { const out = E.allPlays(hand, target, { allKickers: false }).find(c => c.n === hand.length); if (out) return out; }
      // Block (part 19): an opponent who plays after me, before the trick gets back to my teammate, is nearly out and
      // could follow this size. Cover my teammate's play with my cheapest higher one so they can't dump their last cards.
      if (target.key[0] < 15 && !E.isBomb(target)) {
        const n = seats.length, i0 = seats.indexOf(s), iL = seats.indexOf(lastSeat);
        for (let d = 1; d < n; d++) {
          const o = seats[(i0 + d) % n]; if ((i0 + d) % n === iL) break;
          if (teamOf(o) !== my && H[o].length && H[o].length <= 2 && H[o].length >= target.n) {
            const cover = E.allPlays(hand, target, { allKickers: false }).filter(c => !E.isBomb(c)).sort((a, b) => a.key[0] - b.key[0]);
            return cover.length ? cover[cover.length - 1] : null;
          }
        }
      }
      return null;
    }
    const all = E.allPlays(hand, target, { allKickers: false });
    if (!all.length) return null;
    const out = all.find(c => c.n === hand.length); if (out) return out;
    const nb = all.filter(c => !E.isBomb(c)).sort((a, b) => a.key[0] - b.key[0]);
    const holderLow = H[lastSeat].length <= 4 || oppMin <= 3;
    if (nb.length) {
      const pl = greedyPlan(hand);
      const natural = nb.find(c => pl.some(q => q.n === c.n && q.cards.every(x => c.cards.some(y => y.id === x.id))));
      if (natural) return natural;
      if (holderLow || target.key[0] >= 12 || hand.length <= 6) return nb[0];
      return null;
    }
    const bombs = all.filter(c => E.isBomb(c));
    if (bombs.length && (holderLow || hand.length - bombs[0].n <= 4)) return bombs[0];
    return null;
  }

  function choosePlayInner(ctx) {
    const { hand, target } = ctx;
    // Lowest kickers only, plus every kicker when following a 5-card hand and the plan's own combos (part 39: Maz
    // held 555 66 QQ AAA and only saw AAA55 to beat a full house, which "broke her hand", so she passed twice).
    let cands = E.allPlays(hand, target, { allKickers: !!(target && target.n === 5) });
    {
      const key = c => c.cards.map(x => x.id).sort((a, b) => a - b).join(',');
      const have = new Set(cands.map(key));
      for (const c of plan(hand)) if (!have.has(key(c)) && (!target || E.beats(c, target))) { cands.push(c); have.add(key(c)); }
    }
    const myTeam = ctx.teamOf(ctx.me);
    const opponents = Object.keys(ctx.counts).map(Number).filter(s => s !== ctx.me && ctx.teamOf(s) !== myTeam);
    const minOpp = Math.min(...opponents.map(s => ctx.counts[s]));
    const nextSeat = ctx.order[0];
    const nextIsOpp = nextSeat !== undefined && ctx.teamOf(nextSeat) !== myTeam;
    // Guard: a tenant who plays just before a landlord. Before the bidder it matters most;
    // before the bidder's partner it matters less (they didn't bid).
    const pf = profOf(ctx.profile), aggr = pf.aggr;
    const gamble = gambleNow(ctx);
    const cautious = Math.max(0, -aggr), holdBombs = cautious >= 0.4; // cautious players sit on bombs until the last moment
    let guard = myTeam === 'T' && nextIsOpp ? (nextSeat === ctx.bidder ? 1 : 0.5) : 0;
    if (pf.style === 'defender' && guard) guard *= 1.4;
    const guardWho = nextSeat === ctx.bidder ? 'the bidder' : 'a landlord';

    // Read strength from the bidding. maxBid[s]: highest bid that player made (0 = never bid,
    // undefined = unknown). Never bidding, not even 3, means no bomb and probably few high cards.
    const maxBid = ctx.maxBid || {};
    const estTurns = s => {
      let t = ctx.counts[s] / 2.4;
      const b = maxBid[s];
      if (b === 0) t += 1.2;
      else if (b >= 3) t -= (b - 2) * 0.45;
      return Math.max(t, 0.5);
    };
    const oppNoBomb = opponents.length > 0 && opponents.every(s => maxBid[s] === 0);
    // Tenant "go for it": if I can plausibly go out before any landlord, stop defending and
    // shed my lowest cards instead.
    // A big bidder (5+) needs extra attention: guard against them harder.
    const bigBid = ctx.bidder != null && ctx.teamOf(ctx.bidder) !== myTeam && (maxBid[ctx.bidder] || 0) >= 5;
    if (guard === 1 && bigBid) guard = 1.5;
    // Part 31 (Vincent): defence slides with the winning bid. A 3 is cheap: some tenants barely defend it (aggressive
    // ones least). At 6-7 tenants defend hardest: bomb early, never let a landlord lead. bidDef 0 (bid 3) .. 1 (bid 7).
    const winBid = ctx.bidder != null ? (maxBid[ctx.bidder] || 3) : 3;
    const bidDef = myTeam === 'T' ? Math.max(0, Math.min(1, (winBid - 3) / 4)) : 0;
    if (myTeam === 'T' && guard) guard *= 0.8 + 0.5 * bidDef - 0.2 * Math.max(0, aggr) * (1 - bidDef);
    // Card counting: what's left unseen (not in my hand, not played yet).
    const seenCm = {}; for (const p of ctx.seen || []) seenCm[p] = (seenCm[p] || 0) + 1;
    const mineCm = E.countMap(hand);
    const unseen = p => Math.max(0, E.COPIES(p) - (mineCm[p] || 0) - (seenCm[p] || 0));
    // Could a player holding exactly k cards beat combo c with all of them (and so go out)?
    const canFinishOver = (c, k) => {
      if (!c || c.type === 'jokerbomb') return false;
      if (k === 2 && unseen(E.BJ) + unseen(E.RJ) >= 2 && !gamble) return true; // a joker bomb is possible (aggressive players bet it isn't there)
      if (E.isBomb(c) || c.n !== k || !['single', 'pair'].includes(c.type)) return false;
      for (let p = c.key[0] + 1; p <= 17; p++) if (unseen(p) >= k && !(k === 2 && p >= 16)) return true;
      return false;
    };
    // Chance (0-1) that a player holding exactly k unseen cards can beat c with all of them (and so go out).
    // E.g. my single 2 with one joker unseen in ~30 cards: ~3%, so the 2 very likely holds.
    const unseenTotal = (() => { let t = 0; for (let p = 3; p <= 17; p++) t += unseen(p); return Math.max(1, t); })();
    const ch2 = n => n * (n - 1) / 2;
    const finishChance = (c, k) => {
      if (!canFinishOver(c, k)) return 0;
      let pr = 0;
      if (k === 2 && !gamble) pr += ch2(unseen(E.BJ) + unseen(E.RJ)) / Math.max(1, ch2(unseenTotal)); // joker bomb
      if (!E.isBomb(c) && c.n === k && ['single', 'pair'].includes(c.type))
        for (let p = c.key[0] + 1; p <= 17; p++) {
          if (k === 2 && p >= 16) continue;
          pr += k === 1 ? unseen(p) / unseenTotal : ch2(unseen(p)) / Math.max(1, ch2(unseenTotal));
        }
      return Math.min(1, pr);
    };
    // Racing read: a sliding score per player, never a flag. Nobody knows who is really racing, so every public
    // play nudges it. Overtaking a tenant teammate's trick raises it (less with a 2 or joker on a high card: that
    // may just be taking control so the teammate needn't lead into a landlord); leading low cards afterwards
    // raises it more; few cards left raises it at the time of reading.
    const raceEv = {};
    {
      let last = null, top = 0, passes = 0, won = null;
      for (const e of ctx.history || []) {
        if (e.ps) {
          const k = Math.max(...e.ps);
          if (last == null) {
            // Leading low after overtaking a teammate looks like shedding to go out.
            if (won === e.seat && k <= 9) raceEv[e.seat] = (raceEv[e.seat] || 0) + 0.2;
            won = null;
          } else if (last !== e.seat && ctx.teamOf(last) === 'T' && ctx.teamOf(e.seat) === 'T') {
            raceEv[e.seat] = (raceEv[e.seat] || 0) + (k >= 15 && top >= 13 ? 0.15 : 0.3);
            won = e.seat;
          }
          last = e.seat; top = k; passes = 0;
        } else if (++passes >= 5) { last = null; passes = 0; }
      }
    }
    const raceRead = s => Math.min(1, (raceEv[s] || 0) + (ctx.counts[s] <= 8 ? (9 - ctx.counts[s]) * 0.08 : 0));
    // Race thresholds were tuned on the plain (no card counting) hand value, so measure that here.
    const myCost = handCost(hand);
    const rc = pf.style === 'racer' ? { max: 6, sure: 3.5, edge: 0.2 } : pf.style === 'defender' ? { max: 4.5, sure: 2.2, edge: 1.1 } : { max: 5, sure: 2.5, edge: 0.8 };
    const race = myTeam === 'T' && myCost <= rc.max && (myCost <= rc.sure || myCost + rc.edge < Math.min(...opponents.map(estTurns)));
    if (race) guard = 0;
    // Tenant teamwork: if another tenant is clearly closer to going out (few cards, or already racing),
    // they are the runner and I'm a helper. Helpers don't take the runner's tricks, take tricks off the
    // landlords instead, and feed the runner a play they can follow when they're nearly out.
    let runner = null;
    if (HELP.on && myTeam === 'T' && !race) {
      // Nobody shows their cards, so this is a guess from what the table saw: cards left, whether they beat
      // another tenant's trick, and bidding (a tenant who bid and lost the bid has a good hand). Re-checked every turn.
      const est = s => ctx.counts[s] / 2.4 - 0.8 * raceRead(s) - ((maxBid[s] || 0) >= 3 ? 0.4 + 0.25 * (maxBid[s] - 3) : 0);
      const mates = Object.keys(ctx.counts).map(Number).filter(s => s !== ctx.me && ctx.teamOf(s) === 'T' && ctx.counts[s] > 0).sort((a, b) => est(a) - est(b));
      const m = mates[0];
      if (m != null && (ctx.counts[m] <= 6 || raceRead(m) >= 0.5 || (maxBid[m] || 0) >= 3) && est(m) + 1 < myCost) runner = m;
    }
    const helper = runner != null;
    const nm = s => (ctx.names && ctx.names[s]) || 'your teammate';
    const looks = s => (nm(s) === 'You' ? 'Your teammate' : nm(s)) + ' looks'; // why texts speak to the bot, so the human seat isn't "You"
    if (helper && guard < 0.7 && nextIsOpp) guard = 0.7; // helpers lead awkward plays into the landlords
    const raceWhy = oppNoBomb ? 'The landlords never bid, so they likely have no bombs. You can race to go out' : 'Your hand can go out before the landlords, so race';

    // How likely do I think I am to go out myself? (0 to 1; aggressive players believe it more readily.)
    const ownOut = Math.max(0, Math.min(1, (rc.max + 1.5 - myCost) / (rc.max + 1.5 - rc.sure) + 0.2 * aggr));
    // Trying to win vs only helping (Vincent, part 22): a single "nobody can beat" is played to WIN THE LEAD and
    // shed low cards. That is only worth risk if I can go out. A helper doesn't need the lead: it blocks as
    // cheaply as it can and doesn't gamble top cards. wantLead 0-1 slides with my own chance; acceptRisk is the
    // chance of being beaten I'll take: Rock helper 0%, Rock racer ~4%, middle 5% / 13%, Maniac 10% / ~27%.
    const lc = t => t.charAt(0).toLowerCase() + t.slice(1); // "Single A" -> "single A"
    const wantLead = race ? 1 : ownOut * (helper ? 0.5 : 1);
    const acceptRisk = Math.max(0, Math.min(0.3, 0.05 + 0.05 * aggr + wantLead * (0.08 + 0.04 * aggr)));
    // Chance (0-1) that an opponent still to act holds a higher single than c (and so takes the lead from it).
    const beatChance = c => {
      let h = 0; for (let p = c.key[0] + 1; p <= 17; p++) h += unseen(p);
      if (!h) return 0;
      let keep = 1;
      for (const s of ctx.order) if (ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0) keep *= Math.pow(Math.max(0, 1 - h / unseenTotal), ctx.counts[s]);
      return 1 - keep;
    };
    // Chance (0-1) that any of `seats` can beat c without a bomb, by dealing the unseen cards at random (part 27).
    // Uses its own seeded generator so it doesn't move the game's random stream.
    // Shape memory (part 39, Vincent): a player who passed on an opponent's play of this size that was no stronger
    // than c probably can't beat c now (Chucky passed on 33999, so likely not QQQ66 either): their hand only shrank.
    // A read, not a fact: they may have held a play or a bomb back.
    // A player on 2 cards who passed on a pair no higher than c can't have a pair that beats c: playing it would have won.
    const cantPair = (seat, c) => {
      let had = ctx.counts[seat], top = 0, passes = 0; // top: the pair on the table (0 = none, or a joker bomb)
      for (const e of ctx.history || []) if (e.seat === seat && e.ps) had += e.ps.length;
      for (const e of ctx.history || []) {
        if (e.ps) {
          if (e.seat === seat) had -= e.ps.length;
          top = e.ps.length === 2 && e.ps[0] < 16 ? e.ps[0] : 0; passes = 0;
          continue;
        }
        if (e.seat === seat && had === 2 && top && top <= c.key[0]) return true;
        if (++passes >= 5) { top = 0; passes = 0; }
      }
      return false;
    };
    const passedWeaker = (seat, c) => {
      let top = null, holder = null, passes = 0;
      for (const e of ctx.history || []) {
        if (e.ps) { top = E.classify(e.ps.map((p, i) => ({ id: -1 - i, p }))); holder = e.seat; passes = 0; continue; }
        if (e.seat === seat && top && top.n === c.n && !E.isBomb(top) && ctx.teamOf(holder) !== ctx.teamOf(seat) && !E.beats(top, c)) return true;
        if (++passes >= 5) { top = null; holder = null; passes = 0; }
      }
      return false;
    };
    // Chance a teammate covers c (0-1): a non-bomb play from a random deal (followChance), cut to 15% if they already
    // passed on a weaker play of this size, plus a hidden bomb they're willing to spend (less likely if they passed then).
    const coverChance = (seat, c) => {
      const pw = passedWeaker(seat, c);
      const fc = followChance(c, [seat], 80) * (pw ? 0.15 : 1);
      const pb = (E.isBomb(c) ? 0 : bombOutChance(ctx.counts[seat])) * (pw ? 0.6 : 1) * 0.7;
      return 1 - (1 - fc) * (1 - pb);
    };
    // With bombs = true: chance that one of them holds a bomb that beats c.
    const followChance = (c, seats, N = 120, bombs = false) => {
      const pool = []; for (const p of E.ALL_POWERS) for (let i = 0; i < unseen(p); i++) pool.push(p);
      const need = seats.reduce((a, s) => a + ctx.counts[s], 0);
      if (!need || pool.length < need) return 0.5;
      let st = (pool.length * 7919 + c.key[0] * 131 + c.n) >>> 0;
      const rnd = () => { st = (Math.imul(st, 1103515245) + 12345) >>> 0; return st / 4294967296; };
      let hit = 0;
      for (let d = 0; d < N; d++) {
        for (let i = 0; i < need; i++) { const j = i + Math.floor(rnd() * (pool.length - i)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
        let k = 0;
        for (const s of seats) {
          const h = pool.slice(k, k + ctx.counts[s]).map((p, i) => ({ p, id: 'f' + i, suit: '' })); k += ctx.counts[s];
          if (E.allPlays(h, c, { allKickers: false }).some(x => E.isBomb(x) === bombs)) { hit++; break; }
        }
      }
      return hit / N;
    };
    // Nearly-out read (part 29, agreed with Vincent in part 28): a sliding 0-1 chance that an opponent goes out if they
    // get the lead, instead of fixed "2 or 3 cards" cutoffs. Base: sim stats (CLAUDE.md Part 23b; with the lead a
    // landlord on 5 cards is as likely out as on 2). Shape evidence: many plays of the size they'd finish on already
    // gone (high ones count more) = fewer left for them; leading/following that size raises it, passing lowers it.
    // A big bidder's hidden hand is stronger; a player who never bid is weaker.
    const OUT_L = [0, 1, 0.56, 0.48, 0.35, 0.62, 0.42, 0.28, 0.21, 0.12, 0.08], OUT_T = [0, 1, 0.5, 0.34, 0.18, 0.46, 0.36, 0.22, 0.13, 0.08, 0.05];
    const sizeEv = {}, sizePlayed = {}, bombsBy = {};
    {
      let n = 0, holder = null, passes = 0;
      const ev = (seat, k, v) => { const m = sizeEv[seat] || (sizeEv[seat] = {}); m[k] = (m[k] || 0) + v; };
      for (const e of ctx.history || []) {
        if (e.ps) {
          const bomb = (e.ps.length >= 4 && e.ps.every(p => p === e.ps[0])) || (e.ps.length === 2 && e.ps.every(p => p >= 16));
          const k = e.ps.length;
          if (bomb) bombsBy[e.seat] = (bombsBy[e.seat] || 0) + 1;
          if (!bomb) sizePlayed[k] = (sizePlayed[k] || 0) + (Math.max(...e.ps) >= 12 ? 1.5 : 1);
          if (!n) { n = k; if (!bomb) ev(e.seat, k, 0.15); } else if (!bomb && k === n) ev(e.seat, k, 0.08);
          holder = e.seat; passes = 0;
        } else {
          if (n && holder != null && ctx.teamOf(holder) !== ctx.teamOf(e.seat)) ev(e.seat, n, -0.12);
          if (++passes >= 5) { n = 0; passes = 0; holder = null; }
        }
      }
      // Sizes a player hasn't shown while passing on the others are likelier to be what they finish on (scaled to this table).
      for (const st of Object.keys(sizeEv).map(Number)) {
        const w = waitPrior(sizeEv[st], 0.1);
        for (const k of MAIN_SIZES) if (w[k]) sizeEv[st][k] = (sizeEv[st][k] || 0) + w[k] * 0.4;
      }
    }
    const outIfLead = s => {
      const k = ctx.counts[s];
      if (!k) return 0;
      if (k === 1) return 1;
      const tab = ctx.teamOf(s) === 'T' ? OUT_T : OUT_L;
      let v = tab[Math.min(k, 10)] * (k > 10 ? Math.pow(0.6, k - 10) : 1);
      if (k >= 3) {
        v *= Math.max(0.5, 1 - 0.04 * (sizePlayed[k] || 0));
        v *= Math.max(0.5, Math.min(1.4, 1 + ((sizeEv[s] || {})[k] || 0)));
      }
      const b = maxBid[s];
      if (s === ctx.bidder && b >= 5) v *= 1 + 0.08 * (b - 4); else if (b === 0) v *= 0.9;
      return Math.min(1, v);
    };
    // How high a threat a bot lets through: cautious bots defend sooner, aggressive ones (and racers) keep going.
    // Teammates who have already spent bombs (public play) leave me more the defender: lower bar (merged from the first part 29 build).
    const matesSpent = Object.keys(ctx.counts).map(Number).some(s => s !== ctx.me && ctx.teamOf(s) === myTeam && bombsBy[s]);
    const nearThr = 0.3 + 0.1 * aggr + (race ? 0.1 : 0) - (matesSpent ? 0.08 : 0) + (myTeam === 'T' ? 0.05 - 0.15 * bidDef : 0);
    const nearOut = s => ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0 && (ctx.counts[s] <= 2 || outIfLead(s) >= nearThr);
    const nearSeats = opponents.filter(nearOut);
    const nearN = nearSeats.length ? Math.min(...nearSeats.map(s => ctx.counts[s])) : 99; // replaces minOpp in the danger checks
    const topThreat = nearSeats.slice().sort((a, b) => outIfLead(b) - outIfLead(a))[0];
    // Given a k-card player holds a hand they can play all at once, the chance it beats c (seeded deals, like followChance).
    const condBeat = (c, k, N = 80) => {
      const pool = []; for (const p of E.ALL_POWERS) for (let i = 0; i < unseen(p); i++) pool.push(p);
      if (pool.length < k) return 0;
      let st = (pool.length * 2654435761 + c.key[0] * 97 + k) >>> 0;
      const rnd = () => { st = (Math.imul(st, 1103515245) + 12345) >>> 0; return st / 4294967296; };
      let made = 0, beat = 0;
      for (let d = 0; d < N * 4 && made < N; d++) {
        for (let i = 0; i < k; i++) { const j = i + Math.floor(rnd() * (pool.length - i)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
        const h = pool.slice(0, k).map((p, i) => ({ p, id: 'q' + i, suit: '' }));
        const cl = E.classify(h); if (!cl) continue;
        made++; if (E.beats(cl, c)) beat++;
      }
      return made ? beat / made : 0;
    };
    // Chance opponent s goes out over c on this trick: 1-2 cards by counted cards (finishChance), 3+ cards by the
    // read that they hold one finishing play times the chance it beats c.
    const finishProb = (c, s) => {
      const k = ctx.counts[s];
      if (!c || !k) return 0;
      if (k <= 2) return finishChance(c, k);
      if (E.isBomb(c) || c.n !== k) return 0;
      return outIfLead(s) * condBeat(c, k);
    };
    // Joker bomb vs one joker: normally keep the pair together. But if an opponent is making a run
    // (down to 3 cards or fewer) on a single, and nothing else in my hand beats it, one joker may take
    // the trick and still leave the other joker in hand, so play one joker before the whole bomb.
    const jokers = hand.filter(c => c.p >= 16).length;
    if (jokers >= 2 && hand.length > 2) {
      const isJ = c => c.type === 'single' && c.key[0] >= 16;
      const oppLow = nearSeats.length > 0;
      if (target && target.type === 'single' && oppLow && ctx.lastSeat != null && ctx.teamOf(ctx.lastSeat) !== myTeam) {
        // Only a single that very likely holds is safe: if they beat it, they take the lead and finish.
        // How much risk is fine depends on aggression AND on whether I want the lead to go out (acceptRisk).
        const singles = cands.filter(c => c.type === 'single').map(c => ({ c, r: beatChance(c) })).filter(o => o.r <= acceptRisk)
          .sort((a, b) => a.c.key[0] - b.c.key[0]);
        const plain = singles.find(o => !isJ(o.c)), one = singles.find(o => isJ(o.c));
        const odds = o => o.r > 0 ? ` (about ${Math.round(o.r * 100)}% someone beats it${wantLead >= 0.5 ? ', worth it for the lead' : ''})` : '';
        if (plain) return { play: plain.c, why: `An opponent is making a run: your ${lc(E.describe(plain.c))} ${plain.r > 0 ? 'likely' : 'surely'} holds${odds(plain)}, so your joker bomb stays whole.` };
        if (one) return { play: one.c, why: `An opponent is making a run: your ${E.describe(one.c)} ${one.r > 0 ? 'likely' : 'surely'} holds${odds(one)}, so it takes the trick and keeps your other joker.` };
        // Otherwise a single could be beaten and let them finish: fall through to the bomb.
      }
      // A joker the plan doesn't need for the bomb (3 jokers = joker bomb + a spare) can still go as a single.
      const spare = new Set(plan(hand).filter(c => isJ(c)).map(c => c.key[0]));
      const kept = cands.filter(c => !isJ(c) || spare.has(c.key[0]));
      if (kept.length || target) cands = kept;
    }

    // win immediately
    const out = cands.find(c => c.n === hand.length);
    if (out) return { play: out, why: 'Plays out your last cards to win.' };

    // Bug report g9 (Vincent): Mandy played 10 10 out of 10 10 10 10 on a pair of 9s "to stop the landlords taking the lead". A pair of
    // 10s hardly ever holds, and it cost her the bomb and left another 10 10 to shed. Only break a bomb for a small play that very likely
    // holds the trick, or that leaves one play.
    let splitCut = false;
    if (SPLIT.on) {
      const own = {}; for (const x of hand) if (x.p < 16) own[x.p] = (own[x.p] || 0) + 1;
      const splits = c => !E.isBomb(c) && c.n <= 3 && c.cards.some(x => own[x.p] >= 4 && own[x.p] - c.cards.filter(y => y.p === x.p).length < 4);
      const lateOpps = ctx.order.filter(s => ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0);
      const kept = cands.filter(c => !splits(c) || plan(removeCards(hand, c.cards)).length <= 1 || followChance(c, lateOpps, 80) <= SPLIT.hold + SPLIT.aggr * aggr);
      if (kept.length || target) { splitCut = kept.length < cands.length; cands = kept; }
    }
    // Bug report g75 (Vincent): Chucky led his black joker bomb with AAA 10 10 left ("lead the strong one"), and a red joker bomb beat
    // it. Lead the other play first: if anyone beats it, the bomb takes the trick and he's out; if nobody does, he's out as well.
    // Leading the bomb first is only better when nothing can beat it, or an opponent would more likely go out on the other play.
    const bombBeaten = b => followChance(b, opponents.filter(s => ctx.counts[s] > 0), 120, true);
    const finishOver = c => opponents.filter(s => ctx.counts[s] > 0).reduce((t, s) => t + finishProb(c, s), 0);
    if (JBLEAD.on && !target) {
      const pl = plan(hand), weak = c => c.type === 'jokerbomb' && c.key[0] < 1 && bombBeaten(c) > 0;
      const jb = cands.find(weak), other = pl.length === 2 && pl.find(c => c.type !== 'jokerbomb');
      if (jb && !(other && finishOver(other) > bombBeaten(jb))) { const kept = cands.filter(c => !weak(c)); if (kept.length) cands = kept; }
    }

    const baseCost = handCost(hand);
    // Lead budget (Vincent, part 20b finding 3): low cards can hardly ever beat anything, so each needs a lead of its own.
    // Count the leads the hand needs (every play that's unlikely to go out on someone else's trick, less the last one)
    // against the tricks it can expect to win. short(h) = leads still missing.
    const FEED = [0, 0, 0, 0, 0, 0, 0.05, 0.1, 0.2, 0.3, 0.45, 0.55, 0.65, 0.75, 0.85, 0.9, 1, 1];
    const feedChance = c => (FEED[c.key[0]] || 0) * (c.n <= 2 ? 1 : c.n === 3 ? 0.6 : c.n === 5 ? 0.45 : 0.1);
    const winMemo = new Map();
    const winChance = c => {
      if (E.isBomb(c)) return 0.95;
      const k = c.type + c.n + ':' + c.key.join();
      if (!winMemo.has(k)) winMemo.set(k, isWinner(c, true) ? 1 - bombOutChance() * 0.5
        : c.n === 1 ? 1 - beatChance(c) : c.key[0] >= 12 || c.n >= 5 ? 1 - followChance(c, opponents.filter(s => ctx.counts[s] > 0), 40) : 0);
      return winMemo.get(k);
    };
    const short = (h, own) => {
      let need = -1 - own, win = 0;
      for (const c of plan(h)) { const w = E.isBomb(c) || c.key[0] >= 14 || c.n >= 5 || isWinner(c, true) ? winChance(c) : 0; win += w; need += (1 - w) * (1 - feedChance(c)); }
      return Math.max(0, need - win);
    };
    const wp = target || myTeam !== 'L' ? 0 : WINPLAN.lead; // landlords' leads only: farmers won slightly fewer games with it, and following gained nothing
    const short0 = wp ? short(hand, 1) : 0;
    const scored = cands.map(c => {
      const after = removeCards(hand, c.cards);
      let cost = handCost(after);
      if (wp) cost += wp * (short(after, winChance(c)) - short0);
      const top = E.isBomb(c) ? 50 : c.key[0];
      // prefer dumping low stuff, keep strength
      cost += top * 0.012;
      if (E.isBomb(c)) cost += 1.6 + (c.type === 'jokerbomb' ? 0.8 + 0.4 * c.key[0] : 0); // joker bombs are worth saving (more so with a red joker)
      if (c.n === 1 && losesFullHouse(hand, top)) cost += POWER.fullHouse;
      // Near the end, a bigger hand that leaves one single is strong: the single can still go on someone else's lead.
      if (!E.isBomb(c) && c.n >= 2 && after.length === 1) cost -= 0.6;
      // a 2 or joker is a control card: don't spend it on a low trick unless someone is getting close
      else if (target && top >= 15 && (target.key ? target.key[0] : 0) <= 10 && nearN > 4) cost += 1.0;
      return { c, cost };
    }).sort((a, b) => a.cost - b.cost);
    lastScored = scored;

    // Shape reading (tenants): which hand sizes has each landlord led or followed happily, and which have they
    // passed on? Leading a shape = likes it; passing on a low one, or covering a low single/pair with a high one
    // = probably few left. Leading what they dislike lets tenants shed while the landlord passes or spends a bomb.
    const shapeLike = {};
    if (myTeam === 'T') {
      let n = 0, top = 0, holder = null, passes = 0;
      const add = (seat, k, v) => { if (ctx.teamOf(seat) === 'T') return; const m = shapeLike[seat] || (shapeLike[seat] = {}); m[k] = (m[k] || 0) + v; };
      for (const e of ctx.history || []) {
        if (e.ps) {
          const k = Math.max(...e.ps);
          const bomb = (e.ps.length >= 4 && e.ps.every(p => p === e.ps[0])) || (e.ps.length === 2 && e.ps.every(p => p >= 16));
          if (!n) { n = e.ps.length; if (!bomb) add(e.seat, n, 1); }
          else if (!bomb && e.ps.length === n) add(e.seat, n, n <= 2 && top <= 10 && k >= 13 ? -0.4 : 0.4);
          top = k; holder = e.seat; passes = 0;
        } else {
          // Part 39 (Vincent): passing on a low single (a 10) says they have no spare singles; the lower the card
          // they let go, the stronger the read (sliding: 9 or lower -0.7, 10 -0.59, K -0.26, A -0.15). Remembered all hand.
          const low = Math.max(0, Math.min(1, (14 - top) / 5));
          if (n && holder != null) add(e.seat, n, ctx.teamOf(holder) === ctx.teamOf(e.seat) ? -0.1 : -(0.15 + 0.55 * low));
          if (++passes >= 5) { n = 0; passes = 0; holder = null; }
        }
      }
      // By elimination (Vincent): a landlord who has passed on singles, pairs and triples but never shown a 5-card
      // hand may be waiting for one. Each other main size they've clearly passed on adds to the sizes they haven't shown.
      for (const st of Object.keys(shapeLike).map(Number)) {
        const m = shapeLike[st], w = waitPrior(m);
        for (const k of MAIN_SIZES) if (w[k]) m[k] = (m[k] || 0) + w[k];
      }
    }
    // Cost adjustment for leading an n-card hand: + if the landlords like that shape, - if they've avoided it.
    // The first landlord to act after me counts most, the bidder a bit more than the partner.
    const shapeAdj = n => {
      let v = 0;
      const firstLL = ctx.order.find(s => ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0);
      for (const st of Object.keys(shapeLike).map(Number)) {
        if (!(ctx.counts[st] > 0)) continue;
        const w = (st === firstLL ? 1 : 0.6) * (st === ctx.bidder ? 1.2 : 1);
        v += w * Math.max(-1.5, Math.min(1.5, shapeLike[st][n] || 0));
      }
      return Math.max(-1, Math.min(1, v * 0.4));
    };

    if (!target) {
      // Leading. Danger: next opponent nearly out → avoid singles/pairs they could finish on.
      // Bombs, and four + one (a bomb carrying a single), are kept back as control while other plays remain.
      const control = c => E.isBomb(c) || c.type === 'quad1';
      let pool = scored.filter(x => !control(x.c) || scored.every(y => control(y.c)));
      // Leading a lone 2 or joker (or a pair of them) just to win the lead back wastes a control
      // card, unless it's one of your last two plays.
      if (plan(hand).length > 2) pool = pool.map(x => ({ ...x, cost: x.cost + (!E.isBomb(x.c) && x.c.n <= 2 && x.c.key[0] >= 15 ? 1.5 : 0) })).sort((a, b) => a.cost - b.cost);
      // Don't lead small into an opponent who is low on cards: they can dump a card or two on it and keep going.
      // OK only early on, or with a strong follow-up of the same shape (e.g. a pair of 2s) while making a run.
      if (nearN <= 6) {
        // A follow-up: a clearly higher play of the same shape (e.g. lead 10-10 and keep J-J, or a pair of 2s).
        const followUp = (c, min = 11) => cands.some(y => y !== c && !E.isBomb(y) && y.type === c.type && y.n === c.n && y.key[0] >= Math.max(min, c.key[0] + 1) &&
          !y.cards.some(k => c.cards.some(z => z.id === k.id)));
        const smallPen = x => {
          if (E.isBomb(x.c) || x.c.n > nearN || x.c.n > 2) return 0; // they can't follow a bigger play at all, so lead it low
          const top = x.c.key[0];
          if (top >= 14) return 0;
          if ((hand.length <= 6 && followUp(x.c)) || (race && followUp(x.c, 15))) return 0;
          return (top <= 10 ? 2.2 : 1.2) * 1.5;
        };
        pool = pool.map(x => ({ ...x, cost: x.cost + smallPen(x), small: smallPen(x) > 0 })).sort((a, b) => a.cost - b.cost);
      }
      if (nearN <= 2) {
        // Never lead exactly as many cards as they have left: one higher play of that size and they're out.
        // (Into 2 cards a single is fine: it only takes them to 1, and there's still a chance to bomb.)
        const safe = pool.filter(x => x.c.n !== nearN);
        if (safe.length) pool = safe;
        else pool = pool.slice().sort((a, b) => b.c.key[0] - a.c.key[0]); // only short plays left: lead the highest
      }
      // Bigger finishing hands (part 29): leading the size a nearly-out opponent holds (e.g. a 5-card hand into a
      // landlord on 5) lets them finish over it. Weight it by the chance they go out over that very play.
      if (nearSeats.some(s => ctx.counts[s] >= 3)) {
        const pen = c => E.isBomb(c) ? 0 : nearSeats.filter(s => ctx.counts[s] >= 3 && ctx.counts[s] === c.n).reduce((t, s) => t + 6 * finishProb(c, s), 0);
        pool = pool.map(x => ({ ...x, cost: x.cost + pen(x.c) })).sort((a, b) => a.cost - b.cost);
      }
      // Sure winners first: if at most one play in the hand could be beaten, lead the winners
      // (keeping the lead each time) and finish with that last play.
      {
        const pl = plan(hand);
        const wins = pl.filter(c => isWinner(c)), losers = pl.filter(c => !E.isBomb(c) && !isWinner(c));
        // One weak play with a sure winner of the same shape (e.g. a small full house and 4 Qs + 1):
        // lead the weak one first. If anyone beats it, the winner takes the lead back.
        if (pl.length > 1 && wins.length && losers.length === 1) {
          const lo = losers[0], back = wins.find(w => w.n === lo.n && E.beats(w, lo));
          if (back) return { play: lo, why: lo.n <= 2 && lo.key[0] <= 8 ? onlyLeadWhy(lo, back) : `Lead your weaker ${E.describe(lo)} first: if anyone beats it, your ${E.describe(back)} takes the lead back.` };
        }
        if (pl.length > 1 && wins.length && losers.length <= 1) {
          // Part 34 (Vincent): a bet winner (a 2 with one joker still out) isn't sure. Lead the real sure winners first;
          // once only bets and one loser are left, lead the loser if it's the bigger shape (e.g. a long straight): it can
          // only ever go as a lead, while a single or pair can still go out later on someone else's lead.
          // Vincent: "winners" ignore bombs, and opponents will bomb a nearly-out player's winner. So with a bomb
          // likely out (bombOutChance > 0.1), even a real sure winner isn't sure: lead the big loser first too.
          const sure = wins.filter(c => isWinner(c, true)), bo = bombOutChance();
          if (losers.length === 1 && (!sure.length || bo > 0.1) && losers[0].n > Math.max(...wins.map(c => c.n))) {
            const lo = losers[0], bet = wins.sort((a, b) => b.n - a.n)[0];
            const risk = !sure.length && bo > 0.1 ? 'a higher card is still out and a bomb may be too' : !sure.length ? 'a higher card is still out' : 'a bomb may still be out';
            return { play: lo, why: `Lead your ${E.describe(lo)} while you hold the lead: a hand that big can only go as a lead. Your ${E.describe(bet)} isn't sure (${risk}), but it can still go out on someone else's play.` };
          }
          const w = (sure.length ? sure : wins).sort((a, b) => b.n - a.n)[0];
          return { play: w, why: losers.length ? `Nobody can beat your ${E.describe(w)}: lead your sure winners, then finish with your last play.` : `Nobody can beat your ${E.describe(w)}: lead your sure winners to go out.` };
        }
      }
      // Helper: the runner is down to 1 or 2 cards. Lead my lowest play of that size (or a low single into 2)
      // so they can go out, or at least shed, on it. Not if a landlord is just as close: they'd go out on it.
      // Runner sits right after me with a few cards: lead low so they can shed (no landlord plays in between).
      if (helper && HELP.feedNext && ctx.order[0] === runner && ctx.counts[runner] > 2 && ctx.counts[runner] <= 5 && nearN > 3 && hand.length > 2) {
        const f = scored.filter(x => !E.isBomb(x.c) && x.c.n === 1 && x.c.key[0] <= 11).sort((a, b) => a.c.key[0] - b.c.key[0])[0];
        if (f) return { play: f.c, why: `${nm(runner)} plays next and is close to going out: lead low so they can shed a card.` };
      }
      // Bug report g10 (Vincent): even with a landlord nearly out, feed a runner who plays right after me (no opponent
      // with cards in between) when they very likely beat my lowest play: they go out before the landlord acts.
      const runnerNext = ctx.order.find(s => ctx.counts[s] > 0) === runner;
      // Bug report g50 (Vincent): Nick led 66 with Vincent (teammate) on 1 card and a landlord on 1 card after him. A pair
      // gives the runner no chance at all; a low single does, if the runner acts before every landlord who could go out on
      // that size (a landlord between may still cover it, but a farmer between can take it and lead lower).
      const kR = ctx.counts[runner], ri = ctx.order.indexOf(runner);
      const runnerFirst = HELP.feedFirst && ri >= 0 && nearSeats.filter(s => ctx.counts[s] <= kR).every(s => ctx.order.indexOf(s) > ri);
      // Bug report g87 (Vincent): Nick held 5 7 8 9 AAA and led A A for May's last 2 cards. That broke his triple, and May
      // could hardly beat it (she had just passed on 5 5). Then lead the lowest single instead (it still takes them to 1
      // card), or if that would break up the hand too, fall through to the normal leads.
      const feedPlay = (k, low) => {
        const same = low(k), one = k === 2 ? low(1) : null;
        if (!FEED2.on || k !== 2 || !same) return same || one;
        const cheapest = Math.min(...scored.filter(x => !E.isBomb(x.c) && x.c.n <= 2).map(x => x.cost)), free = x => x.cost <= cheapest + 0.3;
        const breaksSet = !free(same) && hand.filter(c => c.p === same.c.key[0]).length >= 3;
        if (!breaksSet && !cantPair(runner, same.c) && finishChance(same.c, 2) >= FEED2.min) return same;
        return one && free(one) ? one : null;
      };
      if (helper && HELP.feed && ctx.counts[runner] <= 2 && (nearN > 2 || runnerNext || runnerFirst) && hand.length > 1) {
        const k = ctx.counts[runner];
        // Lowest first, but a play that doesn't break a set (the 7 rather than a 6 out of 66) unless it's much higher.
        const low = n => { const xs = scored.filter(x => !E.isBomb(x.c) && x.c.n === n && ['single', 'pair'].includes(x.c.type) && x.c.key[0] < 15);
          const mc = Math.min(...xs.map(x => x.cost)), v = x => x.c.key[0] + (x.cost > mc + 0.3 ? 3 : 0);
          return xs.sort((a, b) => v(a) - v(b))[0]; };
        const f = feedPlay(k, low);
        if (f && (nearN > 2 || finishProb(f.c, runner) >= 0.6 - 0.1 * aggr)) return { play: f.c, why: `${nm(runner)} has ${k} card${k > 1 ? 's' : ''} left: lead your lowest ${f.c.n === 1 ? 'single' : 'pair'} so they can follow and go out.` };
      }
      // Near the end: lead the biggest hand that leaves just one single (e.g. 9-10-J-Q-K-A, keeping a K).
      // Big hands can only go out on your own lead; a single can still follow someone else's.
      if (hand.length <= 14) { // any size: a 10-card hand + a single 2 → lead the 10-card hand, keep the 2
        const big = cands.filter(c => !E.isBomb(c) && c.n >= 2 && c.n === hand.length - 1 && (nearN > 2 || c.n > nearN))
          .sort((a, b) => removeCards(hand, b.cards)[0].p - removeCards(hand, a.cards)[0].p)[0];
        if (big) return { play: big, why: 'Near the end: play the big hand and keep one single. The single can still go on someone else\'s lead.' };
      }
      // if only two plan groups left and one is a near-certain winner, play the strong one first
      const pl = plan(hand);
      if (pl.length === 2) {
        const strong = pl.find(c => E.isBomb(c) || c.key[0] >= 15);
        const other = pl.find(c => c !== strong);
        if (JBLEAD.on && strong && E.isBomb(strong) && !E.isBomb(other)) {
          const beaten = bombBeaten(strong);
          if (beaten > 0 && finishOver(other) <= beaten) return { play: other, why: `Two plays left: lead your ${lc(E.describe(other))} and keep your ${lc(E.describe(strong))}. If anyone beats it, bomb and you're out; led first, the bomb could be beaten by a bigger one.` };
        }
        if (strong) return { play: strong, why: 'Two plays left: lead the strong one, then go out.' };
      }
      // Bug report g70 (Vincent): May held 3 777 10 10 JJJJ and led 777 alone, to keep a 5-card farmer from finishing on
      // her full house, which left 10 10, a 3 and the bomb to get rid of. Two long hands are two plays from out (the full
      // house, then JJJJ + 3). Lead the one least likely to go wrong: beaten by something the other can't beat either, or
      // an opponent finishing over it.
      if (TWO.on && hand.length >= 6) {
        const opps = opponents.filter(s => ctx.counts[s] > 0);
        const two = cands.filter(c => !E.isBomb(c) && c.n >= 3 && hand.length - c.n >= 3).map(c => ({ c, rest: E.classify(removeCards(hand, c.cards)) })).filter(x => x.rest);
        const risk = x => {
          const back = E.isBomb(x.rest) || E.beats(x.rest, x.c);
          return back ? (E.isBomb(x.rest) ? 0 : followChance(x.rest, opps, 60)) + opps.filter(s => ctx.counts[s] === x.c.n).reduce((t, s) => t + finishProb(x.c, s), 0)
            : followChance(x.c, opps, 60);
        };
        const best = two.map(x => ({ ...x, r: risk(x) })).sort((a, b) => a.r - b.r)[0];
        if (best && best.r <= TWO.risk + 0.1 * aggr) return { play: best.c, why: `Two plays left: lead your ${lc(E.describe(best.c))}, then go out with your ${lc(E.describe(best.rest))}.` };
      }
      // A tenant teammate plays next: shed my low cards. If they're not racing they'll cover it high
      // before the landlord; if they are, they can shed a low card of their own on it.
      if (HELP.on && myTeam === 'T' && !nextIsOpp && nextSeat !== undefined && nearN > 2) {
        // Singles, pairs or a plain triple: a 5-card hand suits a landlord's bomb + 1. Never break a set to do it
        // (33 out of 333 leaves a lone 3 that still has to be shed).
        const low = pool.filter(x => !control(x.c) && (x.c.n <= 2 || x.c.type === 'triple') && x.c.key[0] <= 11 && x.cost <= baseCost + 0.3)
          .map(x => ({ ...x, l: x.cost + x.c.key[0] * 0.15 + 0.6 * shapeAdj(x.c.n) })).sort((a, b) => a.l - b.l)[0];
        if (low) return { play: low.c, why: 'A teammate plays next: get rid of your low cards. They can cover it before the landlords.' };
      }
      if (guard) {
        // lead something awkward for the landlord: avoid cheap singles, favour multi-card hands
        // Which shapes has this landlord happily played on, and which have they passed on? (Public: everyone saw it.)
        // Low singles: into the bidder that's a gift; into the partner (who may only hold support) it's a fair
        // risk, and a tenant who thinks they can go out wants to shed low cards anyway.
        const lowPen = guard * (guard >= 1 ? 1.3 : 0.8) * (1 - 0.8 * ownOut);
        // Higher cards still unseen: a medium-high single (10 to A) makes the landlord spend a 2 or break up
        // jokers, while teammates after them may still beat it.
        const higherOut = c => { let k = 0; for (let p = c.key[0] + 1; p <= 17; p++) k += unseen(p); return k; };
        const gScore = x => {
          const c = x.c, n = c.n, top = c.key[0];
          let v = x.cost + shapeAdj(n) * guard;
          if (n === 1) v += top < 10 ? lowPen : top <= 14 && higherOut(c) > 0 && shapeAdj(1) < 0.25 ? -0.5 * guard : 0; // not if they've been happily playing singles
          else if (n === 5) v += 0.6 * guard; // landlords often hold a bomb + 1 to shed a low single on it
          else if (n >= 6) v -= 0.3 * guard; // few players can follow a 6+ card hand
          else v -= 0.15 * guard;
          return v;
        };
        pool = pool.map(x => ({ ...x, g: gScore(x) })).sort((a, b) => a.g - b.g);
        const pick = pool[0] || scored[0];
        const gw = pick.c.n === 1 && pick.c.key[0] >= 10 ? `lead a single they'd have to spend a high card on, and your teammates after them can still beat`
          : pick.c.n === 1 ? (ownOut >= 0.4 ? 'your hand may go out, so shed a low single' : guard < 1 ? 'they didn\'t win the bid, so their hand may only be support: shed a low single' : 'shed a low single while you can')
          : pick.c.n >= 6 ? 'lead a long hand few players can follow'
          : pick.c.key[0] < 10 && ownOut >= 0.4 ? 'your hand may go out, so shed your low cards'
          : shapeAdj(pick.c.n) < -0.1 ? `lead ${pick.c.n === 2 ? 'pairs' : 'a shape'} the landlords have been passing on`
          : `lead something they can't easily follow`;
        return { play: pick.c, why: `You play just before ${guardWho}: ${gw}.` };
      }
      if (myTeam === 'T' && !race) pool = pool.map(x => ({ ...x, cost: x.cost + 0.5 * shapeAdj(x.c.n) })).sort((a, b) => a.cost - b.cost);
      const pick = pool[0] || scored[0];
      if (myTeam === 'T' && !race && nearN > 2 && shapeAdj(pick.c.n) < -0.1 && scored[0] && scored[0].c.n !== pick.c.n)
        return { play: pick.c, why: `The landlords have been passing on ${pick.c.n === 1 ? 'singles' : pick.c.n === 2 ? 'pairs' : pick.c.n + '-card hands'}: lead that shape so farmers can shed.` };
      if (race && nearN > 2) return { play: pick.c, why: `${raceWhy}: lead your lowest cards.` };
      return { play: pick.c, why: leadReason(pick.c, nearN, topThreat != null ? ctx.counts[topThreat] : 99) };
    }

    if (!cands.length) return { play: null, why: 'Nothing in your hand beats this.' };

    const lastSeat = ctx.lastSeat;
    const partnerLeads = ctx.teamOf(lastSeat) === myTeam;

    // Block: an opponent who's nearly out could finish on this trick. Break a made hand if needed.
    // If the counted cards say they can't beat what's on the table, it's (riskily) safe to pass.
    const oppAfter = ctx.order.filter(s => ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0);
    const finishers = oppAfter.filter(s => ctx.counts[s] <= 2 ? canFinishOver(target, ctx.counts[s]) : finishProb(target, s) >= (partnerLeads ? 0.35 : 0.1) + 0.05 * aggr);
    const holdT = partnerLeads ? 0 : outIfLead(lastSeat);
    const oppHolds = !partnerLeads && (ctx.counts[lastSeat] <= 2 || (nearOut(lastSeat) && holdT >= nearThr + 0.1));
    // Aggressive gamble: an opponent holds a low play and is nearly out, but a teammate acts after me before
    // it comes back round. The safe play is to beat it; an aggressive player bets the teammate covers it.
    // Only a gamble when beating it costs something: a play that doesn't break the hand is just taken (part 39).
    const freeBeat = scored.some(x => !E.isBomb(x.c) && x.cost <= baseCost + 0.3);
    if (oppHolds && !freeBeat && !finishers.some(s => s !== lastSeat) && gamble && !E.isBomb(target) && (target.key ? target.key[0] : 0) < 13) {
      // First: can I take control here (with a play they can't beat) and win out myself? That beats any gamble.
      const winOut = scored.filter(x => E.isBomb(x.c) || isWinner(x.c)).map(x => ({ x, after: handCost(removeCards(hand, x.c.cards)) }))
        .filter(o => o.after <= 1.6).sort((p, q) => p.after - q.after || p.x.cost - q.x.cost)[0];
      if (winOut) return { play: winOut.x.c, why: 'Take control: after this, the rest of your hand can win out.' };
      const mate = ctx.order.slice(0, Math.max(0, ctx.order.indexOf(lastSeat))).find(s => ctx.teamOf(s) === myTeam && ctx.counts[s] > 0);
      // Only bet on a teammate who could plausibly cover it (less so one who already passed on a hand like this).
      // How likely the teammate covers is a read; how much the bot bets on it is its aggression (Maniac from 25%, level 7 43%).
      // v3.44 (g55, Vincent: "play to defend!"): the more likely the holder goes out from the lead, the surer the cover must be
      // (Jono passed Chucky's 10-card run, bidder left on 5 cards: out ~62% from the lead, on a 32% cover read).
      if (mate != null && coverChance(mate, target) >= 0.55 - 0.3 * aggr + 0.5 * Math.max(0, holdT - nearThr))
        return { play: null, why: 'Aggressive gamble: an opponent is nearly out, but a teammate plays after you on this trick. Keep your cards and bet they cover it.' };
    }
    if (finishers.length || oppHolds) {
      // Bug report g7 (Vincent): a teammate on 1-2 cards plays right after me (no opponent with cards between) and
      // could go out over this trick. Blocking raises the bar for them; leave it to them when they likely beat it.
      // Cautious bots need more (Rock 65%, Maniac 45%), since if the teammate can't, the opponent may finish.
      if (!partnerLeads && !E.isBomb(target)) {
        const nx = ctx.order.find(s => ctx.counts[s] > 0);
        if (nx != null && ctx.teamOf(nx) === myTeam && ctx.counts[nx] <= 2) {
          const pm = finishProb(target, nx);
          // vs blocking with my lowest non-bomb single and then leading my lowest card to them (singles only).
          let bk = 0;
          const nb = target.type === 'single' && scored.filter(x => !E.isBomb(x.c)).sort((a, b) => a.c.key[0] - b.c.key[0])[0];
          if (nb) {
            const rest = removeCards(hand, nb.c.cards), low = rest.length ? E.classify([rest.slice().sort((a, b) => a.p - b.p)[0]]) : null;
            bk = (1 - beatChance(nb.c)) * (low ? finishProb(low, nx) : 1);
          }
          if (pm >= 0.55 - 0.1 * aggr || pm > bk + 0.1 - 0.1 * aggr) return { play: null, why: `${nm(nx) === 'You' ? 'Your teammate' : nm(nx)} plays next with ${ctx.counts[nx]} card${ctx.counts[nx] > 1 ? 's' : ''} and could go out over this (~${Math.round(pm * 100)}%, more than if you block it): leave it to them.` };
        }
      }
      // Risk = chance a nearly-out opponent still finishes over my play. A bomb is worth more than any joker, never
      // its face cards (3333 is not "four low 3s"): block with a non-bomb that very likely holds, and bomb only if
      // none does. Exception (Vincent): bomb when it leaves just one lead, so I take the trick and go out.
      const risk = c => oppAfter.reduce((t, s) => t + finishProb(c, s), 0);
      // Here being beaten means the opponent goes OUT, not just a lost lead, so the ceiling doesn't rise for a bot
      // that wants the lead (part 23): 5% (Rock) to 15% (Maniac) for everyone.
      const safeRisk = 0.1 + 0.05 * aggr;
      const opts = scored.map(x => ({ ...x, r: risk(x.c), b: E.isBomb(x.c) ? 1 : 0 }));
      const outBomb = opts.filter(o => o.b && o.r <= safeRisk && plan(removeCards(hand, o.c.cards)).length <= 1)
        .sort((a, b) => a.r - b.r || a.cost - b.cost)[0];
      // A helper doesn't need the lead: block with the cheapest, lowest card that holds. A bot trying to win (wantLead)
      // prefers the higher one, which more surely holds against everyone and gives it the lead to shed.
      const safeNb = opts.filter(o => !o.b && o.r <= safeRisk).sort((a, b) => a.cost - b.cost || (wantLead >= 0.5 ? b.c.key[0] - a.c.key[0] : a.c.key[0] - b.c.key[0]))[0];
      const rest = opts.slice().sort((a, b) => a.r - b.r || a.b - b.b || b.c.key[0] - a.c.key[0]);
      const pick = outBomb || safeNb || rest[0];
      if (outBomb) return { play: pick.c, why: 'An opponent is nearly out: bomb, then lead your last play to go out.' };
      // Part 29 defence: the holder (3+ cards) could finish from the lead, but if a teammate still acts on this trick
      // before it comes back, a racer keeps its stoppers and a helper leaves a moderate threat to them rather than
      // spending a bomb or a 2/joker.
      if (!finishers.length && ctx.counts[lastSeat] >= 3 && (pick.b || pick.c.key[0] >= 15)) {
        const mateLater = ctx.order.slice(0, Math.max(0, ctx.order.indexOf(lastSeat))).find(s => ctx.teamOf(s) === myTeam && ctx.counts[s] >= target.n);
        // g59 (Vincent): the teammate must be likely to cover about as high as my stopper, not just beat the lead
        // (Nick's A on a K lets the landlord in with any 2/joker). Judge their cover against my pick one rank lower.
        const lower = E.classify(pick.c.cards.map((c, i) => ({ id: -1 - i, p: c.p > 3 ? c.p - 1 : c.p })));
        const bar = lower && E.beats(lower, target) ? lower : target;
        if (mateLater != null && (race || holdT < 0.6) && coverChance(mateLater, bar) >= 0.6 - 0.15 * aggr) return { play: null, why: `An opponent on ${ctx.counts[lastSeat]} cards could finish from the lead, but a teammate plays after you on this trick: leave it to them and keep your ${pick.b ? 'bomb' : 'top cards'}.` };
      }
      const n = oppHolds ? ctx.counts[lastSeat] : ctx.counts[finishers[0]];
      const evenIf = !pick.b && pick.cost <= baseCost + 0.3 ? '' : ', even if it breaks up your hand';
      const whyBlock = oppHolds ? `An opponent has ${n} card${n > 1 ? 's' : ''} left and holds this trick: take it${evenIf}.`
        : `An opponent with ${n} card${n > 1 ? 's' : ''} left could go out on this: block it${evenIf}.`;
      return { play: pick.c, why: pick.b ? whyBlock.replace(/: .*/, ': bomb to stop them.')
        : pick.r > 0 ? whyBlock.replace(/: .*/, `: block with your ${lc(E.describe(pick.c))}; it very likely holds, so keep your bomb.`) : whyBlock };
    }

    // Part 20b finding 4 (Vincent): a teammate who acts later on this opponent's trick could go out on it. Passing
    // keeps the bar low for them; playing raises it. But if an opponent acts between us, they'll likely cover it anyway
    // to stop my teammate, so shedding my lowest spare single/pair costs little. Weigh it, don't flag it: the teammate's
    // chance of going out on this trick if I pass vs if I shed (each times the chance the opponents between don't cover).
    if (!partnerLeads && !E.isBomb(target)) {
      const mt = ctx.order.filter(s => ctx.teamOf(s) === myTeam && ctx.counts[s] > 0)
        .map(s => ({ s, p: finishProb(target, s) })).filter(m => m.p >= 0.05).sort((a, b) => b.p - a.p)[0];
      if (mt) {
        const between = ctx.order.slice(0, ctx.order.indexOf(mt.s)).filter(s => ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0);
        // Seeded deals of the unseen cards to the opponents between: each covers with its highest play of the size
        // (blocking my teammate), so my play only matters when they can't beat it. Then the teammate's chance over the
        // bar that's left (counted cards for 1-2 cards, the shape read for more).
        const fpMemo = new Map(), fp = c => { const k = c.key.join() + '|' + c.n; if (!fpMemo.has(k)) fpMemo.set(k, finishProb(c, mt.s)); return fpMemo.get(k); };
        const pool = []; for (const p of E.ALL_POWERS) for (let i = 0; i < unseen(p); i++) pool.push(p);
        const need = between.reduce((a, s) => a + ctx.counts[s], 0);
        const mateGoes = c => {
          if (!between.length) return fp(c);
          if (pool.length < need) return 0;
          let st = (pool.length * 40503 + c.key[0] * 61 + c.n) >>> 0, t = 0;
          const rnd = () => { st = (Math.imul(st, 1103515245) + 12345) >>> 0; return st / 4294967296; };
          const N = 60;
          for (let d = 0; d < N; d++) {
            for (let i = 0; i < need; i++) { const j = i + Math.floor(rnd() * (pool.length - i)); const x = pool[i]; pool[i] = pool[j]; pool[j] = x; }
            let bar = c, k = 0;
            for (const s of between) {
              const h = pool.slice(k, k + ctx.counts[s]).map((p, i) => ({ p, id: 'm' + i, suit: '' })); k += ctx.counts[s];
              const up = E.allPlays(h, bar, { allKickers: false }).filter(x => !E.isBomb(x));
              if (up.length) bar = up.sort((a, b) => b.key[0] - a.key[0])[0];
            }
            t += fp(bar);
          }
          return t / N;
        };
        const p0 = mateGoes(target);
        const tol = Math.max(0.01, 0.04 + 0.05 * aggr);
        // Only a true spare: a play the plan makes on its own (not a card out of a pair, set or bomb), and never a 2 or joker.
        const pk = c => c.cards.map(x => x.p).sort((a, b) => a - b).join();
        const own = new Set(plan(hand).filter(d => !E.isBomb(d) && d.n === target.n).map(pk));
        const shed = scored.filter(x => !E.isBomb(x.c) && x.c.key[0] < 15 && x.cost <= baseCost + 0.3 && own.has(pk(x.c)))
          .sort((a, b) => a.c.key[0] - b.c.key[0]).find(x => p0 - mateGoes(x.c) <= tol);
        const who = nm(mt.s) === 'You' ? 'Your teammate' : nm(mt.s);
        const opp = between.length === 1 && ctx.names && ctx.names[between[0]] && ctx.names[between[0]] !== 'You' ? ctx.names[between[0]] + ' plays' : between.length === 1 ? 'an opponent plays' : 'opponents play';
        if (shed) return { play: shed.c, why: between.length ? `${who} could go out, but ${opp} before them and will likely cover this anyway: shed your ${lc(E.describe(shed.c))}.`
          : `${who} could go out on this either way: shed your ${lc(E.describe(shed.c))}.` };
        if (p0 >= 0.15) return { play: null, why: `${who} could go out on this trick: pass so you don't raise the bar for them.` };
      }
    }

    // Big bidder holding the trick: never hand them the lead.
    // Part 31: at 6-7 this covers either landlord, and the bar for spending 2s/jokers/bombs rises with the bid.
    const lordHolds = myTeam === 'T' && ctx.teamOf(lastSeat) !== myTeam;
    if ((bigBid && lastSeat === ctx.bidder) || (lordHolds && winBid >= 6)) {
      const fa = ctx.order.filter(s => ctx.teamOf(s) === myTeam);
      const lc0 = ctx.counts[lastSeat], who = lastSeat === ctx.bidder ? 'The bidder' : 'Their partner';
      // Cheapest play that takes the lead; keep 2s/jokers back unless the landlord is getting low or the bid is 6-7.
      const nb = scored.filter(x => !E.isBomb(x.c) && x.cost <= baseCost + 1 + bidDef && (x.c.key[0] < 15 || lc0 <= 8 || bidDef >= 0.75))[0];
      const whyB = lastSeat === ctx.bidder ? `The bidder bid ${winBid}` : `The landlords bid ${winBid}`;
      if (nb) return { play: nb.c, why: `${whyB}: don't let ${lastSeat === ctx.bidder ? 'them' : 'either landlord'} take the lead.` };
      const bm = scored.find(x => E.isBomb(x.c) && (x.c.type !== 'jokerbomb' || lc0 <= 8 || bidDef >= 0.75));
      const bombBar = holdBombs ? 4 + 6 * bidDef : 8 + 8 * bidDef; // bid 7: cautious bomb under 10 cards, others nearly always
      if (bm && ((!holdBombs && !fa.length) || lc0 <= bombBar)) return { play: bm.c, why: `${whyB}: bomb early so ${who.toLowerCase()} can't take control.` };
    }
    // Helper: a landlord holds the trick. Take it back (high if needed) so the tenants get the lead and I can
    // feed the runner, rather than leaving it to teammates after me.
    if (helper && HELP.block && !partnerLeads && guard < 1) guard = 1;
    // Bug report g75 (Vincent): Maz put A A on May's Q Q. A high pair is hard enough to beat: farmers don't need to beat each other's,
    // and a pair of 2s is never worth spending on one.
    const strongPair = MATEPAIR.on && target.type === 'pair' && target.key[0] >= MATEPAIR.top;
    if (partnerLeads && guard && ctx.counts[lastSeat] > 1) {
      // teammate played low and the landlord is next: raise it so they can't shed cheaply
      const tgtTop = target.key ? target.key[0] : 0;
      // Part 27 (Vincent): don't overtake a teammate who looks like they're racing (few cards, overtakes, low leads)
      // -- a sliding read; cautious bots leave it sooner. And only raise if the landlords before the trick comes
      // back could likely follow it without a bomb (a 3-pair run into a small landlord usually can't be followed).
      const mateRun = raceRead(lastSeat) >= 0.45 + 0.2 * aggr;
      const before = ctx.order.slice(0, Math.max(0, ctx.order.indexOf(lastSeat))).filter(s => ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0);
      if (mateRun && !E.isBomb(target)) return { play: null, why: `${looks(lastSeat)} like they're racing: leave their trick alone.` };
      const fc = !E.isBomb(target) && tgtTop < 13 && before.length ? followChance(target, before) : 0;
      if (fc * guard >= 0.25 && !E.isBomb(target) && tgtTop < 13 && !strongPair) {
        const raise = scored.filter(x => !E.isBomb(x.c) && !(MATEPAIR.on && x.c.type === 'pair' && x.c.key[0] >= 15) && x.c.key[0] >= 13 && x.cost <= baseCost + 0.7 * guard)
          .sort((a, b) => a.cost - b.cost)[0];
        if (raise) return { play: raise.c, why: `You play just before ${guardWho}: raise your teammate's play so they can't follow cheaply.` };
      }
    }
    // Runner's trick (and no landlord to stop cheaply): don't overtake it to set myself up.
    if (partnerLeads && helper && HELP.leave && lastSeat === runner) return { play: null, why: `${looks(runner)} closest to going out: leave their trick alone.` };
    if (partnerLeads && race && ctx.counts[lastSeat] > 2) {
      // racing: shed cards even over a teammate, as long as it doesn't break up the hand
      // ...but never spend a 2 or joker on a teammate's trick (that isn't shedding) unless it takes me out (jokers are for the landlords' cards).
      // Bug report g65: never break a bomb for it either (Alice put 9999+3 on Vincent's full house on trick 1).
      const bombIds = new Set(plan(hand).filter(c => E.isBomb(c)).flatMap(c => c.cards.map(x => x.id)));
      const shed = scored.find(x => !E.isBomb(x.c) && x.cost <= baseCost + 0.1 && !x.c.cards.some(c => bombIds.has(c.id))
        && (x.c.key[0] < 15 && !x.c.cards.some(c => c.p >= 15) || handCost(removeCards(hand, x.c.cards)) <= 1));
      if (shed) return { play: shed.c, why: `${raceWhy}: shed cards even on your teammate's trick.` };
      // Early on nobody knows who's racing, so a 2 (never a joker) on a teammate's trick is fine to win the lead and
      // then shed low cards (e.g. 3s). Only while the landlords still have plenty of cards; aggressive players go later.
      const lowLead = plan(hand).some(c => !E.isBomb(c) && c.n <= 2 && c.key[0] <= 6);
      if (lowLead && minOpp >= 10 - 3 * Math.max(0, aggr)) {
        const two = scored.find(x => !E.isBomb(x.c) && x.c.key[0] === 15 && !(MATEPAIR.on && x.c.type === 'pair') && !x.c.cards.some(c => c.p >= 16) && x.cost <= baseCost + 0.6);
        if (two) return { play: two.c, why: `${raceWhy}: take the lead with your ${E.describe(two.c)} so you can shed your low cards next.` };
      }
    }
    if (partnerLeads) {
      // let the teammate win the trick, unless we can almost go out cheaply
      const cheap = scored.find(x => !E.isBomb(x.c) && x.cost <= baseCost - 1 && removeCards(hand, x.c.cards).length <= 3);
      if (cheap && ctx.counts[lastSeat] > 3) return { play: cheap.c, why: 'Your teammate is winning, but this sets you up to go out.' };
      // v3.43 (bug report g55): a teammate's low play that a landlord will likely beat anyway is a free chance to shed a
      // spare (a plan combo of its own, no 2/joker/bomb) that leaves my hand better off. It also raises the bar for the landlords.
      // Not when the teammate looks like they're racing (left alone above) or is nearly out (they want to win it).
      if (TSHED.on && myTeam === 'T' && !strongPair && !E.isBomb(target) && ctx.counts[lastSeat] > 2 && raceRead(lastSeat) < 0.45 + 0.2 * aggr) {
        const lords = ctx.order.filter(s => ctx.teamOf(s) !== myTeam && ctx.counts[s] > 0);
        const fcL = lords.length ? followChance(target, lords) : 0;
        const pk = c => c.cards.map(x => x.p).sort((a, b) => a - b).join();
        const own = new Set(plan(hand).filter(d => !E.isBomb(d) && d.n === target.n).map(pk));
        const gain = TSHED.gain - TSHED.aggr * aggr;
        const sp = scored.filter(x => !E.isBomb(x.c) && x.c.key[0] < 15 && !x.c.cards.some(c => c.p >= 15)
          && x.cost <= baseCost - gain && own.has(pk(x.c))).sort((a, b) => a.c.key[0] - b.c.key[0])[0];
        if (sp && fcL >= TSHED.fc) return { play: sp.c, why: `A landlord will likely beat your teammate's play anyway: shed your spare ${lc(E.describe(sp.c))} on it for free.` };
      }
      return { play: null, why: 'Your teammate is winning this trick, so pass.' };
    }

    const racerHolds = ctx.teamOf(lastSeat) !== myTeam && ctx.counts[lastSeat] <= 10 && raceRead(lastSeat) >= 0.55 + 0.2 * aggr + (race ? 0.2 : 0);
    const danger = (ctx.teamOf(lastSeat) !== myTeam && nearOut(lastSeat)) || nearN <= 3 || racerHolds || (guard >= 1 && ctx.counts[ctx.bidder] <= 6);
    const racingOnly = racerHolds && !nearOut(lastSeat) && nearN > 3; // racing read, not a low card count
    const nonBomb = scored.filter(x => !E.isBomb(x.c));
    const bombs = scored.filter(x => E.isBomb(x.c));
    // friendly players still to act after me who might cover
    const friendsAfter = ctx.order.filter(s => ctx.teamOf(s) === myTeam && s !== ctx.me);

    // Bug report g70 (Vincent): Alice (farmer) put 2 2 on the partner's K K "to block the bidder" sitting after her, then had
    // nothing better to lead than 5 5, straight into him. The bidder won't beat his own partner's play, so there was
    // nothing to block. Keep 2s and jokers for a landlord who is close to going out, or for what the bidder plays himself,
    // when a teammate can still cover this trick and my own hand wouldn't finish from the lead.
    if (SAVE.on && myTeam === 'T' && nextSeat === ctx.bidder && lastSeat !== nextSeat && ctx.teamOf(lastSeat) !== myTeam && ctx.counts[lastSeat] >= SAVE.min && !danger && nonBomb.length && nonBomb.every(x => x.c.key[0] >= 15)) {
      const mates = friendsAfter.filter(s => ctx.counts[s] > 0 && ctx.order.indexOf(s) < ctx.order.indexOf(lastSeat));
      const cover = 1 - mates.reduce((p, s) => p * (1 - coverChance(s, target)), 1);
      const left = plan(removeCards(hand, nonBomb[0].c.cards)).filter(c => !E.isBomb(c) && !isWinner(c)).length;
      if (left >= 3 && cover >= SAVE.cover - 0.15 * aggr) return { play: null, why: `${nm(nextSeat)} won't beat their own partner's play, so there's nothing to block: keep your ${E.describe(nonBomb[0].c).replace(/^./, x => x.toLowerCase())} for what they play next. A teammate can still take this.` };
    }
    if (nonBomb.length && guard) {
      // block: among reasonable options take the highest, so the landlord has to spend big
      // Block high, but don't spend 2s/jokers on a cheap trick while the bidder still has lots of cards.
      const spendTop = danger || ctx.counts[ctx.bidder] <= 8;
      const ok = nonBomb.filter(x => x.cost <= nonBomb[0].cost + 0.5 * guard && (spendTop || x.c.key[0] < 15));
      const block = ok.sort((a, b) => b.c.key[0] - a.c.key[0])[0];
      if (block && block.cost <= baseCost + 1.2 + guard) return { play: block.c, why: `You play just before ${guardWho}: block them with a high play.` };
    }
    if (nonBomb.length) {
      const best = nonBomb[0];
      const breaks = best.cost > baseCost + 0.3;
      const tgtTop = target.key ? target.key[0] : 0;
      if (race && best.cost <= baseCost + 0.6) return { play: best.c, why: `${raceWhy}: take the lead so you can keep shedding.` };
      // Bug report g69 (Vincent): Maz broke her 9-card straight (one play from going out) to beat a racing farmer's
      // 6-card straight, leaving 2 3 4 she could never shed. On a racing read only (not a low card count), keep a hand
      // that's close to going out, or leave it to a teammate who acts later and can likely cover it.
      if (breaks && racingOnly) {
        const nowN = plan(hand).length, afterN = plan(removeCards(hand, best.c.cards)).length;
        if (nowN <= 2 && afterN > nowN) return { play: null, why: `Beating this would break up a hand that's ${nowN === 1 ? 'one play' : 'two plays'} from going out: keep it and wait for the lead.` };
        const mateCov = friendsAfter.filter(s => ctx.counts[s] > 0).find(s => coverChance(s, target) >= 0.6 - 0.15 * aggr);
        if (mateCov != null) return { play: null, why: `An opponent looks like they're racing, but a teammate after you can likely beat this: keep your hand whole.` };
      }
      if (!breaks || danger || tgtTop >= 13) return { play: best.c, why: !breaks ? followWhy(hand, best.c) : racingOnly ? 'An opponent looks like they\'re racing, so contest it even if it breaks a set.' : danger ? 'An opponent is close to going out, so contest it even if it breaks a set.' : 'A high play is on the table: contest it now even if it breaks a set, or they keep the lead.' };
      if (friendsAfter.length && !danger) return { play: null, why: 'Beating this would break up your hand; teammates still get a chance.' };
      if (best.cost <= baseCost + 1.2) return { play: best.c, why: 'Take control of the trick.' };
      return { play: null, why: 'Beating this would cost too much; pass.' };
    }
    if (bombs.length) {
      // A bomb that leaves one play goes out: win the trick, then lead the rest (bug report g41: Mandy 5 sj BJ passed a K).
      const outNow = bombs.find(x => plan(removeCards(hand, x.c.cards)).length <= 1);
      if (outNow) return { play: outNow.c, why: 'Bomb, then lead your last play to go out.' };
      // Only the bomb itself is left to play (a split was ruled out above) and the holder isn't close to going out: passing wins as often
      // (82% v 81% over 320 deals from Mandy's seat; the split pair 69%) and keeps the bomb.
      if (splitCut && outIfLead(lastSeat) < 0.2 && nearN > 4) return { play: null, why: `Don't break up your ${lc(E.describe(bombs[0].c))} for a play that won't hold: pass and keep the bomb.` };
      const b = bombs[bombs.length > 1 ? 0 : 0];
      // A racing read alone (not a low card count) isn't worth a bomb: over 2107 landlord spots played out both ways, bombing on it won
      // 42.5%, passing 46.2%. Bomb only if my own hand is strong enough below.
      const raceSave = racingOnly && 'An opponent looks like they\'re racing, but they still have cards to get rid of: keep your bomb until they\'re closer to going out.';
      const afterCost = handCost(removeCards(hand, b.c.cards)) + (myTeam === 'L' ? WINPLAN.hold : 0);
      if (b.c.type === 'jokerbomb') {
        // Save joker bombs: only for stopping someone who's making a move, or when the rest of the hand is strong.
        if (danger && !racingOnly) return { play: b.c, why: 'An opponent is making a move: this is what the joker bomb is for.' };
        if (afterCost <= 1.5 - 0.5 * cautious || (race && afterCost <= 2 - cautious)) return { play: b.c, why: 'The rest of your hand is strong: joker bomb to take control and finish.' };
        return { play: null, why: raceSave || 'Save the joker bomb. Use it to stop someone making a move, or when the rest of your hand is strong.' };
      }
      if (race && afterCost <= (oppNoBomb ? 4 : 3.5) - 2 * cautious) return { play: b.c, why: `${raceWhy}: bomb to take control and run out your hand.` };
      if ((danger && !racingOnly) || afterCost <= 2.5 - 1.5 * cautious || (!holdBombs && !friendsAfter.length && ctx.counts[lastSeat] <= 6) || (!holdBombs && guard >= 1 && ctx.teamOf(lastSeat) !== myTeam && ctx.counts[ctx.bidder] <= 8)) return { play: b.c, why: danger && !racingOnly ? 'An opponent is nearly out: bomb to stop them.' : 'Bomb to take control and run out your hand.' };
      return { play: null, why: raceSave || 'Save your bomb for when an opponent is close to going out.' };
    }
    return { play: null, why: 'Pass.' };
  }

  // Why a follow that doesn't weaken the hand is fine. It isn't always "cards you would play anyway": it can take cards out of a
  // made hand (3+ cards) and leave as many plays as before. Say which hand it breaks then.
  function followWhy(hand, c) {
    const pl = plan(hand);
    if (plan(removeCards(hand, c.cards)).length < pl.length) return 'Beats it using cards you would play anyway.';
    // Take the played ranks from the plan's loose cards first, then from its made hands.
    const need = E.countMap(c.cards);
    let broken = null;
    for (const q of pl.slice().sort((a, b) => a.n - b.n)) {
      let used = 0;
      for (const x of q.cards) if (need[x.p] > 0) { need[x.p]--; used++; }
      if (used && used < q.n) broken = q;
    }
    if (!broken) return 'Beats it, and the rest of your hand stays about as strong.';
    const d = E.describe(broken);
    return `Beats it. It breaks up your ${d.charAt(0).toLowerCase() + d.slice(1)}, but the rest of your hand stays about as strong.`;
  }

  // Part 20b finding 2 (Vincent): a low single or pair hardly ever beats anyone else's play, so it only gets out as a
  // lead. That is the reason to lead it, not hoping a K or A wins the lead back (someone nearly always has a 2 or joker).
  function onlyLeadWhy(c, back) {
    const d = E.describe(c), t = d.charAt(0).toLowerCase() + d.slice(1);
    return `Lead your ${t} while you have the lead: it can hardly ever beat anyone else's play, so leading it is the only way to get rid of it.`
      + (back ? ` If anyone beats it, your ${E.describe(back)} can take the lead back.` : '');
  }

  function leadReason(c, minOpp, topN = 99) {
    if (minOpp > 2 && topN >= 5 && topN <= 8 && c.n !== topN) return `An opponent on ${topN} cards could finish on one ${topN}-card play, so lead a different size.`;
    if (minOpp <= 2) return 'An opponent is nearly out, so lead something they can\'t easily follow.';
    if (['straight', 'pairrun', 'airplanepairs', 'fullhouse'].includes(c.type)) return 'Lead a long combo to shed many cards at once.';
    if (c.n <= 2 && c.key[0] <= 8) return onlyLeadWhy(c);
    return 'Lead your weakest set to get rid of it early.';
  }

  return { plan, handCost, strength, bid, bidAdvice, bidWhy, kittyWhy, kittyCount, splitKitty, choosePlay, removeCards, LOOK, HELP, TSHED, WINPLAN, SAVE, TWO, KEEP, POWER, SPLIT, JBLEAD, MATEPAIR, FEED2 };
})();
if (false) module.exports = AI;

