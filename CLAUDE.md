# Landlord: notes for Claude

Vincent's 6-player Landlord (Dou Di Zhu) game: you vs 5 bots, house rules, installable web app.
This file is the handoff. Read it instead of old chats or handoff docs, and update it at the end of each part.

## Keep chats small (Vincent's limit: ~100k tokens, about 40k of which is fixed overhead)
- Don't search past chats or read old handoff docs. Everything needed is here or in the code.
- Grep for what you need and cap output (`| cut -c1-200 | head`). `play.js` ~62 KB and `ai.js` ~49 KB: never read whole.
- Screenshots only when layout matters, cropped to the element. Test with Playwright `evaluate` and printed values first.
- Offline: sw.js network-first (6 s timeout, cache-busted `?_sw=`) then cache; only on https top-level (GitHub Pages), not the claude.ai artifact.
- Heavy jobs (simulations, sweeps): run in a subagent or in files, and bring back only a summary.
- Give a token estimate before each task, and flag the chat size as it grows. Offer to update this file at ~80k.

## Where things live
- Live app: artifact slug `40afb2e6-7847-48e3-a2ea-a1a8454eba3b` (https://claude.ai/artifact/8zHmWmD3FRekxoLZRvTcGA).
- Repo: github.com/chanmeister/landlord, `main`, served at https://chanmeister.github.io/landlord/ (installed PWA on phones).
- Version: `APP_VERSION` in `js/app.js` (shown in ⚙ Options).
- Firebase console: project sydneylandlords-3bd6e (Vincent's Google account). Rules live in tools/firebase/database.rules.json.

## Release steps (every change)
1. Bump `APP_VERSION`. Syntax check: `node -e "new Function(require('fs').readFileSync('js/X.js','utf8'))"`.
2. `list_files` on the artifact, check the repo's files match its sha256 (so nothing is overwritten), publish only the changed files with `publish_files` and the current `base_version`.
3. Commit as Claude and push the same change: `git -c push.negotiate=true push origin HEAD`. Fetch/rebase first if behind.
4. Adding or removing a file: update `FILES` and bump `CACHE` in `sw.js`.
5. Bot logic (ai.js) changes: `node tools/bottest.js` must pass (all cases), and add a case for every bot fix.

## Files (`js/`)
| File | What |
| --- | --- |
| engine.js | Cards, combos, rules (`classify`, `beats`, `isBomb`, `buildDeck`, `shuffle`). Node-loadable. |
| ai.js | Bots: `plan`, `strength`, `bid`, `kittyCount`, `splitKitty`, `choosePlay`, `bidWhy`/`kittyWhy`. Personality `profile = {style, aggr}`, aggr = (level-5)/5. Node-loadable with engine.js. |
| bots.js | Bot list (8 defaults), names/styles/levels, level names, `REVS` one-off updates to saved settings (`botsRev`). |
| game.js | One hand's state machine: deal, bid, kitty, play, score. |
| play.js | Play vs bots: table UI, game flow (`start`), seating (5 of the bots drawn each game), scores (`botScores` by name, `botRounds` grid), developer tools (`devRefresh`, `showWhy`, undo). |
| replay-table.js | Full replay on the real table (shares PlayMode state through a bridge object). |
| history.js | Saved games, game codes (`LL2-…`, old `LL1-…` still load), summary replay viewer. |
| app.js | Home screen, ⚙ Options, Bots menu. |
| net.js | Firebase only (v3.0): `CONFIG` (Vincent's project sydneylandlords-3bd6e), SDK 13.5.1 from gstatic loaded on first use, anonymous sign-in, get/set/update/on/txn/presence. `configured()` only on *.github.io / localhost; `?emu=1` = local emulators. |
| online.js | Online table (v3.0): lobby (`Online.open`) + game sync. Host deals, runs bots, logs moves; every phone runs play.js from the log, rotated so "me" = view seat 0 (`v()`/`ab()`). Unseen cards are placeholders (`ph`, ids 1000+). Part B (v3.03): `subs`, `claims`, `watch()` every 1 s, catch-up via `catching()`. Part C (v3.27): `scores`, watchers (`watchingNow`), sets of 3 (`meta.set`, v3.29: seats fixed per set). |
| ui.js | `Store` (localStorage, prefix `landlord6:`), cards, dialogs, toasts, animations. |

## House rules (in engine.js / game.js)
2 decks + 4 jokers, 17 cards each, 6 middle cards. Bids 3–7, minimum 3; if everyone passes, the opener wins automatically at 2.
The winning bidder takes 1–5 middle cards and the partner gets the rest; 2 landlords vs 4 tenants (called Farmers in the game text since v3.34).
To beat a hand: same number of cards and higher (no hand types). 5-card hands use poker ranking; a full house beats another by its triple.
Consecutive pairs beat a straight of the same card count. Bombs beat anything.

## Bots (bots.js defaults; level 0 Rock … 10 Maniac)
Names have no -bot (v3.31; the UI adds "bot"). May defender 2 · Jono racer 9 · Chucky racer 10 · Maz balanced 7 · Brenda defender 1 · Mandy defender 0 · Nick balanced 5 · Alice balanced 6 (v1.96, REVS rev 2).
Level 10: opens at 3 from strength 4.5 or with two bombs (about 7 hands in 10, v3.69), takes all 5 middle cards, bids 4+ only with a bomb or 3+ triples. Level 0: needs 3 bombs + support to bid.
Level ≤2: needs 2 bombs + support. Bot Plan ideas still open in ai.js.

## Testing
- Serve: `python3 -m http.server 8765` in the repo, Playwright on `http://localhost:8765/index.html`.
- `PlayMode.stop(); PlayMode.start()` starts a fresh game. Developer options: `Store.set('dev', true); PlayMode.devRefresh()`.
- Replays: `PlayMode.replay(rec)`; a rec from `Game.create({})` with all bids `amount:0`, `autoWin:true` gives a short one.
- Node: concatenate engine.js + ai.js into a `new Function` with a `module` to use `Engine`/`AI` headless.
- Bots: `node tools/bottest.js [filter]` (v3.43): regression cases in `tools/bottest-cases.js`, positions from bug-report codes
  (play number as tools/rp.js prints it) or hand-built (`built({seats,...})`), each asserting the bot's play (look-ahead off, seeded,
  3 seeds each; VERBOSE=1 prints picks + why). Pass `<repo>` as 2nd arg to run another copy of js/ (e.g. old ai.js) against the cases.
- Multiplayer: `tools/mptest/` (see its README): 66 scenarios with real browser phones on the Firebase emulators, rules loaded.
  `NO_PROXY='*' node tools/mptest/run.js [numbers|words]`, ~25 min for all. Add a scenario for every online.js fix,
  and after online.js changes also run `soak.js` (random play, 10+ min on 4 tables side by side).

## Log
- v1.80–v1.82 (part 14): bots Mandy, Nick, Alice; 5 of 8 drawn each game; scores keep running for everyone; level names; level 0/10 bidding.
- v1.83 (part 15): home has "Play vs bots" → 🎲 Random bots / 🤖 Choose bots (pick 5, saved as `chosenBots`, passed as `PlayMode.start({bots})`);
  Live game helper in a 🚧 Work in progress section below the settings (v1.84, both play buttons gold; v1.85 home ghost buttons less raised);
- v1.86: gold glow (`.seat.lord`, filter drop-shadow so the turn pulse still shows) behind landlord bots' avatars; set where the role badge updates in play.js. buttons raised with a lip and press down, selected `.seg` options flat with a gold outline.
- v1.87 (part 16): look-ahead only offers a bomb on a teammate's trick if `sureFinish` (ai.js): the bomb leaves one play,
  or no bomb can be unseen and all but one remaining play are sure winners. 200-game sim: teammate bombs 28 → 3, all 3 fine
  (two blocks of an opponent on 1 card, one bomb-then-out). Vincent's example: Chucky joker-bombed May's 7777 holding 22255 + a single.
- v1.88 (part 17): replays show the trick number next to the step (`History.trickAt(steps, n)`, used by history.js and replay-table.js).
- v1.89 (part 17): replay speed buttons removed (always 1×); ⏪/⏩ jump to the previous/next trick's lead (`History.trickStep(steps, i, dir)`).
- v1.90 (part 18): all six part-17 findings fixed in ai.js `choosePlayInner`:
  `raceRead(s)` (0–1 score: +0.3 per overtake of a tenant mate, +0.15 if with a 2/joker on K+, +0.2 for leading low after,
  + up to ~0.64 for few cards) replaces the `racers` flag; `racerHolds` needs raceRead ≥ 0.55 + 0.2·aggr (+0.2 if racing myself).
  `shapeLike`/`shapeAdj(n)` read landlords' shapes (lead +1, follow +0.4, cover low single/pair high −0.4, pass −0.6 low / −0.2 high,
  −0.1 when their mate holds), used in the guard lead, teammate-next shed (now singles/pairs only) and other tenant leads.
  `ownOut` (0–1, own chance of going out + aggr) scales the guard's low-single penalty (weaker into the partner than the bidder).
  Race shed on a teammate's trick never uses a 2/joker. Why texts fixed ("looks like they're racing", "a high play is on the table",
  guardWho by seat). Sims: no new anomalies; landlord win rate 46.6% → 47.3% over 600 hands (no change).
  Test harness pattern: build ctx by hand (see part 18: hand/order/counts/history/maxBid) and call `AI.choosePlay(ctx,{lookAhead:false})`.
- v1.91 (part 18, Vincent): teammate-next shed may lead a plain triple and never breaks a set (play cost ≤ baseCost + 0.3):
  with 333 QQ it leads 333 or QQ, never 33 or a single 3 (that leaves a lone 3 to shed). Note: the planner may put a 3 into
  A-2-3-4-5-6, so 33 out of 333 is fine when the third 3 goes into a straight.
- v1.92 (part 18, Vincent): a racing tenant may put a 2 (never a joker) on a teammate's trick early to win the lead and shed
  low cards next: needs a low single/pair (≤ 6) in its plan and minOpp ≥ 10 − 3·aggr. Why: "take the lead with your 2…".
