/* Bot regression cases for tools/bottest.js. One entry per fixed bug / strategy tweak.
 * Position from a game code: ctx: () => fromCode(<bug-report path or LL code>, <play number as tools/rp.js prints it>).
 * Hand-built position: ctx: () => built({...}) (see bottest.js). Expectations (all optional, all must hold):
 *   play: 'A A A 6 6' | 'pass' (exact ranks, any order), notPass, not: 'K K K K' | ['pass', ...], type: 'single'|'fullhouse'|...,
 *   n: card count, maxRank: 'A' (no card above), noBomb, why: /regex/, test: (combo, result, ctx) => bool.
 * lookAhead: true on a case: run it with look-ahead on (default off).
 * Keep expectations as loose as the fix allows (e.g. "a single below 2", not one exact card) so harmless tweaks don't fail them. */
'use strict';
// Vincent's games quoted in CLAUDE.md (v1.99 LL3 game, to-do item 6 Mandy LL2 game).
const V199 = 'LL3-JanJILGAgXVF-rn2nL9ggLKzVkfw0sKmrHuFsIbazD-kInI1dyMMdwrIkElHU7YGMGQgxBQG6Bk0xk0wc4oAAOc.8UaIkT.8ILwlUE.f.AEB38G..A0CQf.8IvBGuErwlH.wBwXB0FwH.wwjEf.CDfC1SoiREf.AMBBX.wgvwiMXuYDf.wQ..wf.BC..QAAqg';
const MANDY = 'LL2-LaHJIGDAgyYQSZMoOacKU85KTB0DgcPXinXTCNBM4L696flNJLEykgaUnxL01DMGhBQAQmxBQIQqxBQAQraBRWhRWgR4IFwRTBN0Epf4V3_4G4BgLgPgTgX_4F4Mgf_5QAERPlAAkuURJXeUACX-UAACn-GMa7_-EIlv_jh4v_o';
const R = 'bug-reports/fixed/';

