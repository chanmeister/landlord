/* ===== Game: state machine for one hand (deal → bid → kitty → play → score) ===== */
const Game = (() => {
  const E = (typeof Engine !== 'undefined') ? Engine : require('./engine.js');
  const N = 6;

  function create({ dir = 1, firstBidder = 0, rnd = Math.random } = {}) {
    const deck = E.shuffle(E.buildDeck(), rnd);
    const hands = [];
    for (let s = 0; s < N; s++) hands.push(E.sortCards(deck.slice(s * 17, s * 17 + 17)));
    return {
      dir, firstBidder, hands, initialHands: hands.map(h => h.slice()), kitty: deck.slice(102), dealOrder: deck, // the middle stays in shuffled order: whoever takes from it gets random cards
      phase: 'bidding', turn: firstBidder, bids: [], passRun: 0, highBid: 0, bidder: null, partner: null,
      target: null, lastSeat: null, passes: 0, lastAction: {}, played: [], winner: null, scores: null,
      kittyKeep: null,
    };
  }

  const next = (g, s) => (s + g.dir + N) % N;
  const team = (g, s) => (g.bidder === null ? null : (s === g.bidder || s === g.partner) ? 'L' : 'T');
  const partnerOf = s => (s + 3) % N;

  // seats who act after `s`, in order, excluding s
  function orderAfter(g, s) { const o = []; let t = next(g, s); while (t !== s) { o.push(t); t = next(g, t); } return o; }

  // Bidding goes round until, after the last bid, everyone else passes. Passing doesn't knock you out.
  function placeBid(g, seat, amount) {
    if (g.phase !== 'bidding' || seat !== g.turn) throw new Error('not your bid');
    if (amount && (amount <= g.highBid || amount < 3 || amount > 7)) amount = 0;
    g.bids.push({ seat, amount });
    g.lastAction[seat] = { bid: amount };
    if (amount) { g.highBid = amount; g.bidder = seat; g.passRun = 0; } else g.passRun++;
    const done = amount === 7 || (g.bidder !== null && g.passRun >= N - 1);
    // Everyone sits on an implicit bid of 2: if nobody bids 3, whoever opened the bidding takes it at 2.
    // House rule: a bid of 2 is an automatic win for the opener and their partner, with no hand played.
    if (g.bidder === null && g.passRun >= N) {
      g.bidder = g.firstBidder; g.highBid = 2; g.defaultBid = true; g.autoWin = true;
      g.partner = partnerOf(g.bidder);
      g.winner = g.bidder; g.phase = 'over'; g.turn = null;
      g.scores = score(g);
      return 'over';
    }
    if (done) {
      g.partner = partnerOf(g.bidder);
      g.phase = 'kitty';
      g.turn = g.bidder;
      return 'kitty';
    }
    g.turn = next(g, seat);
    return 'bidding';
  }

  // Kitty is face down: bidder takes the top `k` cards (1..5), partner gets the rest.
  function applyKitty(g, k) {
    if (k < 1 || k > g.kitty.length - 1) throw new Error('take 1–5');
    const keep = g.kitty.slice(0, k), give = g.kitty.slice(k);
    g.hands[g.bidder] = E.sortCards([...g.hands[g.bidder], ...keep]);
    g.hands[g.partner] = E.sortCards([...g.hands[g.partner], ...give]);
    g.kittyKeep = { bidder: keep, partner: give };
    g.phase = 'play';
    g.turn = g.bidder;
    g.lastAction = {};
  }

  // cards: array of card objects (must be in hand) or null for pass. Returns {ok, err, event}
  function play(g, seat, cards) {
    if (g.phase !== 'play' || seat !== g.turn) return { ok: false, err: 'Not your turn' };
    if (!cards || !cards.length) {
      if (!g.target) return { ok: false, err: 'You must lead a hand' };
      g.passes++;
      g.lastAction[seat] = { pass: true };
      g.played.push({ seat, pass: true });
      g.turn = next(g, seat);
      if (g.passes >= N - 1) { // everyone else passed: trick won
        g.turn = g.lastSeat; g.target = null; g.passes = 0;
        return { ok: true, event: 'trickWon', seat: g.lastSeat };
      }
      return { ok: true, event: 'pass' };
    }
    const ids = new Set(cards.map(c => c.id));
    const handIds = new Set(g.hands[seat].map(c => c.id));
    if ([...ids].some(id => !handIds.has(id))) return { ok: false, err: 'Cards not in hand' };
    const combo = E.classify(cards);
    if (!combo) return { ok: false, err: 'Not a valid hand' };
    if (g.target && !E.beats(combo, g.target)) return { ok: false, err: `Doesn't beat ${E.describe(g.target)}` };
    g.hands[seat] = g.hands[seat].filter(c => !ids.has(c.id));
    g.target = combo; g.lastSeat = seat; g.passes = 0;
    g.lastAction[seat] = { combo };
    g.played.push({ seat, combo });
    if (!g.hands[seat].length) {
      g.winner = seat; g.phase = 'over';
      g.scores = score(g);
      return { ok: true, event: 'over', combo };
    }
    g.turn = next(g, seat);
    return { ok: true, event: 'play', combo };
  }

  function score(g) {
    const lWin = team(g, g.winner) === 'L';
    const b = g.highBid;
    const out = {};
    for (let s = 0; s < N; s++) {
      const isL = team(g, s) === 'L';
      out[s] = isL ? (lWin ? 2 * b : -2 * b) : (lWin ? -b : b);
    }
    return out;
  }

  return { N, create, next, team, partnerOf, orderAfter, placeBid, applyKitty, play, score };
})();
if (false) module.exports = Game;

