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
      winner: g.winner, scores: Object.assign({}, g.scores), autoWin: !!g.autoWin,
    };
    const list = Store.get('history', []);
    list.unshift(rec);
    // Keep the last 15 games, plus every game marked ⭐ Keep (those never drop off).
    let n = 0; Store.set('history', list.filter(r => r.kept || ++n <= 15));
    return rec;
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
  function toCode(r) {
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
    if (!t.startsWith(PFX)) throw new Error('That isn\'t a Landlord game code. Codes start with LL1-.');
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
  return { save, list, clear, toCode, fromCode, trickAt, trickStep };
})();

const Replay = (() => {
  const { $, h, cardEl, wait, fly } = UI;
  const COLORS = ['#3d7bd9', '#c0544f', '#7f5bd1', '#2f9e8f', '#d08a2f', '#c04f93'];
  let rec, steps, i, timer = null;
  const speed = 1; // replays always play at normal speed
  const teamOf = s => (s === rec.bidder || s === rec.partner) ? 'L' : 'T';

  function buildSteps() {
    steps = rec.autoWin ? [{ t: 'deal' }, ...rec.bids.map(b => ({ t: 'bid', ...b })), { t: 'end' }]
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
      if (s.t === 'end') st.label = rec.autoWin ? `Everyone passed · ${rec.names[rec.bidder]} & ${rec.names[rec.partner]} win automatically at 2`
        : `${rec.names[rec.winner]} is out · ${teamOf(rec.winner) === 'L' ? 'Landlords' : 'Tenants'} win`;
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
    scr.classList.remove('hidden');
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
  function close() { pause(); document.body.classList.remove('bidphase'); $('#replay').classList.add('hidden'); $('#replay').innerHTML = ''; }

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
          h('div', { class: 'reshead' }, star, pad, h('b', {}, `Game ${r.gameNo}`), h('span', { class: 'sub' }, ` · bid ${r.highBid} · ${(r.winner === r.bidder || r.winner === r.partner) ? 'landlords' : 'tenants'} won`),
            h('span', { class: 'grow' }), h('span', { class: 'n ' + (me > 0 ? 'pos' : 'neg') }, (me > 0 ? '+' : '') + me), Dev.on() ? null : h('span', { class: 'sub tot' }, '▶ watch')));
      })) : h('p', { class: 'sub' }, 'Finished games vs the bots show up here (last 15).'),
      h('p', { class: 'sub', style: 'margin:8px 0 0;font-size:12px' }, 'Tap a game to watch it, or 🔗 for its code. Paste a code into Load code to watch that game, on any phone.' + (Dev.on() ? ' 🎮 plays the same deal again.' : '')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn gold', onclick: () => { m.close(); loadModal(); } }, '📥 Load code'),
        items.length ? h('button', { class: 'btn red', onclick: async () => { if (await UI.confirm('Clear history?', 'Deletes all saved replays on this phone. Game codes you\'ve copied still work. Scores are not affected.', 'Clear')) { History.clear(); m.close(); } } }, 'Clear history') : null)])
  }

  // Developer options → play this game's starting cards live against the current bots.
  function dealModal(r, before) {
    let m;
    const go = keep => { m.close(); if (before) before(); PlayMode.playDeal(r, keep); };
    m = UI.modal([h('h2', {}, `🎮 Play game ${r.gameNo}'s deal`),
      h('p', { class: 'sub', style: 'margin:0 0 8px' }, `Everyone gets the same starting cards, with the same first bidder and direction, against your current bots. Practice only: it isn't added to the scores, but it is saved in History.`),
      r.autoWin ? h('p', { class: 'sub', style: 'margin:0 0 8px' }, 'Everyone passed in this game, so keeping the bids ends it straight away.') : null,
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
    const box = h('textarea', { class: 'codebox', rows: 5, spellcheck: false, placeholder: 'Paste a game code (LL1-…)' });
    const err = h('p', { class: 'sub', style: 'color:#ff9a8f;margin:6px 0 0;min-height:1em' });
    let m;
    const go = () => {
      let r;
      try { r = History.fromCode(box.value); } catch (e) { err.textContent = e.message; return; }
      m.close(); show(r, { from: 'home' });
    };
    const paste = async () => { try { box.value = await navigator.clipboard.readText(); err.textContent = ''; } catch (e) { box.focus(); UI.toast('Long-press the box and choose Paste'); } };
    m = UI.modal([h('h2', {}, 'Load a game code'), box, err,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn', onclick: paste }, '📋 Paste'), h('button', { class: 'btn gold', onclick: go }, '▶ Watch'))]);
    setTimeout(() => box.focus(), 50);;
  }

  return { open: show, close, historyModal, codeModal, dealModal };
})();

