/* ===== History (saved finished games) + Replay viewer ===== */
let History_toggleKeep = null;
const History = (() => {
  const strip = c => ({ id: c.id, p: c.p, suit: c.suit });
  function save(g, names, gameNo) {
    const rec = {
      gameNo, when: Date.now(), names: names.slice(), dir: g.dir, firstBidder: g.firstBidder,
      hands: g.initialHands.map(h => h.map(strip)), kitty: g.kitty.map(strip),
      bids: g.bids.map(b => ({ seat: b.seat, amount: b.amount })), bidder: g.bidder, partner: g.partner, highBid: g.highBid,
      k: g.kittyKeep ? g.kittyKeep.bidder.length : 3,
      plays: g.played.map(e => ({ seat: e.seat, ids: e.combo ? e.combo.cards.map(c => c.id) : null })),
      winner: g.winner, scores: Object.assign({}, g.scores), autoWin: !!g.autoWin, why: whyList(g),
    };
    const list = Store.get('history', []);
    list.unshift(rec);
    // Keep the last 15 games, plus every game marked ⭐ Keep (those never drop off).
    let n = 0; Store.set('history', list.filter(r => r.kept || ++n <= 15));
    return rec;
  }
  // The bots' reasons as they were given in the game (v3.56), one text per bid, then the middle cards, then per play ('' = none).
  // play.js keeps them in g.why while the game runs.
  function whyList(g) {
    const y = g.why || { b: [], k: '', p: [] };
    const all = [...g.bids.map((_, i) => y.b[i] || ''), y.k || '', ...(g.played || []).map((_, i) => y.p[i] || '')];
    return all.some(Boolean) ? all : undefined;
  }
  function toggleKeep(when) {
    const list = Store.get('history', []), r = list.find(x => x.when === when);
    if (r) { r.kept = !r.kept; Store.set('history', list); }
    return !!(r && r.kept);
  }
  const list = () => Store.get('history', []);
  History_toggleKeep = toggleKeep;
  const clear = () => Store.set('history', []);

  // Game codes: a whole game packed into a short text code (LL1-...). Card ids 0..107 are the same in every
  // copy of the app (Engine.buildDeck), so each card is one byte. Paste a code into Load to watch the replay.
  const PFX = 'LL1-', NUL = 255;
  function toCode1(r) {
    const b = [], u8 = v => b.push(v & 255), u16 = v => { u8(v >> 8); u8(v); }, u32 = v => { u16(v >>> 16); u16(v & 65535); };
    const nul = v => u8(v == null ? NUL : v);
    u8(1); u16(r.gameNo || 0); u32(Math.floor((r.when || 0) / 1000)); u8(r.dir === -1 ? 0 : 1); u8(r.firstBidder);
    for (const n of r.names) { const t = new TextEncoder().encode(String(n)).slice(0, 40); u8(t.length); t.forEach(u8); }
    r.hands.forEach(hd => u8(hd.length)); r.hands.forEach(hd => hd.forEach(c => u8(c.id)));
    u8(r.kitty.length); r.kitty.forEach(c => u8(c.id));
    u8(r.bids.length); r.bids.forEach(x => { u8(x.seat); u8(x.amount || 0); });
    nul(r.bidder); nul(r.partner); u8(r.highBid || 0); u8(r.k == null ? 3 : r.k);
    u16(r.plays.length); r.plays.forEach(p => { u8(p.seat); if (!p.ids) u8(NUL); else { u8(p.ids.length); p.ids.forEach(u8); } });
    nul(r.winner); u8(r.autoWin ? 1 : 0);
    for (let s = 0; s < 6; s++) u16((r.scores[s] || 0) & 65535);
    let bin = ''; b.forEach(x => bin += String.fromCharCode(x));
    return PFX + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromCode(code) {
    const t = String(code).replace(/\s+/g, '');
    if (t.startsWith(PFX3)) { // LL3- = LL2- body with '.' for '_' (chat apps eat '__' as bold) + 2-char checksum, checked first
      const u = t.slice(PFX3.length).replace(/_/g, '.').replace(/…/g, '...'), body = u.slice(0, -2);
      if (u.length < 3 || sum2(body) !== u.slice(-2)) throw new Error('This code was changed while it was copied: some characters are missing or different. Copy it again straight from the app (🔗 › Copy).');
      return fromCode2(PFX2 + body);
    }
    if (t.startsWith(PFX2)) return fromCode2(t);
    if (!t.startsWith(PFX)) throw new Error('That isn\'t a Landlord game code. Codes start with LL3- (or LL2-, LL1-).');
    let bin; try { bin = atob(t.slice(PFX.length).replace(/-/g, '+').replace(/_/g, '/')); } catch (e) { throw new Error('The code is damaged. Check it was copied in full.'); }
    let o = 0;
    const u8 = () => { if (o >= bin.length) throw new Error('The code is cut short. Check it was copied in full.'); return bin.charCodeAt(o++); };
    const u16 = () => (u8() << 8) | u8(), u32 = () => u16() * 65536 + u16(), nul = () => { const v = u8(); return v === NUL ? null : v; };
    const s16 = () => { const v = u16(); return v >= 32768 ? v - 65536 : v; };
    if (u8() !== 1) throw new Error('This code is from a newer version of the app.');
    const deck = Engine.buildDeck(), card = id => { if (!deck[id]) throw new Error('The code is damaged.'); return { id, p: deck[id].p, suit: deck[id].suit }; };
    const r = { gameNo: u16(), when: u32() * 1000, imported: true };
    r.dir = u8() ? 1 : -1; r.firstBidder = u8();
    r.names = []; for (let s = 0; s < 6; s++) { const n = u8(), a = new Uint8Array(n); for (let k = 0; k < n; k++) a[k] = u8(); r.names.push(new TextDecoder().decode(a)); }
    const lens = []; for (let s = 0; s < 6; s++) lens.push(u8());
    r.hands = lens.map(n => { const hd = []; for (let k = 0; k < n; k++) hd.push(card(u8())); return hd; });
    { const n = u8(); r.kitty = []; for (let k = 0; k < n; k++) r.kitty.push(card(u8())); }
    { const n = u8(); r.bids = []; for (let k = 0; k < n; k++) { const seat = u8(); r.bids.push({ seat, amount: u8() }); } }
    r.bidder = nul(); r.partner = nul(); r.highBid = u8(); r.k = u8();
    { const n = u16(); r.plays = []; for (let k = 0; k < n; k++) { const seat = u8(), m = u8(); let ids = null; if (m !== NUL) { ids = []; for (let j = 0; j < m; j++) ids.push(card(u8()).id); } r.plays.push({ seat, ids }); } }
    r.winner = nul(); r.autoWin = !!u8();
    r.scores = {}; for (let s = 0; s < 6; s++) r.scores[s] = s16();
    if (o !== bin.length) throw new Error('The code is damaged.');
    const ids = r.hands.flat().concat(r.kitty).map(c => c.id);
    if (ids.length !== 108 || new Set(ids).size !== 108) throw new Error('The code is damaged: the cards don\'t add up to two decks.');
    return r;
  }
  // LL2- codes (v1.94): bit-packed, ~4x shorter than LL1-. Deal = owner of each card id (seats 0-5, 6 = middle) in base 7,
  // middle order as a permutation, plays as indexes into the player's current hand (ids ascending) with the seat implied by
  // turn order (1 bit) unless it differs. NAMES is append-only: never reorder it, or old codes decode with the wrong names.
  const PFX2 = 'LL2-', NAMES = ['You', 'May', 'Jono', 'Chucky', 'Maz', 'Brenda', 'Mandy', 'Nick', 'Alice'];
  const PFX3 = 'LL3-', B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-.';
  // FNV-1a checksum of the code text as 2 letters/digits (3844 values), so a code never ends in '.' (looks like a full stop).
  const sum2 = s => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; } x %= 3844; return B64[Math.floor(x / 62)] + B64[x % 62]; };
  // Partial games (v3.55): a bug report from an online game by someone who can't see the other hands. Unseen cards are
  // placeholders {id: 1000+, ph: true}, never guesses; rec.partial is set. Plays carry their real cards.
  const NC = 108, seen = c => c.id < NC, UNSEEN = 127;
  const isPartial = r => !r.hands.flat().concat(r.kitty).every(seen);
  // The cards with these ids are about to be played from this hand: turn over as many unseen cards as needed.
  function reveal(hand, ids) {
    const have = new Set(hand.map(c => c.id)), deck = Engine.buildDeck(), add = ids.filter(id => !have.has(id)).map(id => ({ ...deck[id] }));
    let n = add.length;
    return Engine.sortCards(hand.filter(c => !(c.ph && n > 0 && n--)).concat(add));
  }
  const stopLabel = r => (r.partial ? '🐞 Partial game: it stops at the reported play' : '🐞 The game stopped here (bug report)');
  const bitsFor = n => (n <= 1 ? 0 : Math.ceil(Math.log2(n)));
  const b64 = bytes => { let s = ''; bytes.forEach(x => s += String.fromCharCode(x)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  function nextSeat(prev, dir, hands) { for (let i = 1; i <= 6; i++) { const s = ((prev + dir * i) % 6 + 6) % 6; if (hands[s].length) return s; } return prev; }
  // Bots' reasons in a code (v3.56): packed with a small context-mixing coder (integer maths only, so every phone gets the same
  // result) that first reads WHY_PRIMER, typical reasons. FROZEN: changing WHY_PRIMER or Coder breaks every saved code that holds
  // reasons (a new wording still works, it just packs a little worse). To change it, add a new code version.
  const WHY_PRIMER = [
    "strength 4.6 (0 bombs, 9 plays to empty) → worth up to nothing · rock (0) defender",
    "strength 5.8 (1 bomb, 8 plays to empty) · very cautious: won't bid without 2 bombs and strong support → worth up to nothing · very cautious (1) defender",
    "strength 6.1 (0 bombs, 9 plays to empty) · highest level: bids 3 on anything, but no bomb or 3+ triples to go higher → worth up to 3 · maniac (10) racer",
    "strength 7.4 (1 bomb, 7 plays to empty) · aggressive: counts it as 8.4 → worth up to 3 · held back to let others commit first · aggressive (7) balanced",
    "strength 8.2 (1 bomb, 8 plays to empty) → worth up to 3 · normal (5) balanced",
    "strength 9.3 → takes 3 (12+ takes 2, 9+ takes 3, weaker takes 4; aggressive, so takes more hoping for bombs and jokers); Nick gets 3",
    "strength 7.9 → takes 5 (12+ takes 2, 9+ takes 3, weaker takes 4; highest level, so always takes all 5); Brenda gets 1",
    "played by you 🎮",
    "Looking ahead at 120 possible deals of the unseen cards: passing wins about 62%, against 45% for your Pair of Ks.",
    "Mandy Nick Alice Jono Chucky Brenda May looks like they're racing: leave their trick alone.",
    "Maz has 2 cards left: lead your lowest pair so they can follow and go out.",
    "You play just before the bidder: your hand may go out, so shed your low cards.",
    "Bomb to take control and run out your hand.",
    "Bomb, then lead your last play to go out.",
    "The landlords bid 6: don't let either landlord take the lead.",
    "An opponent is making a run: your Single RJ surely holds, so it takes the trick and keeps your other joker.",
    "An opponent with 5 cards left could go out on this: block it.",
    "You play just before a landlord: your hand may go out, so shed a low single.",
    "An opponent has 1 card left and holds this trick: take it, even if it breaks up your hand.",
    "Lead your single 6 while you have the lead: it can hardly ever beat anyone else's play, so leading it is the only way to get rid of it. If anyone beats it, your Single 2 can take the lead back.",
    "An opponent has 1 card left and holds this trick: bomb to stop them.",
    "An opponent looks like they're racing, but a teammate after you can likely beat this: keep your hand whole.",
    "An opponent is nearly out: bomb to stop them.",
    "You play just before the bidder: lead a shape the landlords have been passing on.",
    "An opponent looks like they're racing: this is what the joker bomb is for.",
    "You play just before a landlord: they didn't win the bid, so their hand may only be support: shed a low single.",
    "An opponent is making a move: this is what the joker bomb is for.",
    "You play just before the bidder: lead pairs the landlords have been passing on.",
    "Two plays left: lead the strong one, then go out.",
    "An opponent looks like they're racing, so contest it even if it breaks a set.",
    "You play just before the bidder: lead a long hand few players can follow. (look-ahead: 120 deals, wins ~50%)",
    "Your teammate holds this trick: don't spend a bomb on it unless it wins you the game, so pass.",
    "Nobody can beat this joker bomb: play it, then lead your last play to go out.",
    "An opponent has 5 cards left and holds this trick: take it, even if it breaks up your hand.",
    "An opponent has 6 cards left and holds this trick: bomb to stop them.",
    "An opponent has 1 card left and holds this trick: take it. (look-ahead: 120 deals, wins ~17%)",
    "An opponent looks like they're racing: bomb to stop them.",
    "Your hand can go out before the landlords, so race: bomb to take control and run out your hand.",
    "Near the end: play the big hand and keep one single. The single can still go on someone else's lead.",
    "Your hand can go out before the landlords, so race: take the lead with your Single 2 so you can shed your low cards next.",
    "An opponent on 5 cards could finish on one 5-card play, so lead a different size.",
    "An opponent is close to going out, so contest it even if it breaks a set. (look-ahead: 120 deals, wins ~42%)",
    "You play just before the bidder: lead a single they'd have to spend a high card on, and your teammates after them can still beat.",
    "The bidder bid 5: don't let them take the lead.",
    "You play just before the bidder: lead something they can't easily follow.",
    "A landlord will likely beat your teammate's play anyway: shed your spare single 5 on it for free.",
    "You play just before the bidder: block them with a high play.",
    "Lead your weakest set to get rid of it early.",
    "An opponent is nearly out, so lead something they can't easily follow.",
    "An opponent has 2 cards left and holds this trick: take it.",
    "Maz looks closest to going out: leave their trick alone.",
    "Your hand can go out before the landlords, so race: lead your lowest cards.",
    "Lead a long combo to shed many cards at once.",
    "Plays out your last cards to win.",
    "You play just before a landlord: raise your teammate's play so they can't follow cheaply.",
    "Your hand can go out before the landlords, so race: shed cards even on your teammate's trick.",
    "A high play is on the table: contest it now even if it breaks a set, or they keep the lead.",
    "Maz looks like they're racing: leave their trick alone.",
    "Lead your single 3 while you have the lead: it can hardly ever beat anyone else's play, so leading it is the only way to get rid of it.",
    "A teammate plays next: get rid of your low cards. They can cover it before the landlords.",
    "Beating this would break up your hand; teammates still get a chance.",
    "Save the joker bomb. Use it to stop someone making a move, or when the rest of your hand is strong.",
    "Your hand can go out before the landlords, so race: take the lead so you can keep shedding.",
    "Save your bomb for when an opponent is close to going out.",
    "Your teammate is winning this trick, so pass.",
    "Beats it using cards you would play anyway.",
    "Nothing in your hand beats this.",
  ].join('\n') + '\n';
  const SQ = [1, 2, 3, 6, 10, 16, 27, 45, 73, 120, 194, 310, 488, 747, 1101, 1546, 2047, 2549, 2994, 3348, 3607, 3785, 3901, 3975, 4022, 4050, 4068, 4079, 4085, 4089, 4092, 4093, 4094];
  const squash = d => { if (d > 2047) return 4095; if (d < -2047) return 0; const f = d & 127, i = (d >> 7) + 16; return (SQ[i] * (128 - f) + SQ[i + 1] * f + 64) >> 7; };
  const ORDERS = [1, 2, 3, 4, 6, 8];
  let STRETCH = null;
  function Coder() {
    if (!STRETCH) { STRETCH = new Int32Array(4096); let pi = 0; for (let x = -2047; x <= 2047; x++) { const v = squash(x); for (let i = pi; i <= v; i++) STRETCH[i] = x; pi = Math.max(pi, v + 1); } for (let i = pi; i < 4096; i++) STRETCH[i] = 2047; }
    const N = 7, SIZE = 1 << 18, probs = new Uint16Array(SIZE).fill(32768), seenN = new Uint8Array(SIZE), hist = [];
    const wts = new Int32Array(256 * N).fill(24000), hash = new Int32Array(N), idx = new Int32Array(N), st = new Int32Array(N);
    let word = 0, c0 = 1, pr = 2048;
    const contexts = () => {
      let x = 0; // hash[0..5]: the last 1, 2, 3, 4, 6 and 8 letters; hash[6]: the word so far
      for (let o = 1; o <= 8; o++) { x = Math.imul(x + (hist[hist.length - o] || 0) + 1, 0x2F0B4C47) ^ o; const j = ORDERS.indexOf(o); if (j >= 0) hash[j] = x; }
      hash[6] = Math.imul(word + 7, 0x3D4D51CB);
    };
    const predict = () => {
      let dot = 0;
      for (let i = 0; i < N; i++) { const q = Math.imul(hash[i] ^ Math.imul(c0, 0x9E3779B1 | 0), 0x2545F491) + i * 0x1357; idx[i] = (q ^ (q >>> 15)) & (SIZE - 1); st[i] = STRETCH[probs[idx[i]] >> 4]; dot += (wts[c0 * N + i] >> 2) * (st[i] >> 1); }
      pr = Math.min(4095, Math.max(1, squash(Math.max(-2047, Math.min(2047, dot >> 13)))));
    };
    const learn = bit => {
      const err = ((bit << 12) - pr) * 10;
      for (let i = 0; i < N; i++) {
        wts[c0 * N + i] += (st[i] * err + 0x2000) >> 14;
        const k = idx[i], n = seenN[k]; probs[k] += Math.trunc(((bit ? 65535 : 0) - probs[k]) / (n + 1.6)); if (n < 30) seenN[k]++;
      }
      c0 = c0 * 2 + bit;
      if (c0 > 255) { const c = c0 & 255; hist.push(c); word = c === 32 || c === 10 ? 0 : Math.imul(word + c, 0x2F0B4C47); c0 = 1; contexts(); }
      predict();
    };
    contexts(); predict();
    for (const c of new TextEncoder().encode(WHY_PRIMER)) for (let i = 7; i >= 0; i--) learn((c >> i) & 1);
    return { p: () => pr, learn };
  }
  // texts -> bytes and back. Entries are one per line, a zero byte ends the list.
  function packWhy(list) {
    const m = Coder(), out = []; let x1 = 0, x2 = 0xffffffff;
    for (const c of new TextEncoder().encode(list.map(t => String(t || '').replace(/[\n\0]/g, ' ')).join('\n') + '\0')) for (let i = 7; i >= 0; i--) {
      const bit = (c >> i) & 1, mid = x1 + Math.floor((x2 - x1) / 4096) * m.p();
      if (bit) x2 = mid; else x1 = mid + 1;
      m.learn(bit);
      while (((x1 ^ x2) >>> 24) === 0) { out.push(x2 >>> 24); x1 = (x1 << 8) >>> 0; x2 = ((x2 << 8) | 255) >>> 0; }
    }
    out.push(((x1 >>> 24) + 1) & 255); // lands inside x1..x2 (the reader adds zero bytes)
    return out;
  }
  function unpackWhy(bytes) {
    const m = Coder(), out = []; let x1 = 0, x2 = 0xffffffff, x = 0, o = 0;
    const next = () => (o < bytes.length ? bytes[o++] : 0);
    for (let i = 0; i < 4; i++) x = ((x << 8) | next()) >>> 0;
    for (;;) {
      let c = 1;
      while (c < 256) {
        const mid = x1 + Math.floor((x2 - x1) / 4096) * m.p(), bit = x <= mid ? 1 : 0;
        if (bit) x2 = mid; else x1 = mid + 1;
        m.learn(bit); c = c * 2 + bit;
        while (((x1 ^ x2) >>> 24) === 0) { x1 = (x1 << 8) >>> 0; x2 = ((x2 << 8) | 255) >>> 0; x = ((x << 8) | next()) >>> 0; }
      }
      if (c === 256) break;
      out.push(c & 255);
      if (out.length > 60000) throw new Error('The code is damaged.');
    }
    return new TextDecoder().decode(new Uint8Array(out)).split('\n');
  }
  const MAX_CODE = 2900; // the bug-report relay takes 3000 letters
  function toCode2(r) {
    const bits = [], w = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(Math.floor(v / 2 ** i) % 2); };
    const vint = v => { do { w(v % 16, 4); v = Math.floor(v / 16); w(v ? 1 : 0, 1); } while (v); };
    const svint = v => { w(v < 0 ? 1 : 0, 1); vint(Math.abs(v)); };
    const part = isPartial(r);
    const why = r.why && r.why.some(Boolean) ? r.why.slice() : null; // versions 4 and 5 = 2 and 3 plus the bots' reasons at the end
    w((part ? 3 : 2) + (why ? 2 : 0), 4); vint(r.gameNo || 0); w(Math.floor((r.when || 0) / 60000) % 2 ** 26, 26); w(r.dir === -1 ? 0 : 1, 1); w(r.firstBidder, 3);
    for (const n of r.names) {
      const i = NAMES.indexOf(n); w(i < 0 ? 15 : i, 4);
      if (i < 0) { const t = new TextEncoder().encode(String(n)).slice(0, 40); w(t.length, 6); t.forEach(x => w(x, 8)); }
    }
    if (part) { // version 3: each hand is known (17 card ids) or not, then the 6 middle cards (127 = unseen)
      r.hands.forEach(hd => { const ok = hd.every(seen); w(ok ? 1 : 0, 1); if (ok) hd.forEach(c => w(c.id, 7)); });
      r.kitty.forEach(c => w(seen(c) ? c.id : UNSEEN, 7));
    } else {
    const own = new Array(108).fill(6); r.hands.forEach((hd, s) => hd.forEach(c => { own[c.id] = s; }));
    let big = 0n; for (let id = 107; id >= 0; id--) big = big * 7n + BigInt(own[id]);
    for (let i = 303; i >= 0; i--) bits.push(Number((big >> BigInt(i)) & 1n));
    const left = r.kitty.map(c => c.id).sort((a, b) => a - b); r.kitty.forEach(c => { const i = left.indexOf(c.id); w(i, bitsFor(left.length)); left.splice(i, 1); });
    }
    w(r.bids.length, 6); r.bids.forEach(x => { w(x.seat, 3); w(x.amount || 0, 3); });
    const nul = v => w(v == null ? 7 : v, 3);
    nul(r.bidder); nul(r.partner); w(r.highBid || 0, 3); w(r.k == null ? 3 : r.k, 3); nul(r.winner); w(r.autoWin ? 1 : 0, 1);
    for (let s = 0; s < 6; s++) svint(r.scores[s] || 0);
    const hands = r.hands.map(hd => hd.map(c => c.id));
    if (r.plays.length) { hands[r.bidder].push(...r.kitty.slice(0, r.k).map(c => c.id)); hands[r.partner].push(...r.kitty.slice(r.k).map(c => c.id)); }
    hands.forEach(hd => hd.sort((a, b) => a - b));
    w(r.plays.length, 11); let prev = null;
    for (const p of r.plays) {
      const exp = prev == null ? r.bidder : nextSeat(prev, r.dir === -1 ? -1 : 1, hands);
      if (p.seat === exp) w(1, 1); else { w(0, 1); w(p.seat, 3); }
      prev = p.seat;
      if (!p.ids) { w(1, 1); continue; }
      if (part) { w(0, 1); w(p.ids.length - 1, 5); p.ids.forEach(id => w(id, 7)); hands[p.seat].splice(0, p.ids.length); continue; }
      const hd = hands[p.seat]; w(0, 1); w(p.ids.length - 1, bitsFor(hd.length));
      p.ids.slice().sort((a, b) => a - b).forEach(id => { const i = hd.indexOf(id); w(i, bitsFor(hd.length)); hd.splice(i, 1); });
    }
    const bytes = []; for (let i = 0; i < bits.length; i += 8) { let v = 0; for (let j = 0; j < 8; j++) v = v * 2 + (bits[i + j] || 0); bytes.push(v); }
    if (why) {
      let pack = packWhy(why);
      for (let i = 0; i < why.length && (bytes.length + pack.length) * 4 / 3 > MAX_CODE; i += 10) { why.fill('', 0, i + 10); pack = packWhy(why); } // too long: drop the oldest
      pack.forEach(x => bytes.push(x));
    }
    const body = b64(bytes).replace(/_/g, '.');
    return PFX3 + body + sum2(body);
  }
  function fromCode2(t) {
    let bin; try { bin = atob(t.slice(PFX2.length).replace(/-/g, '+').replace(/[_.]/g, '/')); } catch (e) { throw new Error('The code is damaged. Check it was copied in full.'); }
    let o = 0; const nb = bin.length * 8;
    const bit = () => { if (o >= nb) throw new Error('The code is cut short. Check it was copied in full.'); const v = (bin.charCodeAt(o >> 3) >> (7 - (o & 7))) & 1; o++; return v; };
    const rd = n => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + bit(); return v; };
    const vint = () => { let v = 0, m = 1, more; do { v += rd(4) * m; m *= 16; more = bit(); } while (more); return v; };
    const svint = () => { const neg = bit(), v = vint(); return neg ? -v : v; };
    const ver = rd(4), part = ver === 3 || ver === 5;
    if (ver < 2 || ver > 5) throw new Error('This code is from a newer version of the app.');
    const deck = Engine.buildDeck(), card = id => { if (!deck[id]) throw new Error('The code is damaged.'); return { id, p: deck[id].p, suit: deck[id].suit }; };
    const r = { gameNo: vint(), when: rd(26) * 60000, imported: true };
    r.dir = bit() ? 1 : -1; r.firstBidder = rd(3);
    r.names = []; for (let s = 0; s < 6; s++) { const i = rd(4); if (i < 15) { if (!NAMES[i]) throw new Error('The code is damaged.'); r.names.push(NAMES[i]); continue; } const n = rd(6), a = new Uint8Array(n); for (let k = 0; k < n; k++) a[k] = rd(8); r.names.push(new TextDecoder().decode(a)); }
    let hands = [[], [], [], [], [], []];
    if (part) {
      let nx = 1000; const ph = () => ({ id: nx++, p: 0, ph: true }), used = new Set();
      const known = id => { if (used.has(id)) throw new Error('The code is damaged.'); used.add(id); return card(id); };
      r.partial = true;
      r.hands = hands.map(() => { const ok = bit(), hd = []; for (let k = 0; k < 17; k++) hd.push(ok ? known(rd(7)) : ph()); return Engine.sortCards(hd); });
      r.kitty = []; for (let k = 0; k < 6; k++) { const id = rd(7); r.kitty.push(id === UNSEEN ? ph() : known(id)); }
      hands = r.hands.map(hd => hd.map(c => c.id));
    } else {
    let big = 0n; for (let i = 0; i < 304; i++) big = (big << 1n) | BigInt(bit());
    const mid = [];
    for (let id = 0; id < 108; id++) { const s = Number(big % 7n); big /= 7n; (s === 6 ? mid : hands[s]).push(id); }
    if (big !== 0n || mid.length !== 6 || hands.some(h => h.length !== 17)) throw new Error('The code is damaged: the cards don\'t add up to two decks.');
    r.kitty = []; while (mid.length) { const i = rd(bitsFor(mid.length)); if (i >= mid.length) throw new Error('The code is damaged.'); r.kitty.push(card(mid.splice(i, 1)[0])); }
    r.hands = hands.map(hd => Engine.sortCards(hd.map(card)));
    }
    { const n = rd(6); r.bids = []; for (let k = 0; k < n; k++) { const seat = rd(3); r.bids.push({ seat, amount: rd(3) }); } }
    const nul = () => { const v = rd(3); return v === 7 ? null : v; };
    r.bidder = nul(); r.partner = nul(); r.highBid = rd(3); r.k = rd(3); r.winner = nul(); r.autoWin = !!bit();
    r.scores = {}; for (let s = 0; s < 6; s++) r.scores[s] = svint();
    const n = rd(11); r.plays = [];
    if (n) { if (r.bidder == null || r.partner == null) throw new Error('The code is damaged.'); hands[r.bidder].push(...r.kitty.slice(0, r.k).map(c => c.id)); hands[r.partner].push(...r.kitty.slice(r.k).map(c => c.id)); }
    hands.forEach(hd => hd.sort((a, b) => a - b));
    let prev = null;
    for (let k = 0; k < n; k++) {
      const seat = bit() ? (prev == null ? r.bidder : nextSeat(prev, r.dir, hands)) : rd(3); prev = seat;
      if (seat > 5) throw new Error('The code is damaged.');
      if (bit()) { r.plays.push({ seat, ids: null }); continue; }
      if (part) {
        const m = rd(5) + 1, ids = [];
        for (let j = 0; j < m; j++) ids.push(card(rd(7)).id);
        if (m > hands[seat].length) throw new Error('The code is damaged.');
        hands[seat].splice(0, m); r.plays.push({ seat, ids }); continue;
      }
      const hd = hands[seat], m = rd(bitsFor(hd.length)) + 1, ids = [];
      for (let j = 0; j < m; j++) { const i = rd(bitsFor(hd.length)); if (i >= hd.length) throw new Error('The code is damaged.'); ids.push(hd.splice(i, 1)[0]); }
      r.plays.push({ seat, ids });
    }
    if (ver >= 4) {
      const why = unpackWhy(Array.from(bin.slice(Math.ceil(o / 8)), c => c.charCodeAt(0)));
      if (why.length !== r.bids.length + 1 + r.plays.length) throw new Error('The code is damaged.');
      r.why = why;
    } else if (nb - o >= 8) throw new Error('The code is damaged.');
    return r;
  }
  // Trick number at replay step n (null before the first lead). A trick ends after 5 passes in a row.
  function trickAt(steps, n) {
    let trick = 0, passes = 0, fresh = true;
    for (let k = 0; k <= n && k < steps.length; k++) {
      const s = steps[k]; if (s.t !== 'play') continue;
      if (s.ids) { if (fresh) { trick++; fresh = false; } passes = 0; }
      else if (++passes >= 5) { passes = 0; fresh = true; }
    }
    return trick || null;
  }
  // Step where the previous (dir -1) or next (dir 1) trick is led. Back from inside a trick goes to its lead.
  function trickStep(steps, i, dir) {
    const isLead = n => n > 0 && trickAt(steps, n) !== trickAt(steps, n - 1);
    for (let n = i + dir; n > 0 && n < steps.length; n += dir) if (isLead(n)) return n;
    return dir < 0 ? 0 : steps.length - 1;
  }
  const toCode = r => toCode2(r);
  return { save, list, clear, toCode, toCode1, fromCode, trickAt, trickStep, reveal, stopLabel, whyList };
})();

