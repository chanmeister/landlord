/* ===== Shared UI helpers: storage, card rendering, toasts, dialogs, flying-card animation ===== */
const Store = (() => {
  const mem = {};
  const KEY = 'landlord6:';
  return {
    get(k, d) { try { const v = localStorage.getItem(KEY + k); return v == null ? (k in mem ? mem[k] : d) : JSON.parse(v); } catch (e) { return k in mem ? mem[k] : d; } },
    set(k, v) { mem[k] = v; try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch (e) {} },
  };
})();

const UI = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  };
  const L = Engine.LABEL;
  const RED_SUITS = { '♥': 1, '♦': 1 };

  // role=button: Chrome on Android won't open Touch to Search for a tap inside an ARIA widget (card ranks are text)
  function cardEl(c, size = '', faceDown = false) {
    if (faceDown || c.ph) return h('div', { class: `card back ${size}`, role: 'button' }); // ph: a card nobody here has seen
    if (c.p >= 16) {
      const red = c.p === 17;
      return h('div', { class: `card joker ${size} ${red ? 'red' : ''}`, 'data-id': c.id, role: 'button' },
        h('div', { class: 'r' }, 'JOKER'), h('div', { class: 'big' }, red ? '★' : '☆'));
    }
    const suit = c.suit || '';
    const sc = suit === '♣' ? 'club' : suit === '♦' ? 'diamond' : '';
    return h('div', { class: `card ${size} ${RED_SUITS[suit] ? 'red' : ''} ${sc}`, 'data-id': c.id, role: 'button' },
      h('div', { class: 'r' }, L[c.p]), h('div', { class: 's' }, suit), h('div', { class: 'big' }, suit || L[c.p]));
  }

  let toastT;
  function toast(msg, ms = 1800) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
  }

  function modal(content, { center = false, onClose, sticky = false } = {}) {
    zoomReset(); // a dialog shows at normal size
    const box = h('div', { class: 'modal' + (center ? ' center' : '') }, content);
    const bg = h('div', { class: 'modal-bg' + (center ? ' mid' : '') }, box);
    const close = () => { bg.remove(); onClose && onClose(); };
    if (!sticky) bg.addEventListener('click', e => { if (e.target === bg) close(); }); // sticky: only its own buttons close it
    $('#app').append(bg);
    return { close, box };
  }

  // On-screen keyboard (v3.42): phones shrink only the visual viewport when the keyboard opens, so a dialog
  // anchored in #app (100dvh) stayed under it. Fit every dialog's backdrop to the visible part (--kbt/--kb on #app)
  // and scroll a focused text box into view inside its dialog. The table layout itself doesn't change.
  function kbFit() {
    const vv = window.visualViewport, app = document.getElementById('app');
    if (!vv || !app) return;
    let top = 0, bot = 0;
    if (!app.classList.contains('rot') && vv.scale < 1.01) {
      const r = app.getBoundingClientRect();
      bot = Math.round(r.bottom - (vv.offsetTop + vv.height));
      top = Math.round(vv.offsetTop - r.top);
      if (bot < 40) { bot = 0; top = 0; } // no keyboard (or just browser bars moving)
      top = Math.max(0, top);
    }
    app.style.setProperty('--kb', bot + 'px');
    app.style.setProperty('--kbt', top + 'px');
    if (bot) showField();
  }
  function showField() {
    const el = document.activeElement;
    if (!el || !/^(TEXTAREA|INPUT)$/.test(el.tagName) || el.type === 'range') return;
    const box = el.closest('.modal'); if (!box) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.bottom > b.bottom - 8) box.scrollTop += r.bottom - b.bottom + 8 + 60; // + room for the buttons under it
    else if (r.top < b.top + 8) box.scrollTop -= b.top + 8 - r.top;
  }
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', kbFit);
    visualViewport.addEventListener('scroll', kbFit);
  }
  document.addEventListener('focusin', () => { kbFit(); setTimeout(kbFit, 350); });

  function confirm(title, msg, okLabel = 'Yes', danger = true) {
    return new Promise(res => {
      let m;
      const done = v => { res(v); m.close(); }; // answer first: closing also fires onClose → res(false), which would win otherwise
      m = modal([h('h2', {}, title), h('p', { class: 'sub' }, msg),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: () => done(false) }, 'Cancel'),
          h('button', { class: 'btn ' + (danger ? 'red' : 'gold'), onclick: () => done(true) }, okLabel))], { center: true, onClose: () => res(false) });
    });
  }

  const wait = ms => new Promise(r => setTimeout(r, ms));

  // Pinch zoom (Vincent, v3.38): only replays turn it on (`zoomable(true)`). Live play never zooms, since it would clash
  // with dragging cards and tap selection. Two fingers zoom #app (1x-4x) around the pinch, one finger pans while zoomed,
  // a 🔍 1× button (outside #app) resets. The page itself never zooms (viewport user-scalable=no), so leaving always resets.
  // localRect/localPoint divide by the zoom, so code that places things from screen rects keeps working.
  const Z = { on: false, s: 1, tx: 0, ty: 0, pinch: null, pan: null, eat: 0, btn: null };
  const appEl = () => document.getElementById('app');
  function zApply() {
    const a = appEl(), z = Z.s > 1.001;
    a.style.transform = z ? `translate(${Z.tx}px,${Z.ty}px) scale(${Z.s})` : '';
    a.style.transformOrigin = z ? '0 0' : '';
    document.body.classList.toggle('zoomed', z);
    if (Z.btn) Z.btn.hidden = !z;
  }
  function zClamp() {
    const a = appEl(), W = a.offsetWidth, H = a.offsetHeight;
    Z.s = Math.min(4, Math.max(1, Z.s));
    Z.tx = Math.min(0, Math.max(W - W * Z.s, Z.tx)); Z.ty = Math.min(0, Math.max(H - H * Z.s, Z.ty));
  }
  function zoomReset() { if (Z.s === 1 && !Z.tx && !Z.ty) return; Z.s = 1; Z.tx = Z.ty = 0; Z.pinch = Z.pan = null; zApply(); }
  function zoomable(on) {
    Z.on = !!on; document.body.classList.toggle('zoomable', Z.on);
    if (!Z.on) { zoomReset(); return; }
    if (Z.btn) return;
    Z.btn = h('button', { id: 'zoomReset', class: 'btn', hidden: true, 'aria-label': 'Reset zoom', onclick: zoomReset }, '🔍 1×');
    Z.btn.hidden = true; document.body.append(Z.btn);
    const live = () => Z.on && !rotated();
    const pinchFrom = (t1, t2) => {
      const a0 = appEl().getBoundingClientRect(), ox = a0.left - Z.tx, oy = a0.top - Z.ty; // where #app sits unzoomed
      const mx = (t1.clientX + t2.clientX) / 2, my = (t1.clientY + t2.clientY) / 2;
      Z.pinch = { ox, oy, d: Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY) || 1, s: Z.s,
        px: (mx - ox - Z.tx) / Z.s, py: (my - oy - Z.ty) / Z.s }; // the #app point under the fingers
      Z.pan = null;
    };
    const panFrom = (t, moved) => { Z.pan = { x: t.clientX, y: t.clientY, tx: Z.tx, ty: Z.ty, moved }; };
    const busy = () => Z.pinch || (Z.pan && Z.pan.moved);
    document.addEventListener('touchstart', e => {
      if (!live() || e.target === Z.btn) return;
      if (e.touches.length >= 2) { pinchFrom(e.touches[0], e.touches[1]); if (e.cancelable) e.preventDefault(); }
      else if (e.touches.length === 1 && Z.s > 1.001) panFrom(e.touches[0], false);
    }, { capture: true, passive: false });
    document.addEventListener('touchmove', e => {
      if (!live()) return;
      const p = Z.pinch;
      if (p && e.touches.length >= 2) {
        const t1 = e.touches[0], t2 = e.touches[1];
        const mx = (t1.clientX + t2.clientX) / 2, my = (t1.clientY + t2.clientY) / 2;
        Z.s = p.s * Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY) / p.d;
        Z.s = Math.min(4, Math.max(1, Z.s));
        Z.tx = mx - p.ox - p.px * Z.s; Z.ty = my - p.oy - p.py * Z.s;
      } else if (Z.pan && e.touches.length === 1) {
        const t = e.touches[0], dx = t.clientX - Z.pan.x, dy = t.clientY - Z.pan.y;
        if (!Z.pan.moved && Math.hypot(dx, dy) < 10) return; // still a tap
        Z.pan.moved = true; Z.tx = Z.pan.tx + dx; Z.ty = Z.pan.ty + dy;
      } else return;
      zClamp(); zApply();
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
    }, { capture: true, passive: false });
    const end = e => {
      if (!live()) return;
      if (Z.pinch && e.touches.length < 2) {
        Z.pinch = null; Z.eat = Date.now();
        if (e.touches.length === 1 && Z.s > 1.001) panFrom(e.touches[0], true); // the finger left keeps panning
      }
      if (Z.pan && e.touches.length === 0) { if (Z.pan.moved) Z.eat = Date.now(); Z.pan = null; }
      if (Z.s < 1.02) zoomReset();
    };
    document.addEventListener('touchend', end, true);
    document.addEventListener('touchcancel', end, true);
    // A pinch or pan never reaches the page as a drag, a tap or a click.
    const stop = e => { if (live() && e.isTrusted && e.target !== Z.btn && (busy() || Date.now() - Z.eat < 300)) { e.stopPropagation(); if (e.type === 'click') e.preventDefault(); } };
    for (const ev of ['pointermove', 'pointerup', 'click']) document.addEventListener(ev, stop, true);
  }

  // Screen ↔ app coordinates (the app may be rotated for the landscape debug view).
  function appRect() { return $('#app').getBoundingClientRect(); }
  const rotated = () => $('#app').classList.contains('rot');
  const zk = a => Z.s > 1.001 ? a.width / (appEl().offsetWidth || a.width) : 1; // replay pinch zoom (v3.38)
  function localRect(r) {
    const a = appRect(), k = zk(a);
    return rotated() ? { left: r.top - a.top, top: a.right - r.right, width: r.height, height: r.width }
      : { left: (r.left - a.left) / k, top: (r.top - a.top) / k, width: r.width / k, height: r.height / k };
  }
  function localPoint(x, y) { const a = appRect(), k = zk(a); return rotated() ? { x: y - a.top, y: a.right - x } : { x: (x - a.left) / k, y: (y - a.top) / k }; }

  // Animate a card from one (screen) rect to another. Returns promise.
  function fly(card, from, to, { dur = 380, delay = 0, faceDown = false, size = 'md', flipAt = null, rotate = 0, hold = false } = {}) {
    return new Promise(res => {
      const el = cardEl(card, size + ' flyer', faceDown);
      $('#app').append(el);
      from = localRect(from); to = localRect(to);
      const w = el.offsetWidth, hh = el.offsetHeight;
      const fx = from.left + from.width / 2 - w / 2, fy = from.top + from.height / 2 - hh / 2;
      const tx = to.left + to.width / 2 - w / 2, ty = to.top + to.height / 2 - hh / 2;
      el.style.left = fx + 'px'; el.style.top = fy + 'px'; el.style.opacity = delay ? 0 : 1;
      const anim = el.animate([
        { transform: `translate(0,0) rotate(${rotate}deg) scale(1)`, opacity: 1 },
        { transform: `translate(${tx - fx}px,${ty - fy}px) rotate(0deg) scale(1)`, opacity: 1 },
      ], { duration: dur, delay, easing: 'cubic-bezier(.25,.8,.3,1)', fill: 'forwards' });
      anim.onfinish = () => { if (hold) res(el); else { el.remove(); res(); } }; // hold: the caller removes it
      setTimeout(() => { el.style.opacity = 1; }, delay);
    });
  }

  function confetti(n = 60) {
    const app = $('#app');
    const colors = ['#f2c14e', '#d33a3a', '#8df0b0', '#6fe3ff', '#fff'];
    for (let i = 0; i < n; i++) {
      const c = h('div', { class: 'confetti' });
      c.style.left = Math.random() * 100 + '%';
      c.style.background = colors[i % colors.length];
      app.append(c);
      const x = (Math.random() - .5) * 120, r = Math.random() * 720;
      c.animate([{ transform: 'translate(0,0) rotate(0)' }, { transform: `translate(${x}px,${app.clientHeight + 30}px) rotate(${r}deg)` }],
        { duration: 1800 + Math.random() * 1400, delay: Math.random() * 500, easing: 'cubic-bezier(.3,.2,.6,1)', fill: 'forwards' }).onfinish = () => c.remove();
    }
  }

  function rulesModal() {
    const li = t => h('li', {}, t);
    modal(h('div', { class: 'rules' }, h('h2', {}, 'House rules'),
      h('h4', {}, 'Setup'), h('ul', {}, li('2 decks + 4 jokers (2 red, 2 black): 108 cards.'), li('6 players get 17 cards each; the other 6 go face down in the middle. These are the Kitty.'), li('Play direction switches between clockwise and anti-clockwise each game.')),
      h('h4', {}, 'Bidding'), h('ul', {}, li('Bids go 3 to 7 and must be higher than the last. Bidding keeps going round (you can pass and bid again later) until everyone else passes after a bid. A 7 ends it.'), li('The minimum bid to play is 3. Everyone starts on a default bid of 2: if nobody bids 3, the player who opened the bidding takes it at 2, and that is an automatic win for them and their partner. No hand is played.'), li('Winning bidder + the player sitting opposite are the 2 landlords; the other 4 are farmers.'), li('The Kitty stays face down. The bidder chooses which Kitty cards to take (1–5); the partner gets the rest.'), li('The bidder leads first with any hand.')),
      h('h4', {}, 'Hands'), h('ul', {}, li('Singles, pairs, triples.'), li('Straights of 5 to 13 cards. Runs go A-2-3…K or 2…K-A, never past K-A-2. Compared by highest card, with 2 and A always high: the lowest 5-card straight is 3-4-5-6-7 and the highest is A-2-3-4-5.'), li('Full house (triple + pair): beats any straight. Two full houses compare by the triple only, so the next one must have a higher triple (333 + a pair is lowest, 222 + a pair is highest).'), li('Four of a kind + a single: beats any full house or straight. Two of these compare by the four. Four of a kind on its own is a bomb.'), li('Pair runs: 3 or more consecutive pairs.'), li('Consecutive triples (e.g. 555 666), on their own or with one pair per triple (555 666 + 99 QQ).'), li('Long hands with the same number of cards: consecutive pairs beat a straight (4 pairs beat an 8-card straight). Consecutive triples with pairs beat both, and consecutive triples on their own beat all three.')),
      h('h4', {}, 'Bombs'), h('ul', {}, li('4 to 8 of a kind beat any non-bomb hand.'), li('Bombs rank by number of cards first, then rank.'), li('Joker bombs beat all normal bombs: black+black < red+black < red+red.'), li('A joker bomb never beats an equal one (red+black can\'t beat red+black).'), li('There is no 3-joker hand.')),
      h('h4', {}, 'Scoring'), h('ul', {}, li('Announce when you are down to 3 cards or fewer.'), li('First player out wins the hand for their team.'), li('Landlords win: each landlord +2× bid, each farmer −bid.'), li('Landlords lose: each landlord −2× bid, each farmer +bid.'))));
  }

  return { $, h, cardEl, toast, modal, confirm, wait, fly, confetti, rulesModal, L, localRect, localPoint, zoomable, zoomReset };
})();

