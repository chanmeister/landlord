/* ===== Full replay on the real table (part of PlayMode, moved to its own file) =====
   PlayReplay(T) is called once by PlayMode with its bridge object T. Inside `with (T)` every PlayMode
   name (g, rp, table, build, renderHand, ...) reads and writes PlayMode's own variables, so this code is
   written exactly as if it were still inside PlayMode. Globals (Engine, AI, Game, UI, Store, Bots, ...) work as usual. */
// eslint-disable-next-line no-unused-vars
function PlayReplay(T) {
  with (T) { return (() => {
  /* ---------- Full replay: the saved game played out again on the real table ---------- */
  // Each step is applied to a real Game with the engine, so the table looks and sounds like a live game.
  // Stepping forward animates; jumping (slider, back, start/end) rebuilds the table at that step silently.
  function replay(rec, opts = {}) {
    epoch++;
    document.querySelectorAll('.flyer').forEach(e => e.remove());
    const steps = [{ t: 'start' }, { t: 'deal' }, ...rec.bids.map(b => ({ t: 'bid', ...b }))];
    if (!rec.autoWin && rec.bidder != null) steps.push({ t: 'reveal' }, { t: 'kitty' }, ...rec.plays.map(p => ({ t: 'play', ...p })));
    steps.push({ t: 'end' });
    // Bug report g50 (Vincent): after an online game, `net` was still set, so the seats showed the online table's
    // names and robot avatars over the replay's players. A replay is never online: park `net` until it ends.
    const parked = rp ? rp.net : net; net = null;
    rp = { rec, opts, steps, i: 0, applied: -1, clean: false, playing: false, loop: 0, speed: 1, quiet: false, dealt: false, trickTo: null, net: parked };
    nameOverride = rec.names.slice(); gameNo = rec.gameNo;
    sel = new Set(); custom = []; pending = new Set();
    document.body.classList.add('replaying');
    UI.zoomable(true);
    build();
    $('#home').classList.add('hidden');
    $('#play').classList.remove('hidden'); $('#play').classList.add('replaying');
    sizeHand();
    rpGo(0, false);
  }
  function rpFresh() {
    const r = rp.rec;
    g = Game.create({ dir: r.dir, firstBidder: r.firstBidder });
    g.hands = r.hands.map(hd => Engine.sortCards(hd.map(c => ({ ...c }))));
    g.initialHands = g.hands.map(hd => hd.slice());
    g.kitty = r.kitty.map(c => ({ ...c })); g.dealOrder = null;
    rp.dealt = false; rp.trickTo = null;
  }
  // The engine part of a step (no drawing). Returns the Game.play result for plays.
  function rpApply(st) {
    rp.trickTo = null;
    if (st.t === 'start') { rpFresh(); return null; }
    if (st.t === 'deal') { rp.dealt = true; return null; }
    if (st.t === 'bid') { Game.placeBid(g, st.seat, st.amount); return null; }
    if (st.t === 'kitty') { Game.applyKitty(g, rp.rec.k); return null; }
    if (st.t === 'play') {
      if (st.ids && rp.rec.partial) g.hands[st.seat] = History.reveal(g.hands[st.seat], st.ids);
      const cards = st.ids ? g.hands[st.seat].filter(c => st.ids.includes(c.id)) : null;
      const res = Game.play(g, st.seat, cards);
      if (res.event === 'trickWon') { g.lastAction = {}; rp.trickTo = res.seat; }
      return res;
    }
    return null;
  }
  // The middle cards face up on the table (the "reveal" step), before they're shared out.
  function kittyPanel(animate) {
    const nm = names();
    const row = h('div', { class: 'kittyrow' });
    const txt = h('p', { id: 'kTxt' }, `${nm[g.bidder]} chooses how many to take; the rest go to ${nm[g.partner]}.`);
    const panel = h('div', { class: 'panel', id: 'rpKitty' }, h('h3', {}, 'The middle cards'), txt, row);
    $('#table').append(panel);
    const els = g.kitty.map(c => { const e = cardEl(c, 'md'); row.append(e); return e; });
    if (animate) els.forEach((e, i) => e.animate([{ transform: 'translateY(-30px) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, delay: i * 70, fill: 'backwards' }));
    return { panel, txt, els };
  }
  const rpMini = () => miniHands();
  function rpToggleHands() {
    const on = !Store.get('rpHands', true); Store.set('rpHands', on);
    const b = $('#rpEye'); if (b) b.classList.toggle('on', on);
    rpMini(); toast(on ? 'Showing the bots\' hands' : 'Bots\' hands hidden');
  }
  function endLabel() {
    const nm = names(), r = rp.rec, lWin = r.winner === r.bidder || r.winner === r.partner;
    if (r.winner == null && !r.autoWin) return History.stopLabel(r);
    return r.autoWin ? `Everyone passed · ${nm[r.bidder]} & ${nm[r.partner]} win automatically at 2`
      : `${lWin ? '👑 Landlords win' : '🌾 Farmers win'} · ${nm[r.winner]} went out first`;
  }
  /* Developer options → See bots' strategy, in a replay. Worked out on the table as it was just before step i:
     what the bot did, and why the bot (as it's set up now) would do that, or what it would do instead. */
  const samePlay = (ids, c) => { if (!ids || !c) return !ids && !c; const ps = a => a.slice().sort((x, y) => x - y).join(); return ps(g.hands.flat().filter(x => ids.includes(x.id)).map(x => x.p)) === ps(c.cards.map(x => x.p)); };
  // look: run the bots' look-ahead too (playing a step forward); jumps skip it so the slider stays quick.
  // With strategy off (developer options on) the note is still worked out, without the look-ahead, so 🧠 can show it straight away.
  function rpWhy(i, look, showOnly = false) {
    if (!rp || !Dev.on()) return;
    if (!rp.notes) rp.notes = {};
    const on = Dev.use('devWhy');
    if (!showOnly && (!(i in rp.notes) || (on && look && rp.notes[i] && rp.notes[i].quick))) { rp.notes[i] = rpNote(rp.steps[i], look && on); if (rp.notes[i] && !(look && on)) rp.notes[i].quick = true; }
    const nt = rp.notes[i]; showWhy(nt ? nt.seat : null, nt ? nt.text : '');
  }
  function rpNote(st, look) {
    const nb = rp.rec.bids.length, at = st.t === 'bid' ? g.bids.length : st.t === 'kitty' ? nb : st.t === 'play' ? nb + 1 + g.played.length : -1;
    const kept = rp.rec.why && rp.rec.why[at]; // the reason the bot gave in the game (v3.56)
    if (kept) {
      const seat = st.t === 'kitty' ? rp.rec.bidder : st.seat, deck = Engine.buildDeck();
      const did = st.t === 'bid' ? (st.amount ? 'bid ' + st.amount : 'passed') : st.t === 'kitty' ? `took ${rp.rec.k} of the middle cards` : st.ids ? Engine.describe(Engine.classify(st.ids.map(id => deck[id]))) : 'pass';
      let now = '';
      if (st.t === 'play' && !rp.rec.partial && g.phase === 'play' && g.turn === seat && !/^played by you/.test(kept) && (look || !/^Looking ahead/.test(kept))) {
        const r = AI.choosePlay(ctxFor(seat), look ? {} : { lookAhead: false });
        if (!samePlay(st.ids, r.play)) now = ` · now it would play ${botWhy(r)}`;
      }
      return { seat, bid: st.t !== 'play', text: `${did} · ${kept}${now}` };
    }
    if (rp.rec.partial && (st.t === 'bid' || st.t === 'play' || st.t === 'kitty')) { // the bot's hand is unknown: no reasons to work out
      const s = st.t === 'kitty' ? rp.rec.bidder : st.seat;
      return s ? { seat: s, bid: st.t !== 'play', text: 'Partial game: this hand is unknown and no reason was kept' } : null;
    }
    if (st.t === 'bid' && st.seat !== 0 && g.phase === 'bidding') {
      const now = AI.bid(g.hands[st.seat], g.highBid, () => 1, profileOf(st.seat));
      return { seat: st.seat, bid: true, text: `${st.amount ? 'bid ' + st.amount : 'passed'} · ${now === st.amount || (!now && !st.amount) ? '' : `now it would ${now ? 'bid ' + now : 'pass'} · `}${AI.bidWhy(g.hands[st.seat], g.highBid, profileOf(st.seat), now)}${botStyle(st.seat)}` };
    }
    if (st.t === 'kitty' && g.bidder > 0) {
      const now = AI.kittyCount(g.hands[g.bidder], profileOf(g.bidder));
      return { seat: g.bidder, bid: true, text: `took ${rp.rec.k} of the middle cards${now === rp.rec.k ? '' : `; now it would take ${now}`} · ${AI.kittyWhy(g.hands[g.bidder], profileOf(g.bidder), now)}` };
    }
    if (st.t === 'play' && st.seat !== 0 && g.phase === 'play' && g.turn === st.seat) {
      const did = st.ids ? Engine.describe(Engine.classify(g.hands[st.seat].filter(c => st.ids.includes(c.id)))) : 'pass';
      const r = AI.choosePlay(ctxFor(st.seat), look ? {} : { lookAhead: false });
      return { seat: st.seat, text: samePlay(st.ids, r.play) ? `${did} · ${r.why || ''}${r.look && !/Looking ahead/.test(r.why || '') ? ` (look-ahead: ${r.look.deals} deals, wins ~${Math.round(r.look.rate * 100)}%)` : ''}` : `${did} · now it would play ${botWhy(r)}` };
    }
    return null;
  }
  // Every step up to now, for the 🧠 log (steps not yet worked out skip the look-ahead, to stay quick).
  function rpAllNotes() {
    if (!rp.notes) rp.notes = {};
    const keep = rp.i;
    for (let k = 0; k <= keep; k++) { if (!(k in rp.notes)) rp.notes[k] = rpNote(rp.steps[k], false); rpApply(rp.steps[k]); }
    rp.applied = keep;
    const out = [];
    for (let k = 0; k <= keep; k++) if (rp.notes[k]) out.push(rp.notes[k]);
    return out;
  }

  // Draw the table for the current engine state, without animation.
  function rpDraw() {
    const st = rp.steps[rp.i];
    $('#table').querySelectorAll('.panel').forEach(e => e.remove());
    rp.quiet = true;
    clearBubbles(); setCenter(null); $('#bidLog').innerHTML = '';
    if (!rp.dealt) {
      rpMini();
      $('#hand').querySelectorAll('.card').forEach(e => e.remove());
      for (let s = 0; s < 6; s++) { const c = $('#cnt' + s); if (c) c.textContent = s ? '0' : ''; }
      setTitle(); $('#turnArrow').classList.remove('show'); updatePreviewStep(); rp.quiet = false; return;
    }
    renderHand(); updateSeats(); setTitle();
    for (const [k, a] of Object.entries(g.lastAction)) {
      const s = +k;
      if ('bid' in a) bubble(s, a.bid ? `Bid ${a.bid}` : 'Pass', a.bid ? 'bid' : 'pass');
      else if (a.pass) bubble(s, 'Pass', 'pass');
      else if (a.combo && s !== g.lastSeat && s !== 0) comboBubble(s, a.combo);
    }
    if (g.phase === 'play' || g.phase === 'over') {
      if (g.target && g.lastSeat != null) { setCenter(g.target, g.lastSeat); if (g.lastSeat !== 0) comboBubble(g.lastSeat, g.target); }
      else if (rp.trickTo != null) $('#centerLabel').textContent = `${names()[rp.trickTo]} takes the trick and leads`;
    }
    if (st.t === 'end') { $('#centerLabel').textContent = endLabel(); $('#turnArrow').classList.remove('show'); }
    if (st.t === 'reveal') { clearBubbles(); kittyPanel(false); }
    rp.quiet = false;
    updatePreviewStep();
  }
  function updatePreviewStep() {
    const p = $('#preview'); if (p) { p.className = ''; const tk = History.trickAt(rp.steps, rp.i); p.textContent = `Replay · step ${rp.i} of ${rp.steps.length - 1}${tk ? ` · trick ${tk}` : ''}`; }
    const sl = $('#frSlider'); if (sl) sl.value = rp.i;
  }
  // Show step n: animated when it's the next step from a cleanly drawn table, otherwise rebuilt silently.
  async function rpGo(n, animate) {
    if (!rp) return;
    n = Math.max(0, Math.min(rp.steps.length - 1, n));
    if (!$('#frSlider')) rpControls();
    if (animate && rp.clean && rp.applied === n - 1 && n > 0) {
      const ep = ++epoch;
      rp.clean = false; rp.i = n;
      const ok = await rpAnimate(rp.steps[n], ep);
      if (rp && ok && alive(ep)) rp.clean = true;
      return;
    }
    epoch++;
    document.querySelectorAll('.flyer').forEach(e => e.remove());
    rp.back = n < rp.i;
    rp.i = n;
    for (let k = 0; k < n; k++) rpApply(rp.steps[k]);
    rpWhy(n, false);
    rpApply(rp.steps[n]);
    rp.applied = n;
    rpDraw();
    rp.back = false;
    rp.clean = true;
  }
  async function rpAnimate(st, ep) {
    const nm = names();
    updatePreviewStep();
    rpWhy(rp.i, true);
    const res = rpApply(st); rp.applied = rp.i;
    if (st.t === 'deal') {
      $('#hand').querySelectorAll('.card').forEach(e => e.remove());
      await shuffleAnimation(ep); if (!alive(ep)) return false;
      await dealAnimation(ep); if (!alive(ep)) return false;
      renderHand(true); updateSeats(); setTitle();
      return true;
    }
    if (st.t === 'bid') {
      bubble(st.seat, st.amount ? `Bid ${st.amount}` : 'Pass', st.amount ? 'bid' : 'pass');
      setTitle(); updateSeats();
      if (g.phase !== 'bidding') {
        Sfx.ding();
        toast(g.autoWin ? `Everyone passed: ${nm[g.bidder]} takes it at 2. Automatic win for ${nm[g.bidder]} & ${nm[g.partner]}`
          : `${nm[g.bidder]} wins the bid at ${g.highBid}. Landlords: ${nm[g.bidder]} & ${nm[g.partner]}`, 2400);
      }
      return true;
    }
    if (st.t === 'reveal') {
      clearBubbles(); $('#bidLog').innerHTML = '';
      document.body.classList.add('bidphase');
      kittyPanel(true);
      await rw(700);
      return alive(ep);
    }
    if (st.t === 'kitty') {
      // rpApply already moved the cards in the engine; the table shows them being shared out.
      const k = rp.rec.k, kc = g.kitty.slice(), toOf = i => (i < k ? g.bidder : g.partner);
      clearBubbles(); $('#bidLog').innerHTML = '';
      document.body.classList.add('bidphase');
      const old = $('#rpKitty');
      const { panel, txt, els } = old ? { panel: old, txt: old.querySelector('#kTxt'), els: [...old.querySelectorAll('.kittyrow .card')] } : kittyPanel(true);
      await rw(old ? 500 : 1500); if (!alive(ep)) return false;
      els.forEach((e, i) => e.classList.toggle('sel', i < k));
      txt.textContent = `${nm[g.bidder]} takes ${k}, ${nm[g.partner]} gets ${6 - k}.`;
      await rw(1400); if (!alive(ep)) return false;
      await Promise.all(els.map((e, i) => {
        const r = e.getBoundingClientRect(); e.style.visibility = 'hidden';
        return fly(kc[i], r, seatRect(toOf(i)), { size: 'md', faceDown: toOf(i) !== 0, dur: 450, delay: i * 80 });
      }));
      if (!alive(ep)) return false;
      panel.remove();
      const mine = kc.filter((c, i) => toOf(i) === 0).map(c => c.id);
      renderHand(false, mine); updateSeats(); setTitle();
      return true;
    }
    if (st.t === 'play') {
      if (res && res.combo) await animatePlay(st.seat, res.combo);
      else bubble(st.seat, 'Pass', 'pass');
      if (!alive(ep)) return false;
      updateSeats();
      if (res && res.event === 'play' && g.hands[st.seat].length <= 3) announce(st.seat);
      if (res && res.event === 'trickWon') {
        await rw(560); if (!alive(ep)) return false;
        Sfx.trick();
        const cc = $('#centerCards');
        cc.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.8)' }], { duration: 300, fill: 'forwards' });
        await wait(300); if (!alive(ep)) return false;
        clearBubbles(); setCenter(null);
        cc.getAnimations().forEach(a => a.cancel());
        $('#centerLabel').textContent = `${nm[res.seat]} takes the trick and leads`;
      }
      if (res && res.event === 'over') updateSeats();
      return true;
    }
    if (st.t === 'end') {
      $('#centerLabel').textContent = endLabel();
      $('#turnArrow').classList.remove('show');
      const r = rp.rec, meWon = (r.scores[0] || 0) > 0;
      if (r.winner == null && !r.autoWin) return true; // a bug report's game stops here: nobody won or lost
      if (meWon) { confetti(); Sfx.win(); } else Sfx.lose();
      return true;
    }
    return true;
  }
  function rpControls() {
    const n = rp.steps.length - 1;
    const slider = h('input', { type: 'range', min: 0, max: n, value: rp.i, id: 'frSlider', class: 'rp-slider' });
    slider.oninput = () => { rpPause(); rpGo(+slider.value, false); };
    const b = (t, label, fn, cls = 'btn') => h('button', { class: cls, 'aria-label': label, onclick: fn }, t);
    setControls([h('div', { class: 'fr-ctrl' }, slider, h('div', { class: 'fr-btns' },
      b('⏮', 'Start', () => { rpPause(); rpGo(0, false); }),
      b('⏪', 'Previous trick', () => { rpPause(); rpGo(History.trickStep(rp.steps, rp.i, -1), false); }),
      b('◀', 'Back', () => { rpPause(); rpGo(rp.i - 1, false); }),
      h('button', { class: 'btn gold', id: 'frPlay', 'aria-label': 'Play or pause', onclick: rpToggle }, rp.playing ? '❚❚' : '▶'),
      b('▶', 'Forward', () => { rpPause(); rpGo(rp.i + 1, true); }),
      b('⏩', 'Next trick', () => { rpPause(); rpGo(History.trickStep(rp.steps, rp.i, 1), false); }),
      b('⏭', 'End', () => { rpPause(); rpGo(n, false); })))]);
  }
  function rpButton() { const b = $('#frPlay'); if (b && rp) b.textContent = rp.playing ? '❚❚' : '▶'; }
  function rpPause() { if (rp) { rp.playing = false; rp.loop++; rpButton(); } }
  async function rpToggle() {
    if (!rp) return;
    if (rp.playing) { rpPause(); return; }
    const id = ++rp.loop; rp.playing = true; rpButton();
    if (rp.i >= rp.steps.length - 1) await rpGo(0, false);
    while (rp && rp.loop === id && rp.i < rp.steps.length - 1) {
      await rpGo(rp.i + 1, true);
      if (!rp || rp.loop !== id) return;
      await wait(delay());
    }
    if (rp && rp.loop === id) { rp.playing = false; rpButton(); }
  }
  // Leaving a replay: back to the finished game's results, or to History.
  function rpEnd() {
    const opts = rp ? rp.opts : {};
    if (rp && opts.from === 'game') net = rp.net; // back to that game's results (an online game's, too)
    epoch++; rp = null; nameOverride = null;
    document.querySelectorAll('.flyer').forEach(e => e.remove());
    document.body.classList.remove('replaying', 'bidphase');
    $('#play').classList.remove('replaying');
    UI.zoomable(false);
    return opts;
  }
  function rpExit() { afterReplay(rpEnd()); }
  function rpToSummary() {
    const rec = rp.rec, opts = rpEnd();
    $('#play').classList.add('hidden');
    Store.set('replayMode', 'summary');
    Replay.open(rec, opts);
  }
  function afterReplay(opts = {}) {
    if (opts.from === 'game' && opts.saved) {
      ({ g, table, gameNo } = opts.saved);
      nameOverride = null; sel = new Set(); pending = new Set();
      build(); $('#play').classList.remove('hidden'); sizeHand();
      renderHand(); updateSeats(); setTitle();
      if (opts.results) opts.results();
    } else { App.home(); Replay.historyModal(); }
  }

  return { replay, afterReplay, rpAllNotes, rpEnd, rpExit, rpPause, rpToSummary, rpToggleHands };
  })(); }
}
