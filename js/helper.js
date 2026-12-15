/* ===== Live game helper: enter your real hand, log plays, get advice & card tracking ===== */
const HelperMode = (() => {
  const { $, h, toast, modal, confirm, L } = UI;
  const E = Engine;
  const DEFAULT = () => ({ names: ['You', 'Player 2', 'Player 3', 'Player 4', 'Player 5', 'Player 6'], dir: 1, step: 'setup', gameNo: 1, scores: [0, 0, 0, 0, 0, 0] });
  let H, undo = [], entry = [], mySel = [];
  const save = () => Store.set('helper', H);
  const snap = () => { undo.push(JSON.stringify(H)); if (undo.length > 80) undo.shift(); Store.set('helperUndo', undo); };
  const nm = s => H.names[s] || `Seat ${s + 1}`;
  const partnerOf = s => (s + 3) % 6;
  const team = s => (H.bidder == null ? null : (s === H.bidder || s === partnerOf(H.bidder)) ? 'L' : 'T');
  const next = s => (s + H.dir + 6) % 6;
  const orderAfter = s => { const o = []; let t = next(s); while (t !== s) { o.push(t); t = next(t); } return o; };
  const toCards = (ps, base = 0) => ps.slice().sort((a, b) => a - b).map((p, i) => ({ id: base + i, p }));
  const keyCombo = ps => E.classify(toCards(ps));
  const lbl = ps => ps.slice().sort((a, b) => a - b).map(p => L[p]).join(' ');

  function start() {
    H = Store.get('helper', null) || DEFAULT();
    undo = Store.get('helperUndo', []);
    entry = []; mySel = [];
    $('#helper').classList.remove('hidden');
    render();
  }

  /* ---------- tracker math ---------- */
  function playedCounts() {
    const m = {};
    for (const e of H.played || []) if (e.ps) for (const p of e.ps) m[p] = (m[p] || 0) + 1;
    return m;
  }
  function outCounts() {
    const mine = E.countMap(toCards(H.hand || [])), pl = playedCounts(), o = {};
    for (const p of E.ALL_POWERS) o[p] = E.COPIES(p) - (mine[p] || 0) - (pl[p] || 0);
    return o;
  }

  /* ---------- widgets ---------- */
  function keypad(list, maxFor, onChange, maxTotal = 99) {
    const cm = {}; for (const p of list) cm[p] = (cm[p] || 0) + 1;
    const pad = h('div', { class: 'keypad' }, E.ALL_POWERS.map(p => {
      const k = h('button', { class: 'key' + (p >= 16 ? ' joker' : '') + (p === 17 ? ' rj' : ''), disabled: (cm[p] || 0) >= maxFor(p) || list.length >= maxTotal },
        p === 16 ? 'B Jkr' : p === 17 ? 'R Jkr' : L[p], cm[p] ? h('span', { class: 'badge' }, String(cm[p])) : null);
      k.onclick = () => { list.push(p); onChange(); };
      return k;
    }));
    const tray = h('div', { class: 'tray' }, list.length ? list.slice().sort((a, b) => a - b).map(p => h('button', {
      class: 'chip' + (p === 17 ? ' rj' : ''), onclick: () => { list.splice(list.indexOf(p), 1); onChange(); }
    }, L[p])) : h('span', { class: 'sub' }, 'Tap ranks below to add. Tap a chip to remove it.'));
    return [tray, pad];
  }

  function seg(options, value, onPick) {
    return h('div', { class: 'seg' }, options.map(([v, label]) => h('button', { class: v === value ? 'on' : '', onclick: () => onPick(v) }, label)));
  }

  function seatPicker(value, onPick, sub = s => '') {
    return h('div', { class: 'seatlist' }, [0, 1, 2, 3, 4, 5].map(s => h('button', { class: 'seatchip' + (value === s ? ' pick' : ''), onclick: () => onPick(s) }, nm(s), h('small', {}, sub(s)))));
  }

  function bar(...btns) { return h('div', { class: 'stickybar' }, btns); }

  /* ---------- render ---------- */
  function render() {
    save();
    const scr = $('#helper');
    scr.innerHTML = '';
    const top = h('div', { class: 'topbar' },
      h('button', { class: 'icon-btn', onclick: () => App.home(), 'aria-label': 'Home' }, '‹'),
      h('div', { class: 'title' }, 'Live game helper', h('span', {}, `Game ${H.gameNo} · ${H.dir === 1 ? '↻ clockwise' : '↺ anti-clockwise'}`)),
      h('button', { class: 'icon-btn', onclick: doUndo, disabled: !undo.length, 'aria-label': 'Undo' }, '↶'),
      h('button', { class: 'icon-btn', onclick: menu, 'aria-label': 'Menu' }, '⋯'));
    const body = h('div', { class: 'body' });
    scr.append(top, body);
    const views = { setup: vSetup, hand: vHand, bid: vBid, kitty: vKitty, play: vPlay, over: vOver };
    (views[H.step] || vSetup)(body, scr);
  }

  function vSetup(body, scr) {
    const inputs = H.names.map((n, s) => h('div', { class: 'row' }, h('span', { class: 'sub', style: 'width:70px' }, s === 0 ? 'You' : `Seat ${s + 1}`),
      h('input', { class: 'txt grow', value: n, maxlength: 14, oninput: e => { H.names[s] = e.target.value; save(); } })));
    body.append(h('div', { class: 'card-box' }, h('h3', {}, 'Players'), h('p', { class: 'sub', style: 'margin-top:0' }, 'Enter names going clockwise from you (seat 2 sits on your left). Your partner is whoever sits opposite the winning bidder.'), inputs),
      h('div', { class: 'card-box' }, h('h3', {}, 'Direction this game'), seg([[1, '↻ Clockwise'], [-1, '↺ Anti-clockwise']], H.dir, v => { H.dir = v; render(); }),
        h('p', { class: 'sub' }, 'Switches automatically each game.')));
    scr.append(bar(h('button', { class: 'btn gold', onclick: () => { H.step = 'hand'; H.hand = []; render(); } }, 'Enter my hand →')));
  }

  function vHand(body, scr) {
    H.hand = H.hand || [];
    const [tray, pad] = keypad(H.hand, p => E.COPIES(p), render, 17);
    body.append(h('div', { class: 'card-box' }, h('h3', {}, 'Your 17 cards', h('small', {}, `${H.hand.length}/17`)), tray, h('div', { style: 'height:8px' }), pad));
    if (H.hand.length === 17) body.append(adviceBox());
    scr.append(bar(h('button', { class: 'btn', onclick: () => { H.step = 'setup'; render(); } }, 'Players'),
      h('button', { class: 'btn gold', disabled: H.hand.length !== 17, onclick: () => { snap(); H.step = 'bid'; H.bidder = null; H.bid = null; render(); } }, 'Bidding →')));
  }

  function adviceBox() {
    const a = AI.bidAdvice(toCards(H.hand));
    const groups = a.plan.map(c => E.describe(c));
    return h('div', { class: 'card-box' }, h('h3', {}, 'Bid advice'),
      h('div', { class: 'advice' }, a.maxBid ? `This hand looks worth bidding up to ${a.maxBid}. Raise one step at a time, and stop once someone bids above ${a.maxBid}.` : 'A weak hand. Passing is safest; let someone else take the landlord risk.'),
      h('p', { class: 'sub' }, `Your hand splits into about ${a.plan.length} plays: ${groups.join(', ')}.`));
  }

  function vBid(body, scr) {
    body.append(adviceBox(),
      h('div', { class: 'card-box' }, h('h3', {}, 'Who won the bid?'), seatPicker(H.bidder, s => { H.bidder = s; render(); }, s => H.bidder != null && s === partnerOf(H.bidder) ? 'partner' : '')),
      h('div', { class: 'card-box' }, h('h3', {}, 'Winning bid'), seg([[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6'], [7, '7']], H.bid, v => { H.bid = v; render(); }),
        h('p', { class: 'sub', style: 'margin-bottom:0' }, 'Choose 2 if everyone passed: whoever opened the bidding takes it at 2, an automatic win for them and their partner.')));
    scr.append(bar(
      H.bid === 2
        ? h('button', { class: 'btn gold', disabled: H.bidder == null, onclick: () => { snap(); finish(H.bidder); } }, 'Automatic win →')
        : h('button', { class: 'btn gold', disabled: H.bidder == null || !H.bid, onclick: () => { snap(); Sfx.ding(); H.step = 'kitty'; H.kTaken = null; H.myKitty = []; render(); } }, 'Middle cards →')));
  }

  function vKitty(body, scr) {
    const iAmBidder = H.bidder === 0, iAmPartner = partnerOf(H.bidder) === 0;
    const box = h('div', { class: 'card-box' }, h('h3', {}, `How many did ${nm(H.bidder)} take?`),
      h('p', { class: 'sub', style: 'margin-top:0' }, `${nm(partnerOf(H.bidder))} gets the rest.`),
      seg([[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']], H.kTaken, v => { H.kTaken = v; H.myKitty = []; render(); }));
    if (iAmBidder) box.append(h('div', { class: 'advice' }, `Hint: take ${AI.kittyCount(toCards(H.hand))}.`));
    body.append(box);
    let need = 0;
    if (H.kTaken && (iAmBidder || iAmPartner)) {
      need = iAmBidder ? H.kTaken : 6 - H.kTaken;
      const [tray, pad] = keypad(H.myKitty, p => E.COPIES(p) - H.hand.filter(x => x === p).length, render, need);
      body.append(h('div', { class: 'card-box' }, h('h3', {}, 'Cards you picked up', h('small', {}, `${H.myKitty.length}/${need}`)), tray, h('div', { style: 'height:8px' }), pad));
    }
    scr.append(bar(h('button', { class: 'btn', onclick: () => { H.step = 'bid'; render(); } }, '← Back'),
      h('button', {
        class: 'btn gold', disabled: !H.kTaken || H.myKitty.length !== need, onclick: () => {
          snap();
          H.hand = [...H.hand, ...H.myKitty];
          H.left = [0, 1, 2, 3, 4, 5].map(s => 17 + (s === H.bidder ? H.kTaken : s === partnerOf(H.bidder) ? 6 - H.kTaken : 0));
          H.turn = H.bidder; H.target = null; H.lastSeat = null; H.passes = 0; H.played = [];
          H.step = 'play'; entry = []; mySel = [];
          render();
        }
      }, 'Start play →')));
  }

  function aiContext() {
    const counts = {}; for (let s = 0; s < 6; s++) counts[s] = H.left[s];
    // Only the winning bid is recorded here; other players' bids are unknown.
    const maxBid = H.bidder != null && H.bid >= 3 ? { [H.bidder]: H.bid } : {};
    const history = H.played.map(e => ({ seat: e.seat, ps: e.ps || null }));
    const seen = history.flatMap(e => e.ps || []);
    return { hand: toCards(H.hand), target: H.target ? keyCombo(H.target) : null, lastSeat: H.lastSeat, me: 0, bidder: H.bidder, teamOf: team, counts, order: orderAfter(0), maxBid, seen, history };
  }

  function vPlay(body, scr) {
    const t = H.target ? keyCombo(H.target) : null;
    const turnIsMe = H.turn === 0;
    body.append(h('div', { class: 'card-box' },
      h('div', { class: 'target' }, t ? `To beat: ${E.describe(t)}` : `${turnIsMe ? 'You lead' : nm(H.turn) + ' leads'}: any hand`,
        t ? h('small', {}, `  (${lbl(H.target)} by ${nm(H.lastSeat)})`) : null),
      h('div', { style: 'height:8px' }),
      h('div', { class: 'seatlist' }, [0, 1, 2, 3, 4, 5].map(s => h('div', { class: 'seatchip' + (H.turn === s ? ' turn' : '') + (H.left[s] <= 3 ? ' low' : '') },
        team(s) === 'L' ? h('span', { class: 'tag' }, s === H.bidder ? '👑 L' : 'L') : null,
        nm(s), h('small', {}, `${H.left[s]} left`))))));

    if (turnIsMe) {
      const ctx = aiContext();
      const r = AI.choosePlay(ctx);
      const hand = H.hand.slice().sort((a, b) => a - b);
      const selC = mySel.slice().sort((a, b) => a - b);
      // chips: mark selection by count per rank
      const used = {};
      const chips = hand.map((p, i) => {
        used[p] = (used[p] || 0) + 1;
        const isSel = selC.filter(x => x === p).length >= used[p];
        return h('button', { class: 'chip' + (p === 17 ? ' rj' : '') + (isSel ? ' sel' : ''), onclick: () => {
          if (isSel) mySel.splice(mySel.indexOf(p), 1); else mySel.push(p);
          render();
        } }, L[p]);
      });
      const selCombo = mySel.length ? keyCombo(mySel) : null;
      const ok = selCombo && (!t || E.beats(selCombo, t));
      body.append(h('div', { class: 'card-box' }, h('h3', {}, 'Your turn', h('small', {}, `${H.hand.length} cards`)),
        h('div', { class: 'advice' }, r.play ? `Suggest: ${E.describe(r.play)} (${lbl(r.play.cards.map(c => c.p))}). ${r.why}` : `Suggest: pass. ${r.why}`,
          r.play ? h('div', { style: 'margin-top:6px' }, h('button', { class: 'btn sm', onclick: () => { mySel = r.play.cards.map(c => c.p); render(); } }, 'Select suggestion')) : null),
        h('div', { class: 'tray' }, chips),
        h('p', { class: 'sub', style: 'margin-bottom:0' }, mySel.length ? (selCombo ? `${E.describe(selCombo)} ${ok ? '✓' : '✗ doesn\'t beat it'}` : 'Not a valid hand') : 'Tap your cards to choose what you play.')));
      scr.append(bar(h('button', { class: 'btn', disabled: !t, onclick: () => record(0, null) }, 'Pass'),
        h('button', { class: 'btn gold', disabled: !ok, onclick: () => record(0, mySel.slice()) }, 'Play')));
    } else {
      const out = outCounts();
      const [tray, pad] = keypad(entry, p => Math.max(0, out[p]), render, H.left[H.turn]);
      const c = entry.length ? keyCombo(entry) : null;
      const ok = c && (!t || E.beats(c, t));
      body.append(h('div', { class: 'card-box' }, h('h3', {}, `What did ${nm(H.turn)} play?`, h('small', {}, entry.length ? (c ? `${E.describe(c)} ${ok ? '✓' : '✗'}` : 'not valid') : '')), tray, h('div', { style: 'height:8px' }), pad));
      scr.append(bar(h('button', { class: 'btn', disabled: !t, onclick: () => record(H.turn, null) }, `${nm(H.turn)} passed`),
        h('button', { class: 'btn gold', disabled: !ok, onclick: () => record(H.turn, entry.slice()) }, 'Record play')));
    }
    body.append(trackerBox(), logBox());
  }

  function trackerBox() {
    const o = outCounts();
    return h('div', { class: 'card-box' }, h('h3', {}, 'Still out', h('small', {}, 'not in your hand, not played')),
      h('div', { class: 'tgrid' }, E.ALL_POWERS.map(p => h('div', { class: 'tcell' + (o[p] === 0 ? ' zero' : '') + (p >= 15 && o[p] > 0 ? ' hot' : '') }, h('b', {}, L[p]), h('span', {}, String(o[p]))))));
  }

  function logBox() {
    const items = (H.played || []).slice(-14).reverse();
    return h('div', { class: 'card-box' }, h('h3', {}, 'Play log'),
      items.length ? h('div', { class: 'log' }, items.map(e => h('div', {}, h('b', {}, nm(e.seat)), e.ps ? h('span', {}, `${lbl(e.ps)} · ${E.describe(keyCombo(e.ps))}`) : h('span', {}, 'pass')))) : h('p', { class: 'sub' }, 'Nothing played yet.'));
  }

  function record(seat, ps) {
    snap();
    if (!ps) {
      H.played.push({ seat, ps: null });
      H.passes++;
      if (H.passes >= 5) { H.turn = H.lastSeat; H.target = null; H.passes = 0; Sfx.trick(); toast(`${nm(H.lastSeat)} takes the trick and leads`); }
      else H.turn = next(seat);
    } else {
      H.played.push({ seat, ps });
      H.left[seat] -= ps.length;
      if (seat === 0) for (const p of ps) H.hand.splice(H.hand.indexOf(p), 1);
      H.target = ps; H.lastSeat = seat; H.passes = 0;
      const c = keyCombo(ps);
      if (E.isBomb(c)) toast(`💥 ${E.describe(c)}!`);
      if (H.left[seat] <= 0) return finish(seat);
      if (H.left[seat] <= 3) { Sfx.announce(H.left[seat]); toast(`📢 ${nm(seat)}: ${H.left[seat]} card${H.left[seat] > 1 ? 's' : ''} left!`, 2200); }
      H.turn = next(seat);
    }
    entry = []; mySel = [];
    render();
  }

  function finish(winner) {
    H.winner = winner;
    const lWin = team(winner) === 'L';
    H.delta = [0, 1, 2, 3, 4, 5].map(s => team(s) === 'L' ? (lWin ? 2 : -2) * H.bid : (lWin ? -1 : 1) * H.bid);
    H.scores = H.scores.map((v, s) => v + H.delta[s]);
    H.step = 'over';
    if (H.delta[0] > 0) { UI.confetti(); Sfx.win(); } else Sfx.lose();
    render();
  }

  function vOver(body, scr) {
    const lWin = team(H.winner) === 'L';
    body.append(h('div', { class: 'card-box' },
      h('div', { class: 'result-title' }, lWin ? '👑 Landlords win!' : '🏠 Tenants win!'),
      h('div', { class: 'result-sub' }, H.bid === 2 ? `Everyone passed · ${nm(H.bidder)} wins automatically at 2` : `${nm(H.winner)} went out first · bid ${H.bid}`),
      h('table', { class: 'scores' }, h('tr', {}, h('th', {}, 'Player'), h('th', {}, 'Hand'), h('th', {}, 'Total')),
        [0, 1, 2, 3, 4, 5].map(s => h('tr', {}, h('td', {}, nm(s), team(s) === 'L' ? h('span', { class: 'sub' }, ' (L)') : null),
          h('td', { class: 'n ' + (H.delta[s] > 0 ? 'pos' : 'neg') }, (H.delta[s] > 0 ? '+' : '') + H.delta[s]), h('td', { class: 'n' }, String(H.scores[s])))))));
    scr.append(bar(h('button', { class: 'btn gold', onclick: () => { undo = []; Store.set('helperUndo', undo); nextGame(); } }, 'Next game →')));
  }

  function nextGame() {
    H.dir = -H.dir; H.gameNo++;
    Object.assign(H, { step: 'hand', hand: [], bidder: null, bid: null, kTaken: null, myKitty: [], played: [], target: null, lastSeat: null, passes: 0, winner: null, delta: null });
    entry = []; mySel = [];
    render();
  }

  function doUndo() {
    if (!undo.length) return;
    H = JSON.parse(undo.pop());
    Store.set('helperUndo', undo);
    entry = []; mySel = [];
    render(); toast('Undone');
  }

  function menu() {
    const m = modal([h('h2', {}, 'Helper menu'),
      h('div', { class: 'home-btns', style: 'max-width:none' },
        h('button', { class: 'btn', onclick: () => { m.close(); scores(); } }, '🏆 Scores'),
        h('button', { class: 'btn', onclick: () => { m.close(); UI.rulesModal(); } }, '📖 House rules'),
        h('button', { class: 'btn', onclick: () => { m.close(); editNames(); } }, '✏️ Player names'),
        h('button', { class: 'btn red', onclick: async () => { m.close(); if (await confirm('Abandon this hand?', 'Clears the current hand without scoring it, then starts entering a new hand. Direction stays the same.', 'Abandon')) { snap(); Object.assign(H, { step: 'hand', hand: [], played: [], bidder: null, bid: null }); render(); } } }, 'Abandon this hand'))]);
  }

  function editNames() {
    const m = modal([h('h2', {}, 'Player names'), h('p', { class: 'sub' }, 'Clockwise from you.'),
      ...H.names.map((n, s) => h('div', { class: 'row', style: 'margin-bottom:6px' }, h('input', { class: 'txt', value: n, maxlength: 14, oninput: e => { H.names[s] = e.target.value; save(); } }))),
      h('div', { class: 'actions' }, h('button', { class: 'btn gold', onclick: () => { m.close(); render(); } }, 'Done'))]);
  }

  function scores() {
    const m = modal([h('h2', {}, 'Live game scores'),
      h('table', { class: 'scores' }, H.names.map((n, s) => h('tr', {}, h('td', {}, nm(s)), h('td', { class: 'n ' + (H.scores[s] > 0 ? 'pos' : H.scores[s] < 0 ? 'neg' : '') }, String(H.scores[s]))))),
      h('div', { class: 'actions' }, h('button', {
        class: 'btn red', onclick: async () => {
          if (await confirm('Reset scores?', 'Sets every player\'s total back to 0. It can\'t be undone.', 'Reset')) { H.scores = [0, 0, 0, 0, 0, 0]; save(); m.close(); toast('Scores reset'); }
        }
      }, 'Reset scores'))]);
  }

  return { start };
})();

