/* ===== App shell: home screen and navigation ===== */
// Bump on every published change.
const APP_VERSION = '3.66';

/* ===== FullScreen: hide the browser's bars (Fullscreen API, with the older webkit names) ===== */
const FullScreen = (() => {
  const el = document.documentElement;
  const on = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const supported = () => !!(el.requestFullscreen || el.webkitRequestFullscreen) && (document.fullscreenEnabled !== false && document.webkitFullscreenEnabled !== false);
  async function set(v) {
    try {
      if (v && !on()) {
        if (!supported()) throw new Error('unsupported');
        await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen());
      } else if (!v && on()) {
        await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
      }
    } catch (e) {
      UI.toast(/iPhone|iPod/.test(navigator.userAgent)
        ? 'iPhone browsers can\'t hide their bars. Open the app in Safari, tap Share → Add to Home Screen, and launch it from there.'
        : 'Full screen isn\'t allowed here. Open the app in its own browser tab and try again.', 4500);
    }
  }
  // Square-frame icon: corners pointing out to go full screen, pointing in to leave it.
  const ICON_IN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>';
  const ICON_OUT = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5"/></svg>';
  function sync() { document.querySelectorAll('.fs-btn').forEach(b => { b.innerHTML = on() ? ICON_OUT : ICON_IN; b.setAttribute('aria-label', on() ? 'Leave full screen' : 'Full screen'); }); }
  function button(extra = '') {
    const b = UI.h('button', { class: 'icon-btn fs-btn ' + extra, onclick: () => set(!on()) });
    b.innerHTML = on() ? ICON_OUT : ICON_IN;
    b.setAttribute('aria-label', on() ? 'Leave full screen' : 'Full screen');
    return b;
  }
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(ev => document.addEventListener(ev, sync));
  return { on, set, button };
})();
const App = (() => {
  const { $, h, cardEl } = UI;
  function applyPrefs() {
    const app = document.getElementById('app');
    app.classList.toggle('fourcolor', !!Store.get('fourColor', false));
    const hl = Store.get('highlight', ''); // tint of the cards you can play on this trick ('' = off)
    ['green', 'purple', 'orange'].forEach(c => app.classList.toggle('can-' + c, hl === c));
    const realLand = innerWidth > innerHeight;
    const mode = Dev.on() ? Store.get('layout', 'auto') : 'auto'; // auto | portrait | landscape (forcing one is a developer option)
    const land = mode === 'landscape' ? true : mode === 'portrait' ? false : realLand;
    app.classList.toggle('landscape', land);
    app.classList.toggle('rot', mode === 'landscape' && !realLand); // turn the app sideways on a portrait phone
  }
  // Re-apply layout and let open screens (e.g. the hand) re-measure themselves.
  function applyLayout() {
    applyPrefs();
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }

  /* ---------- Shared settings rows (home screen + in-game Options) ---------- */
  function settingsRows(refresh, withName) {
    const seg = (opts, cur, set) => h('div', { class: 'seg' },
      opts.map(([v, l]) => h('button', { class: cur === v ? 'on' : '', onclick: () => { set(v); refresh(); } }, l)));
    const rows = [];
    if (withName) rows.push(h('span', { class: 'sub' }, 'Your name'),
      h('input', { class: 'txt', style: 'padding:6px 8px', value: Store.get('myName', 'You'), maxlength: 12, oninput: e => Store.set('myName', e.target.value) }));
    rows.push(
      h('span', { class: 'sub' }, 'Bot speed'),
      seg([['normal', 'Normal'], ['fast', 'Fast']], Store.get('speed', 'normal'), v => Store.set('speed', v)),
      h('span', { class: 'sub' }, '4-colour suits'),
      seg([[true, 'On'], [false, 'Off']], !!Store.get('fourColor', false), v => { Store.set('fourColor', v); applyPrefs(); }),
      h('span', { class: 'sub' }, 'Highlight playable cards'),
      seg([['', 'Off'], ['green', 'Green'], ['purple', 'Purple'], ['orange', 'Orange']], Store.get('highlight', ''), v => { Store.set('highlight', v); applyPrefs(); }),
      h('span', { class: 'sub' }, 'Bots'),
      h('button', { class: 'btn ghost', style: 'padding:8px 10px;font-size:13px', onclick: () => botsModal() }, '🤖 Names & play styles…'),
      h('span', { class: 'sub' }, 'Sound'),
      seg([[false, 'On'], [true, 'Off']], Sfx.muted(), v => {
        Sfx.setMuted(v); if (!v) Sfx.ding();
        const b = $('#muteBtn'); if (b) b.textContent = v ? '🔇' : '🔊';
      }),
      h('span', { class: 'sub' }, 'Developer options'),
      Dev.blocked() ? h('div', { class: 'sub dev-help' }, 'Off during online games. They still work in replays and in games vs bots.')
        : seg([[true, 'On'], [false, 'Off']], Dev.on(), v => { Store.set('dev', v); PlayMode.devRefresh(); applyLayout(); }));
    if (Dev.on()) {
      const devRow = (key, label, help) => rows.push(
        h('span', { class: 'sub dev-l' }, label),
        h('div', {}, seg([[true, 'On'], [false, 'Off']], Dev.get(key), v => { Store.set(key, v); PlayMode.devRefresh(); }), h('div', { class: 'sub dev-help' }, help)));
      rows.push(h('span', { class: 'sub dev-l' }, '· Layout'),
        h('div', {}, seg([['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], Store.get('layout', 'auto'), v => { Store.set('layout', v); applyLayout(); }),
          h('div', { class: 'sub dev-help' }, 'Force portrait or landscape for testing. Auto follows the screen; with Developer options off it is always Auto.')));
      devRow('devHands', '· See bots\' hands', 'Each bot\'s cards show face up under its seat.');
      devRow('devWhy', '· See bots\' strategy', 'Shows why each bot bid, took middle cards, played or passed. Tap 🧠 on the table to switch this on or off, and tap a note for the whole log.');
      devRow('devUndo', '· Undo button', 'Tap ↶ on the table to go back to the start of the trick (tap again for the trick before) and play on from there.');
      devRow('devControl', '· Play bots\' hands', 'Tap a bot\'s avatar to take over its seat (🎮). On its turn its cards show in your hand area.');
      rows.push(h('span', { class: 'sub dev-l' }, '· Play a saved deal'),
        h('div', { class: 'sub dev-help', style: 'align-self:center' }, 'In History or a replay, tap 🎮 to play that game\'s starting cards live against the current bots.'));
    }
    return rows;
  }

  /* ---------- Bots submenu: a name, play style and conservative–aggressive slider for each bot ---------- */
  function botsModal() {
    const bots = Bots.list();
    const body = h('div', { class: 'botlist' });
    const render = () => body.replaceChildren(...bots.map((b, i) => {
      const lvl = h('span', { class: 'botlvl' }, Bots.levelText(b.level));
      const seg = h('div', { class: 'seg' }, Bots.STYLES.map(([v, l]) => h('button', { class: b.style === v ? 'on' : '',
        onclick: () => { b.style = v; Bots.save(bots); render(); } }, l)));
      const slider = h('input', { type: 'range', min: 0, max: 10, step: 1, value: b.level, class: 'rp-slider', 'aria-label': `${b.name} aggression` });
      const lh = h('p', { class: 'sub botsub', style: 'text-align:center' }, Bots.levelHelp(b.level));
      slider.oninput = () => { b.level = +slider.value; lvl.textContent = Bots.levelText(b.level); lh.textContent = Bots.levelHelp(b.level); Bots.save(bots); };
      return h('div', { class: 'botcard' },
        h('div', { class: 'botrow' },
          h('div', { class: 'avatar sm', style: `background:${PlayMode.COLORS[i + 1]}` }, (b.name[0] || '?').toUpperCase()),
          h('input', { class: 'txt', value: b.name, maxlength: 12, 'aria-label': `Bot ${i + 1} name`,
            oninput: e => { b.name = e.target.value; Bots.save(bots); }, onblur: () => { bots.splice(0, bots.length, ...Bots.list()); render(); } })),
        seg,
        h('p', { class: 'sub botsub' }, Bots.styleHelp[b.style]),
        h('div', { class: 'botrow' }, h('span', { class: 'sub' }, 'Cautious'), slider, h('span', { class: 'sub' }, 'Aggressive')),
        h('div', { class: 'botrow', style: 'justify-content:center' }, lvl), lh);
    }));
    render();
    let m;
    m = UI.modal([h('h2', {}, '🤖 Bots'), body,
      h('p', { class: 'sub', style: 'margin:10px 0 0' }, `Changes apply from the next game. Each game, 5 of the ${bots.length} bots are drawn at random and take random seats. Scores carry on for everyone, whether they sat in or not.`),
      h('div', { class: 'actions' },
        h('button', { class: 'btn ghost', onclick: async () => {
          if (!await UI.confirm('Reset bots?', 'Puts every bot back to its original name, play style and level.', 'Reset')) return;
          Bots.reset(); bots.splice(0, bots.length, ...Bots.list()); render();
        } }, 'Reset'),
        h('button', { class: 'btn gold', onclick: () => m.close() }, 'Done'))]);
  }

  function optionsModal() {
    const box = h('div', { class: 'settings', style: 'margin-top:4px' });
    const render = () => box.replaceChildren(...settingsRows(render, false));
    render();
    let m;
    m = UI.modal([h('h2', {}, '⚙ Options'), box,
      h('p', { class: 'sub', style: 'margin:12px 0 0' }, 'Changes apply straight away. Your name can be changed on the home screen.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn gold', onclick: () => m.close() }, 'Done'))]);
  }
  window.addEventListener('resize', applyPrefs);
  // Choose bots: pick exactly 5 of the bots to sit in for this session (seats are still shuffled each game).
  function chooseBotsModal(scr) {
    const bots = Bots.list();
    let sel = (Store.get('chosenBots', null) || []).filter(i => i >= 0 && i < bots.length).slice(0, 5);
    const list = h('div', { class: 'pick-list' }), count = h('p', { class: 'sub', style: 'text-align:center;margin:8px 0 0' });
    const go = h('button', { class: 'btn gold', onclick: () => { Store.set('chosenBots', sel); m.close(); scr.classList.add('hidden'); PlayMode.start({ bots: sel }); } }, 'Play');
    const render = () => {
      list.replaceChildren(...bots.map((b, i) => h('button', { class: 'pick-bot' + (sel.includes(i) ? ' on' : ''), 'aria-pressed': String(sel.includes(i)),
        onclick: () => {
          if (sel.includes(i)) sel = sel.filter(x => x !== i);
          else if (sel.length < 5) sel.push(i);
          else { UI.toast('5 bots already chosen: untick one first'); return; }
          render();
        } },
        h('div', { class: 'avatar sm', style: `background:${PlayMode.COLORS[i + 1]}` }, (b.name[0] || '?').toUpperCase()),
        h('span', { class: 'pick-name' }, b.name),
        h('span', { class: 'sub' }, `${(Bots.STYLES.find(x => x[0] === b.style) || [, b.style])[1]} · ${Bots.levelText(b.level)}`),
        h('span', { class: 'pick-tick' }, sel.includes(i) ? '✓' : ''))));
      count.textContent = sel.length === 5 ? '5 bots chosen. They take random seats each game.' : `Choose 5 bots (${sel.length} of 5 chosen)`;
      go.disabled = sel.length !== 5;
    };
    render();
    const m = UI.modal([h('h2', {}, '🤖 Choose bots'), list, count,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancel'), go)]);
  }

  function home() {
    applyPrefs();
    PlayMode.stop();
    document.querySelectorAll('.modal-bg').forEach(e => e.remove());
    $('#play').classList.add('hidden'); $('#online').classList.add('hidden'); Replay.close();
    const scr = $('#home'); scr.classList.remove('hidden'); scr.innerHTML = '';
    const fan = h('div', { class: 'logo-cards' });
    const show = [{ p: 17, id: 'a' }, { p: 15, suit: '♥', id: 'b' }, { p: 14, suit: '♣', id: 'c' }, { p: 13, suit: '♦', id: 'd' }, { p: 16, id: 'e' }];
    show.forEach((c, i) => {
      const el = cardEl(c, 'lg'); fan.append(el);
      const rot = (i - 2) * 14;
      el.style.transform = `translateX(-50%) rotate(${rot}deg)`;
      el.animate([{ transform: 'translateX(-50%) rotate(0deg) translateY(30px)', opacity: 0 }, { transform: `translateX(-50%) rotate(${rot}deg)`, opacity: 1 }], { duration: 500, delay: i * 90, easing: 'cubic-bezier(.2,1.3,.4,1)', fill: 'backwards' });
    });
    const speed = Store.get('speed', 'normal');
    scr.append(FullScreen.button('home-fs'), fan,
      h('div', { class: 'logo' }, 'Landlord', h('small', {}, '6-player house rules')),
      h('div', { class: 'home-btns' },
        h('div', { class: 'play-group' },
          h('div', { class: 'play-label' }, '🃏', h('span', {}, 'Play vs bots')),
          h('div', { class: 'play-stack' },
            h('button', { class: 'btn gold', onclick: () => { scr.classList.add('hidden'); PlayMode.start(); } }, '🎲  Random bots'),
            h('button', { class: 'btn gold', onclick: () => chooseBotsModal(scr) }, '🤖  Choose bots'))),
        Net.configured() ? h('button', { class: 'btn gold', onclick: () => Online.open() }, '🌐  Online table') : null,
        h('div', { class: 'row', style: 'flex-wrap:nowrap' },
          h('button', { class: 'btn ghost grow', onclick: Replay.historyModal }, '📜  History'),
          h('button', { class: 'btn ghost grow', onclick: UI.rulesModal }, '📖  Rules'))),
      h('div', { class: 'settings' }, settingsRows(home, true)),
      h('div', { class: 'version' }, 'Version ' + APP_VERSION));
  }
  return { home, optionsModal, applyPrefs };
})();
window.addEventListener('load', App.home);
/* Installed app: register the offline service worker (only on a real https site, not inside a preview frame) */
window.addEventListener('load', () => {
  try {
    if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window)
      navigator.serviceWorker.register('sw.js?v=' + APP_VERSION, { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  } catch (e) {}
});
