# Multiplayer connectivity tests

Real "phones" (Playwright browser contexts, each its own anonymous Firebase user) play at the online table on the
local Firebase emulators, with the real database rules loaded. Test-only: nothing here is part of the app.

## Setup (once per machine)

```sh
cd tools/mptest
npm i --no-save firebase@12 firebase-tools@14   # SDK files served in place of the gstatic CDN; emulators
# Playwright: uses the globally installed `playwright` (or `npm i --no-save playwright`)
```

Java 21 is needed for the database emulator.

## Run

```sh
# terminal 1: emulators (database :9000, auth :9099)
cd tools/firebase && npx --prefix ../mptest firebase emulators:start --only database,auth --project demo-landlord
# terminal 2
NO_PROXY='*' node tools/mptest/run.js            # all scenarios (~25 min)
node tools/mptest/run.js --list                  # numbered list
node tools/mptest/run.js 7 16 host               # by number or words in the name
node tools/mptest/run.js 13 --headed             # watch it
```

`NO_PROXY='*'` only matters behind a proxy (Claude's cloud sandbox). Exit code 0 = all passed.

Side by side (own table each): `MP_NS=demo-ll-1 PORT=8861 node tools/mptest/run.js 1 6 11 …` in one shell, `MP_NS=demo-ll-2 PORT=8862 …` in the next;
5 at a time does all of them in ~8 min. `OL_DEBUG=1` prints each phone's sync state when a scenario fails.

## Random play (soak.js)

`NO_PROXY='*' MP_NS=demo-u1 PORT=8931 node tools/mptest/soak.js --minutes 10 --phones 3 [--seed N] [--trace]`, several side by side with their own
`MP_NS` and `PORT`. Phones play on while random things go wrong, then all must agree with the database. A failure prints its seed, the last
faults and each phone's state. The same seed gives the same faults, though not to the millisecond, so a rerun may need a few tries: turn what it
found into a scenario. `MP_ROOT=/path/to/older/copy` tests another copy of the app (soak.js and run.js).

## How it works

- `lib.js`: `T` (one scenario: phones, `waitFor`, `ok`, `gameEnds` = every phone shows the same result, `logOk`),
  `Phone` (open the lobby, `sit`, `start`, `claim`, `leaveGame('Leave' | 'End')`, `homeFromLobby`, `offline(bool)`,
  `hide(bool)` = page hidden / switched apps, `reopen` = reload as the same user, `tryRead`/`tryWrite` = rules checks,
  `o.ver` = pretend to run another app version), `db` (emulator REST as admin: read the table, clear, load the rules).
- An auto-player in each page taps through bids (`bid`: pass | min | max | mix), middle cards (`kitty`: 1-5, 0 = never)
  and plays (the Hint pick), so games run to the end. Grace times are shortened with `?grace=3&away=8`,
  and `UI.wait` is sped up 6x.
- The emulator applies `firebase.json`'s rules only to its default instance (`demo-landlord-default-rtdb`); the app uses
  `ns=demo-landlord`, so `run.js` loads `tools/firebase/database.rules.json` into it first and checks that an
  anonymous read is refused. (Earlier emulator tests, /tmp/t/*.js, ran with the rules off.)
- Seats are shuffled at each game start (v3.22): find a player's seat with `seatOf(phone)`, a bot's with `botSeat()`.
- Watchers view from the first human seat (`viewSeat()`); `watchNow(t, w)` taps 👀 Watch, `watcherBack` returns to the lobby,
  `startViewedBy(t, ps, p)` restarts the game until `p` is the viewed seat.

## Adding a scenario

Append `['what it checks', async t => { ... }]` to `scenarios.js`. Each scenario starts with an empty table.
Typical shape: `const ps = await table(t, ['Ann', 'Ben'])` (first one hosts), `await startAll(t, ps, { Ann: { on: false } })`,
then wait on the database (`meta()`, `game()`, `log()`, `db.get('subs/' + seat)`) and the phones (`screen()`, `toasts()`,
`seatNames()`, `lobbyText()`), and finish with `await t.gameEnds(ps)`. Page errors fail a scenario.