const Replay = (() => {
  const { $, h, cardEl, wait, fly } = UI;
  const COLORS = ['#3d7bd9', '#c0544f', '#7f5bd1', '#2f9e8f', '#d08a2f', '#c04f93'];
  let rec, steps, i, timer = null;
  const speed = 1; // replays always play at normal speed
  const teamOf = s => (s === rec.bidder || s === rec.partner) ? 'L' : 'T';

  function buildSteps() {
    steps = rec.autoWin || rec.bidder == null ? [{ t: 'deal' }, ...rec.bids.map(b => ({ t: 'bid', ...b })), { t: 'end' }]
      : [{ t: 'deal' }, ...rec.bids.map(b => ({ t: 'bid', ...b })), { t: 'kitty' }, ...rec.plays.map(p => ({ t: 'play', ...p })), { t: 'end' }];
  }

  // Reconstruct the table at step n.
  function stateAt(n) {
    const hands = rec.hands.map(h => h.slice());
    const byId = new Map(); hands.flat().concat(rec.kitty).forEach(c => byId.set(c.id, c));
    const st = { hands, act: {}, combo: null, comboSeat: null, label: '', kittyShown: false, trick: null, passes: 0, lastSeat: null, highBid: 0 };
    for (let k = 0; k <= n; k++) {
      const s = steps[k];
      st.label = ''; st.combo = null; st.kittyShown = false;
      if (s.t === 'deal') st.label = `Dealt · first bid: ${rec.names[rec.firstBidder]} · ${rec.dir === 1 ? '↻ clockwise' : '↺ anti-clockwise'}`;
      if (s.t === 'bid') { st.act[s.seat] = s.amount ? `bid ${s.amount}` : 'pass'; if (s.amount) st.highBid = s.amount; st.label = `${rec.names[s.seat]} ${s.amount ? 'bids ' + s.amount : 'passes'}`; }
      if (s.t === 'kitty') {
        hands[rec.bidder] = hands[rec.bidder].concat(rec.kitty.slice(0, rec.k));
        hands[rec.partner] = hands[rec.partner].concat(rec.kitty.slice(rec.k));
        st.act = {}; st.kittyShown = true;
        st.label = `${rec.names[rec.bidder]} wins at ${rec.highBid}, takes ${rec.k}; ${rec.names[rec.partner]} gets ${6 - rec.k}`;
      }
      if (s.t === 'play') {
        if (s.ids) {
          const ids = new Set(s.ids);
          if (rec.partial) { hands[s.seat] = History.reveal(hands[s.seat], s.ids); hands[s.seat].forEach(c => byId.set(c.id, c)); }
          hands[s.seat] = hands[s.seat].filter(c => !ids.has(c.id));
          st.combo = Engine.classify(s.ids.map(id => byId.get(id)));
          st.comboSeat = s.seat; st.trick = st.combo; st.lastSeat = s.seat; st.passes = 0;
          if (st.newTrick) { st.act = {}; st.newTrick = false; } // first hand of a new trick clears everyone's last action
          st.act[s.seat] = Engine.describe(st.combo);
          st.label = `${rec.names[s.seat]}: ${Engine.describe(st.combo)}`;
          if (hands[s.seat].length && hands[s.seat].length <= 3) st.label += ` · ${hands[s.seat].length} left!`;
        } else {
          st.passes++; st.act[s.seat] = 'pass';
          st.label = `${rec.names[s.seat]} passes`;
          st.combo = st.trick; st.comboSeat = st.lastSeat;
          // Last pass of the trick: still show it; the table clears when the next hand is played.
          if (st.passes >= 5) { st.label = `${rec.names[s.seat]} passes · ${rec.names[st.lastSeat]} takes the trick`; st.trick = null; st.passes = 0; st.newTrick = true; }
        }
      }
      if (s.t === 'end') st.label = rec.winner == null && !rec.autoWin ? History.stopLabel(rec) : rec.autoWin ? `Everyone passed · ${rec.names[rec.bidder]} & ${rec.names[rec.partner]} win automatically at 2`
        : `${rec.names[rec.winner]} is out · ${teamOf(rec.winner) === 'L' ? 'Landlords' : 'Farmers'} win`;
    }
    st.active = steps[n].seat;
    return st;
  }

  let opts = {};
  // Full replay (on the real table) or the summary view; the last one used is remembered.
  function show(r, o = {}) {
    if (o.closeResults) { o.closeResults(); o = { ...o, closeResults: null }; }
    if (Store.get('replayMode', 'full') === 'full') { close(); PlayMode.replay(r, o); }
    else open(r, o);
  }
  function toFull() { const r = rec, o = opts; Store.set('replayMode', 'full'); close(); PlayMode.replay(r, o); }
  function exit() { const o = opts; close(); PlayMode.afterReplay(o); }
  function open(r, o = {}) {
    rec = r; opts = o; buildSteps(); i = 0;
    const scr = $('#replay');
    UI.zoomable(true);
    scr.classList.remove('hidden');
    App.applyPrefs();
    scr.innerHTML = '';
    const top = h('div', { class: 'topbar' },
      h('button', { class: 'icon-btn', onclick: exit, 'aria-label': 'Close' }, '✕'),
      h('button', { class: 'btn ghost rp-mode', onclick: toFull, title: 'Watch it played out on the table' }, '🎬 Full'),
      h('div', { class: 'title' }, `Replay · Game ${rec.gameNo}`, h('span', {}, `Bid ${rec.highBid} · ${new Date(rec.when).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`)),
      h('button', { class: 'icon-btn', onclick: () => { pause(); codeModal(rec); }, 'aria-label': 'Game code', title: 'Game code' }, '🔗'),
      Dev.on() ? h('button', { class: 'icon-btn', onclick: () => { pause(); dealModal(rec); }, 'aria-label': 'Play this deal', title: 'Play this deal' }, '🎮') : null);
    const stripEl = h('div', { class: 'rp-strip' }, h('div', { class: 'rp-cards', id: 'rpCards' }), h('div', { class: 'rp-label', id: 'rpLabel' }));
    const rows = h('div', { class: 'rp-rows' }, [0, 1, 2, 3, 4, 5].map(s => h('div', { class: 'rp-row', id: 'rpRow' + s },
      h('div', { class: 'rp-who' }, h('i', { style: `background:${COLORS[s]}` }), h('b', {}, rec.names[s]),
        h('span', { class: 'rp-tag', id: 'rpTag' + s }), h('span', { class: 'rp-n', id: 'rpN' + s }), h('span', { class: 'rp-act', id: 'rpAct' + s })),
      h('div', { class: 'rp-hand', id: 'rpHand' + s }))));
    const slider = h('input', { type: 'range', min: 0, max: steps.length - 1, value: 0, id: 'rpSlider', class: 'rp-slider' });
    slider.oninput = () => { pause(); go(+slider.value, false); };
    const playBtn = h('button', { class: 'btn gold', id: 'rpPlay', onclick: toggle }, '▶');
    const ctr = h('div', { class: 'rp-ctrl' },
      slider,
      h('div', { class: 'rp-btns' },
        h('button', { class: 'btn', onclick: () => { pause(); go(0, false); }, 'aria-label': 'Start' }, '⏮'),
        h('button', { class: 'btn', onclick: () => { pause(); go(History.trickStep(steps, i, -1), false); }, 'aria-label': 'Previous trick' }, '⏪'),
        h('button', { class: 'btn', onclick: () => { pause(); go(History.trickStep(steps, i, 1), false); }, 'aria-label': 'Next trick' }, '⏩'),
        h('button', { class: 'btn', onclick: () => { pause(); go(steps.length - 1, false); }, 'aria-label': 'End' }, '⏭')),
      h('div', { class: 'rp-btns' },
        h('button', { class: 'btn', onclick: () => { pause(); go(Math.max(0, i - 1), false); }, 'aria-label': 'Back' }, '◀'),
        playBtn,
        h('button', { class: 'btn', onclick: () => { pause(); go(Math.min(steps.length - 1, i + 1), true); }, 'aria-label': 'Forward' }, '▶')));
    scr.append(top, stripEl, rows, ctr);
    go(0, false);
    pause(); // wait for the player to press ▶
  }


  async function go(n, animate) {
    const prevRects = {};
    const s = steps[n];
    if (animate && s.t === 'play' && s.ids) for (const id of s.ids) { const el = $(`#rpHand${s.seat} .card[data-id="${id}"]`); if (el) prevRects[id] = el.getBoundingClientRect(); }
    i = n;
    const st = stateAt(n);
    { const fp = steps.findIndex(x => x.t === 'play'); document.body.classList.toggle('bidphase', fp > 0 && n < fp); }
    $('#rpSlider').value = n;
    const tk = History.trickAt(steps, n);
    $('#rpLabel').textContent = `${n + 1}/${steps.length}${tk ? ` · Trick ${tk}` : ''} · ${st.label}`;
    for (let k = 0; k < 6; k++) {
      $('#rpHand' + k).replaceChildren(...Engine.sortCards(st.hands[k]).map(c => cardEl(c, 'sm')));
      $('#rpN' + k).textContent = st.hands[k].length;
      $('#rpN' + k).classList.toggle('low', st.hands[k].length <= 3 && n > 0);
      const after = n >= rec.bids.length + 1;
      $('#rpTag' + k).textContent = after && teamOf(k) === 'L' ? (k === rec.bidder ? '👑 L' : 'L') : '';
      $('#rpAct' + k).textContent = st.act[k] || '';
      $('#rpRow' + k).classList.toggle('on', st.active === k);
      $('#rpRow' + k).classList.toggle('win', s.t === 'end' && k === rec.winner);
    }
    if ($('#app').classList.contains('landscape')) fitHands();
    const cc = $('#rpCards');
    const shown = st.kittyShown ? rec.kitty : st.combo ? Engine.sortCards(st.combo.cards) : [];
    cc.replaceChildren(...shown.map(c => cardEl(c, 'md')));
    if (st.kittyShown) cc.querySelectorAll('.card').forEach((e, j) => { e.style.outline = j < rec.k ? '2px solid var(--gold)' : ''; });
    if (animate && Object.keys(prevRects).length) {
      const targets = [...cc.querySelectorAll('.card')];
      targets.forEach(t => (t.style.visibility = 'hidden'));
      await Promise.all(targets.map((t, j) => {
        const id = +t.dataset.id, card = shown[j];
        return fly(card, prevRects[id] || t.getBoundingClientRect(), t.getBoundingClientRect(), { size: 'md', dur: Math.max(140, 380 / speed) }).then(() => (t.style.visibility = ''));
      }));
    }
  }

  // Landscape: tighten the overlap when a row's cards would run past its space (e.g. a 23-card landlord hand).
  function fitHands() {
    for (let k = 0; k < 6; k++) {
      const el = $('#rpHand' + k), cards = el.children, n = cards.length;
      el.style.removeProperty('--rpov');
      if (n < 2) continue;
      const cw = cards[0].getBoundingClientRect().width, room = el.clientWidth - 4;
      const step = Math.min(cw * .55, (room - cw) / (n - 1));
      el.style.setProperty('--rpov', (step - cw) + 'px');
      el.style.paddingLeft = '0px';
    }
  }
  window.addEventListener('resize', () => { if (rec && !$('#replay').classList.contains('hidden') && $('#app').classList.contains('landscape')) fitHands(); });

  function play() {
    pause();
    $('#rpPlay').textContent = '⏸';
    const tick = async () => {
      if (i >= steps.length - 1) { pause(); return; }
      await go(i + 1, true);
      const s = steps[i];
      const base = s.t === 'play' && s.ids ? 900 : s.t === 'kitty' ? 1500 : 450;
      timer = setTimeout(tick, base / speed);
    };
    timer = setTimeout(tick, 600 / speed);
  }
  function pause() { clearTimeout(timer); timer = null; const b = $('#rpPlay'); if (b) b.textContent = '▶'; }
  function toggle() { if (timer) pause(); else { if (i >= steps.length - 1) go(0, false); play(); } }
  function close() { pause(); UI.zoomable(false); document.body.classList.remove('bidphase'); $('#replay').classList.add('hidden'); $('#replay').innerHTML = ''; }

  function historyModal() {
    const items = History.list();
    let m;
    m = UI.modal([h('h2', {}, 'Game history'),
      items.length ? h('div', { class: 'resrows' }, items.map(r => {
        const me = r.scores[0];
        const star = h('span', { class: 'keep on', role: 'button', 'aria-label': 'Game code', title: 'Get this game\'s code',
          onclick: e => { e.stopPropagation(); codeModal(r); } }, '🔗');
        const pad = Dev.on() ? h('span', { class: 'keep on', role: 'button', 'aria-label': 'Play this deal', title: 'Play this deal',
          onclick: e => { e.stopPropagation(); dealModal(r, () => m.close()); } }, '🎮') : null;
        return h('button', { class: 'resrow hist', onclick: () => { m.close(); show(r, { from: 'home' }); } },
          h('div', { class: 'reshead' }, star, pad, h('b', {}, `Game ${r.gameNo}`), h('span', { class: 'sub' }, ` · bid ${r.highBid} · ${(r.winner === r.bidder || r.winner === r.partner) ? 'landlords' : 'farmers'} won`),
            h('span', { class: 'grow' }), h('span', { class: 'n ' + (me > 0 ? 'pos' : 'neg') }, (me > 0 ? '+' : '') + me), Dev.on() ? null : h('span', { class: 'sub tot' }, '▶ watch')));
      })) : h('p', { class: 'sub' }, 'Finished games vs the bots show up here (last 15).'),
      h('p', { class: 'sub', style: 'margin:8px 0 0;font-size:12px' }, 'Tap a game to watch it, or 🔗 for its code. Paste a code into Load code to watch that game, on any phone.' + (Dev.on() ? ' 🎮 plays the same deal again.' : '')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn gold', onclick: () => { m.close(); loadModal(); } }, '📥 Load code'),
        items.length ? h('button', { class: 'btn red', onclick: async () => { if (await UI.confirm('Clear history?', 'Deletes all saved replays on this phone. Game codes you\'ve copied still work. Scores are not affected.', 'Clear')) { History.clear(); m.close(); } } }, 'Clear history') : null)])
  }

  // Developer options → play this game's starting cards live against the current bots.
  function dealModal(r, before) {
    if (r.partial) { UI.toast('This is a partial game: the other hands are unknown, so it can\'t be played again', 3200); return; }
    let m;
    const go = keep => { m.close(); if (before) before(); PlayMode.playDeal(r, keep); };
    m = UI.modal([h('h2', {}, `🎮 Play game ${r.gameNo}'s deal`),
      h('p', { class: 'sub', style: 'margin:0 0 8px' }, `Everyone gets the same starting cards, with the same first bidder and direction, against your current bots. Practice only: it isn't added to the scores, but it is saved in History.`),
      r.autoWin ? h('p', { class: 'sub', style: 'margin:0 0 8px' }, 'Everyone passed in this game, so keeping the bids ends it straight away.') : h('p', { class: 'sub', style: 'margin:0 0 8px' }, 'Keep the bids skips the bidding and starts at the middle cards.'),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn', onclick: () => go(false) }, 'Bid again'),
        h('button', { class: 'btn gold', onclick: () => go(true) }, 'Keep the bids'))]);
    m.box.parentElement.style.zIndex = 80; // above the Replay screen when opened from there
  }

  function codeModal(r) {
    const code = History.toCode(r);
    const box = h('textarea', { class: 'codebox', readonly: true, rows: 5, spellcheck: false }, code);
    box.value = code;
    const copy = async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(code); ok = true; } catch (e) {}
      if (!ok) { box.focus(); box.select(); try { ok = document.execCommand('copy'); } catch (e) {} }
      UI.toast(ok ? 'Code copied' : 'Select the code and copy it');
    };
    let m;
    m = UI.modal([h('h2', {}, `Game ${r.gameNo} code`),
      h('p', { class: 'sub', style: 'margin:0 0 8px' }, 'Keep this code anywhere, such as in Notes or a message. Paste it into History → Load code to watch this game again.'),
      box,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Close'), h('button', { class: 'btn gold', onclick: copy }, '📋 Copy'))]);
    m.box.parentElement.style.zIndex = 80; // above the Replay screen when opened from there
    setTimeout(() => { box.focus(); box.select(); }, 50);
  }

  function loadModal() {
    const box = h('textarea', { class: 'codebox', rows: 5, spellcheck: false, placeholder: 'Paste a game code (LL3-…)' });
    const err = h('p', { class: 'sub', style: 'color:#ff9a8f;margin:6px 0 0;min-height:1em' });
    let m;
    const go = () => {
      let r;
      try { r = History.fromCode(box.value); } catch (e) { err.textContent = e.message; return; }
      m.close(); show(r, { from: 'home' });
      if (r.partial) UI.toast('Partial game from a bug report: the sender couldn\'t see the face-down cards', 3500);
    };
    const paste = async () => { try { box.value = await navigator.clipboard.readText(); err.textContent = ''; } catch (e) { box.focus(); UI.toast('Long-press the box and choose Paste'); } };
    m = UI.modal([h('h2', {}, 'Load a game code'), box, err,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn', onclick: paste }, '📋 Paste'), h('button', { class: 'btn gold', onclick: go }, '▶ Watch'))]);
    setTimeout(() => box.focus(), 50);;
  }

  return { open: show, close, historyModal, codeModal, dealModal };
})();

