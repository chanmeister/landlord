/* ===== Bots: names and personalities (stored settings only; the AI reads a profile, the UI edits them) ===== */
const Bots = (() => {
  // Vincent's table: 8 bots, 5 of them drawn at random for each game. level 0 (very cautious) .. 5 (normal) .. 10 (very aggressive)
  const DEFAULTS = [['May', 'defender', 2], ['Jono', 'racer', 9], ['Chucky', 'racer', 10], ['Maz', 'balanced', 7], ['Brenda', 'defender', 1], ['Mandy', 'defender', 0], ['Nick', 'balanced', 5], ['Alice', 'balanced', 6]]
    .map(([name, style, level]) => ({ name, style, level })); // v3.19 added -bot to the names; v3.31 (Vincent) took it off again: the UI adds "bot" instead
  const STYLES = [['balanced', 'Balanced'], ['defender', 'Defender'], ['racer', 'Racer']];
  // One-off updates to saved settings, so a change Vincent asked for reaches a phone that already saved its bots.
  // rev 1 (v1.82): May Cautious, Brenda Very cautious, Mandy Rock; rev 2 (v1.96): Alice 6; rev 3 (v3.19): saved default names got -bot;
  // rev 4 (v3.31): back to the plain names (a rev-3 step is now a no-op, rev 4 strips -bot from names and score keys)
  const REVS = [{ May: 2, Brenda: 1, Mandy: 0 }, { Alice: 6 }, { _rename: true }, { _plain: true }];
  function list() {
    let saved = Store.get('bots', null);
    const rev = Store.get('botsRev', 0);
    if (rev < REVS.length) {
      if (saved) {
        for (const lv of REVS.slice(rev)) saved.forEach((b, i) => {
          if (!b) return;
          if (lv._rename) return;
          if (lv._plain) { if (DEFAULTS[i] && b.name === DEFAULTS[i].name + '-bot') b.name = DEFAULTS[i].name; }
          else if (lv[b.name] != null) b.level = lv[b.name];
        });
        Store.set('bots', saved);
      }
      if (rev < 4) renameScores();
      Store.set('botsRev', REVS.length);
    }
    return DEFAULTS.map((d, i) => {
      const b = Object.assign({}, d, saved && saved[i] || {});
      b.name = (String(b.name || '').trim() || d.name).slice(0, 12);
      if (!STYLES.some(x => x[0] === b.style)) b.style = d.style;
      b.level = Math.max(0, Math.min(10, Math.round(+b.level))); if (isNaN(b.level)) b.level = 5;
      return b;
    });
  }
  // Scores are kept by name ('bot:Maz'): carry 'bot:Maz-bot' (v3.19-3.30) back to 'bot:Maz' (v3.31).
  function renameScores() {
    const OLD = DEFAULTS.map(d => d.name + '-bot'), to = k => {
      const i = OLD.findIndex(n => 'bot:' + n === k); return i < 0 ? k : 'bot:' + DEFAULTS[i].name;
    };
    const t = Store.get('botScores', null);
    if (t && !Array.isArray(t)) { const m = {}; for (const k in t) m[to(k)] = (m[to(k)] || 0) + t[k]; Store.set('botScores', m); }
    const r = Store.get('botRounds', null);
    if (Array.isArray(r)) Store.set('botRounds', r.map(x => {
      if (!x || !x.sc) return x; const sc = {}; for (const k in x.sc) sc[to(k)] = x.sc[k];
      return Object.assign({}, x, { sc, big: x.big && to(x.big), small: x.small && to(x.small) });
    }));
  }
  // A bot's name without the -bot ending (a player called Maz clashes with Maz-bot).
  const bare = n => String(n || '').trim().replace(/-bot$/i, '');
  const save = l => Store.set('bots', l.map(({ name, style, level }) => ({ name, style, level })));
  const reset = () => Store.set('bots', null);
  const profile = b => ({ style: b.style, aggr: (b.level - 5) / 5 });
  const levelHelp = v => v === 0 ? 'Almost never bids, even with two bombs. Holds bombs until an opponent is about to go out.'
    : v === 10 ? 'Bids 3 on most hands, passes only on really weak ones, and takes all 5 middle cards. Only bids 4 or more with a bomb or lots of triples that could turn into bombs.'
    : v <= 3 ? 'Rarely bids without two bombs and strong cards. Holds bombs until an opponent is about to go out.'
    : v <= 6 ? 'Plays the odds.' : 'Takes gambles: bets the card that beats it isn\'t out there, bids high and takes lots of middle cards.';
  const LEVELS = ['Rock', 'Very cautious', 'Cautious', 'Careful', 'Steady', 'Normal', 'Bold', 'Aggressive', 'Very aggressive', 'Reckless', 'Maniac'];
  const levelText = v => `${LEVELS[Math.max(0, Math.min(10, v))]} (${v})`;
  const styleHelp = { balanced: 'Plays the hand on its merits.', defender: 'As a farmer, blocks the landlords harder and races less.', racer: 'As a farmer, goes for the win sooner.' };
  return { list, save, reset, profile, bare, STYLES, levelText, levelHelp, styleHelp };
})();