- v1.93 (part 19, Vincent's code): Jono (partner) took Vincent's 999 with JJJ, then had to lead a lone K into Maz (1 card, a 2).
  Rules said pass; look-ahead overruled it (JJJ ~60% vs pass ~33%) because play-outs deal the teammate's hidden hand at random
  (Vincent held a sure-winning small joker + 6666 + 4). Fixes in ai.js: look-ahead only considers taking a teammate's trick if it
  leaves the bot with fewer cards than the teammate or `sureFinish`; quickPlay blocks (covers a teammate's play with its highest
  non-bomb) when a nearly-out opponent (≤2 cards, can match the size) plays before the trick returns. 300-game sims: no anomalies.
  Open idea: bias look-ahead deals by bids (a big bidder's hidden hand is stronger than random).
  Headless code replay script pattern: see part 19 (fromCode sliced from history.js with Engine passed in, Game.create then set hands/kitty).
- v1.94 (part 20b): LL2- game codes in history.js (`toCode` writes LL2-, `toCode1` keeps LL1-, `fromCode` reads both).
  Bit-packed: deal as base-7 owner per card id (BigInt, 304 bits), middle order as a permutation, bids (6-bit count; Vincent's
  game had 16 bids), scores as signed varints, names as an index into the append-only `NAMES` list (else text), time in minutes.
  A play: 1 bit "seat = next in turn order with cards" (else 3 bits), 1 bit pass, then count-1 and each card's index in the
  player's current hand (ids ascending, kitty already split), sized to the hand. Vincent's code 759 -> 218 chars; 306 codes
  (300 sim + his) average 604 -> 182, all round-trip field for field. tools/sim.js now slices `toCode1` (still writes LL1-).
  Possible later: deal as a ranked permutation instead of base 7 (~-10 chars), not worth it yet.
- v1.95 (part 22, bomb logic): blocking a nearly-out opponent (ai.js `finishChance(c,k)`, 0-1 chance a k-card player beats c
  from unseen cards) picks: (1) a bomb that leaves plan length <= 1 (Vincent: bomb if it leaves one lead, then go out), else
  (2) the cheapest non-bomb with risk <= `safeRisk` = 0.1 + 0.05*aggr (5% Rock .. 15% Maniac), else (3) lowest risk, bombs last.
  Part 20b finding 1 fixed: Mandy now blocks with her 2 (1 joker unseen, ~4%) instead of 3333. 300-game sim (seed 7, look-ahead
  off) old vs new: teammate bombs not going out 5 -> 2, no illegal/errors, landlords 47% -> 49% (noise). Test: /tmp/t/mandy.js
  pattern (hand-built ctx). Findings 2-4 of part 20b still open. README.md rewritten for GitHub (part 22).
- v1.97 (part 23, single follow): ai.js `wantLead` (race ? 1 : ownOut, halved if a helper) and `acceptRisk` (chance of
  being beaten a bot takes for the lead: 0.05 + 0.05*aggr + wantLead*(0.08 + 0.04*aggr), capped 0.3; Rock helper 0%,
  middle 5%/13%, Maniac 10%/~27%). The joker single follow (was ~504, a count of higher cards + gamble) moved below `race`
  and uses `beatChance(c)` (chance an opponent still to act holds a higher single, by their card counts). The v1.95 block
  keeps `safeRisk` 0.1 + 0.05*aggr (being beaten there = opponent out) but a helper now blocks with its lowest safe card and
  a bot with wantLead >= 0.5 with the higher one. `lc()` fixes "single a" in why texts. A/B on identical decisions (300 games,
  seed 7, same gamble rolls): 2 plays differ, 0 extra bombs. Teammate bombs not going out vary 1-6 per 300 games by seed
  in both versions (game divergence, all from the v1.95 block). Tests: /tmp/t/single.js pattern (hand-built ctx).
  Possible later: a helper passing a block to a teammate who acts before the finisher.
- v1.98 (part 24, replay bug FIXED, the "Open bug" from part 18): the trick-end fade on `#centerCards` (fill 'forwards', play.js
  and replay-table.js) is cancelled only after `wait(300)`; pressing Forward / ▶❚❚ / ⏩ (or Undo in a live game) in that 0.3 s
  aborts the step (epoch) before the cancel, so the middle stayed at opacity 0 and later plays showed a label with no cards.
  Dev options only mattered because 🧠 notes make you step by hand. Fix: `setCenter` cancels any animations on #centerCards.
  Repro: /tmp/rp3.py (Playwright, slider to a step before a trick end, Forward, poll for a running opacity-0 animation, click).
- v1.99 (part 25, code bug SOLVED: not an app bug): Vincent's PC copy of the LL2 code had lost 4 underscores (`__` -> `_` x2,
  `Q__w` -> `Qw`; something on the way from phone to PC treated `__` as bold). His fresh copy loads (115 plays, all legal, re-encodes
  identically). Fix: `toCode` now writes `LL3-` = the LL2 bit body with `.` in place of `_`, plus a 2-char checksum (FNV-1a mod 3844,
  letters/digits only so a code never ends in '.'), checked before decoding ("This code was changed while it was copied…").
  `fromCode` reads LL3/LL2/LL1, accepts `_` for `.` and `…` for `...`. Tests (/tmp/t/ll3test.js, sim records via a sim.js copy
  that keeps every rec and rebuilds bidder/partner/winner with Game): 281 sim games round-trip, 0 codes with `_`; 2000 one-char
  damages: 1999 caught by the checksum, 1 by the decoder. Vincent's game in LL3:
  LL3-JanJILGAgXVF-rn2nL9ggLKzVkfw0sKmrHuFsIbazD-kInI1dyMMdwrIkElHU7YGMGQgxBQG6Bk0xk0wc4oAAOc.8UaIkT.8ILwlUE.f.AEB38G..A0CQf.8IvBGuErwlH.wBwXB0FwH.wwjEf.CDfC1SoiREf.AMBBX.wgvwiMXuYDf.wQ..wf.BC..QAAqg
- v2.00 (part 26, to-do item 2, Vincent's LL3 game): (a) Brenda held sj sj BJ; ai.js dropped every single-joker follow when holding 2+
  jokers (to save the bomb), so she passed Vincent's 2s even when her sj was a sure winner. Now a joker the plan holds as a single
  (3 jokers = bomb + spare) stays a candidate (`spare` set from plan(hand)); she plays sj and keeps BJ+sj. (b) Maz (level 7, 4444+6666,
  strength 6.4 -> 7.4 aggressive, needs 8) passed: non-cautious bots (aggr >= 0) now bid at least 3 with 2+ bombs (`bid` and `bidWhy`).
  300-game sim seed 7 old/new: 0 illegal/errors, 3-bids 166 -> 179, teammate bombs not out 2 -> 5 (normal 1-6 range).
  Replay script: /tmp/t/load.js + g.js + rp.js (rp.js <seat> prints each turn's actual play vs bot pick + why).
- v2.01 (part 26, Vincent: "a 3 is a safe bid"): `maxBidFor` bids 3 from strength 7 (was 8), for every bot and your own bid advice.
  Two-bomb floor (v2.00) kept for weak two-bomb hands under 7. Opening-bid rate (4000 hands): levels 0-2 unchanged (bomb gates),
  L5 23 -> 32%, L6 27 -> 38%, L7 32 -> 46%, L9 46 -> 63%. 300-game sim seed 7: auto-wins at 2: 19 -> 5, bids of 4: 51 -> 77,
  landlord win % at 3: 41 -> 46, 0 illegal/errors, teammate bombs not out 5 -> 6. Script: /tmp/t/bidrate.js.
- v2.02 (part 27, to-do item 6, Vincent's LL2 Mandy game): ai.js raise branch ("raise your teammate's play") now (a) leaves a
  teammate's trick if `raceRead(lastSeat) >= 0.45 + 0.2*aggr` (racing read; Mandy level 0 leaves it at 0.25, Vincent on 3 cards = 0.48),
  why "X looks like they're racing: leave their trick alone"; (b) only raises if `followChance(target, before) * guard >= 0.25`:
  `followChance` deals the unseen cards 120 times (own seeded LCG, doesn't move Math.random) to the landlords acting before the
  trick returns and counts deals where one has a non-bomb play that beats it. Mandy's 223344 on Vincent's 99 10 10 JJ: fc 0 vs May
  (8 cards) and racing read -> pass; her early KK on Jono's 10 10 (fc 1 vs Chucky, 20 cards) unchanged. `looks(s)` fixes
  "You looks" (human seat now "Your teammate looks"). Sims (look-ahead off) old/new: seed 7 landlords 49.5 -> 42.4%, seed 11
  48.7 -> 47.7%, 0 illegal/errors, teammate bombs not out 6/6 -> 6/0. Replay script: /tmp/t/rp.js <codefile> <name|all> [repo].
- v2.03 (part 28, to-do item 4 step 1): ai.js `threat(s, hasLead)` (0-1, after `raceRead`): base = part 23b odds by cards
  (THR = [0,1,.55,.45,.3,.55,.4,.25,.17], then -0.03/card), x shape evidence for 3+ cards (`shapeEv` seat:size: lead +0.35,
  follow +0.2, pass on a 3+ trick -0.3; minus 0.07 per trick of that size gone (`sizeGone`), clamp 0.3-1.5), x0.85 tenant,
  x1.15 bidder at 5+, x0.6 without the lead. `bombsBy` counts bombs each seat played. Only `danger` (follow section) uses it so
  far: holdThr (trick holder, with lead) or anyThr (any opponent, no lead) >= dBar = 0.3 + 0.1*aggr, -0.08 if a teammate
  already bombed (I'm more the defender), +0.15 if I'm racing/wantLead and a teammate acting after me on this trick has more
  cards and no bomb spent (they defend better). Old cutoff was holder <= 4 cards or minOpp <= 3.
  Sims 300 games look-ahead off old/new: seed 7 landlords 43.3 -> 40.3%, seed 11 48.0 -> 51.0% (noise), 0 illegal/errors,
  bombs 395 -> 408 / 365 -> 440 (more defence on 5-6 card holders), teammate bombs not out 6 -> 3 / 0 -> 2.
  Hand-built tests (/tmp/t/thr.js) kept hitting earlier branches (big bid, guard, free single); not a good harness for this.
- v2.04 (part 29, to-do item 4 steps 2-3, supersedes the v2.03 `threat`/`danger`): ai.js `choosePlayInner` has `outIfLead(s)` (0-1 chance s goes out
  if they get the lead: Part 23b table by team, x shape evidence for 3+ cards: 1 - 0.04 per play of that size gone (high ones 1.5),
  x (1 + own sizeEv: led +0.15, followed +0.08, passed on an opponent's trick -0.12), clamped 0.5-1.4; bidder at 5+ up, never-bid x0.9),
  `nearThr` = 0.3 + 0.1*aggr (+0.1 racing, -0.08 if a teammate already bombed), `nearOut(s)` (<= 2 cards or outIfLead >= nearThr),
  `nearSeats`/`nearN` (replaces minOpp in leading, helper feed, joker follow, danger, leadReason), `condBeat`/`finishProb(c,s)`
  (3+ cards: outIfLead x chance their k-card hand beats c, seeded deals). Block: finishers include 3+ card opponents whose
  finishProb >= 0.1 + 0.05*aggr (0.35 + ... on a teammate's trick; a 0 floor for Mandy caused ~30 teammate bombs per 300 games,
  fixed); oppHolds also when the holder is nearOut and outIfLead >= nearThr + 0.1 (e.g. bidder on 5 cards). Leads: +6 x finishProb
  cost on the size a 3+ card threat holds ("An opponent on 5 cards could finish on one 5-card play, so lead a different size").
  Defence: if the block would spend a bomb/2/joker on a 3+ card holder and a teammate acts later with followChance >= 0.6
  (and holder threat < 0.6, or I'm racing), pass to them. Not changed: weakFirst (~325), quickPlay/look-ahead (~382-487) cutoffs.
  v2.03's `threat()` is removed; its teammates-spent idea (`bombsBy`/matesSpent) lives on in `nearThr`. Sims 300 games (look-ahead off) old/new: seed 7 landlords 42.4 -> 48.3%, seed 11 47.7 -> 49.1%,
  0 illegal/errors, teammate bombs not out 6/0 -> 4/1. Hand tests: /tmp/t/th.js (A-D: 5-card bidder holds, bomb-only with/without
  mate after, leading into a 5-card bidder with/without many 5s gone).
- v2.05 (part 30, to-do item 5, joker pair both ways): ai.js `splitJokers(hand)` (only while playing, view set): with 2-3 jokers,
  split them into single plays when every joker single is a sure single winner, the bomb plan has fewer controls (winners + bombs)
  than losers - 1, and `bombOutChance()` (hypergeometric: any opponent holding 4+ of an unseen rank, or 2 unseen jokers) <=
  0.12 + 0.12*aggr (+0.06 if 3+ leads short). `plan(hand, noSplit)` memo key gets `|s`; `greedyPlan({splitJ})` takes each joker as
  a single (else the pair step re-pairs them into a joker bomb). The existing `spare` filter (v2.00) then lets joker singles be
  played; choosePlay overrides the why ("No bomb can still be out ... two single winners than as one bomb"). Bidding/kitty keep the bomb.
  Tests /tmp/t/jk.js: A split (no bomb out, 5 losers) takes a landlord's 2 with RJ; B bombs ~24% out keeps; C 2 losers keeps.
  Sims 300 games look-ahead off old/new: 0 illegal/errors, landlords (excl. auto-wins) seed 7 48.3 -> 46.9%, seed 11 49.1 -> 48.6%,
  teammate bombs not out 4/1 -> 4/4 (normal 1-6 range). Seed 7: 48 single-joker plays from 2-joker hands, 8 by the new split.
- v2.06 (part 31, to-do item 3, defence by bid size): ai.js `winBid` (maxBid[bidder], default 3) and `bidDef` = (winBid-3)/4 clamped
  0-1, tenants only. guard *= 0.8 + 0.5*bidDef - 0.2*max(0,aggr)*(1-bidDef) (bid 3: Maniac 0.6, Rock 0.8; bid 7: 1.3). nearThr
  += 0.05 - 0.15*bidDef (bid 3 lets more through, 7 defends sooner). The big-bidder branch ("never hand them the lead") now also
  fires when either landlord holds the trick at 6-7; nb cost <= baseCost + 1 + bidDef; 2s/jokers allowed at bidDef >= 0.75;
  bomb bar = cards <= 4 + 6*bidDef (cautious) / 8 + 8*bidDef (others), was 4 / 12. Why texts "The landlords bid 7: bomb early...".
  Sims 300 games look-ahead off old/new, seeds 7+11 pooled (games diverge, noisy): landlords win at 3 43.7 -> 47.4%, at 4
  56.3 -> 46.3%, at 5 53 -> 46%, at 6 39 -> 48% (18/25 hands, too few); 0 illegal/errors, teammate bombs not out 4/4 -> 3/2.
  Not tested by hand-built ctx. A/B sim setup: copy js/ to /tmp/old with HEAD's ai.js, sim.js copy with `const JS = '/tmp/old'`
  placed in tools/ (it requires relative paths), then sim-summary.js "Bid" rows.
- v2.07 (part 32, to-do item 8, Vincent): in-game ? (Rules) button replaced by 🐞 Report a bug (play.js `bugModal`; Rules still on
  home). Builds a rec from the live `g` like History.save (not stored), `History.toCode` -> LL3 code, optional note; 💾 Save (.txt
  download), 📋 Copy, 📤 Share (navigator.share, falls back to copy). Text: "Landlord bug report (vX, game N, play K)" + note + code.
  Unfinished recs replay: replay-table.js / history.js skip reveal/kitty/plays while `bidder == null`; end label "🐞 The game
  stopped here (bug report)" when winner is null. Tested (Playwright): codes from bidding and 25 plays in round-trip, both replays, 0 errors.
- v2.08 (part 33, loose ends): the 🧠 note only came back via the 🧠 button; turning strategy on from ⚙ Options (devWhy) or
  Developer options off/on left it hidden until the next play. Now `devRefresh` re-shows `lastWhy` whenever strategy is on and no
  note shows (toggleWhy relies on it); `lastWhy` resets when a table is built, so a new game/replay doesn't show an old note.
  Tested (Playwright /tmp/brain.py): dev off/on, Options off/on, 🧠 off/on all bring it back; new game shows none; 0 errors.
  Summary replay 🎮 (history.js `open`, built once): NOT a bug. The summary view has no ⚙, and 🎬 Full / back rebuild it via `open`.
- v2.09 (part 34, to-do item 9): bug-report relay. `tools/relay/worker.js` = Cloudflare Worker (not in the app): CORS only
  chanmeister.github.io (sydneylandlords.com dropped from the source in v3.34; Vincent redeploys by pasting worker.js in the Cloudflare dashboard), code must match ^LL3-[A-Za-z0-9-.]{20,3000}$, note <= 1000, daily cap 20
  (counted from today's names in bug-reports/, no KV), PUT contents API -> `bug-reports/YYYY-MM-DD-gN-pK-<rand>.txt` (same text
  as 💾 Save). Secret `GITHUB_TOKEN` (Vincent's fine-grained token). play.js: `RELAY_URL` const (EMPTY until Vincent gives the
  Worker URL), `relayOk` (URL set + https), `sendBug` -> sent / queued (network fail, 5xx, 429 -> Store `bugQueue`, max 20) /
  failed (4xx), `flushBugs` on load (+3 s) and 'online'. 🐙 Send to Vincent (gold) only shows when relayOk. Tests: /tmp/t/wtest.mjs
  (Worker vs fake GitHub: save, 403 origin, 400 code/note, 204 preflight, 429 after 20, 502), /tmp/t/app.py (Playwright, play.js
  routed with a test URL: offline -> queued, 'online' -> sent + queue empty, online send closes the dialog; unset -> no button).
  NOTE: the Worker commits to main, so fetch/rebase before pushing. Reports in the repo are public (public repo).
- v2.10 (part 34a, Vincent's LL3 game: Chucky led a gambled 2 with one BJ unseen, kept an 8-straight he could never play):
  ai.js `isWinner(c, noBet)`; the "sure winners first" lead leads real sure winners first, and when only bet winners (gamble on
  1 higher card out) + one bigger loser remain, leads the loser (a long hand only goes as a lead; a single/pair can still go out
  on someone else's lead). Why "Lead your Straight (8) while you hold the lead…". Sim 300 seed 7 old/new: 0 illegal/errors, no change.
  Replay script: /tmp/t/rp.js <codefile> all [showHand] (prints actual play vs bot pick + why, look-ahead off).
- v2.11 (part 34a, Vincent: "tenants will bomb that 2"): `isWinner` ignores bombs, so the v2.10 loser-first lead also fires when
  `bombOutChance() > 0.1`, even if the winner is really sure (no higher card out). His game: leads the 8-straight in all runs.
  Sim 300 seed 7 vs v2.10: 0 illegal/errors (landlord % moved by game divergence only).
- v2.12: `RELAY_URL` = https://landlord-bug-relay.vpchan.workers.dev/ (on top of another chat's v2.10/v2.11 ai.js changes).
- v2.13 (part 34, Vincent): 🐞 also in the replay top bar (rpPause, then `bugModal` -> `bugReport(rp.rec, "Replay step i of N, trick T", rp.i)`;
  live games build the rec as before). Dialog warns "Reports and notes are public". styles.css: replay bar icons 34px under 420px wide
  (7 icons with Dev on still fit at 360px).
- v2.14 (Vincent): 💾 Save removed from the bug dialog (no files on players' devices); Copy / Share / 🐙 Send remain.
- v2.15 (Vincent): 📋 Copy button removed from the bug dialog (copy() stays as Share's fallback); styles.css re-enables
  overscroll (pull-to-refresh) only on home (`html:has(#home:not(.hidden)):has(#play.hidden):has(#replay.hidden)`; #play covers #home without hiding it). Relay confirmed working (reports g4, g17 in bug-reports/).
- v2.16 (Vincent): after 🎮 Play this deal, every new game (home → Random bots) redealt that deal. play.js `start`: the
  `deal = null;` reset had been swallowed into the end of a `//` comment on the newSeating line, so it never ran. Moved to its own
  line; `startSession` also clears `deal`. Tested (Playwright /tmp/dealtest.py): old code repeats the deal in 2 new games, new code deals fresh.
- v2.17 (Vincent): Chrome's Touch to Search bar popped up mid-game (tapping text in a Chrome tab). styles.css: #play/#replay
  user-select:none + -webkit-touch-callout:none (inputs/textareas inside still select). The installed PWA never shows it.
- v2.18 (Vincent): middle cards. play.js `randPick(k)` = k random spots of 6: your Quick 1-5 buttons select random cards (new
  spots each tap) and bots take random spots; the taken cards are then moved first in g.kitty (as the tap-pick path already did),
  so take = first k for applyKitty, codes and replays. Tested (Playwright /tmp/kit.py): bots pick e.g. [0,1,2,4,5], hand continues, 0 errors.
- v3.0 (part 38, multiplayer A; Vincent made it a major version, was going to be v2.19): 🌐 Online table on home (only on the real site). Firebase project `sydneylandlords-3bd6e`
  (RTDB asia-southeast1, anonymous auth). Rules: `tools/firebase/database.rules.json` (Vincent pastes them in the console Rules tab).
  Data as in the plan below, simplified: no spectators node (watchers = presence not seated), game {no, dir, fb, names, kinds, uids, bots}
  (game no n: dir = n odd ? 1 : -1, first bidder abs (n-1)%6), log/{n} {t, s abs, g no, v} (bid amount / kitty idx / play card ids / end
  {hands, kitty}), actions/{seat}/{n} {n, t, g, k, v} (v3.68), priv/{seat} {no, hand, kitty {no, ids}}. play.js hooks: `startNet(o)`, `net.mine/other/
  sendKitty/myKitty/end/next/lobby`; online games skip local scores/advanceMeta/undo/dev control. Phases lobby|play|over; seats can
  change except during play. Host leaving mid-game stalls it (part B). Leaving a game = back to lobby, no rejoin yet.
  Tests: Firebase emulators (firebase-tools@14 works with Java 21; `cd tools/firebase && firebase emulators:start --only database,auth
  --project demo-landlord`), Playwright /tmp/t/mp.mjs (3 contexts, routes gstatic to node_modules/firebase, DELETEs /table first,
  NO_PROXY='*'): 2 full games incl. a human bid 7 + kitty pick + plays; all phones show the same results; 0 errors. Solo game still fine.
- online.js fix after v3.0 (Vincent, no version bump: another thread already holds 3.01 in the artifact): lobby said "This table runs version 2.19" after the 3.0 renumber: meta.appVersion was only written when the table
  was opened / a game started. online.js `stampVersion()`: the host restamps it between games; the host never sees the warning; text no longer assumes you're the old one.
- v3.01 (part 39, Vincent's LL3 game: Maz, tenant, held 555 66 QQ AAA and passed his full houses 33999 and QQQ66 twice; he went out):
  (a) choosePlay candidates only had the lowest kicker (AAA55, which breaks 555 66, so "would break up your hand"). `choosePlayInner`
  now asks allPlays for every kicker when following a 5-card hand and adds the plan's own combos that beat the target (AAAQQ/AAA66).
  (b) The "Aggressive gamble" pass (bet a teammate covers) is skipped when a non-breaking play beats it (`freeBeat`); block why
  drops "even if it breaks up your hand" when it doesn't. (c) Shape memory: a landlord's pass on a trick is graded by how low it was
  (`low` = (14-top)/5: 9 or lower -0.7, 10 -0.59, K -0.26, A -0.15; was -0.6 at <= 10 else -0.2) and `waitPrior(m)` (MAIN_SIZES 1,2,3,5)
  adds +0.15 to a size they've never shown per other main size they've clearly passed on ("waiting for 5-card hands"), in both
  `shapeLike` (tenant leads) and `sizeEv` (x0.4, feeds `outIfLead`). Sims 300 games look-ahead off old/new: 0 illegal/errors,
  teammate bombs not out 1/4 -> 5/4 (seeds 7/11, normal range), plays/hand 98.5 -> 95.5. Scripts: /tmp/t/load.js + rp.js
  (<codefile> <name|all> [repo]; DBG=1), /tmp/t/shape.js (hand-built tenant leads with landlord passes).
- v3.02 (part 39, Vincent: Maz shouldn't bet Chucky covers QQQ66 when he already passed on 33999): ai.js `cantBeat(seat, c)`:
  the seat passed on an opponent's non-bomb play of c's size that c is at least as strong as (hand only shrinks, so they can't beat c).
  The "Aggressive gamble" pass now needs a mate with !cantBeat and followChance >= 0.3; the part 29 "leave it to a teammate later"
  defence also skips a mate who cantBeat. Tested on his game with freeBeat forced off: gamble 4/12 -> 0/12. Sims 300 seeds 7/11:
  0 illegal/errors, teammate bombs not out 5/5.
- v3.03 (part 40, multiplayer B): online.js. Presence {name, ver}. `watch()` (1 s): the host sets `subs/{seat}` = 'gone' for a
  game player whose presence has been missing GRACE (20 s; `?grace=3` in tests) and a bot (the seat's drawn bot, else a default
  profile) plays for them (`isBot` counts subs; host `other()` waits for an action OR a sub). Leaving mid-game (‹ Home) sets 'left'.
  Rejoin = start the table again (`restart`/`maybeJoin(force)`): clear my sub, wait for the log, replay it at full speed
  (`catching()` = log[n] exists; play.js `quick()` zeroes wait/fly, routes my own turns and the pickup to the log). Auto-rejoin on
  opening the lobby unless 'left' (then "↩ Back to the game"). A phone still open while a bot played for it spots it (`sent` vs log,
  or subs[my]='gone') and restarts. Host takeover: when meta.hostUid's presence is gone GRACE, the first present seated player
  (game order) takes it by txn; every phone restarts on a host change (new host rebuilds g from `secret`). Mid-game seats
  (Vincent: yes): a watcher writes `claims/{seat}` on a bot seat; the host (not during the kitty step) sets game kinds/uids/names,
  seats, priv {hand, kitty}; the host also re-sends middle cards to any human bidder/partner (`kitSent`). Version check: sitting/
  joining blocked when meta.appVersion differs (message says who must update); the host can't start while a seated player's
  presence ver differs. Seat label "🤖 for <name>" (play.js `net.label`, lobby). Rules: meta writable when the host is gone (any
  phase), new `subs` and `claims` nodes (Vincent must paste the rules again). Tests: Playwright /tmp/t/mp.js + auto.js (4 contexts,
  auto-player, emulators): drop + sub in ~4 s, rejoin, Dan takes a bot seat, leave/return, host drops -> seat 1 hosts, old host
  returns as a player, a phone offline 8 s with the page open -> sub, back; all phones show the same result; 0 errors.
- v3.04 (part 39, Vincent: "not black & white"; a pass is a read, not knowledge): v3.02's `cantBeat` -> `passedWeaker(seat, c)` +
  `coverChance(seat, c)` = 1 - (1 - fc)(1 - pb): fc = followChance(c, [seat], 80) x 0.15 if passedWeaker (may have held back),
  pb = `bombOutChance(k)` (now takes one hand size) x 0.6 if passedWeaker x 0.7 (willing to spend it). The aggressive gamble
  (only aggr > 0; cautious bots never bet, they defend) needs coverChance >= 0.55 - 0.3*aggr (Maniac 25%, Maz 43%); the part 29
  "leave it to a teammate later" needs >= 0.6 - 0.15*aggr (Rock 75%, Maniac 45%; was followChance >= 0.6). His game: Chucky's
  cover 2% (7% without the pass read), Maz takes it 12/12 with freeBeat forced off. Sims 300 seeds 7/11: 0 illegal/errors, bombs not out 1/5.
- v3.05 (Vincent, after his first 2-phone game was started on 3.02): online.js `endGame(ask)`: ⏹ End this game in the lobby
  (host, or anyone once the host has gone; confirm) sets meta {phase 'over', ended: gameNo}; phones at that table go back to the
  lobby (`ended()`). `watch()` ends the game by itself when no player is active for GRACE (active = human seat, no sub, present,
  presence ver = table version, and not my own phone sitting in the lobby). A game from another version can't be rejoined: the
  lobby says so instead of a dead "↩ Back to the game"; the host leaving the table pauses the game (message says so). Version
  text at the bottom of the lobby. Tests: /tmp/t/end.js (auto end 3.6 s, End button sends Ben to the lobby, Back works,
  old-version game shows End only) + mp.js full run, 0 errors.
- v3.06 (part 41, part 20b findings 2 + 4): (2) ai.js `onlyLeadWhy(c, back)`: leading a low single/pair (<= 8) now says it
  "can hardly ever beat anyone else's play, so leading it is the only way to get rid of it" (leadReason default, weakFirst and the
  sure-winner "weaker first" lead); the K/A-as-winner half was already fixed by `isWinner` (v2.10/v2.11). (4) Follow on an
  opponent's trick (after the block section): a teammate later on the trick with finishProb >= 0.05 -> `mateGoes(c)` = their
  chance to go out over c, by 60 seeded deals where each opponent between covers with its highest non-bomb play of the size,
  then finishProb over the bar left. Shed the lowest true spare (a plan combo of its own, no 2/joker/bomb, cost <= base + 0.3)
  if mateGoes(target) - mateGoes(c) <= 0.04 + 0.05*aggr (min 0.01); else pass if mateGoes(target) >= 0.15 ("pass so you don't
  raise the bar for them"). Before, Chucky put his 10 on May's 3 even with Nick (1 card) right after him. Hand tests
  /tmp/t/h.js + h2.js (20b position: sheds the 10 with Mandy/Jono between; passes with no one between; Jono on 2-4 cards and
  a Rock passes, others shed). Sims 300 games look-ahead off old/new: 0 illegal/errors, teammate bombs not out 1/5 -> 3/4,
  landlords at 3 48.1 -> 50.9% / 43.2 -> 42.0% (seeds 7/11); the branch fires ~21 and 13 times per 300 games.
- v3.07 (Vincent: 2nd phone stayed in the lobby after a new game started; Home should stand you up): online.js presence now
  means "at the online table": ‹ Home from the lobby (`close`) removes presence (`here` flag; `hello()` re-adds on open/reconnect),
  stands up between games, or sets 'left' mid-game (bot plays). The host's `startGame` gives seats of humans with no presence to
  bots. `watch()` safety net: in the running game, not 'left', same version, table not showing -> maybeJoin every second.
  Lobby version uses the home `.version` class (same spot when the home screen fits; #online bottom padding 24px).
  play.js `names()` tolerates null bots (online human seats) for a stopped game's loop. Tests: /tmp/t/end3.js, mp.js, 0 errors.
  Not reproduced: his stuck 2nd phone (emulator: it joins); the every-second join check covers a missed update.
- v3.08 (Vincent: a 2nd player stuck in the lobby; one of his browsers kept loading 3.04): lobby "⟳ Update now" (when the table's
  version is newer: unregister the service worker, clear caches, reload); sw.js CACHE landlord-v3 (drops old cached copies) and fetch `cache: 'reload'` (Vincent: F5 kept giving the old version, Ctrl+F5 the new: the SW's no-cache fetch got stale copies).
  `startGame` failure (the server refused the write; Firebase shows it locally first, so the host's table had started alone):
  toast with the reason and the host goes back to the lobby. Mixed versions keep a player out of a game by design (v3.03).
- v3.09 (Vincent: F5 still reverted to an old version after 3.08, Ctrl+F5 fixed it): sw.js CACHE landlord-v4, install caches
  with `cache: 'reload'` (it used to fill the new cache from the browser's HTTP cache, i.e. stale copies), the v3.08 edit had commented
  out `clearTimeout(t)` (restored); app.js registers with `updateViaCache: 'none'` and calls `reg.update()` on every load.
  Tested (Playwright, SW on localhost): change app.js on the server, plain reload shows the new version.
- v3.10 (Vincent: going Home should leave the table; his name stayed in a seat): online.js host `watch()` removes, between games,
  the seat of a human whose presence has been gone GRACE (closed the app / ‹ Home without the stand-up landing), and api.end (host)
  frees the seats of players who left mid-game (subs 'left'). Mid-game the seat stays "🤖 for <name>" until the game ends.
  Tests: /tmp/t/leave.js (close the page between games -> seat freed after grace), end3.js. 0 errors.
- v3.11 (Vincent: Home mid-game should take your name off the seat; show seat changes on the table): online.js host `toBot(a)`:
  a 'left' player's seat becomes a real bot for the rest of the game (game kinds/uids/names/bots, seats, subs/priv/actions cleared;
  a bot not at the table); the leaver is then a watcher and can "Take this seat" on any bot (claims). Dropped players ('gone') still
  keep their seat. `api.lobby` resets `running` (taking a seat again joins afresh; it stalled before). Host `other()` also
  wakes when the seat's kind turns bot. play.js `netAvatar`: online avatars are 🤖 for bots / initial for players; when a seat
  changes hands the avatar flips (scale + rotateY, ~0.55 s) and a toast says "🤖 A bot plays for X now" / "👤 X joined the table";
  online.js calls `PlayMode.seatsChanged()` on game/subs changes. Test /tmp/t/end4.js (leave -> bot seat, take it back, game goes on), 0 errors.
- v3.12 (Vincent: the host was on an older version and left; no way to restart from another phone): online.js lobby
  "👑 Take over the table" when `hostStale()` (host presence gone, or host presence ver / meta.appVersion older than mine);
  `takeTable()` confirms, then a meta txn sets hostUid = me, appVersion = mine, and ends a running game (phase 'over', ended);
  clears subs/claims. Rules: meta also writable by a non-host making itself host with an appVersion different from the old
  host's presence ver (Vincent must paste the rules again). Test /tmp/t/take.js (old host present at 3.00 -> B takes over,
  game ended, A back in the lobby), 0 errors.
- v3.13 (Vincent: Touch to Search still popped up when touching his cards): v2.17's user-select:none isn't enough; Chrome
  opens it for an "unhandled tap" on a text node (card ranks are text) unless the node is inside a focusable element or ARIA widget.
  ui.js `cardEl` gives every card role="button"; play.js `setupHandInput` cancels touchstart on #hand (the hand runs on pointer
  events, so no tap gesture reaches Chrome). Tested (Playwright, Pixel 7 touch): tap selects/deselects, drag reorders, 0 errors.
- v3.14 (Vincent: the host left mid-bid and the game stuck; also stuck at the middle cards after leaving): online.js `handOff()`:
  a host leaving a running game (‹ to the lobby via `api.lobby`, or ‹ Home via `close`) hands meta.hostUid straight to the first
  present same-version human still playing (no GRACE wait), or ends the game if there is none; the new host restarts from
  `secret` and `toBot`s the old host's seat. `api.lobby` now clears `running` BEFORE the hand-off (the host-change listener
  pulled the leaver back in). play.js `leave()` online: "Leave this game?" with Cancel / ⏹ End game (host only, `api.endHere`)
  / Leave. `netAvatar` toast names the player who left (not the bot). Tests /tmp/t/hostleave.js (host leaves during bidding:
  B hosts at once, game goes on), end4.js, take.js, kit.js (non-host partner leaves at the middle cards and takes the seat back), 0 errors.
- v3.15 (Vincent): Live game helper and the home 🚧 Work in progress section removed (js/helper.js, #helper, its CSS,
  sw.js FILES; CACHE landlord-v5). Old saved `helper`/`helperUndo` keys in Store are left alone (unused).
- v3.16 (Vincent: a player named like a bot means that bot doesn't play): online.js `startGame` drops bots whose name matches
  a seated player's (case-insensitive, `lc`) from the draw and replaces a seated bot that clashes; `toBot` also skips player names.
  Test /tmp/t/name.js (Ben named "maz", Maz bot seated -> replaced, never two Maz), 0 errors.
- v3.17 (Vincent: a bot passed his bid after he only looked at another app; also "left" when he hadn't switched apps; rejoin
  re-dealt the cards): online.js presence carries `away` (document.hidden, updated on visibilitychange); a seat whose last presence
  was away gets AWAY_GRACE (180 s, `?away=` in tests) instead of GRACE before a 'gone' sub / seat freeing / host takeover (`graceFor`).
  `watch()` re-writes my presence if it vanished while connected (another tab of the same browser closing removes it via onDisconnect,
  or a brief drop). `api.skipDeal()`: play.js skips the shuffle + deal animation when this game was already dealt on this phone or
  the log has moves. Tests /tmp/t/away.js (2nd tab closes -> presence restored, no sub; hidden + offline 8 s -> no sub, 16 s -> sub), hostleave.js.
- v3.18 (Vincent: highlight a seat changing hands more; one browser said "X joined the table" when a bot took over): play.js
  `netAvatar` only acts once a seat change has held 0.5 s (`avPend`; the kinds/names/subs writes reach listeners one at a time,
  so a half-done change looked like a human joining), then `seatChange`: avatar flip + `.seat.swap` glow (styles.css swapGlow,
  purple for a bot, blue for a player) + `.swapnote` under the name ("🤖 bot playing for Ben" / "👤 joined") for 5 s, and the toast.
  Test /tmp/t/end4.js (glow + note on the other phone, "joined" only when Ben takes the seat back), 0 errors.
- v3.19 (Vincent: highlight the host; default bot names end in "-bot"): online.js lobby host seat `.ol-seat.host` (purple, "👑 HOST"
  badge); table `.seat.host` / `#meWho.host` puts a HOST tag after the name (`net.isHost`). bots.js DEFAULTS names + '-bot'; REVS rev 3
  `_rename` renames saved bots still on an old default name, and `renameScores` moves botScores/botRounds keys ('bot:Maz' -> 'bot:Maz-bot').
  `Bots.bare(n)` strips -bot; online.js `lc` uses it, so a player called Maz still swaps out Maz-bot (v3.16). history.js NAMES unchanged
  (4-bit index, full): -bot names go into codes as text (a few chars longer). Tests /tmp/t/ren.js (migration), name.js, shot.js (screens).
- v3.20 (Vincent: "the host has an older version" showed after the host had gone Home and updated; lobby bots kept old names):
  online.js `verBad` only counts while the host is present or a game runs; `watch()`: between games, when the host's presence has
  been gone 3 s (`noHostSince`), the first phone at the table takes host by txn (only if hostUid unchanged and not in play) and stamps
  its version; the host also renames bot seats to its current `Bots.list()` names (seats saved before v3.19 said "Maz").
  Test /tmp/t/adopt.js (meta host 'ghost' on 3.00, Ben opens: no warning, Ben hosts at his version, seat "Maz" -> "Maz-bot").
- v3.21 (Vincent: plain F5 still gave 3.19 after 3.20 went out, Ctrl+F5 gave 3.20, even in a new tab): sw.js `fresh(url)` adds a
  unique `?_sw=` to every network fetch (install and network-first), cache 'no-store', so neither the browser cache nor GitHub Pages'
  CDN (10 min, doesn't reliably honour no-cache) can return an old copy; cache keys stay the plain paths (match ignoreSearch).
  Timeout 6 s. CACHE landlord-v6. app.js registers `sw.js?v=APP_VERSION` (a new script URL each release, so the new worker installs
  at once). Test /tmp/t/sw2.js (SW on localhost: controlled, change app.js, plain reload -> new version, offline reload works).
- v3.22 (Vincent: shuffle the players when a game starts): online.js `startGame` shuffles the six seat contents (players and bots)
  after filling/replacing bots, then `my` = my new index; phones find their seat by uid (`gi.uids`), so nothing else changed.
  Tests that assume a fixed seat (end4.js: Ben at seat 1) need to look the seat up by uid now. hostleave.js x2: seats moved, game goes on.
- v3.23 (Vincent): drag one card from your hand up to the middle to play it as a single (solo and online). play.js `setupHandInput`:
  while dragging, `overMiddle(pt, hr)` (your turn to play, pointer >= 60px above the hand and over #center +-50px, local coords;
  note `UI.localRect` has no right/bottom) toggles `#center.dropzone` (gold dashed) and `.card.toplay`; reordering stops once the
  pointer is 20px above the hand. Release there -> `dropPlay`: restores the pre-drag order/sort, checks it beats the target (else toast,
  card goes back), sets sel = that card and calls #btnPlay's onclick (same path as Play). Test /tmp/t/drag.js (Playwright 400x800).
- v3.24 (Vincent: an idle player on an old version blocked the start and nobody could remove them): online.js `kick(i)`: the host sees
  Kick on other players' seats in the lobby between games (confirm, then the seat is removed; a bot fills it at the start). The kicked
  phone gets a toast (`kicked()` on the seats listener: my seat vanished between games and I didn't Stand up in the last 3 s); they can
  sit again. No rules change (the host could already write any seat). Idle players with the app open are still never removed on
  their own. mptest scenario 31; lib.js rules check now reads table/meta (table/secret is readable by anyone while no hostUid exists:
  null === null in the rule; harmless, nothing secret then).
- v3.25 (tools/mptest scenario 16, the open bug below: after the host DROPS mid-game the new host never saw moves, 5 of 6 runs):
  net.js `Net.on(path, cb, onErr)` passes the cancel callback (permission denied etc.); online.js `keep(path, cb)` re-listens
  every 1 s after a refusal while that game runs (actions, claims, priv: the takeover txn shows the new host locally before the
  server commits, so the first listen was refused and dropped); the `secret` read retries up to 10 s; `watch()` calls `bumped()`
  when not joining (a 'gone' sub that arrived mid-join left the returning old host replaced by a bot). mptest 16 passes 4/4;
  13, 14, 17, 18 pass. run.js's rules check fails on an EMPTY table (secret rule null === null): set table/meta/hostUid first.
- v3.26 (Vincent: kick during a game too): the host taps a player's avatar at the table (play.js avatar onclick -> `net.canKick(s)`
  ? `net.kick(s)` : toggleControl) -> confirm -> online.js `toBot(a)` (same as a player who left). The kicked phone's `liveGame()`
  sees its uid gone from game.uids while at the table -> stops, back to the lobby, toast. They can "Take this seat" on a bot again.
  mptest scenario 32.
- v3.27 (part C, Vincent: host chooses who sits out after each set of 3): online.js (1) shared scoreboard `table/scores`
  {game, p: {key: {name, bot, pts, games}}, last}: the host's `api.end` adds each game once (`addScores`, txn skips a game
  number already counted); key 'p_'/'b_' + lowercase name. Lobby 🏆 Table scores (`scoreTable`, 🤖 for bots, last game, total),
  host Reset scores between games; play.js 🏆 at an online table shows it. Rules: new `scores` node (read: signed in, write: host;
  Vincent must paste the rules again). (2) Watching live: lobby "👀 Watch the game" (`watchGame`, `wantWatch`/`watchingNow`):
  maybeJoin with no seat views from the first human seat, every hand placeholders (face-down card backs in #hand), no priv/actions,
  all moves from the log; play.js `watching()`/`myMove()` route seat 0's bid/kitty/plays to the log, no pickup, title
  "👀 watching", results without "you win". ‹ / Home back to the lobby (no 'left' sub); next games follow on. A watcher given a
  seat (Take this seat) joins as a player. (3) Sets of 3: status "set S, game k of 3"; after game 3/6/9 with watchers present
  the host's Kick reads "Sit out" (frees the seat, the player gets "You sit out the next set" toast), banners for host and others.
  mptest scenarios 33-35.
- Test suite (20 Dec, no app change): tools/mptest, 30 multiplayer scenarios (full tables, watchers + claims, drop/reload/away/
  2nd tab, leave + take back, host leaves mid-bid / at the middle cards / drops / changes twice, adopt, Take over, versions, End game,
  auto-end, name clash, seat races). Found: (1) the emulator applied the rules only to `demo-landlord-default-rtdb`, so every earlier
  /tmp/t test ran with rules OFF; run.js now loads them into ns=demo-landlord. (2) BUG, FIXED in v3.25: after the host DROPS mid-game, the new
  host (takeHost txn) often never sees other players' moves (5 of 6 runs stalled; scenario 16). Its `actions` listener stays empty
  while Net.get('table/actions') works: the txn fires the meta listener locally before the server commits, `hostChanged` restarts,
  and the listen on actions (host-only read) is refused and dropped silently (Net.on has no cancel callback). Fix idea: wait for the
  server's hostUid (or txn applyLocally false) before listening, or re-listen on cancel. Host leaving on purpose (handOff) is fine.
- Test suite (20 Dec, no app change): mptest 36-47 = watchers: follow into the next games, back to the lobby then take a
  bot seat, a 2nd watcher claims a seat, reload, offline drop, host drops / leaves while watched, the viewed player leaves or is
  kicked (`startViewedBy` restarts until that player holds the first human seat), a leaver watches then plays the next game,
  host ends the game, older-version watcher. 9 pass twice. Bugs found by 36, 43, 44 (FIXED in v3.28): (a) when the player a
  watcher views from leaves / is kicked, the watcher's bottom seat keeps their name (online.js `liveGame` skips gmNames[0]),
  so its result can read "Ben went out first" for the bot; (b) a watcher sees "📢 You announce" for the viewed seat (play.js `announce`).
- v3.28 (Vincent): the two watcher bugs above. online.js `liveGame` also updates gmNames[0] while `watchingNow`; play.js
  `updateSeats` relabels #meWho's name span from `net.label(0)` for a watcher; `announce` says "X announces" for a watcher's seat 0.
  mptest 1, 2, 5, 13, 34, 36-47 pass.
- v3.29 (Vincent: partners stay the same for a set of 3; 🏆 showed nothing; "Set 9 is done" but where; false "host is on 3.27"):
  online.js `meta.set` {no, start}: `startGame` shuffles seats only when a set starts (no set yet, or 3 games since start), so
  opposite-seat partners stay for 3 games; `setNow()`/`setDone()` replace gameNo % 3; Reset scores clears meta.set (back to set 1).
  scores also keep `sets` {sN: {key: pts}} + `set`; lobby shows Last / Set N / Total, 🏆 at the table (`scoreTable(true)`) a column
  per set. A refused scores read/write (rules not pasted since v3.27) shows a warning in the scoreboard (`scoresErr`).
  Version: `stampVersion` on an updated host ends a running game from an older version (it can't go on); `hostStale` and the
  lobby warning use the host's presence ver, not meta.appVersion. mptest 36 (sets + set scores) and 37 (old game ends, no false warning).
- v3.30 (Vincent: the partner's middle cards waited face down while the bidder had already led; tapping one flipped it and
  flew it at catch-up speed, because `quick()` = the log already holds the next move): play.js `humanPickup` decides once,
  when the pickup starts, whether it's catching up (rejoin: take all at once) or live (normal-speed flip + fly for every tap,
  even once the log moves on); the bidder's plays then catch up fast after the pickup. lib.js auto `pickup: false`; mptest 50.
- v3.31 (Vincent): (1) online scoresheet laid out like his paper sheet (photo, 20 Dec): online.js `addScores` also keeps
  `scores.games.gN` {no, set, bid, dir, first, win L/F, sc {key: pts}, big, small}; `scoreTable()` = a row per game (S1·2, CW/AC,
  bid, winning side), a column per player (people first, then bots), cell = L/F (👑 bidder, landlords shaded) + points + running
  total, first bidder outlined, a Set row after each set of 3, Total row. Same table in the lobby and 🏆 (.sgrid.ol-sgrid).
  He calls tenants "Farmers" (F). (2) Bots back to plain names (bots.js DEFAULTS; REVS rev 4 `_plain` strips -bot from saved names,
  `renameScores` moves 'bot:Maz-bot' -> 'bot:Maz'; rev 3 is a no-op now). Every bot name shows " bot" (play.js `isBotSeat`/`botTag`:
  seat names, results, card tracker, solo score grid header; online `net.isBot`). The host renames old "Maz-bot" lobby seats itself (v3.20).
- v3.32 (bug reports in bug-reports/, Vincent): ai.js (1) g41: a bomb that leaves one play is played on any trick
  (bomb section, "Bomb, then lead your last play to go out"; Mandy held 5 sj BJ and passed a K and a 2). (2) g7: in the block
  section, a teammate on 1-2 cards playing right after me (no opponent with cards between) is left to go out when
  finishProb(target, mate) >= 0.55 - 0.1*aggr or beats blocking (my lowest single holding x mate beating my lowest card) by
  0.1 - 0.1*aggr (Maz K'd Chucky's J with V on 1 card next). (3) g10: helper feed leads its lowest single/pair into a 1-2 card
  runner even when a landlord is nearly out, if the runner plays right after me and finishProb >= 0.6 - 0.1*aggr. (4) g33:
  `splitJokers` no longer refuses when the bomb plan already has enough leads; then it needs bombOutChance <= 0.06 + 0.06*aggr
  (half the bar). Chucky (both red jokers gone) plays one black joker on a 2. Report g1 (v2.19 Maz full house) was already fixed
  by v3.01. Sims 300 games look-ahead off old/new: 0 illegal/errors, teammate bombs not out 3/4 -> 5/1 (seeds 7/11).
  Replay script: `node tools/rp.js <file with a code> <name|all>` (HANDS=1 prints hands, FROM=n starts at play n), look-ahead off.
- v3.33 (Vincent: "a joker bomb with a red joker plus one hand-clearing play is a 100% play"): ai.js `choosePlay`, before
  everything (look-ahead too): on any trick (a teammate's included) play a joker bomb that leaves plan length <= 1 when nothing can
  beat it (it holds a red joker, or both reds are in hand/seen). Leads already did this ("Two plays left: lead the strong one").
  Sims 300 seeds 7/11: 0 illegal/errors; teammate bombs "not out" 5/1 -> 9/8 = these sure finishes (seed 7 with the rule off: 5).
  The 5 reviewed reports moved to bug-reports/fixed/ (Vincent); new ones still land in bug-reports/.
- v3.34 (Vincent): "Tenants" -> "Farmers" in all game text (results, replays, history, rules, seat chips, bot style help, one why text;
  🏠 -> 🌾 on "Farmers win"), matching his paper scoresheet's F. Code names (team 'T', comments) unchanged. tools/relay/worker.js ORIGINS
  = chanmeister.github.io only.
- v3.35 (bug reports g46, g50): g46: Jono (partner) passed Nick's single 9 although the rules (and the 🧠 note) said J.
  The live pass came from look-ahead noise: over 3000 deals pass and J are level (43% vs 42%), but 120 deals and the best of
  4-5 moves showed +7-13% in ~12% of runs. ai.js `lookAhead` keeps each move's result per deal and only overrules the rules when
  the best move also passes a paired test (McNemar: gain - lose >= `LOOK.z` (2.5) x sqrt(gain + lose)) besides `margin`.
  g46 #147: J 59-60 of 60 runs (was ~50 of 60). Sims 200 games, 120 look-ahead deals, seeds 7/11: 0 illegal/errors; teammate
  bombs not out 7/7 (old seed 7: 4; mostly v3.33 sure-finish joker bombs). g50 (Nick led 66 instead of a single to feed
  Vincent's last card): not changed. Landlord Alice also had 1 card (an A) right after Vincent and Chucky (6 cards, K) played
  before him, so any single loses; from the real hands every lead (66, 7, 9, 10, 10 10) loses 20/20 with bots.
  Branch test pattern: tools/rp.js copy that, at play AT, tries each lead and plays the game out with bots (look-ahead off).
- v3.36 (Vincent on g50: "leading 66 has no chance; a single gives me a non-zero chance, and a farmer before me can take it
  and lead lower; his follow-up was only singles anyway"): ai.js helper feed also fires when the runner (1-2 cards) acts before
  every nearly-out opponent who could go out on that size (`runnerFirst`, `HELP.feedFirst`), even with a landlord between me
  and the runner. The fed play is the lowest that doesn't break a set (7, not a 6 out of 66: +3 rank penalty if its cost is
  > the cheapest + 0.3). g50 #89: Nick leads 7. Branch A/B (sim copy: at every farmer lead where the flag changes the play,
  12 bot play-outs each way from the real hands, seeds 7/11/13, look-ahead off): 41 spots, farmer wins 348 -> 372 of 492,
  5 better / 3 worse. Sims 300 seeds 7/11 look-ahead off: 0 illegal/errors, teammate bombs not out 9/8 -> 7/7.
- v3.37 (Vincent, g50: "the names are wrong" in a replay; his screenshot showed robot avatars and the seats named as the
  online table's players, with the right cards and counts): play.js `net` stayed set after an online game, so a replay's
  `updateSeats` relabelled every seat with `net.label(s)` (and online avatars). replay-table.js `replay` parks `net` in `rp.net`
  and sets it null; `rpEnd` puts it back only when returning to that game's results (opts.from 'game'). `net` added to the
  bridge. Test (Playwright, fake net via PlayMode.startNet + Proxy, then the g50 replay): old = his exact wrong names, new =
  Mandy/Chucky/Nick/Jono/Alice with letter avatars. The code itself was always right.
- v3.38 (Vincent: can't always see the cards; pinch zoom in replays only, live play stays fixed): ui.js `zoomable(on)` (on in
  replay-table.js `replay` and history.js `open`; off in `rpEnd`, `close`, play.js `stop`/`start`). Own touch handling, not the
  browser's (dynamic viewport meta changes don't reset a native zoom in Chromium, so a live game could stay stuck zoomed):
  2 fingers scale #app 1x-4x (transform, origin 0 0) around the pinch, 1 finger pans while zoomed, a pinch/pan never reaches the
  page as a drag/tap/click (capture listeners, trusted events only), fixed `#zoomReset` "🔍 1×" button (outside #app), any
  `UI.modal` resets. `localRect`/`localPoint` divide by the zoom, so fly/arrow/hand code works zoomed. Not in the rotated debug view.
  Test /tmp/z/t2.js (Playwright Pixel 7, CDP Input.dispatchTouchEvent; synthesizePinchGesture needs gestureSourceType 'default').
- v3.39 (Vincent: Touch to Search on the "The middle cards" title, any text): index.html `#app` has tabindex="-1" (css
  `#app:focus` no outline). Chrome skips Touch to Search for a tap inside a focusable element, so this covers all text in the app
  (v3.13's card role=button / hand touchstart stay). Tested (Playwright, Pixel 7): card taps, table taps, bug-dialog textarea typing, 0 errors.
- v3.40 (Vincent): ⚙ Options tidy-up. Hints setting removed (play.js `hintsOn` = always false; the hint code stays in case the
  game is ever monetized). Layout (Auto/Portrait/Landscape) moved under Developer options; `applyPrefs` uses the saved layout only
  while Dev is on (else Auto), and toggling Dev re-applies it. Tested (Playwright): rows with Dev off/on, forced landscape only with Dev on, 0 errors.
- v3.41 (Vincent: only added for debugging, not needed): ⚙ Options Export/Import removed (js/backup.js deleted, index.html
  script tag, sw.js FILES; CACHE landlord-v7). Saved data stays in localStorage as before. Tested (Playwright): Options rows, a game starts, 0 errors.
- v3.42 (Vincent: the keyboard covered the 🐞 note box on Android): phones shrink only the visual viewport, and #app is 100dvh.
  ui.js `kbFit` (visualViewport resize/scroll + focusin) sets `--kbt`/`--kb` on #app to the hidden top/bottom (keyboard >= 40px,
  not in the rotated view or when pinch-zoomed); `.modal-bg` inset uses them, so every dialog fits above the keyboard, and
  `showField` scrolls the focused input inside its .modal. Table layout unchanged (no interactive-widget=resizes-content: a
  shorter window could flip Auto to landscape). Test /tmp/kb/t.js (Pixel 7, fake visualViewport): note box + buttons stay visible.
- v3.43 (bug report g55, Vincent: "both Jono and Nick pass on the single 5 on the very first trick"): NOT a recent break
  (v3.06-v3.42 all pass there; rules only ever shed on a teammate's trick when racing). ai.js `TSHED`: a farmer on a teammate's
  non-bomb trick (teammate not racing, 3+ cards) sheds its lowest spare (own plan combo of that size, no 2/joker/bomb) whose
  play leaves the hand cost >= 0.4 - 0.15*aggr better, when followChance(target, landlords) >= 0.5. g55: Jono 8, Nick Q
  (Vincent himself played 8). Sims 300 seeds 7/11 look-ahead off: 0 illegal/errors, teammate bombs not out 7/7 -> 5/7, landlords
  at bid 3+ pooled 51% -> 50% (noise). New `tools/bottest.js` + `bottest-cases.js` (19 cases, 20 after v3.44: part 20b, v1.99 game, Mandy LL2,
  reports g1/g7/g10/g33/g41/g46/g50/g55); v3.06's ai.js fails 9 of them, v3.42's fails the 2 g55 ones.
- v3.44 (g55, Vincent: "play to defend!"): Jono (4444) passed Chucky's 10-card pair run that left the bidder on 5 cards with the
  lead (outIfLead 0.62) on the "Aggressive gamble" (bet teammate Nick covers, coverChance 0.32 vs bar 0.31); Chucky went out next.
  ai.js: the gamble bar rises by 0.5 x max(0, holdT - nearThr), so a likely finisher gets defended; Jono now bombs. bottest case
  added (20). Sims 300 seeds 7/11: 0 illegal/errors, teammate bombs not out 5/7 -> 5/7, seed 11 identical, seed 7 landlords ~same.
- v3.45 (bug reports g59, g2): (1) g59, Vincent (bidder, bid 7) led a K on 7 cards; Chucky (2 2 A) and Brenda (2 2 2) passed on
  the part 29 "leave it to a teammate later" read because Nick could likely beat a K (he played an A). ai.js: the teammate's
  coverChance is now judged against my stopper one rank lower (my 2 -> they need a 2/joker), not the target, so both defend with a 2.
  2 bottest cases (22 pass). Sims 300 seeds 7/11 look-ahead off old/new: 0 illegal/errors, teammate bombs not out 5/7 -> 5/5,
  landlords at bid 3+ 49.8 -> 48.8% / 49.5 -> 50.2%. (2) g2 replay blink: a played combo's flyers each removed themselves as they
  landed (delay i*30), so the covered trick showed through for ~110 ms before setCenter. ui.js `fly({hold})` resolves with the
  element; play.js `animatePlay` removes all flyers after setCenter (live games too). Test /tmp/blink.js (Playwright, step 121 ->
  Forward, rAF poll: old 7 frames with some flyers gone, new 0).
- v3.46 (Vincent: table scores too roomy): styles.css `.ol-sgrid` dense: auto-width columns (not the solo grid's fixed
  100% layout under 520px), padding 2px 4px, 12px text, side + points on one line, running total below. play.js
  `setPointerCapture` in a try (threw for a pointer already gone; seen as page errors in mptest 36).
- v3.47 (Vincent: don't make everyone tap Pass on an unbeatable joker bomb): play.js `sureBomb()` = the trick is a red+black or
  red+red joker bomb (only 2 red jokers exist), or black+black once a red joker has been played. playLoop then passes each seat by
  itself at the normal pace (`delay()` per seat, Pass bubble), your seat too (no buttons); online each phone does it for its own
  seat (net.mine) and the host for bots, other seats come through net.other/the log as before. The bomb toast adds "Nobody can
  beat it, so everyone passes." (3.5 s) and says "You play" for you. Test /tmp/ab/t.js (playDeal with jokers dealt to you or a bot).
- v3.48 (bug reports g69 x3, Vincent): Maz (bidder) held 10 + sj BJ + a 9-card straight 2..10 (2 low) and put BJ on his
  single 6 (joker-split "making a run" branch, fired because Nick on 5 cards was nearOut). ai.js `choosePlay`, after the v3.33
  rule: with an unbeatable joker bomb, a non-bomb follow that leaves bomb + <= 1 play is a sure finish: shed it ("Shed your
  single 10: then nobody can beat your joker bomb..."). Later she broke 2..10 to beat his 6-straight on a racing read only,
  leaving 2 3 4: follow section, `breaks && racingOnly` now passes when my plan is <= 2 plays and breaking adds plays, or a
  teammate after me has coverChance >= 0.6 - 0.15*aggr. Her pass on the A then 2 on the J (2 3 4 left) was look-ahead
  (pass ~38% vs 2 ~19%); a symptom of the break, not changed. 2 bottest cases (24 pass). Sims 300 look-ahead off old/new:
  0 illegal/errors, teammate bombs not out 5/5 -> 10/5 (seeds 7/11, games diverge; normal range ~1-9), landlords ~same.
- v3.49 (bug reports g65, g1; Vincent: "teammate bombs should be rare and the bomber had better win"): (1) g65: Alice put
  9999+3 on Vincent's full house on trick 1 (race shed on a teammate's trick; four + one isn't `isBomb`). The race shed now skips
  plays using plan-bomb cards (she plays AAA77). (2) ai.js `mateBombGuard(ctx, r)`, last step of `choosePlay` (look-ahead too):
  on a teammate's trick, a bomb or any play using cards of a rank I hold 4+ of passes unless it leaves `sureFinish(rest)` or an
  unbeatable joker bomb + <= 1 play. (3) g1 ("auto passed me" on Nick's 22223, holding KKKKK): NOT reproduced; Playwright replay
  of the deal with scripted bots (/tmp/t/g1.js) shows Play/Pass at his turn, and the code stops at his turn. Vincent: game went on, he finished it, not sure the buttons showed; no app change, report moved to fixed/
  tools/sim.js now records every teammate bomb (and four-of-a-kind-breaking play) in `stats.mateBombs` {bot, why, left, out,
  bomberOut, teamWon}; summary script pattern /tmp/t/mb.js. 10k games (seeds 301-304 x 2500, look-ahead 24) before/after:
  teammate bombs 462 -> 255 (45 -> 25 per 1000 games); bomber won 289/462 -> 245/255; 186 are v3.33 sure joker-bomb finishes.
  Landlords at bid 3/4/5: 43.7/50.9/51.0% -> 44.3/49.1/47.3%; 0 illegal/errors. 26 bottest cases.
- v3.50 (Vincent: "sometimes the best defense is bomb then lead something different like 5 card hands"): `mateBombGuard`
  lets a block bomb through on a teammate's trick when a landlord on 1-2 cards acts before the trick returns, the inner why was a
  "could go out" block, and the rest of the hand has a non-bomb plan play with more cards than that landlord holds (why "..., then
  lead your straight (5): they can't follow it with one card"). 10k sim (same seeds): teammate bombs 255 -> 292; these blocks 50
  (bomber won 2, team won 20); landlords at bid 3/4/5 44.3/49.1/47.3 -> 44.9/48.7/47.0%. 27 bottest cases.
  Vincent's rule (21 Dec): bombs should almost never pre-empt a landlord; bomb their play after they make it.
- v3.51 (part 20b finding 3, Vincent picked "Release both changes"): winning the lead, LANDLORD bots only (ai.js `WINPLAN`).
  (1) Lead budget `short(h)`: leads a hand needs (plays unlikely to go out on someone else's trick, less the last) minus the tricks it can
  expect to win (`winChance`), x 0.2 in the cost when choosing a lead. (2) `hold: 1`: a landlord's hand after an early bomb must be 1 cost
  point stronger. New `tools/ab.js`: paired A/B, same deals with old/new bots (LOOK=24 = look-ahead on).
  Look-ahead off, 2732 deals: landlords +1.6% wins (z 2.8), farmers +0.2%. Look-ahead ON, 2895 deals: landlords +0.6% (z 1.2, not proven),
  farmers -0.6% (z -1.7), so farmers were left as in v3.50. Rejected: bombing earlier for the lead (landlords -5 to -7%, farmers -1 to -3%),
  the budget when following (no gain), farmers holding bombs longer (no change). Judge bot changes with look-ahead ON: gains shrink a lot.
  3 bottest cases (30 pass).
- v3.52 (Vincent: finished a game, ▶ Replay, Dev on, 🎮: the hand started at the middle cards with fewer than 17 cards each, and no bug
  report could be made): after an ONLINE game play.js `net` was still set (`rpEnd` restores it for the results; `stop()` never clears it),
  so `start()` took `netOpts.g`, the finished game with its leftover hands, instead of the saved deal. `playDeal` now clears `net`/`netOpts`;
  if this phone is still at the online table (`api.atTable`) it keeps `backNet`, so ‹ / Home from the practice deal go to the lobby, and the
  host's next game still pulls the player in. mptest 51 (fails on v3.51).
- v3.53 (Vincent): 🎮 Play this deal › Keep the bids no longer acts the bidding out: play.js `biddingLoop` applies `g.scriptBids` at once
  after the deal and goes straight to the middle cards (the toast still says who won the bid). A bug report from mid-bidding applies the bids
  it has, then bidding goes on live. Tested (Playwright): you as bidder / partner / farmer, mid-bidding, all passed, Bid again.
- v3.54 (Vincent): 🐞 during an online game from a phone that isn't the host's (player or watcher) made a code that wouldn't load (unseen
  cards are placeholders, ids 1000+). play.js `fillUnseen(rec)`: known cards stay where they belong (own hand, own middle cards, all plays), the
  rest are dealt at random. 🐙 Send keeps the report in Store `bugWait` until the game ends (`heldGameOver`, after `net.end`), then sends it with
  the real cards of the whole game (the header's play number = where they were). Leaving, a called-off game or closing the app sends the guessed
  version (`releaseHeld`: 5 s after `stop()`, 3 s after load) with "their unplayed cards are guesses" in the note: don't trust bot reasons
  about unplayed cards in those. 📤 Share gives the guessed code at once. mptest 52; 1872 simulated guest views all loaded and replayed.
- v3.55 (Vincent: "don't guess"): replaces v3.54's `fillUnseen`. A report from someone who can't see the other hands is now a PARTIAL game:
  history.js codes stay `LL3-` (the relay checks that) but the version nibble is 3: per hand a known flag + 17 card ids or nothing, middle cards
  with 127 = unseen, plays with their real card ids. `fromCode` gives `rec.partial` and placeholders `{id: 1000+, p: 0, ph: true}` (ui.js `cardEl`
  draws `ph` face down, mini hands "?"); `History.reveal(hand, ids)` turns cards over as they are played. Both replays end right after the
  reported play ("Partial game: it stops at the reported play", no win/lose sound); 🧠 says the hand is unknown; 🎮 refuses; tools/rp.js
  prints `bot=?`. `liveRec` leaves bidder/partner null until the middle cards are shared, so a report from the bidding or kitty step stops after
  the bids. Still sent whole, with real cards, if the game ends normally (v3.54). mptest 52; 1970 simulated partial codes round-trip.
- v3.56 (Vincent: "store the bots' choices in the game code"): each bot's reason for its bid, middle cards and play is kept as given in the game (look-ahead
  included): play.js `keepWhy` -> `g.why` {b, k, p}; `History.whyList(g)` -> `rec.why` (one text per bid, then the middle cards, then per play; '' = none, e.g. people).
  Online the host's `net.why` goes into the log entry as `w` (no rules change), so guests, watchers and partial games have them; guests don't see them during the game.
  Codes with reasons use version nibble 4 (full) / 5 (partial): the reasons follow the game bits, packed by a small integer context-mixing coder primed with
  `WHY_PRIMER` (history.js). NEVER change WHY_PRIMER or `Coder` (old codes stop decoding; `tools/why-golden.json` in bottest guards it): add a new version instead.
  Code length ~185 -> ~640 letters (max seen 966); above 2900 the oldest reasons are dropped (relay limit 3000). 🧠 in replays shows the kept reason, plus
  "now it would play X" when today's bot differs; games without reasons recompute as before. tools/rp.js prints "in the game: ..." lines. mptest 52 checks every bot move.
- v3.57 (Vincent): 📤 Share (and its copy fallback) removed from the 🐞 dialog; 🐙 Send to Vincent is the only way. It works on the live site only (the relay's
  CORS): `relayOk` now checks the hostname, and elsewhere (claude.ai copy, localhost) the dialog says so. Offline / relay down / over the daily cap: queued as before.
- v3.58 (bug reports g70 p39 + p71): (1) Alice (farmer) put 2 2 on partner May's K K "to block" bidder Nick sitting after her, then led 5 5 into him.
  ai.js `SAVE`: when the bidder plays next on their own partner's trick (partner >= 10 cards, no danger), only 2s/jokers would beat it, my hand
  keeps 3+ losers afterwards and teammates cover with chance >= 0.5 - 0.15*aggr: pass. (2) May bombed a Q with 6666 holding a spare 2: a look-ahead
  pick. `KEEP`: look-ahead no longer swaps a play that shortens the plan for a bomb unless the bomb leaves one play. The real cause of the 2's lower
  score: after 2, joker, 6666 she split 3 777 10 10 JJJJ to keep a farmer on 5 cards from finishing. `TWO`: with two long hands left (3+ cards each)
  lead the less risky one, then go out with the other. From her seat, 300 random deals played out by bots: 2 wins 95%, 6666 90% (2 was 84% before TWO).
  tools/ab.js, look-ahead off, 1267 deals: TWO farmers +0.9% (z 2.5), landlords -0.3% (z -1.3); SAVE farmers -0.3% (z -0.5, even). Look-ahead on: 1560 deals, farmers 58 gained / 38 lost
  (+1.3%, z 2.0), landlords 8 / 10 (even).
  `lookAhead: true` on a bottest case runs it with look-ahead. 3 cases (34 pass).
- v3.59 (bug report g70 p69, Vincent: Maz broke 88855 to put a 5 on Nick's 4): NOT a recent break, v1.72-v3.58 all do it. The planner counted a
  2-3-4-5-6 straight (fewer plays), so the spare 5 looked free; she never led it. Sim: ~1 in 4 bot singles split a pair, and the other card went out in a
  straight only ~1 in 4 times. Vincent: weigh the power of the hands vs how many plays are left, by seat. ai.js `POWER` (only while playing, bids unchanged):
  `low2` 1 = a straight with a 2 as its low card costs a stopper; `orphan` 0.6 = a straight that leaves one card of a pair as a single (farmers in front of a
  landlord only); `seat` 0.8 x `seatRole` (-0.7 right after a landlord = race, 0.6-1 before the bidder by bid, 0.4-0.6 before the partner) scales low2;
  `fullHouse` 0.8 = playing a single from the last pair a triple needs. `plan` also tries no straights at all; its memo key has the seat.
  Her 4 from 44 55 stays (55 still makes the full house; Vincent: decent play), then she plays the 10 on the 4.
  tools/ab.js look-ahead ON, 3120 deals: landlords 217 gained / 215 lost, farmers 268 / 255 (even). With look-ahead off low2 looked like +3% for landlords (z 3.6):
  it didn't hold. A flat charge for every split pair gained nothing. 2 cases (36 pass).
- v3.60 (Vincent): cards you can play on the current trick are tinted while it's your turn to follow (solo, online, 🎮 bots' hands; not when leading).
  ⚙ Options › Highlight playable cards: Off / Green / Purple / Orange (Store `highlight`, default 'green'; class `can-<colour>` on #app). engine.js
  `playableRanks(hand, target)` = every rank that is in any legal play, all copies tinted; bombs count, so a four lights up on every trick; the spare card
  of a four + one doesn't (any card fits). play.js `markPlayable()` (from `renderHand` and `setControls`) sets `.can`; `turnAt` goes stale by itself after a
  play or undo. Checked against a brute-force of every subset (1500 random hands) and in Playwright: nothing tinted exactly when Pass is gold.
- v3.61 (Vincent): Highlight playable cards is Off by default (Store `highlight` default ''); a colour someone picked stays.
- v3.62 (Vincent, 24 Dec: host saw 5 bots, one of them the other player; she had her cards and saw the bidding, then her table stood still): her
  connection most likely died without the page noticing (Firebase has no timeout on a dead socket and waits up to 5 min between retries), so a bot played for her.
  (1) online.js `heartbeat()`: every 10 s (page visible) `hello()` writes the same presence and waits for the server; no answer in 8 s -> toast and `Net.reconnect()`
  (goOffline/goOnline). (2) `startGame` gave a seat to a bot the moment presence was missing; now only after the grace (`lostAt`/`lostTooLong`), and the rest of the
  grace carries into the new game. (3) A phone on the old results whose seat is gone goes to the lobby ("The next game started without you"); `wantWatch` is
  cleared once seated (it silently turned a player who lost their seat into a watcher). (4) Next game while a slow phone was still on the last trick: its old
  `gameOver` read the new game's log, so it was one move out of step and the game froze (2 of 9 runs). `maybeJoin` stops the old table first; `alive(ep)` checks in
  play.js. (5) api had two `isBot` keys since v3.31, so a stand-in showed as "👤 🤖 for X joined": the real-bot one is now `botSeat`. watch() also retries a missed
  `hostChanged` and a failed join. mptest 53-59 (`killSockets`, `MP_NS=demo-x PORT=n` runs shards side by side, `OL_DEBUG=1` prints each phone's state on a failure).
- v3.63 (bug reports g9 p119 + g75, Vincent), all ai.js: (1) `SPLIT`: Mandy (farmer) put 10 10 out of 10 10 10 10 on Maz's 9 9. Never break a 4+ of a kind for
  a single/pair/triple unless it very likely holds (followChance of the opponents still to act <= 0.15 + 0.05*aggr) or leaves one play; if then only the bomb is left and the
  holder isn't close to going out (outIfLead < 0.2), pass. Her seat, 320 random deals played out by bots: pass 82%, bomb 81%, 10 10 69%. (2) `JBLEAD`: Chucky led a black
  joker bomb with AAA 10 10 left and lost it to a red one. A black joker bomb a red one can still beat isn't led while something else can go first; with two plays left and a beatable
  bomb (any kind) lead the other play and keep the bomb (beaten = bomb and out), unless an opponent would more likely go out over it. (3) `MATEPAIR`: his "2 2 on Alice's A A"
  isn't in that game's code; the closest was Maz's A A on May's Q Q. Farmers leave a teammate's pair of Qs or higher alone (raise, free shed, look-ahead) and never spend a pair of
  2s on a teammate's trick unless it's a sure finish. tools/ab.js look-ahead off, 1466 deals, each change alone (gained/lost): SPLIT landlords 43/28, farmers 31/20; JBLEAD 1/0, 2/0;
  MATEPAIR farmers 36/19 (z 2.3). All three with look-ahead ON, 1471 deals: landlords 38/25 (+0.9%, z 1.6), farmers 55/34 (+1.4%, z 2.2), 0 errors. 5 cases (41 pass).
- v3.64 (Vincent: "add more tests please"): `tools/mptest/soak.js` = random play: 3-4 phones, game after game, with random drops, dead sockets, locked phones, app
  switches, reloads, leaving, watching, slow phones, kicks, and Next game pressed in the middle of it. After each burst every phone must agree with the database
  (game, move, seat, host, names, card counts, result, table scores) within 60 s, else it prints the seed, trace and each phone's state. On v3.61 it finds the
  24 Dec bug within minutes. Bugs it found, all fixed in online.js: (1) an offline phone took over as host on its own screen or ended the game for itself:
  `watch()` judges nobody while `!conn`, and takeovers use `Net.txn(..., wait = true)` (applyLocally false). (2) visibilitychange wrote only `away`, so a presence that had
  just gone came back without `ver` ("must close and reopen the app to update"): now `hello()`. (3) `joining` stayed true for ever when a table was dropped
  or the next game began mid-join: `dropTable()`, `callOffJoin()`, and `off()` checks after each await in `maybeJoin`. (4) the scores transaction is lost, not queued, when
  the host drops at the game's end: `addScores` retries, and counts a game once by `games.gN`. `?beat=` = heartbeat seconds in tests. (5) a player who was away while the host updated and
  started the next game is taken to the lobby (Update now), not left on the old results. mptest 60-64.
- v3.65 (Vincent: "do the bots routinely break up made hands?", then yes to testing the racing case and fixing it + the note). Measured on v3.63, 390 games: ~1 play in 5
  uses part of a made hand, ~4 a game leave no fewer plays; 1432 such follows played out both ways: break 46.6%, pass 44.6% (even). Racing read only (`racingOnly`; only
  landlord bots hit it), 409 spots: break 37.7%, pass 38.6% = even, so left alone (an earlier 32% v 55% on 29 spots was chance). BOMBS on a racing read only: 1098 spots
  41.8% v pass 47.2%, a fresh 1009 spots 43.1% v 45.2%. ai.js: `racingOnly` no longer counts as `danger` for bombs / joker bombs; they still go when the own hand is strong
  enough (afterCost bars) or an opponent is really nearly out. `followWhy`: "Beats it using cards you would play anyway" only when the plan gets shorter, else it names the
  hand it breaks. tools/ab.js look-ahead ON, 3233 deals: landlords 114 gained / 91 lost (+0.7%, z 1.6, not proven). 2 cases (43 pass).
- v3.66 (Vincent): Developer options do nothing in an online game (players, host and watchers, results included): `Dev.on()` (ui.js) is false while `PlayMode.online()`
  (play.js: `running` && `net`, no replay open; `net` alone outlives the game). The saved setting stays, so they work in replays (full and summary), practice deals (🎮) and bot games;
  ⚙ Options says "Off during online games" instead of the switches. A forced Layout also goes back to Auto (`applyPrefs` in build/stop/summary open). `startNet` closes a summary
  replay left open when the next game starts. mptest 65.
- Test only (Vincent: does 🎮 on the last online game's replay count towards the scores?): no, neither the table scores nor the phone's own (`g.practice`, and `playDeal` clears `net`).
  mptest 66 plays it to the end twice on the host's and a player's phone and checks both.
- v3.67 (bug report g87, Vincent): Nick (5 7 8 9 AAA) led A A to feed May's last 2 cards: it broke his triple, kept his 5, and May had just passed on 5 5.
  ai.js `FEED2`/`feedPlay`: a teammate on 2 cards gets a pair only if it isn't taken out of a triple (3+ of the rank, unless the plan spares it), they didn't pass on a pair
  no higher while on 2 cards (`cantPair`), and finishChance >= 0.03; else the lowest single if it's free, else the normal leads. Changed leads played out both ways from the real hands
  (look-ahead off, fresh deals): 61 spots, wins 67% -> 75% (z 1.7, 7 better / 2 worse). Rejected: single instead of any pair the plan uses elsewhere (e.g. 4 4 of a straight), 262 spots, even.
  tools/ab.js look-ahead on, 484 deals: 0 errors, 1 gained / 1 lost (it fires about once in 45 games). 3 cases (46 pass).
- v3.68 (100,000 simulated online games on v3.67, then Vincent: fix the 4 bugs): (1) freeze: two moves in a row by one player while the host is out of touch (bid 7 then the
  middle cards, or those then the first lead): the second overwrote the first in `actions/{seat}`. Moves now go to `actions/{seat}/{n}` with `k` = how much of the log the player had
  seen; the host's `sentMove` ignores a move made on top of one a bot replaced. No rules change. (2) freeze: the host taps Leave while their connection is dead: the hand-off transaction
  was lost and they stayed host in the lobby; `watch()` repeats `handOff`. (3) middle cards shared out differently when the host changed within ~1 s of the pick: play.js `kittyPhase` had no
  `alive(ep)` after `wait(1100)`, so the old table's loop reordered the new table's kitty. (4) a dropped host who came back after the end sat at a dead table: `missedEnd` ->
  restart, `maybeJoin` with `late` reads the result from the log. (5) `maybeJoin` does nothing after ‹ Home (`!here`): Home right after Take this seat pulled you back in.
  mptest 67-70 (each fails on v3.67). Simulator: 30 bad evenings replayed clean, ~7,000 fresh games full of faults, 0 problems. Known test-tool flake: soak.js "reading 'evaluate'" = its own page reload.
- v3.69 (Vincent: "the most aggressive setting player shouldn't always bid"): level 10 passes on really weak hands. ai.js `maxWant`: same scale as the other aggressive
  bots (`maxBidFor(s + 2.5)`: 3 from strength 4.5, or with two bombs); above that as before (3 without a bomb or 3+ triples, else up to 5+). Opens on 71% of hands (was 100%; level 9 63%).
  Same deals, bid v pass under 4.5, look-ahead ON, 1173 hands: bidding cost it ~1.2 points a hand (z ~8), wins 24-30% as bidder. 6000 games look-ahead off old/new: Chucky wins 45.9 -> 48.6%
  of his bids, -0.37 -> -0.28 points a game; auto-wins at 2: 129 -> 239. From 5 to 9.5 a 3 also costs ~0.6-0.9 points against passing: left alone (it's meant to be bold). 2 cases (48 pass).
- Part 15 tools (`tools/`, not part of the app): `finstats.js` (part 23b, sim.js + finishing stats in `FIN`), `sim.js` (headless bot games + anomaly checks + LL1- codes), `sim-summary.js`, `rarity5.js`.

## Multiplayer plan (agreed with Vincent, 19 Dec; build in parts "Landlord part N: multiplayer A/B/C")
Goal: friends play remotely on their own phones at ONE shared online table; bots fill empty seats.
Backend: Firebase Realtime Database, free Spark plan (100 simultaneous connections, capped: it shuts off rather than bills).
Chosen over Supabase because free Supabase projects pause after a week idle (bad for a weekly game). No Cloud Functions
(they need the paid Blaze plan), so a phone is the authority (the "host"). Firebase anonymous auth (no sign-up; uid kept per device).
Vincent's setup (walk him through it click by click at the start of part A): Firebase project, Anonymous sign-in on,
Realtime Database (region asia-southeast1), authorized domain chanmeister.github.io, paste the web config (public, fine in the repo).
The Firebase web SDK comes from the gstatic CDN; single-player and offline play must keep working without it.

Requirements (Vincent):
- Lobby, not room codes: home → 🌐 Online table shows the one table: status (waiting / bidding / playing, game n), the 6 seats,
  spectators, scores. There is only ever ONE game; if none exists, the first person opens it.
- Always clear who is a bot: 🤖 badge + "bot" under the name on every seat, in the lobby, scoreboard and replays; a bot standing
  in for a dropped player shows "🤖 for <name>". Humans 👤.
- Bots fill empty seats (host picks them, or the random draw as now).
- Drop in / out: a player who disconnects is replaced by a bot after a short grace (~20 s); when they come back (same device uid)
  they get their seat and current hand back. Players can also leave on purpose (bot takes over) or sit in on a bot's seat
  between games (decide in part B whether mid-game sit-in on a bot seat is allowed; default: between games only).
- Reconnect on drop (see above), including the HOST: if the host drops, another seated human takes over as host and the game continues.
- Spectators and rotation: more than 6 people → extras watch; rotate in between games / sets of 3 (house rule:
  sets of 3 games when more than 6 show up). ASK Vincent the exact rotation order before building part C.
- Shared scoreboard: running session scores by player name (humans and bots), the same on every phone.

Design (clean separation; engine.js / ai.js / game.js unchanged):
- New `js/net.js`: Firebase only (init, auth, read/write/listen, presence with onDisconnect). Swappable for another backend.
- New `js/online.js`: host loop + client view. Seat controllers: `local` (this phone's player), `remote` (a human elsewhere),
  `bot` (AI.choosePlay). Dropping/joining only swaps a seat's controller.
- New `js/lobby.js`: lobby screen. Table UI reuses play.js rendering where possible (grep before adding; play.js ~62 KB).
- Data (one table at /table):
  meta {phase, hostUid, appVersion, gameNo, setNo}; seats/0-5 {kind: human|bot|sub, uid, name, bot, online};
  spectators/{uid} {name, since}; presence/{uid} (onDisconnect remove);
  public {everything all players may see: turn, bids, counts, trick, plays log, middle cards once revealed};
  hands/{seat} (readable only by that seat's uid and the host); secret {deck, kitty, full Game state} (host only, for host takeover);
  actions/{pushId} {uid, seat, type: bid|kitty|play|pass, cards} written by players, validated and applied by the host;
  scores/{name} {pts, games}.
- Security rules: hands and secret readable as above; actions writable only by the uid in that seat; meta/hostUid changed only by a
  transaction when the old host's presence is gone. Hosts can see all hands (fine among friends; note it in the lobby).
- Version check: a phone with a different APP_VERSION than meta.appVersion is told to refresh before joining.
- Game codes / history: the host saves the finished game as usual; every phone can save it from public data at the end.

Parts (estimates, each its own chat; offer to update this file at ~80k):
- A (~120-150k): Vincent's Firebase setup, net.js, lobby (see the table, sit, spectate, leave), host starts a game with bots filling
  seats, full game played across phones with private hands. Test with 2-3 Playwright browser contexts against the real database.
- B: DONE in v3.03 (see Log). B (~100-130k): presence, drop → bot sub after grace, rejoin same seat, host takeover from /secret, version check.
- C: DONE in v3.27 (see Log): watch live, shared scoreboard, sets of 3 with the host choosing who sits out (Vincent, 20 Dec).

## To-do (from 17 Dec; next: new bug-reports/ (fixed ones in bug-reports/fixed/) / Vincent's games)
1. Code bug: SOLVED in v1.99 (see Log). The good code for item 2 is the LL3 one in the v1.99 log entry.
2. DONE in v2.00 (see Log): Maz two-bomb bid, Brenda spare joker single.
3. DONE in v2.06 (see Log); check Vincent's games at 6-7. Was: Bid weighting (Vincent): bidding side done in v2.01 (threshold 7). Then open: 3 is cheap, so someone bids 3 on a weak hand: almost no auto-wins at 2. At 3 some tenants barely defend;
   at 6-7 tenants defend hardest, bomb early, never let a landlord lead. Make defence a sliding factor of the winning bid.
4. DONE in v2.04 (see Log); check Vincent's games. Was: Nearly out = sliding read of cards + lead + shapes (see Part 23b stats: 5 cards with the lead ~ as dangerous as 2), not <=2/<=3
   cutoffs; players can finish on 5/6-card hands. Agree the strategy with Vincent first.
5. DONE in v2.05 (see Log). Was: Joker pair valued both ways: bomb (1 sure trick, beats bombs, matters while bombs may be out) vs 2 singles (2 leads to shed);
   pick by single tricks the plan needs and the chance a bomb is still out. Planner and play, not only the opponent-run case.
6. DONE in v2.02 (see Log). Mandy overtakes teammates "to defend": LL2-LaHJIGDAgyYQSZMoOacKU85KTB0DgcPXinXTCNBM4L696flNJLEykgaUnxL01DMGhBQAQmxBQIQqxBQAQraBRWhRWgR4IFwRTBN0Epf4V3_4G4BgLgPgTgX_4F4Mgf_5QAERPlAAkuURJXeUACX-UAACn-GMa7_-EIlv_jh4v_o
   (decodes fine). She defended a 3-pair run against the small landlord who likely couldn't beat it, and took Vincent's trick when he
   was down to 3 cards and clearly racing. Weigh how likely the landlords after can beat a teammate's play; don't overtake a racing mate.
7. Replay bug: fixed in v1.98 (see Log).
8. DONE in v2.07 (see Log): 🐞 Bug Report button (save / copy / share), replacing the in-game ? button.
9. DONE: v2.12 sets `RELAY_URL` = https://landlord-bug-relay.vpchan.workers.dev/ (Vincent's Worker, 19 Dec). Reports land in bug-reports/ (git fetch to read them). Was: bug reports saved as files in the repo via a relay. The app can't hold a GitHub key
   (public repo: readable by anyone, GitHub secret scanning revokes it). Plan: a free Cloudflare Worker (source in
   `tools/relay/worker.js`, not part of the app) holds a fine-grained GitHub token (Contents read/write on chanmeister/landlord only,
   stored as a Worker secret that Vincent pastes himself; Claude never handles the token). POST {code, note, ver, game, play} ->
   validates (code starts LL3-, length caps, note <= 1000 chars, CORS only from chanmeister.github.io),
   rate limit (e.g. 20/day overall), then PUT contents API -> `bug-reports/YYYY-MM-DD-gN-pK-<rand>.txt` (same text as 💾 Save).
   App: 🐙 Send to Vincent button in play.js `bugModal` beside Save/Copy/Share; relay URL a const in play.js; offline -> keep the
   report in Store (`bugQueue`) and send on next load when online; toast on success/fail. Later parts read bug-reports/ from the
   repo instead of pasted codes. Give Vincent click-by-click setup: Cloudflare account, create Worker, paste code, add secret,
   GitHub fine-grained token steps, then the Worker URL into the app. Estimate ~20-25k tokens.

## Part 28: nearly-out strategy (agreed with Vincent, 19 Dec; build in part 29)
Today: fixed cutoffs in ai.js (grep `minOpp <=`, `oppMin <=`, `counts[...] <= 2/3/4`): ~325 weak lead, ~382/455 size avoid,
~466 quickPlay block (<=2), ~478 holderLow, ~639 oppLow, ~720/733 leading danger, ~759/763 helper feed, ~835-851 block finishers,
~923 `danger`, ~966 leadReason. Replace them with one `threat(s)` 0-1 per opponent (chance out this trick or next):
- Cards held: base from the Part 23b table (5 cards with the lead ~ 2 cards).
- Lead: up if they win / likely win the current trick (they lead next); down if someone else clearly controls it.
- Shape by EVIDENCE (Vincent): count tricks already played in the shape their remaining count needs (e.g. how many 5-card
  hands / straights / full houses / pairs / singles have gone, and how high). Many of that shape gone, or played high = fewer
  and weaker left for them to finish with -> lower. Their own history counts too: led/followed that size = up, passed = down.
- Role/bid: a big bidder's hidden hand is stronger.
Defence (Vincent: "depends on the situation and past play") weighs, not a fixed rule:
- Have my teammates already spent their bombs / high cards (public play)? If yes I'm more the defender.
- Can a teammate who acts later on this trick likely defend better than me (cards left, unseen high cards, their read)?
  If yes, leave it to them (ties into the v1.97 "pass a block to a teammate" idea).
- Am I trying to finish (race/ownOut/wantLead) or are they? A racer keeps its stoppers for its own finish; a helper spends.
- Then pick the cheapest play that likely holds (high non-bomb before a bomb), with the bot's aggr setting how high a threat
  it lets through. Leading: avoid the sizes the top threat can finish on, weighted by threat.
Steps left (v2.03 did step 1: `threat` + `danger`): 2) block section (~"finishers", <=2 only) and quickPlay block
(~466): use threat incl. 5/6-card finishes over the trick (canFinishOver only knows single/pair); 3) leading (~720/733 `minOpp`,
~325, ~455): avoid sizes the top threat can finish on, weighted by threat; leadReason text. Then replace remaining minOpp cutoffs.
Test plan: hand-built ctx cases (5-card opponent with/without many 5-card tricks gone, teammate after with/without bombs left),
then 300-game sims seeds 7/11 old/new (illegal/errors, landlord %, teammate bombs not out), and the finstats.js n=5 row.

## Part 23b: how players go out (tools/finstats.js, 2000 games v1.97, seeds 11/12, look-ahead off, 1895 finishes)
Finishing play: single 40%, 5-card straight 14%, full house 10%, pair 10%, 6-straight 6%, 3 pairs 4%, longer straights/runs ~9%,
triple 2%, four+one 1%, bombs 2%. Cards held at the start of the finishing trick: 1: 38%, 2: 12%, 3-4: 4%, 5: 25%, 6: 10%, 7+: 11%.
Chance a player with n cards at a trick start goes out within that trick or the next (L = landlord, T = tenant):
n=1 lead 100% / no lead 15%; n=2 L 56% T 50% / ~6%; n=3 L 48% T 34% / 5%; n=4 L 35% T 18% / 3%;
n=5 L 62% T 46% / 2-4%; n=6 L 42% T 36% / ~4%; n=7 L 28% T 22%; n=8 L 21% T 13% / 1-2%.
Takeaways: holding the LEAD is what makes a player dangerous; with 5 cards and the lead a landlord is as likely out as with 2
(more than with 3-4). Without the lead nobody is likely out (1 card: 15%). So "nearly out" should be a read of (cards, has/gets
the lead, shapes they can make), and the main defence is not letting them win a trick, not only blocking 1-2 card finishes.
Agree the strategy with Vincent before changing ai.js (his part 23 notes: nearly-out on 5-card hands, splitting the joker bomb).

## Part 20b findings (Vincent, from a sim game: tools/sim.js seed 7, 300 games, look-ahead off; 1 fixed in v1.95; 2 and 4 in v3.06 (the K/A half of 2 by `isWinner`, v2.10/v2.11); 3 tried in v3.51)
Position: Chucky (bidder, bid 5, took 5) 15 cards 44444 55 66 77 88 10 Q; Nick (partner) 1 card Q; May (tenant) 3 K; Mandy (tenant)
3333 9 10 KK A 2; order May > Chucky > Mandy > Jono > Nick. 3 jokers and four 2s already played.
May led single 3, Chucky passed, Mandy bombed 3333 ("opponent with 1 card could go out: bomb to stop them").
1. Bomb value: never value a bomb as its face cards (3333 is NOT "four low 3s to shed"). A bomb beats any single joker, so it is
   worth more than a joker. Mandy should block with her top non-bomb single (the 2) and hope Nick has no joker (1 unseen).
   General: when blocking a nearly-out opponent, use the highest non-bomb that very likely holds; bomb only if nothing else can.
2. "You can't win with a single 3" = you can't win with your lowest card: it can only be shed by winning a trick and leading it.
   May leading the 3 was RIGHT, but for that reason, not because "your K takes the lead back" (that why text is wrong).
   Leading small hoping a medium/high single (e.g. K) wins the lead back doesn't work with singles: someone almost always has a
   joker or 2. Count a single K (or A) as a winner only near the end when higher singles (jokers, 2s, As) are known gone.
3. Core strategy: plan how to WIN tricks so you can lead your lowest cards. Never rely on the player before you to feed you low
   cards; that only happens if they are a tenant teammate AND see you're racing AND can win a trick AND can lead low enough.
4. Chucky should have shed his lowest single (the 10) on May's 3: an opponent tenant (Mandy) sits between him and Nick, so he
   should assume she will defend with her highest single anyway. Shedding costs nothing; if she can't defend, Nick still goes out.
   Rule: a landlord whose partner is nearly out, with an opponent acting between them, sheds its lowest true single (not from a
   pair/bomb/set) instead of passing, unless its own play would block the partner.
Replay script for this kind of check: /tmp/why.js pattern (engine+ai+game+history in new Function with stubs Store/PlayMode/
document/window{addEventListener}/UI; Game.create, set hands/kitty, placeBid each bid, applyKitty(k), Game.play each, build ctx
like tools/sim.js line ~68, AI.choosePlay(ctx,{lookAhead:false}) for `why`). To find a game: make a sim copy that pushes
toCode(rec) for every game (tools/sim.js keeps only 5 samples per anomaly kind).

## Part 20: 10k-game sim (v1.93, look-ahead 24 deals, 6 of 8 bots per game, seeds 101-105/201-205)
Pts/game: Brenda +0.16, Nick +0.15, Mandy +0.14, Alice +0.13, Maz +0.07, May +0.02, Jono -0.11, Chucky -0.50.
Bid win %: Mandy 99 (92 bids), Brenda 89 (132), May 86 (157), Nick 60 (811), Alice 55, Maz 54, Jono 50 (2317), Chucky 44 (3821).
Landlords win 47.6% at bid 3, 51.1% at 4, 48.1% at 5, 56.9% at 6; 501 auto-wins at 2. Level 10 bidding every hand loses points.
Anomalies: none except teammate bombs, 151 in 10k games (6 went out on it). A 300-game rerun logging `why`: mostly "opponent
with 1 card could go out: bomb to stop them" on a teammate's low single (open: cover with the top non-bomb single instead when
it can't be beaten), or look-ahead ~100% wins. Run took ~35 min on 2 workers (5x1000 batches each, ~7 min per 1000 per core).

## Part 15 findings
- Sim speed: ~80 ms/game with look-ahead off, ~290 ms with 24 look-ahead deals (2 cores). 100k games ≈ 65 min look-ahead off.
  `node tools/sim.js <games> <seed> <lookDeals> out.json`; it only writes at the end, so run batches of ~10k.
  The 100k run was stopped by Vincent (he wanted the probabilities first): no per-bot results yet.
- 100 test games: no illegal plays, card-count, score-sum, stall or error anomalies. Found: bots bomb their own teammate's
  trick without going out (~1 in 10 games, only with look-ahead on), e.g. Mandy bombing a teammate's pair of 2s.
- 5-card hands, chance you can make one (1M deals; 17 cards / 22 cards with 5 middle): straight 73% / 92%, full house 87% / 99%,
  four + one 25% / 56%, five of a kind (bomb) 3% / 11%; poker-only: flush 98%, straight flush 4%.
  Without breaking a bomb: straight 68%, full house 76%. So with 2 decks a full house is commoner than a straight:
  by rarity the straight should beat the full house (app: straight < full house < four + one).
  Part 16: Vincent decided to keep the poker order as it is.

## Open bug (reported end of part 18): FIXED in v1.98, kept for history
Vincent: replaying a game by code, turned on Developer options mid-replay, then played cards stopped showing in the middle.
Tried (400x800 portrait, table replay, sim code): toggling via ⚙ Options (all dev sub-options on), Forward, ▶ Play: cards
render and are visible. Still to try: landscape, summary replay mode, his own code/device, toggling while a play animates,
🎮 Play this deal, 🧠 tap. Repro script pattern: PlayMode.replay(History.fromCode(code)), click aria-labels Forward/Next trick.
Part 18 follow-up: Vincent was on desktop, landscape, table replay, unsure when he switched Dev on. His code:
`LL1-AQAhayIUsgECA1lvdQZCcmVuZGEDTWF5BEpvbm8DTWF6BkNodWNreREREREREQECPUQSR0pNGE5RVCJXKjRqAzg6CQxDExQZGh9ZXSkuL2gANgQ_TE9QViYrYCwtYmNnNQY8CEEODxAbHlNVICEjXl9lNz5AEUkVF1InWltcYTAxM2k5BQc7CgtGFksdWCQlZDJmawYNHEJFSCgQAgADAAQDBQAABAEAAgADAAQFBQAABgEAAgADAAQABQAAAwYFAI8AAgECAQIMQwICK2AD_wT_Bf8A_wH_AgFWAwEoBAEwBf8A_wH_Av8D_wQBNwUBZAD_Af8C_wP_BP8FAR0AASoBAS4C_wP_BP8F_wD_AQEDAv8DARAEAVIFAWsA_wH_Av8D_wT_BQFYAP8B_wIBNQP_BP8F_wD_Af8CASYDAWUEATEF_wD_Af8C_wP_BAI-QAUCMmYA_wH_Av8D_wT_BQEkAP8B_wL_AwFeBAEzBf8A_wH_Av8D_wQCEUkF_wACSk0B_wICT1ADAh5TBP8F_wD_Af8CAiwtA_8E_wX_AP8B_wIBAAMBGwQBYQX_AP8B_wIBYgP_BP8F_wABagH_Av8D_wQEJ1pbXAX_AP8B_wL_A_8EAhUXBf8AAhxUAf8C_wP_BP8F_wAFEkdIIlcB_wL_A_8E_wX_AAMYTlEB_wL_AwMgISME_wX_AP8B_wL_AwYGPAhBDg8E_wX_AP8B_wL_AwFfBAFpBAD_9AAGAAb_9AAGAAY`
Tried at 1280x720 with that code (Store.set('dev',true)+devRefresh, not the dialog): during bidding, during "The middle cards"
(kitty) step, and mid-trick with ▶ Play: cards keep showing through trick 5+. Not yet tried with his code: the ⚙ dialog
(it calls rpPause, then ▶ again), Options › Fast animations, the 🎮/👁/🔗 buttons, resizing the window while replaying.

## Next (part 17)
Per-bot win rates: done in part 20 (below).
Also open: Play Store wrap. (🧠 note and summary 🎮: done/checked in v2.08.)

## Part 17 bot findings (all fixed in v1.90; kept for the principle)
General principle (Vincent): strategy reads are sliding scales, never black-and-white flags. Nobody knows for sure who is racing or
who is only helping and can't finish; each player's read (racing, helping, hand strength, shape preferences) is a score that every
play nudges up or down, and decisions weigh those scores. Convert existing hard flags (e.g. `racers`) to scores as they are touched.
The bot's own aggression (`profile.aggr`) sets how far it acts against those scores: an aggressive bot may think an opponent is racing
and still lead a small card into them because it is racing itself; a cautious one defends at a lower score.
Replay a code headless: fromCode from history.js, rebuild `g` (placeBid each bid, applyKitty(k)), call `AI.choosePlay` per bot play to get `why`.
1. Teammate-next shed (ai.js ~644, "A teammate plays next…") also fires for 5-card hands: Maz led 3 3 3 Q Q with Alice then bidder Chucky next;
   Chucky shed his 3 with 4 4 4 4 + 3. Limit that branch to singles/pairs; bigger hands go through the guard (leading into a landlord) logic.
2. Jono's single 4 into Nick was OK (Vincent): Nick is the partner, not the big bidder, so his hand may only be support. Leading low into a
   landlord is a balance: if the tenant thinks they can get out, lead low and shed; if not, defend (medium-high single etc.). Make the guard
   weaker into a partner than into the bidder, tie it to the tenant's own chance of going out, and make the why match the pick
   (it said "something they can't easily follow" for a 4).
3. Race too eager: Maz (15 cards) put a 2 on teammate Jono's A as "race: shed cards" (spending a 2 isn't shedding).
4. Wrong why texts (plays fine): ai.js ~772 says "opponent close to going out" when it's only tgtTop >= 13 (an A on trick 1);
   bomb on a flagged racer (racerHolds) says "nearly out" at 7 cards: say the opponent looks like they're racing.
5. Shape reading, as general strategy (Vincent): Maz should not have led a single 5 after winning trick 1, since Chucky (bidder) had been
   leading singles and likely has more to shed; lead another shape. Track each landlord's shape preferences from public play:
   leading a shape = likes it; passing on a shape, or covering a low pair with a high pair = probably few left. Lead the shapes they
   dislike (e.g. pairs): tenants shed more, or the landlord has to spend a bomb. Today only the guard lead (ai.js ~651, `likes`) does
   this, and only from who played/passed on the next seat. Extend it to the teammate-next shed and to all leads, with more signals.
6. Racer flag is too black and white (ai.js `racers`): a tenant taking a teammate's trick (Maz's 2 on Jono's A) may only be taking
   control so the teammate doesn't have to lead back into a landlord. Make it a soft score that needs more evidence (low card count,
   repeated overtakes, shedding low cards after), not a flag set by one overtake.