module.exports = ({ fromCode, built, AI, Game, History, prof, cards }) => {
  // Part 20b sim position (seed 7): May (farmer, 3 cards) led a single 3. Chucky bidder, Nick his partner on 1 card (a Q).
  // 3 jokers and four 2s already played. Seats act 0 -> 5.
  const p20b = (me, extra = {}) => built({
    seats: [
      { name: 'May', team: 'T', hand: '9 K' },
      { name: 'Chucky', team: 'L', hand: '4 4 4 4 4 5 5 6 6 7 7 8 8 10 Q' },
      { name: 'Mandy', team: 'T', hand: '3 3 3 3 9 10 K K A 2' },
      { name: 'Jono', team: 'T', hand: 8 },
      { name: 'Nick', team: 'L', hand: 'Q' },
      { name: 'Alice', team: 'T', hand: 6 },
    ],
    me, bidder: 1, bid: 5, target: '3', lastSeat: 0, seen: 'sj sj BJ 2 2 2 2', history: [[0, '3']], ...extra,
  });

  // Replays the bids of a code up to `name`'s turn and asks the bot for its bid (open: as if nobody had bid yet).
  const bidAt = (code, name, test, open) => () => {
    const rec = History.fromCode(code);
    const g = Game.create({ dir: rec.dir, firstBidder: rec.firstBidder });
    g.hands = rec.hands.map(h => h.slice());
    const s = rec.names.findIndex(n => n.toLowerCase().startsWith(name.toLowerCase()));
    for (const b of rec.bids) { if (b.seat === s) break; Game.placeBid(g, b.seat, b.amount); }
    const got = AI.bid(g.hands[s], open ? 0 : g.highBid, () => 0.5, prof(rec.names[s]));
    return { got, ok: test(got), err: 'bid ' + got };
  };

  // Chucky's (level 10) opening bid on a hand.
  const maxBidOn = (hand, test) => () => { const got = AI.bid(cards(hand), 0, () => 0.5, prof('Chucky')); return { got, ok: test(got), err: 'bid ' + got }; };

  return [
    // ---- v1.95 / part 20b finding 1: block a 1-card opponent with a high non-bomb single (A or 2: v1.97 takes the lowest
    // that very likely holds), not the 3333 bomb.
    { name: 'p20b Mandy blocks Nick with A/2, not 3333', ctx: () => p20b(2, { history: [[0, '3'], [1, null]] }),
      expect: { type: 'single', noBomb: true, test: c => !!c && c.cards[0].p >= 14 } },
    // ---- v3.06 / part 20b finding 4: landlord sheds his lowest true single when a farmer acts between him and his partner.
    { name: 'p20b Chucky sheds his 10 on May\'s 3', ctx: () => p20b(1), expect: { play: '10' } },

    // ---- v2.00: Brenda (sj sj BJ) plays a spare joker single on Vincent's 2 and keeps the bomb.
    { name: 'v1.99 game: Brenda plays a spare joker on a 2', ctx: () => fromCode(V199, 28), expect: { type: 'single', test: c => !!c && c.cards[0].p >= 16 } },
    // ---- v2.00/v2.01: Maz (4444 + 6666, level 7) opens at 3 or more instead of passing (in the real game Vincent had bid 3 first).
    { name: 'v1.99 game: Maz opens with two bombs', bid: bidAt(V199, 'Maz', b => b >= 3, true) },

    // ---- v2.02 (to-do item 6): Mandy leaves a racing teammate's trick alone (no 223344 on Vincent's run).
    { name: 'Mandy game: no overtaking racing Vincent', ctx: () => fromCode(MANDY, 44), expect: { play: 'pass' } },

    // ---- v3.01/v3.02/v3.04 (report g1): Maz follows Vincent's full houses with her AAA full house.
    { name: 'g1 Maz follows 33999 with a full house', ctx: () => fromCode(R + '2026-12-19-g1-p0-mdjhu.txt', 76), expect: { notPass: true, type: 'fullhouse', noBomb: true } },
    { name: 'g1 Maz follows QQQ66 with a full house', ctx: () => fromCode(R + '2026-12-19-g1-p0-mdjhu.txt', 82), expect: { notPass: true, type: 'fullhouse', noBomb: true } },

    // ---- v3.32 (g7): teammate on 1 card plays right after Maz: leave the J to them, don't K it.
    { name: 'g7 Maz leaves Chucky\'s J to Vincent on 1 card', ctx: () => fromCode(R + '2026-12-20-g7-p0-9lqmh.txt', 115), expect: { play: 'pass' } },
    // ---- v3.32 (g10): feed a 1-card teammate the lowest single.
    { name: 'g10 Maz feeds Vincent a low single (#97)', ctx: () => fromCode(R + '2026-12-20-g10-p0-004fu.txt', 97), expect: { type: 'single', maxRank: '6' } },
    { name: 'g10 Maz feeds Vincent a low single (#115)', ctx: () => fromCode(R + '2026-12-20-g10-p0-004fu.txt', 115), expect: { type: 'single', maxRank: '6' } },
    // ---- v3.32 (g33): black jokers split when both reds are gone: one joker on the 2, not the bomb.
    { name: 'g33 Chucky splits the black jokers', ctx: () => fromCode(R + '2026-12-20-g33-p0-bltot.txt', 103), expect: { type: 'single', test: c => !!c && c.cards[0].p === 16 } },
    // ---- v3.32/v3.33 (g41): joker bomb + one play left: bomb any trick and go out.
    { name: 'g41 Mandy joker-bombs the K', ctx: () => fromCode(R + '2026-12-20-g41-p100-fe71y.txt', 86), expect: { play: 'sj BJ' } },
    { name: 'g41 Mandy joker-bombs the 2', ctx: () => fromCode(R + '2026-12-20-g41-p100-fe71y.txt', 92), expect: { play: 'sj BJ' } },
    // ---- v3.35 (g46): the rules (look-ahead off) play the J on Nick's 9.
    { name: 'g46 Jono plays J on the 9', ctx: () => fromCode(R + '2026-12-20-g46-p159-i7zxk.txt', 147), expect: { play: 'J' } },
    // ---- v3.36 (g50): feed Vincent (1 card) a single, not the 66.
    { name: 'g50 Nick feeds a single, not 66', ctx: () => fromCode(R + '2026-12-20-g50-p0-wz00o.txt', 89), expect: { type: 'single', not: '6 6', maxRank: '9' } },

    // ---- v3.43 (g55): farmers shed a spare low single on a teammate's 5 on trick 1 (a landlord beats it anyway).
    { name: 'g55 Jono sheds on Brenda\'s 5', ctx: () => fromCode(R + '2026-12-20-g55-p14-k2h4w.txt', 2), expect: { type: 'single', maxRank: 'A' } },
    { name: 'g55 Nick sheds on Brenda\'s 5', ctx: () => fromCode(R + '2026-12-20-g55-p14-k2h4w.txt', 4), expect: { type: 'single', maxRank: 'A' } },
    // Vincent: "even if it was a mid-card, teammates should feel free to play over it to shed" (Brenda's 10, trick 2).
    { name: 'g55 Nick sheds on Brenda\'s 10', ctx: () => fromCode(R + '2026-12-20-g55-p14-k2h4w.txt', 10), expect: { type: 'single', maxRank: 'A' } },
    // ---- v3.44 (g55, "play to defend!"): Jono bombs Chucky's 10-card run (bidder left on 5 cards with the lead) instead of betting a teammate covers.
    { name: 'g55 Jono bombs the run that leaves Chucky on 5', ctx: () => fromCode(R + '2026-12-20-g55-p14-k2h4w.txt', 26), expect: { notPass: true } },
    // Guard for v3.43: the same farmer doesn't shed over a teammate who looks like they're racing (v2.02 above) ...
    // ... and never spends a 2 or a joker to "shed".
    { name: 'g55 Jono keeps his 2 and joker', ctx: () => fromCode(R + '2026-12-20-g55-p14-k2h4w.txt', 2), expect: { test: c => !c || c.cards.every(x => x.p < 15) } },
    // ---- v3.45 (g59): the bidder (bid 7, 6 cards after) leads a K; Chucky and Brenda defend with a 2 instead of leaving
    // it to Nick, whose likely cover (an A) still lets the landlord in with any 2/joker.
    { name: 'g59 Chucky defends the K with a 2', ctx: () => fromCode(R + '2026-12-20-g59-p0-8f7fg.txt', 61), expect: { play: '2' } },
    { name: 'g59 Brenda defends the K with a 2', ctx: () => fromCode(R + '2026-12-20-g59-p0-8f7fg.txt', 64), expect: { play: '2' } },
    // ---- v3.48 (g69): Maz (bidder) holds 10 + an unbeatable joker bomb + a 9-card straight: shed the 10 on Vincent's
    // single 6 (sure finish), not the red joker. Later, with only 2..10 left, don't break the straight to beat a racing
    // farmer's 6-card straight (it left 2 3 4 she could never shed).
    { name: 'g69 Maz sheds the 10, keeps the joker bomb', ctx: () => fromCode(R + '2026-12-20-g69-p127-as6kj.txt', 66), expect: { play: '10' } },
    { name: 'g69 Maz keeps her 9-card straight whole', ctx: () => fromCode(R + '2026-12-20-g69-p127-as6kj.txt', 90), expect: { play: 'pass' } },
    // ---- v3.49 (g65): a racing farmer's shed on a teammate's trick never breaks a bomb (Alice: 9999+3 on Vincent's full house).
    { name: 'g65 Alice keeps her 9999', ctx: () => fromCode(R + '2026-12-20-g65-p18-3vmi7.txt', 2), expect: { test: c => !c || c.cards.filter(x => x.p === 9).length < 4 } },
    // ---- v3.49 (Vincent, 10k-game sim: teammate bombs should be rare and the bomber had better win): no bomb, and no play
    // that uses a four of a kind, on a teammate's trick unless it leaves a sure finish. Mandy blocked a 1-card landlord here with 9999.
    { name: 'no bomb on a teammate\'s trick without a sure finish', ctx: () => built({
      seats: [
        { name: 'Mandy', team: 'T', hand: '9 9 9 9 3 4 5 6 8 10 Q K' },
        { name: 'Chucky', team: 'L', hand: 1 },
        { name: 'Jono', team: 'T', hand: 9 },
        { name: 'Maz', team: 'L', hand: 12 },
        { name: 'May', team: 'T', hand: 10 },
        { name: 'Nick', team: 'T', hand: 8 },
      ],
      me: 0, bidder: 3, bid: 4, target: 'K', lastSeat: 5, history: [[5, 'K']] }),
      expect: { test: c => !c || !c.cards.some(x => x.p === 9) } },
    // v3.50 (Vincent): the exception: block a 1-2 card landlord with a bomb when a lead they can't follow comes next.
    { name: 'bomb a teammate\'s trick to block, then lead a 5-card straight', ctx: () => built({
      seats: [
        { name: 'Mandy', team: 'T', hand: '9 9 9 9 3 4 5 6 7 10 Q K' },
        { name: 'Chucky', team: 'L', hand: 1 },
        { name: 'Jono', team: 'T', hand: 9 },
        { name: 'Maz', team: 'L', hand: 12 },
        { name: 'May', team: 'T', hand: 10 },
        { name: 'Nick', team: 'T', hand: 8 },
      ],
      me: 0, bidder: 3, bid: 4, target: 'K', lastSeat: 5, history: [[5, 'K']] }),
      expect: { play: '9 9 9 9' } },
    // ---- v3.51 (part 20b finding 3): a landlord keeps an early bomb. May (bidder) bombed a single 2 with 7777 while no
    // farmer was close to going out and 333, 10 10 and AAA were still to play.
    { name: 'landlord keeps 7777 on an early 2', ctx: () => built({
      seats: [
        { name: 'May', team: 'L', hand: '3 3 3 7 7 7 7 10 10 A A A' },
        { name: 'Jono', team: 'T', hand: 15 },
        { name: 'Chucky', team: 'L', hand: 9 },
        { name: 'Nick', team: 'T', hand: 13 },
        { name: 'Alice', team: 'T', hand: 10 },
        { name: 'Maz', team: 'T', hand: 9 },
      ],
      me: 0, bidder: 0, bid: 3, target: '2', lastSeat: 5, history: [[5, '2']] }),
      expect: { play: 'pass' } },
    // ... but still bombs when the farmer holding the trick is close to going out.
    { name: 'landlord still bombs a farmer on 2 cards', ctx: () => built({
      seats: [
        { name: 'May', team: 'L', hand: '3 3 3 7 7 7 7 10 10 A A A' },
        { name: 'Jono', team: 'T', hand: 15 },
        { name: 'Chucky', team: 'L', hand: 9 },
        { name: 'Nick', team: 'T', hand: 13 },
        { name: 'Alice', team: 'T', hand: 10 },
        { name: 'Maz', team: 'T', hand: 2 },
      ],
      me: 0, bidder: 0, bid: 3, target: '2', lastSeat: 5, history: [[5, '2']] }),
      expect: { play: '7 7 7 7' } },
    // ---- v3.51: lead budget: with the lead, Jono (bidder) leads a straight that can only go as a lead, not a pair of 4s.
    { name: 'lead budget: lead the straight, not 44', ctx: () => built({
      seats: [
        { name: 'Jono', team: 'L', hand: '3 4 4 4 5 6 7 10 J J J Q Q K K' },
        { name: 'Maz', team: 'T', hand: 15 },
        { name: 'May', team: 'T', hand: 7 },
        { name: 'Nick', team: 'L', hand: 15 },
        { name: 'Alice', team: 'T', hand: 11 },
        { name: 'Mandy', team: 'T', hand: 11 },
      ],
      me: 0, bidder: 0, bid: 3 }),
      expect: { type: 'straight', n: 5 } },
    // ---- v3.58 (bug reports g70): Alice (farmer) put 2 2 on partner May's K K "to block" the bidder sitting after her.
    { name: 'g70 #29 Alice keeps 2 2 on the partner\'s K K', ctx: () => fromCode(R + '2026-12-23-g70-p39-ayf8e.txt', 29), expect: { play: 'pass' } },
    // May bombed Vincent's Q with 6666 while holding a spare 2 (a look-ahead pick, so this one runs with look-ahead on).
    { name: 'g70 #57 May plays her 2 on the Q, no bomb', lookAhead: true, ctx: () => fromCode(R + '2026-12-23-g70-p71-kdmag.txt', 57), expect: { play: '2' } },
    // ... and with two long hands left she leads one and goes out with the other, instead of splitting them (777 alone).
    // (From that turn: say she plays the 2, Intelligate covers it with the small joker, she takes it back with 6666 and leads.)
    { name: 'g70 two long hands: don\'t split them into a farmer on 5', ctx: () => {
      const c = fromCode(R + '2026-12-23-g70-p71-kdmag.txt', 57), gone = [6, 6, 6, 6, 15];
      const i = c.names.indexOf('Intelligate');
      return { ...c, hand: c.hand.filter(x => !gone.includes(x.p)), target: null, lastSeat: null, counts: { ...c.counts, [c.me]: 10, [i]: c.counts[i] - 1 },
        seen: [...c.seen, 15, 16, 6, 6, 6, 6], history: [...c.history, { seat: c.me, ps: [15] }, { seat: i, ps: [16] }, { seat: c.me, ps: [6, 6, 6, 6] }] };
    }, expect: { n: 5 } }, // the full house or JJJJ + 3: either way the other one goes out next
    // ---- v3.59 (bug report g70, Vincent): Maz (farmer) held 3 4 5 5 6 888 10 Q K 2 and put a 5 on Nick's 4, breaking 88855
    // for a 2-3-4-5-6 straight she never led. Her single 4 out of 4 4 5 5 before that was fine: 55 still made the full house.
    { name: 'g70 #55 Maz keeps the 55 that makes her full house', ctx: () => fromCode(R + '2026-12-23-g70-p69-mga93.txt', 55),
      expect: { type: 'single', not: ['5', '8'] } },
    { name: 'g70 #7 Maz may still lead a low single', ctx: () => fromCode(R + '2026-12-23-g70-p69-mga93.txt', 7), expect: { n: 1, maxRank: '6' } },
    // ---- v3.63 (bug report g9): Mandy played 10 10 out of 10 10 10 10 on Maz's 9 9: it can't hold, and it costs the bomb.
    { name: 'g9 #95 Mandy keeps her four 10s whole', ctx: () => fromCode(R + '2026-12-23-g9-p119-rth1k.txt', 95), expect: { play: 'pass' } },
    { name: 'g9 #95 Mandy keeps her four 10s whole (look-ahead)', lookAhead: true, ctx: () => fromCode(R + '2026-12-23-g9-p119-rth1k.txt', 95), expect: { not: ['10 10'] } },
    // ---- v3.63 (bug report g75): Chucky led a black joker bomb with AAA 10 10 left and lost it to a red joker bomb.
    { name: 'g75 #42 Chucky leads the full house, not the black joker bomb', ctx: () => fromCode(R + '2026-12-24-g75-p0-tf81o.txt', 42), expect: { type: 'fullhouse' } },
    { name: 'g75 #42 Chucky leads the full house (look-ahead)', lookAhead: true, ctx: () => fromCode(R + '2026-12-24-g75-p0-tf81o.txt', 42), expect: { type: 'fullhouse' } },
    // ... and Maz (farmer) put A A on teammate May's Q Q "so the bidder can't follow cheaply".
    { name: 'g75 #53 Maz leaves May\'s Q Q alone', ctx: () => fromCode(R + '2026-12-24-g75-p0-tf81o.txt', 53), expect: { play: 'pass' } },
    // ---- v3.65: a landlord doesn't spend its bomb on a farmer who only looks like they're racing (8 cards, two overtakes of a teammate).
    { name: 'v3.65 landlord keeps 9999 on a racing read alone', ctx: () => built({
      seats: [
        { name: 'Nick', team: 'L', hand: '3 4 4 5 6 8 8 9 9 9 9 10 J' },
        { name: 'May', team: 'T', hand: 14 },
        { name: 'Jono', team: 'T', hand: 8 },
        { name: 'Alice', team: 'L', hand: 14 },
        { name: 'Maz', team: 'T', hand: 13 },
        { name: 'Mandy', team: 'T', hand: 13 },
      ],
      me: 0, bidder: 0, bid: 3, target: '2', lastSeat: 2, seen: '5 J 6 6 K K 7 2',
      history: [[1, '5'], [2, 'J'], [3, null], [4, null], [5, null], [0, null], [1, null], [2, '6 6'], [3, null], [4, null], [5, null], [0, null],
        [1, 'K K'], [2, null], [3, null], [4, null], [5, null], [0, null], [1, '7'], [2, '2']] }),
      expect: { play: 'pass', why: /racing/ } },
    // The note names the made hand a follow breaks, instead of "cards you would play anyway".
    { name: 'v3.65 note: which hand a follow breaks', ctx: () => built({
      seats: [
        { name: 'Nick', team: 'L', hand: '6 6 8 8 9 J J J K K K 2' },
        { name: 'May', team: 'T', hand: 14 },
        { name: 'Jono', team: 'T', hand: 14 },
        { name: 'Alice', team: 'L', hand: 14 },
        { name: 'Maz', team: 'T', hand: 13 },
        { name: 'Mandy', team: 'T', hand: 13 },
      ],
      me: 0, bidder: 0, bid: 3, target: '5 5', lastSeat: 5, seen: '5 5', history: [[5, '5 5']] }),
      expect: { play: '6 6', why: /breaks up your full house of Js/ } },
    // ---- v3.67 (bug report g87): Nick split AAA to feed May (2 cards) a pair of As she could hardly beat, keeping his 5.
    { name: 'g87 #103 Nick keeps AAA and feeds May his 5', ctx: () => fromCode(R + '2026-12-24-g87-p114-y8kp5.txt', 103), expect: { play: '5' } },
    { name: 'g87 #103 Nick keeps AAA (look-ahead)', lookAhead: true, ctx: () => fromCode(R + '2026-12-24-g87-p114-y8kp5.txt', 103), expect: { not: ['A A', 'A'] } },
    { name: 'v3.67 a spare low pair still feeds a teammate on 2 cards', ctx: () => built({
      seats: [
        { name: 'Nick', team: 'T', hand: '4 4 7 9 J K K K' },
        { name: 'Maz', team: 'T', hand: 11 },
        { name: 'Brenda', team: 'L', hand: 12 },
        { name: 'Jono', team: 'T', hand: 9 },
        { name: 'May', team: 'T', hand: 2 },
        { name: 'Alice', team: 'L', hand: 12 },
      ],
      me: 0, bidder: 5, bid: 3 }),
      expect: { play: '4 4', why: /lowest pair/ } },
    // ---- v3.69: the most aggressive level passes on really weak hands, but still opens on hands others pass.
    { name: 'v3.69 Chucky passes a really weak hand', bid: maxBidOn('3 4 4 5 6 6 8 8 9 9 10 J J Q K K A', b => b === 0) },
    { name: 'v3.69 Chucky still opens a so-so hand', bid: maxBidOn('3 3 4 5 5 6 7 8 9 9 10 J Q K A 2 2', b => b === 3) },
  ];
};
