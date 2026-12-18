# Landlord

A 6-player Landlord (Dou Di Zhu) card game with our house rules: you against 5 computer players (bots).
It's an installable web app that also works offline.

**Play:** https://chanmeister.github.io/landlord/ (on a phone, use "Add to Home Screen" to install it).

## House rules
- 2 decks + 4 jokers. Each player gets 17 cards, and 6 cards go to the middle (the kitty).
- Bidding runs from 3 to 7, and the minimum bid is 3. If everyone passes, the opener wins automatically at 2.
- The winning bidder takes 1–5 of the middle cards and their partner gets the rest: 2 landlords vs 4 tenants.
- To beat a hand, play the same number of cards, higher. There are no hand "types".
- 5-card hands use poker ranking (straight < full house < four + one). A full house beats another full house by its triple.
- Consecutive pairs beat a straight with the same number of cards.
- Bombs (4+ of a kind, or jokers) beat anything.

## Features
- **Play vs bots:** 8 bots with their own names, styles (defender, balanced, racer) and aggression levels (0 Rock … 10 Maniac).
  5 of them are drawn at random each game, or you can choose them. Scores carry over for everyone.
- **Hint:** suggests a play from your hand, with the reason.
- **History:** every game is saved. Replay it on the table, or share it as a short game code (`LL3-…`).
- **Developer options:** see the bots' hands and reasoning, play a saved deal again, undo a trick.
- **Export / Import:** back up all your saved data, or move it to another device.
- 🚧 **Live game helper** (in progress): enter your hand in a real game to track cards and get advice.

## Bot strategy (highlights)
- Bots read the bidding: a player who passed probably has no bombs, and a big bidder gets extra attention.
- Tenants judge who might be racing to go out as a sliding score, not a yes/no flag, and support or block them.
- Bots read the landlords' shape preferences (singles, pairs, bigger hands) from what they lead and pass on.
- To stop a nearly-out opponent, a bot blocks with its highest card that very likely holds, and bombs only if
  nothing else will, or if the bomb leaves it a single play to go out.

## Code
Plain HTML, CSS and JavaScript with no build step. The game logic is in `js/` (`engine.js` rules, `ai.js` bots,
`game.js` one hand, `play.js` table and game flow), and `tools/sim.js` runs headless bot-vs-bot simulations.
See `CLAUDE.md` for developer notes.
