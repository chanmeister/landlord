/* ===== Engine: cards, combos, rules (house rules for 6-player Landlord) ===== */
const Engine = (() => {
  // power: 3..13 = 3..K, 14 = A, 15 = 2, 16 = black joker, 17 = red joker
  const BJ = 16, RJ = 17;
  const LABEL = {3:'3',4:'4',5:'5',6:'6',7:'7',8:'8',9:'9',10:'10',11:'J',12:'Q',13:'K',14:'A',15:'2',16:'BJ',17:'RJ'};
  const SUITS = ['♠', '♥', '♣', '♦'];
  const ALL_POWERS = [3,4,5,6,7,8,9,10,11,12,13,14,15,16,17];
  const COPIES = p => (p >= 16 ? 2 : 8);

  function buildDeck() {
    const cards = [];
    let id = 0;
    for (let d = 0; d < 2; d++) {
      for (let p = 3; p <= 15; p++) for (const s of SUITS) cards.push({ id: id++, p, suit: s });
      cards.push({ id: id++, p: BJ, suit: 'J' });
      cards.push({ id: id++, p: RJ, suit: 'J' });
    }
    return cards; // 108
  }

  function shuffle(a, rnd = Math.random) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  const sortCards = cs => cs.slice().sort((a, b) => a.p - b.p || (a.id - b.id));

  function countMap(cards) {
    const m = {};
    for (const c of cards) m[c.p] = (m[c.p] || 0) + 1;
    return m;
  }

  // Sequence positions: A can sit at 1 (before 2) or 14 (after K). 2 sits at 2. No wrapping.
  const POS_TO_P = { 1: 14, 2: 15, 14: 14 };
  const posP = pos => POS_TO_P[pos] || pos;

  function isConsecutive(powers) {
    if (powers.some(p => p >= 16)) return false;
    const set = new Set(powers);
    if (set.size !== powers.length) return false;
    for (const aPos of [1, 14]) {
      const pos = powers.map(p => (p === 14 ? aPos : p === 15 ? 2 : p)).sort((a, b) => a - b);
      let ok = true;
      for (let i = 1; i < pos.length; i++) if (pos[i] !== pos[i - 1] + 1) { ok = false; break; }
      if (ok) return true;
    }
    return false;
  }

  const descKey = powers => powers.slice().sort((a, b) => b - a);

  // Bomb strength: count first, then rank. BB jokers above all; RB/RR jokers top & unbeatable.
  function bombValue(n, p) { return n * 100 + p; }

  /* classify(cards) -> combo or null
     combo = { type, n (cards), len (units), key[], bomb (value)?, cards } */
  function classify(cards) {
    const n = cards.length;
    if (!n) return null;
    const cm = countMap(cards);
    const ps = Object.keys(cm).map(Number);
    const counts = ps.map(p => cm[p]);
    const mk = (type, key, extra = {}) => ({ type, n, key, cards, ...extra });

    // Joker bomb
    if (n === 2 && ps.every(p => p >= 16)) {
      const reds = cm[RJ] || 0;
      return mk('jokerbomb', [reds], { bomb: 10000 * (reds + 1), name: reds === 2 ? 'Red joker bomb' : reds === 1 ? 'Red+black joker bomb' : 'Black joker bomb' });
    }
    if (n === 1) return mk('single', [ps[0]]);
    if (ps.length === 1) {
      const p = ps[0];
      if (p >= 16) return null;
      if (n === 2) return mk('pair', [p]);
      if (n === 3) return mk('triple', [p]);
      if (n >= 4) return mk('bomb', [n, p], { bomb: bombValue(n, p) });
    }
    if (ps.some(p => p >= 16)) {
      // jokers only allowed as the kicker of 4+1
      if (n === 5 && ps.length === 2) {
        const q = ps.find(p => cm[p] === 4);
        if (q && q < 16) return mk('quad1', [q]);
      }
      return null;
    }
    // Full house: triple + pair
    if (n === 5 && ps.length === 2) {
      const t = ps.find(p => cm[p] === 3), pr = ps.find(p => cm[p] === 2);
      if (t && pr) return mk('fullhouse', [t]);
      const q = ps.find(p => cm[p] === 4), s = ps.find(p => cm[p] === 1);
      if (q && s) return mk('quad1', [q]);
    }
    // Straight
    if (n >= 5 && n <= 13 && counts.every(c => c === 1) && isConsecutive(ps)) return mk('straight', descKey(ps), { len: n });
    // Pair run
    if (n >= 6 && n % 2 === 0 && counts.every(c => c === 2) && isConsecutive(ps)) return mk('pairrun', descKey(ps), { len: n / 2 });
    // Consecutive triples (bare)
    if (n >= 6 && n % 3 === 0 && counts.every(c => c === 3) && isConsecutive(ps)) return mk('airplane', descKey(ps), { len: n / 3 });
    // Airplane + pairs (consecutive triples, plus one pair per triple)
    if (n >= 10 && n % 5 === 0) {
      const k = n / 5;
      const trips = ps.filter(p => cm[p] === 3), pairs = ps.filter(p => cm[p] === 2);
      if (trips.length === k && pairs.length === k && isConsecutive(trips)) return mk('airplanepairs', descKey(trips), { len: k });
    }
    return null;
  }

  function lexGreater(a, b) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
    return false;
  }

  const isBomb = c => c && (c.type === 'bomb' || c.type === 'jokerbomb');

  // Does combo a beat combo b?
  function beats(a, b) {
    if (!a) return false;
    if (!b) return true;
    if (isBomb(a) && !isBomb(b)) return true;
    if (!isBomb(a) && isBomb(b)) return false;
    if (isBomb(a) && isBomb(b)) {
      return a.bomb > b.bomb; // BB < RB < RR; equal bombs never beat each other
    }
    // Long hands, any length (same number of cards): pair run beats a straight; triples + pairs beat both; bare consecutive triples beat all.
    const TIERRUN = { straight: 1, pairrun: 2, airplanepairs: 3, airplane: 4 };
    if (a.n === b.n && a.n >= 6 && a.type !== b.type && TIERRUN[a.type] && TIERRUN[b.type]) return TIERRUN[a.type] > TIERRUN[b.type];
    // 5-card house rule: four + one beats any full house or straight; full house beats any straight.
    const TIER5 = { straight: 1, fullhouse: 2, quad1: 3 };
    if (a.n === 5 && b.n === 5 && a.type !== b.type && TIER5[a.type] && TIER5[b.type]) return TIER5[a.type] > TIER5[b.type];
    if (a.type !== b.type || a.n !== b.n) return false;
    return lexGreater(a.key, b.key);
  }

  const TYPE_NAME = { single: 'Single', pair: 'Pair', triple: 'Triple', fullhouse: 'Full house', quad1: 'Four + one', straight: 'Straight', pairrun: 'Pair run', airplane: 'Consecutive triples', airplanepairs: 'Triples + pairs', bomb: 'Bomb', jokerbomb: 'Joker bomb' };
  function describe(c) {
    if (!c) return '';
    if (c.type === 'jokerbomb') return c.name;
    if (c.type === 'bomb') return `${c.key[0]}× ${LABEL[c.key[1]]} bomb`;
    if (['straight', 'pairrun', 'airplane', 'airplanepairs'].includes(c.type)) return `${TYPE_NAME[c.type]} (${c.len})`;
    if (c.type === 'single') return `Single ${LABEL[c.key[0]]}`;
    if (c.type === 'triple') return `Triple ${LABEL[c.key[0]]}s`;
    return `${TYPE_NAME[c.type]} of ${LABEL[c.key[0]]}${c.type === 'quad1' ? '' : 's'}`;
  }

  /* ---- Candidate generation ---- */
  function groups(hand) {
    const g = {};
    for (const c of sortCards(hand)) (g[c.p] = g[c.p] || []).push(c);
    return g;
  }

  // Runs of positions where each rank has >= need copies; returns arrays of powers.
  function runs(g, need, minLen, maxLen = 13) {
    const out = [];
    for (let s = 1; s <= 14; s++) {
      const ps = [];
      for (let pos = s; pos <= 14 && ps.length < maxLen; pos++) {
        const p = posP(pos);
        if (ps.includes(p)) break;
        if ((g[p] || []).length < need) break;
        ps.push(p);
        if (ps.length >= minLen) out.push(ps.slice());
      }
    }
    return out;
  }

  // All legal plays from hand (optionally filtered to those beating target).
  function allPlays(hand, target = null, opts = {}) {
    const g = groups(hand);
    const P = Object.keys(g).map(Number).sort((a, b) => a - b);
    const res = [];
    const push = cards => { const c = classify(cards); if (c && beats(c, target)) res.push(c); };
    const want = t => !target || target.type === t || true;
    // singles / pairs / triples
    for (const p of P) {
      push([g[p][0]]);
      if (p < 16 && g[p].length >= 2) push(g[p].slice(0, 2));
      if (p < 16 && g[p].length >= 3) push(g[p].slice(0, 3));
    }
    // full houses (triple + lowest usable pair per triple, plus all pairs if responding)
    for (const t of P) {
      if (t >= 16 || g[t].length < 3) continue;
      for (const q of P) {
        if (q === t || q >= 16 || g[q].length < 2) continue;
        push([...g[t].slice(0, 3), ...g[q].slice(0, 2)]);
        if (!opts.allKickers) break;
      }
    }
    // four + one
    for (const t of P) {
      if (t >= 16 || g[t].length < 4) continue;
      for (const q of P) {
        if (q === t) continue;
        push([...g[t].slice(0, 4), g[q][0]]);
        if (!opts.allKickers) break;
      }
    }
    // sequences
    for (const r of runs(g, 1, 5)) push(r.map(p => g[p][0]));
    for (const r of runs(g, 2, 3)) push(r.flatMap(p => g[p].slice(0, 2)));
    for (const r of runs(g, 3, 2)) {
      const trip = r.flatMap(p => g[p].slice(0, 3));
      push(trip);
      const pairPs = P.filter(p => !r.includes(p) && p < 16 && g[p].length >= 2);
      if (pairPs.length >= r.length) push([...trip, ...pairPs.slice(0, r.length).flatMap(p => g[p].slice(0, 2))]);
    }
    // bombs
    for (const p of P) {
      if (p >= 16) continue;
      for (let k = 4; k <= g[p].length; k++) push(g[p].slice(0, k));
    }
    const bj = g[BJ] || [], rj = g[RJ] || [];
    if (bj.length >= 2) push(bj.slice(0, 2));
    if (bj.length && rj.length) push([bj[0], rj[0]]);
    if (rj.length >= 2) push(rj.slice(0, 2));
    return res;
  }

  // Ranks in the hand that can be part of a play beating the target (for highlighting). The spare card of a four + one
  // is left out: any card fits there, so it would light up the whole hand.
  function playableRanks(hand, target) {
    const out = new Set(), have = groups(hand);
    for (const c of allPlays(hand, target, { allKickers: true })) {
      if (c.type === 'quad1') { out.add(c.key[0]); continue; }
      const used = new Set(c.cards.map(x => x.p));
      used.forEach(p => out.add(p));
      if (c.type === 'airplanepairs') { // allPlays only lists the lowest pairs: any other pair goes with these triples too
        const t3 = [...used].filter(p => c.cards.filter(x => x.p === p).length === 3);
        for (const p of Object.keys(have).map(Number)) if (p < 16 && !t3.includes(p) && have[p].length >= 2) out.add(p);
      }
    }
    return out;
  }

  return { playableRanks, BJ, RJ, LABEL, SUITS, ALL_POWERS, COPIES, buildDeck, shuffle, sortCards, countMap, classify, beats, isBomb, describe, allPlays, groups, runs, isConsecutive, TYPE_NAME };
})();
if (false) module.exports = Engine;