/* ===== Sfx: small synthesized sound effects (Web Audio, no files) ===== */
const Sfx = (() => {
  let ctx = null, master = null, noiseBuf = null, lastDeal = 0;
  const muted = () => Store.get('muted', false);

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (e) { return null; }
      master = ctx.createGain(); master.gain.value = 0.6; master.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  // Browsers only allow audio after a tap: unlock on the first one.
  window.addEventListener('pointerdown', ensure, { passive: true });

  function noise(t, dur, { freq = 3000, q = 1, gain = 0.4, type = 'bandpass', sweepTo = null } = {}) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
  }
  function tone(t, freq, dur, { type = 'sine', gain = 0.3, attack = 0.005, slideTo = null } = {}) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }
  const play = fn => { if (muted() || !ensure()) return; try { fn(ctx.currentTime); } catch (e) {} };

  return {
    // riffle: two quick bursts of card ticks, then a bridge "thrrp"
    shuffle: () => play(t => {
      for (let r = 0; r < 2; r++) {
        const base = t + r * 0.42;
        for (let i = 0; i < 22; i++) noise(base + i * 0.012 + Math.random() * 0.004, 0.025, { freq: 2500 + Math.random() * 2500, q: 2, gain: 0.25 });
        noise(base + 0.3, 0.09, { freq: 1200, q: 0.7, gain: 0.2, type: 'lowpass' });
      }
    }),
    // one card flick (throttled so 102 cards don't turn into a roar)
    deal: () => play(t => {
      const now = performance.now(); if (now - lastDeal < 28) return; lastDeal = now;
      noise(t, 0.05, { freq: 5000, q: 1.2, gain: 0.18, sweepTo: 1800 });
    }),
    // two-note bell
    ding: () => play(t => {
      tone(t, 1318.5, 0.9, { gain: 0.25 }); tone(t, 2637, 0.5, { gain: 0.07 });
      tone(t + 0.12, 1760, 1.1, { gain: 0.22 }); tone(t + 0.12, 3520, 0.6, { gain: 0.05 });
    }),
    // cards swept off the table + soft thump
    trick: () => play(t => {
      noise(t, 0.28, { freq: 900, q: 0.8, gain: 0.22, sweepTo: 4000 });
      tone(t + 0.2, 160, 0.18, { gain: 0.25, slideTo: 90 });
    }),
    // alert chime for "3 cards or less"; fewer cards = higher pitch
    announce: (n = 3) => play(t => {
      const f = 660 * Math.pow(1.12, 3 - n);
      tone(t, f, 0.16, { type: 'triangle', gain: 0.28 });
      tone(t + 0.14, f * 1.5, 0.28, { type: 'triangle', gain: 0.28 });
    }),
    // little fanfare
    win: () => play(t => {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(t + i * 0.12, f, 0.35, { type: 'triangle', gain: 0.22 }));
      [1046.5, 1318.5, 1568].forEach(f => tone(t + 0.5, f, 1.2, { type: 'sine', gain: 0.12 }));
      for (let i = 0; i < 10; i++) tone(t + 0.55 + i * 0.06, 2000 + Math.random() * 2000, 0.12, { gain: 0.03 });
    }),
    // pass: two soft knuckle taps on a felt table. Quiet, low and short, with a little random
    // pitch/level so repeated passes don't sound identical.
    pass: () => play(t => {
      const v = 0.94 + Math.random() * 0.12;
      [[0, 1], [0.1, 0.7]].forEach(([dt, lvl]) => {
        noise(t + dt, 0.07, { freq: 520 * v, q: 0.7, gain: 0.13 * lvl, type: 'lowpass' });
        tone(t + dt, 150 * v, 0.09, { gain: 0.1 * lvl, attack: 0.003, slideTo: 95 * v });
      });
    }),
    // quiet two-note "aw" so a loss isn't silent
    lose: () => play(t => { tone(t, 392, 0.3, { type: 'triangle', gain: 0.15 }); tone(t + 0.25, 311, 0.5, { type: 'triangle', gain: 0.15 }); }),
    muted, setMuted: v => Store.set('muted', !!v),
  };
})();

/* ===== Developer options (Options → Developer options) ===== */
const Dev = (() => {
  const on = () => !!Store.get('dev', false) && !blocked();
  // Never in a live online game (Vincent, v3.66): the saved setting stays, and works again in replays, practice deals and bot games.
  const blocked = () => typeof PlayMode !== 'undefined' && PlayMode.online();
  const get = k => !!Store.get(k, true); // each tool is on by default once developer options are on
  const use = k => on() && get(k);
  return { on, get, use, blocked };
})();

