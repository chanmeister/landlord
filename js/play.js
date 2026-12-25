/* ===== Play vs bots ===== */
const PlayMode = (() => {
  const { $, h, cardEl, toast, modal, confirm, confetti, L, localRect } = UI;
  // Online: while catching up from the game log (rejoining, new host) everything happens at once.
  const quick = () => !!(net && net.catching());
  // Online watcher (part C): sees the game from a player's seat with every hand face down; every move comes from the log.
  const watching = () => !!(net && net.watching);
  const myMove = () => !quick() && !watching();
  const wait = ms => UI.wait(quick() ? 0 : ms);
  const fly = (c, from, to, o = {}) => UI.fly(c, from, to, quick() ? { ...o, dur: 1, delay: 0 } : o);
  let table = null; // bots for this game: names and personalities are fixed when a game starts
  let seating = null; // which bot sits in which seat: 5 of the bots drawn at random, in random seats, for every new game
  let pick = null; // Choose bots: indices of the 5 bots chosen on the home screen (null = Random bots)
  function newSeating() {
    const n = Bots.list().length;
    const all = pick && pick.length === 5 && pick.every(i => i >= 0 && i < n) ? pick.slice() : Bots.list().map((b, i) => i);
    for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
    seating = all.slice(0, 5);
  }
  // Online table (online.js): net = its game log API, netOpts = this game's {g, names, bots, gameNo}; null when playing bots alone.
  let net = null, netOpts = null;
  let running = false; // a game (or its results) is on the table: set by start(), cleared by stop() (`net` outlives the game)
  // In an online game, watching one included; a replay opened from its results isn't.
  const online = () => running && !!net && !rp && $('#replay').classList.contains('hidden');
  let backNet = null; // practising a deal (🎮) from the online table: ‹ / Home go back to its lobby
  function startNet(o) { stop(); Replay.close(); backNet = null; net = o.net; netOpts = o; start(); }
  function startSession(opts = {}) { net = null; netOpts = null; backNet = null; deal = null; pick = Array.isArray(opts.bots) ? opts.bots.slice() : null; newSeating(); ctl.clear(); start(); }
  const COLORS = ['#3d7bd9', '#c0544f', '#7f5bd1', '#2f9e8f', '#d08a2f', '#c04f93', '#5f9e3a', '#4a8fb0', '#b0477a']; // seats 0–5; the rest only colour bots 6–8 in the Bots menu
  const hintsOn = () => false; // Hints setting removed in v3.40 (Vincent: not needed unless the game is monetized); code kept
  let g, epoch = 0, sel = new Set(), hintCycle = { list: [], i: 0 }, humanResolve = null, gameNo = 1;
  let rp = null, nameOverride = null; // full replay on the real table (see "Full replay" below)
  // Developer options: shown = whose cards are in the hand area (you, or a bot you're playing for);
  // ctl = bot seats you've taken over; undoStack = the game at the start of each trick; devLog = bots' reasons.
  let shown = 0, ctl = new Set(), undoStack = [], devLog = [], liveDealt = false, deal = null, lastScore = null;
  const names = () => nameOverride || [Store.get('myName', 'You') || 'You', ...(table || Bots.list()).map(b => b ? b.name : '')];
  // The bot in seat s. In a replay, the current bot with that seat's name (its settings may have changed since).
  // v3.31 (Vincent): a bot's name always says so: "Nick bot" (the bot names themselves no longer end in -bot).
  const isBotSeat = s => net ? !!(net.botSeat && net.botSeat(s)) : s > 0;
  const botTag = s => isBotSeat(s) ? h('small', { class: 'bt' }, ' bot') : null;
  const botOf = s => { if (s <= 0) return null; const all = Bots.list(); return rp ? all.find(b => b.name === names()[s]) || null : (table || all)[s - 1]; };
  const profileOf = s => { const b = botOf(s); return b ? Bots.profile(b) : null; };
  const delay = () => (rp ? 800 / rp.speed : Store.get('speed', 'normal') === 'fast' ? 330 : 800);
  const rw = ms => wait(rp ? ms / rp.speed : ms); // replay waits (speed is always 1)
  const alive = ep => ep === epoch;

  /* ---------- Bug reports to GitHub (relay: tools/relay/worker.js, a Cloudflare Worker that holds the GitHub key) ---------- */
  const RELAY_URL = 'https://landlord-bug-relay.vpchan.workers.dev/'; // the Worker's URL; it only takes reports from the live site
  const relayOk = () => !!RELAY_URL && location.hostname === 'chanmeister.github.io';
  // Returns 'sent', 'queued' (offline / relay down: kept in Store.bugQueue and sent later) or 'failed' (rejected).
  async function sendBug(r) {
    let res;
    try {
      res = await fetch(RELAY_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) });
    } catch (e) { res = null; }
    if (res && res.ok) return 'sent';
    if (!res || res.status >= 500 || res.status === 429) {
      const q = Store.get('bugQueue', []);
      if (!q.some(x => x.code === r.code && x.note === r.note)) { q.push(r); Store.set('bugQueue', q.slice(-20)); }
      return 'queued';
    }
    return 'failed';
  }
  let flushing = false;
  async function flushBugs() {
    if (!relayOk() || flushing || !navigator.onLine) return;
    const q = Store.get('bugQueue', []);
    if (!q.length) return;
    flushing = true;
    Store.set('bugQueue', []);
    let sent = 0;
    for (const r of q) if (await sendBug(r) === 'sent') sent++;
    flushing = false;
    if (sent) toast(sent === 1 ? 'Saved bug report sent to Vincent' : `${sent} saved bug reports sent to Vincent`);
  }
  // Online, only the host's phone knows every hand. Another player's (or a watcher's) mid-game report is kept in Store.bugWait
  // and sent when the game ends, with the real cards. If they leave, the game is called off or the app closes, it goes as it was:
  // a partial game up to the reported play, with the unseen cards left unknown (history.js) and a line in the note that says so.
  const PARTIAL = 'Partial game: sent during an online game, up to the reported play. The other hands are unknown.';
  async function sendHeld(q) {
    const res = [];
    for (const r of q) res.push(await sendBug(r));
    if (res.includes('sent')) toast('Bug report sent to Vincent');
  }
  const unseen = () => g.initialHands.concat(g.kitty).flat().some(c => c.id >= 108); // placeholder cards (online.js ph)
  // The online game on this phone is over and every hand is known: send its reports with the real cards.
  function heldGameOver() {
    if (unseen()) return; // the last play is in, but the host hasn't shown the hands yet: gameOver calls this again
    const q = Store.get('bugWait', []), ids = new Set(g.initialHands[0].map(c => c.id));
    const now = q.filter(w => w.game === gameNo && w.mine.every(id => ids.has(id)));
    if (!now.length) return;
    let code; try { code = History.toCode(liveRec()); } catch (e) { return; }
    Store.set('bugWait', q.filter(w => !now.includes(w)));
    sendHeld(now.map(w => ({ code, note: w.note, ver: w.ver, game: w.game, play: w.play })));
  }
  const atNetGame = () => !!net && !rp && !!g && (g.phase !== 'over' || unseen()) && !$('#play').classList.contains('hidden');
  function releaseHeld() {
    if (atNetGame()) return; // still playing (or just rejoined): wait for the end
    const q = Store.get('bugWait', []);
    if (!q.length) return;
    Store.set('bugWait', []);
    sendHeld(q.map(w => ({ code: w.code, note: [w.note, PARTIAL].filter(Boolean).join('\n'), ver: w.ver, game: w.game, play: w.play })));
  }
  window.addEventListener('load', () => setTimeout(() => { flushBugs(); releaseHeld(); }, 3000));
  window.addEventListener('online', flushBugs);

  /* ---------- Layout ---------- */
  // 🐞 Bug report: the game so far as a code (History.toCode works on an unfinished game), plus a note.
  function bugModal() {
    // In a replay: report the replayed game, with the step being watched; else the live game so far.
    if (rp) {
      const tk = History.trickAt(rp.steps, rp.i);
      return bugReport(rp.rec, `Replay step ${rp.i} of ${rp.steps.length - 1}` + (tk ? `, trick ${tk}` : ''), rp.i);
    }
    if (!g || !g.initialHands) { UI.toast('Start a game first'); return; }
    const rec = liveRec();
    bugReport(rec, '', rec.plays.length, unseen());
  }
  // The live game so far, in the shape History.save writes.
  function liveRec() {
    const split = !!g.kittyKeep || !!g.autoWin; // before the middle cards are shared out, the replay stops after the bids
    const strip = c => ({ id: c.id, p: c.p, suit: c.suit });
    return {
      gameNo, when: Date.now(), names: names().slice(), dir: g.dir, firstBidder: g.firstBidder,
      hands: g.initialHands.map(x => x.map(strip)), kitty: g.kitty.map(strip),
      bids: g.bids.map(b => ({ seat: b.seat, amount: b.amount })), bidder: split ? g.bidder : null, partner: split ? g.partner : null, highBid: g.highBid,
      k: g.kittyKeep ? g.kittyKeep.bidder.length : 3,
      plays: (g.played || []).map(e => ({ seat: e.seat, ids: e.combo ? e.combo.cards.map(c => c.id) : null })),
      winner: g.winner == null ? null : g.winner, scores: Object.assign({}, g.scores || {}), autoWin: !!g.autoWin, why: History.whyList(g),
    };
  }
  function bugReport(rec, where, playNo, partial = false) {
    const gameNo = rec.gameNo != null ? rec.gameNo : 0;
    let code; try { code = History.toCode(rec); } catch (e) { UI.toast('Could not make a code for this game'); return; }
    const note = h('textarea', { class: 'codebox', rows: 3, placeholder: 'What went wrong? (optional)' });
    const noteText = () => [where, note.value.trim()].filter(Boolean).join('\n');
    const send = async ev => {
      const b = ev.currentTarget; if (b.disabled) return;
      b.disabled = true;
      const nt = noteText();
      if (nt.length > 1000 - (partial ? PARTIAL.length + 1 : 0)) { toast('Note too long: ' + (partial ? 900 : 1000) + ' characters max'); b.disabled = false; return; }
      if (partial) {
        const w = { code, note: nt, ver: APP_VERSION, game: gameNo, play: playNo, mine: g.initialHands[0].map(c => c.id).filter(id => id < 108) };
        Store.set('bugWait', Store.get('bugWait', []).concat(w).slice(-20));
        toast('Saved: it goes to Vincent when this game ends', 3000);
        m.close();
        if (g.phase === 'over') heldGameOver(); // it ended while the note was being written
        else if (!atNetGame()) releaseHeld();
        return;
      }
      const res = await sendBug({ code, note: nt, ver: APP_VERSION, game: gameNo, play: playNo });
      if (res === 'failed') { toast('Could not send the report. Try again later.'); b.disabled = false; return; }
      toast(res === 'sent' ? 'Bug report sent to Vincent' : 'No connection: it will send next time you\'re online', 2600);
      m.close();
    };
    let m;
    m = UI.modal([h('h2', {}, '🐞 Report a bug'),
      h('p', { class: 'sub', style: 'margin:0 0 8px' }, 'This sends the game so far as a code, so the bots\' choices can be replayed. Add a note about what looked wrong.'),
      partial ? h('p', { class: 'sub', style: 'margin:0 0 8px' }, 'You can\'t see the other hands in an online game, so your report waits until this game ends and then sends the whole game.') : null,
      h('p', { class: 'sub', style: 'margin:0 0 8px;color:#e8b04a' }, '⚠ Reports and notes are public. Don\'t include any private information.'),
      relayOk() ? note : h('p', { class: 'sub' }, 'Reports can only be sent from chanmeister.github.io/landlord.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Close'),
        relayOk() ? h('button', { class: 'btn gold', onclick: send }, '🐙 Send to Vincent') : null)]);
  }

  function build() {
    const scr = $('#play');
    scr.innerHTML = '';
    const top = rp ? h('div', { class: 'topbar' },
      h('button', { class: 'icon-btn', onclick: rpExit, 'aria-label': 'Close replay' }, '‹'),
      h('div', { class: 'title', id: 'pTitle' }, 'Replay'),
      h('button', { class: 'btn ghost rp-mode', onclick: rpToSummary, title: 'Switch to the summary replay', 'aria-label': 'Summary replay' }, '📋', h('span', { class: 'lbl' }, ' Summary')),
      h('button', { class: 'icon-btn' + (Store.get('rpHands', true) ? ' on' : ''), id: 'rpEye', onclick: rpToggleHands, 'aria-label': 'Show bots\' hands', title: 'Show or hide the bots\' hands' }, '👁'),
      h('button', { class: 'icon-btn', onclick: () => { rpPause(); Replay.codeModal(rp.rec); }, 'aria-label': 'Game code' }, '🔗'),
      h('button', { class: 'icon-btn', id: 'rpDealBtn', style: Dev.on() ? '' : 'display:none', onclick: () => { rpPause(); Replay.dealModal(rp.rec, () => { rpEnd(); }); }, 'aria-label': 'Play this deal', title: 'Play this deal' }, '🎮'),
      h('button', { class: 'icon-btn', onclick: () => { rpPause(); bugModal(); }, 'aria-label': 'Report a bug', title: 'Report a bug' }, '🐞'),
      h('button', { class: 'icon-btn', id: 'muteBtn', onclick: toggleMute, 'aria-label': 'Sound' }, Sfx.muted() ? '🔇' : '🔊'),
      h('button', { class: 'icon-btn', onclick: () => { rpPause(); App.optionsModal(); }, 'aria-label': 'Options' }, '⚙')) : h('div', { class: 'topbar' },
      h('button', { class: 'icon-btn', onclick: leave, 'aria-label': 'Home' }, '‹'),
      h('div', { class: 'title', id: 'pTitle' }, 'Landlord'),
      h('button', { class: 'icon-btn', onclick: trackerModal, 'aria-label': 'Card tracker' }, '🃏'),
      h('button', { class: 'icon-btn', onclick: scoresModal, 'aria-label': 'Scores' }, '🏆'),
      h('button', { class: 'icon-btn', id: 'muteBtn', onclick: toggleMute, 'aria-label': 'Sound' }, Sfx.muted() ? '🔇' : '🔊'),
      h('button', { class: 'icon-btn', onclick: bugModal, 'aria-label': 'Report a bug', title: 'Report a bug' }, '🐞'),
      h('button', { class: 'icon-btn', onclick: () => App.optionsModal(), 'aria-label': 'Options' }, '⚙'),
      FullScreen.button());
    const table = h('div', { id: 'table' },
      h('div', { class: 'dirbadge', id: 'dirBadge' }),
      h('div', { class: 'turnArrow', id: 'turnArrow' }, h('div', { class: 'rot', id: 'turnArrowRot' })),
      h('div', { id: 'center' }, h('div', { id: 'centerGhost' }), h('div', { id: 'centerCards' }), h('div', { id: 'centerLabel' }), h('div', { id: 'bidLog' })),
      h('div', { id: 'devBar' },
        h('button', { class: 'icon-btn', id: 'devUndoBtn', onclick: undoTrick, 'aria-label': 'Undo trick', title: 'Undo: back to the start of this trick' }, '↶'),
        h('button', { class: 'icon-btn', id: 'devLogBtn', onclick: toggleWhy, 'aria-label': 'Bots\' strategy on or off', title: 'Bots\' strategy on/off (tap a note for the whole log)' }, '🧠')),
      h('div', { id: 'devWhy', onclick: devLogModal, role: 'button', title: 'Tap for the whole strategy log' }));
    const nm = names();
    for (let s = 1; s < 6; s++) {
      const seat = h('div', { class: 'seat pos' + s + (ctl.has(s) && !rp ? ' ctl' : ''), id: 'seat' + s },
        h('div', { class: 'avatar', style: `background:${COLORS[s]}`, onclick: () => net && net.canKick && net.canKick(s) ? net.kick(s) : toggleControl(s) }, nm[s][0], h('div', { class: 'role', id: 'role' + s })),
        h('div', { class: 'name' }, nm[s], botTag(s)),
        h('div', { class: 'count' }, h('i'), h('b', { id: 'cnt' + s }, '0')));
      const b = h('div', { class: 'bubble bpos' + s, id: 'bub' + s });
      table.append(seat, b);
    }
    const me = h('div', { id: 'me' },
      h('div', { id: 'meInfo' },
        h('div', { class: 'who', id: 'meWho' }, h('span', { class: 'role', id: 'role0' }), h('span', {}, nm[0]), h('span', { class: 'sub', id: 'cnt0' }, '')),
        h('div', { id: 'preview' }, '')),
      h('div', { id: 'controls' }),
      h('div', { id: 'hand', style: 'position:relative' }, h('div', { class: 'bubble mybubble', id: 'bub0' }), h('div', { id: 'myHint' })));
    scr.append(top, table, me);
    lastWhy = null; avKey.length = 0; avPend.forEach(clearTimeout); avPend.length = 0; // a new table starts with no note (and fresh seat faces)
    setupHandInput();
    renderSortBar();
    App.applyPrefs(); // a forced layout (developer option) goes off in online games and comes back in replays
    devRefresh();
  }

  /* ---------- Developer options ---------- */
  // Show or hide the developer tools to match Options (called whenever a developer option changes).
  // The 🧠/↶ buttons sit in your hand area, just above your first card (clear of the seats' cards).
  // The strategy note joins them in landscape, where the side seats come down to your cards.
  function devPlace() {
    const bar = $('#devBar'), why = $('#devWhy'), hand = $('#hand'), tb = $('#table'); if (!bar || !hand || !tb) return;
    const home = $('#app').classList.contains('landscape') ? hand : tb;
    if (bar.parentElement !== hand) hand.append(bar);
    if (why.parentElement !== home) home.append(why);
  }
  window.addEventListener('resize', () => devPlace());
  function devRefresh() {
    const bar = $('#devBar'); if (!bar) return;
    devPlace();
    const live = !rp && !!g, on = !!g || !!rp, why = on && Dev.use('devWhy'), brain = on && Dev.on(); // a replay builds its table before its game is set up // strategy also runs in replays; undo is for live games
    $('#devUndoBtn').style.display = live && Dev.use('devUndo') ? '' : 'none';
    const pad = $('#rpDealBtn'); if (pad) pad.style.display = Dev.on() ? '' : 'none'; // replay's 🎮 Play this deal
    const lb = $('#devLogBtn'); lb.style.display = brain ? '' : 'none'; lb.classList.toggle('on', why); // 🧠 stays so you can switch strategy back on
    bar.style.display = (live && Dev.use('devUndo')) || brain ? '' : 'none';
    const w = $('#devWhy'); if (w && !why) w.classList.remove('show');
    else if (w && why && lastWhy && !w.classList.contains('show')) showWhy(lastWhy.s, lastWhy.text); // back on (⚙ Options or Developer options off/on): bring the note back
    if (!Dev.use('devControl') && ctl.size) { ctl.clear(); for (let s = 1; s < 6; s++) { const e = $('#seat' + s); if (e) e.classList.remove('ctl'); } }
    if (g) miniHands();
  }
  // Tap a bot's avatar to play its hand yourself (and tap again to hand it back).
  function toggleControl(s) {
    if (rp || !Dev.use('devControl')) return;
    ctl.has(s) ? ctl.delete(s) : ctl.add(s);
    $('#seat' + s).classList.toggle('ctl', ctl.has(s));
    toast(ctl.has(s) ? `🎮 You'll play ${names()[s]}'s hand on its turns` : `${names()[s]} plays its own hand again`);
  }
  // Tap 🧠 to switch the bots' strategy notes on or off (same setting as Options › See bots' strategy).
  function toggleWhy() {
    const on = !Dev.get('devWhy');
    Store.set('devWhy', on); devRefresh();
    toast(on ? '🧠 Bots\' strategy on · tap a note for the whole log' : 'Bots\' strategy off');
  }
  // Bots' reasons: the latest one on the table (tap it for all of them in the log).
  const botStyle = s => { const b = botOf(s); return b ? ` · ${Bots.levelText(b.level).toLowerCase()} ${b.style}` : ' · (no bot by this name now: normal settings)'; };
  // Keep a bot's reason with the game (g.why, before the move is made), for replays, game codes and bug reports. t: b bid, k middle cards, p play.
  function keepWhy(t, text) {
    if (!text) return;
    const y = g.why = g.why || { b: [], k: '', p: [] };
    if (t === 'k') y.k = text; else y[t][t === 'b' ? g.bids.length : g.played.length] = text;
  }
  // Online the host's bots give their reason through net.why, and the log carries it to the other phones (not shown during the game).
  const bidReason = (s, amount) => AI.bidWhy(g.hands[s], g.highBid, profileOf(s), amount) + botStyle(s);
  const kittyReason = k => `${AI.kittyWhy(g.hands[g.bidder], profileOf(g.bidder), k)}; ${names()[g.partner]} gets ${6 - k}`;
  function devNote(s, text, bid = false) {
    devLog.push({ seat: s, text, n: g.played.length, bid });
    showWhy(s, text);
  }
  let lastWhy = null; // the note for where play is now, kept while strategy is off so 🧠 can bring it back
  function showWhy(s, text) {
    lastWhy = s == null ? null : { s, text };
    if (!Dev.use('devWhy')) return;
    const w = $('#devWhy'); if (!w) return;
    if (s == null) { w.classList.remove('show'); return; }
    w.innerHTML = ''; w.append(h('b', { style: `color:${COLORS[s]}` }, names()[s] + ': '), text);
    w.classList.add('show');
  }
  function devLogModal() {
    const nm = names();
    if (rp) rpPause();
    const rows = (rp ? rpAllNotes() : devLog).slice().reverse().map(e => h('div', { class: 'devlog-row' }, h('b', { style: `color:${COLORS[e.seat]}` }, nm[e.seat]), ' ', e.text));
    let m;
    m = modal([h('h2', {}, '🧠 Bots\' strategy'),
      h('div', { class: 'devlog' }, rows.length ? rows : h('p', { class: 'sub' }, 'Nothing yet this game.')),
      h('p', { class: 'sub', style: 'margin:8px 0 0;font-size:12px' }, (rp ? 'Up to this step, newest first. Each line is what the bot did and the reason it gave in the game. Older games didn\'t keep the reasons: there it is why the bot as it is set up now would do that (or what it would do instead). ' : 'Newest first. ') + 'Bids go by strength: 8+ is worth 3, 9.5+ is 4, 11+ is 5, 13+ is 6, 15+ is 7.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn gold', onclick: () => m.close() }, 'Close'))]);
  }
  const playText = c => (c ? Engine.describe(c) : 'pass');
  function playReason(r) {
    let t = r.why || '';
    if (r.look && !/Looking ahead/.test(r.why || '')) t += ` (look-ahead: ${r.look.deals} deals, wins ~${Math.round(r.look.rate * 100)}%)`;
    return t;
  }
  const botWhy = r => `${playText(r.play)} · ${playReason(r)}`;
  // Undo: the game as it was at the start of each trick, before the lead.
  const snapG = () => JSON.parse(JSON.stringify(g));
  function undoSnap() {
    if (!g || g.phase !== 'play' || g.target) return;
    const top = undoStack[undoStack.length - 1];
    if (top && top.played.length === g.played.length) return;
    undoStack.push(snapG());
  }
  async function undoTrick() {
    if (!g || rp || !undoStack.length || !(g.phase === 'play' || g.phase === 'over')) { toast('Nothing to undo yet'); return; }
    // Back to the start of this trick; if nothing has been played in it yet, to the start of the trick before.
    let i = undoStack.length - 1;
    if (g.phase === 'play' && undoStack[i].played.length === g.played.length && i > 0) i--;
    if (undoStack[i].played.length === g.played.length) { toast('Already at the first trick'); return; }
    if (g.phase === 'over') {
      if (!await confirm('Undo the last trick?', 'Takes this game\'s result off the scores and plays on from the start of the last trick.', 'Undo', false)) return;
      unscore();
      document.querySelectorAll('.modal-bg').forEach(e => e.remove());
    }
    epoch++;
    const ep = epoch;
    document.querySelectorAll('.flyer').forEach(e => e.remove());
    g = undoStack[i]; undoStack = undoStack.slice(0, i);
    g = JSON.parse(JSON.stringify(g));
    devLog = devLog.filter(e => e.n < g.played.length || e.bid); // keep bids and middle cards; drop undone plays
    shown = 0; sel = new Set(); pending = new Set();
    $('#table').querySelectorAll('.panel').forEach(e => e.remove());
    clearBubbles(); setCenter(null); $('#bidLog').innerHTML = '';
    lastWhy = null; const w = $('#devWhy'); if (w) w.classList.remove('show');
    renderHand(); updateSeats(); setTitle(); setControls([]);
    $('#centerLabel').textContent = `↶ Undone · ${names()[g.turn]} leads`;
    toast(`Back to the start of the trick: ${names()[g.turn]} leads`);
    await wait(500);
    if (!alive(ep)) return;
    playLoop(ep);
  }
  // A finished game that's undone: take its result back off the scores and the round log.
  function unscore() {
    if (!lastScore) return;
    const map = scoreMap();
    for (const [k, v] of Object.entries(lastScore.add)) map[k] = (map[k] || 0) - v;
    Store.set('botScores', map);
    const rounds = Store.get('botRounds', []); rounds.pop(); Store.set('botRounds', rounds);
    if (lastScore.meta) Store.set('botMeta', lastScore.meta);
    lastScore = null;
  }
  // Bots' hands face up under their seats: in a replay (👁) or with developer options.
  function miniHands() {
    const on = rp ? rp.dealt && Store.get('rpHands', true) : liveDealt && Dev.use('devHands');
    for (let s = 1; s < 6; s++) {
      const seat = $('#seat' + s); if (!seat) continue;
      let m = seat.querySelector('.mini');
      if (!on) { if (m) m.remove(); continue; }
      if (!m) { m = h('div', { class: 'mini' }); seat.append(m); }
      m.innerHTML = '';
      const cs = Engine.sortCards(g.hands[s]);
      const per = Math.max(6, Math.ceil(cs.length / 2)); // two rows at most
      for (let r = 0; r < cs.length; r += per) m.append(h('div', { class: 'mrow' }, cs.slice(r, r + per).map(c =>
        h('span', { class: 'mc' + (c.suit === '♥' || c.suit === '♦' || c.p === 17 ? ' red' : '') + (c.p >= 16 ? ' jk' : '') }, c.ph ? '?' : Engine.LABEL[c.p]))));
    }
  }

  function setTitle() {
    const dirTxt = g.dir === 1 ? '↻ clockwise' : '↺ anti-clockwise';
    const bidTxt = g.bidder !== null ? `Bid ${g.highBid} · ` : '';
    $('#pTitle').innerHTML = '';
    $('#pTitle').append(g.practice && !rp ? `Deal of game ${g.practice.from}` : `Game ${gameNo}`, h('span', {}, (rp ? 'Replay · ' : g.practice ? '🎮 practice · ' : watching() ? '👀 watching · ' : '') + bidTxt + dirTxt));
    $('#dirBadge').textContent = g.dir === 1 ? '↻' : '↺';
  }

  // Online: a bot's avatar is 🤖, a player's their initial. When a seat changes hands (a bot takes over, or someone
  // takes the seat), the avatar flips over to the new face so everyone at the table sees it.
  const avKey = [];
  // Online seats changing hands: the database writes a seat change in several places (kinds, names, subs), and the
  // listeners can see them one at a time, so a change only shows once it has held for 0.5 s (a half-done change
  // read "X joined the table" when a bot took over).
  const avPend = [];
  function netAvatar(s, seat, label) {
    const av = seat && seat.querySelector('.avatar'), tn = av && av.firstChild;
    if (!tn || tn.nodeType !== 3) return;
    const key = (net.isBot(s) ? 'b:' : 'h:') + label;
    if (avKey[s] == null) { avKey[s] = key; tn.nodeValue = net.isBot(s) ? '🤖' : (label || '?')[0]; return; }
    if (avKey[s] === key) { clearTimeout(avPend[s]); avPend[s] = 0; return; }
    if (avPend[s]) return;
    avPend[s] = setTimeout(() => {
      avPend[s] = 0;
      if (!net || !g) return;
      const lab = net.label(s), bot = net.isBot(s), k2 = (bot ? 'b:' : 'h:') + lab, prev = avKey[s];
      if (!lab || k2 === prev) return;
      avKey[s] = k2;
      const face = bot ? '🤖' : (lab || '?')[0];
      const was = prev && prev.startsWith('h:') ? prev.slice(2) : '';
      const who = was || lab.replace(/^🤖 for /, '');
      const wasBot = prev && prev.startsWith('b:');
      if (tn.nodeValue === face && bot === wasBot) return; // same face, only a label change
      const msg = bot ? (was ? `🤖 A bot plays for ${who} now` : '') : `👤 ${lab} joined the table`;
      seatChange(seat, av, tn, face, bot, msg, who);
    }, 500);
  }
  function seatChange(seat, av, tn, face, bot, msg, who) {
    seat.classList.remove('swap', 'swapbot'); void seat.offsetWidth;
    seat.classList.add('swap'); if (bot) seat.classList.add('swapbot');
    let cap = seat.querySelector('.swapnote');
    if (msg) {
      if (!cap) { cap = h('div', { class: 'swapnote' }); seat.querySelector('.name').after(cap); }
      cap.textContent = bot ? `🤖 bot playing for ${who}` : '👤 joined';
    }
    clearTimeout(seat._swapT);
    seat._swapT = setTimeout(() => { seat.classList.remove('swap', 'swapbot'); const c = seat.querySelector('.swapnote'); c && c.remove(); }, 5000);
    if (msg) toast(msg);
    if (!av.animate) { tn.nodeValue = face; return; }
    av.animate([{ transform: 'scale(1) rotateY(0)' }, { transform: 'scale(1.25) rotateY(90deg)' }], { duration: 250, easing: 'ease-in' }).onfinish = () => {
      tn.nodeValue = face;
      av.animate([{ transform: 'scale(1.25) rotateY(-90deg)' }, { transform: 'scale(1) rotateY(0)' }], { duration: 300, easing: 'ease-out' });
    };
  }
  function updateSeats() {
    document.body.classList.toggle('bidphase', !!g && (g.phase === 'bidding' || g.phase === 'kitty'));
    for (let s = 0; s < 6; s++) {
      const c = $('#cnt' + s);
      if (c) c.textContent = s === 0 ? (g.hands[0].length ? `· ${g.hands[0].length}` : '') : g.hands[s].length;
      if (c && s && g.phase === 'play') c.parentElement.classList.toggle('low', g.hands[s].length <= 3);
      const seat = s === 0 ? $('#meWho') : $('#seat' + s);
      if (net && s && net.label) { const ne = seat && seat.querySelector('.name'), t = net.label(s), k = t + (isBotSeat(s) ? '|b' : ''); if (ne && t && ne._k !== k) { ne._k = k; ne.replaceChildren(t, botTag(s) || ''); } netAvatar(s, seat, t); }
      else if (net && net.label && watching()) { const ne = seat && seat.children[1], t = net.label(0); if (ne && t && ne.textContent !== t) ne.textContent = t; } // a watcher's bottom seat (v3.28)
      seat && seat.classList.toggle('host', !!(net && net.isHost && net.isHost(s)));
      seat && seat.classList.toggle('turn', (g.phase === 'play' || g.phase === 'bidding') && g.turn === s);
      const r = $('#role' + s);
      if (r && g.bidder !== null) {
        const t = Game.team(g, s);
        r.textContent = t === 'L' ? (s === g.bidder ? '👑 L' : 'L') : '';
        r.className = t === 'L' ? 'role show L' : 'role';
        if (s) $('#seat' + s)?.classList.toggle('lord', t === 'L');
      } else if (r) { r.className = 'role'; if (s) $('#seat' + s)?.classList.remove('lord'); }
    }
    pointArrow();
    miniHands();
  }

  // Faint arrow on the table pointing at whoever is to act (bidding, Kitty and play).
  let arrowDeg = null;
  function pointArrow() {
    const a = $('#turnArrow'), rot = $('#turnArrowRot');
    if (!a || !rot) return;
    const live = g && (g.phase === 'bidding' || g.phase === 'kitty' || g.phase === 'play') && g.turn != null;
    a.classList.toggle('show', !!live);
    if (!live) return;
    if (!rot.firstChild) rot.innerHTML = '<svg viewBox="0 0 102 36"><path d="M4 18H80" stroke="#fff" stroke-width="6.5" stroke-linecap="round"/><path d="M72 5L99 18L72 31Z" fill="#fff"/></svg>';
    const land = $('#app').classList.contains('landscape');
    const tb = localRect($('#table').getBoundingClientRect());
    // Pivot around the ↻/↺ direction badge so the arrow turns around it.
    const bd = $('#dirBadge') && $('#dirBadge').textContent ? localRect($('#dirBadge').getBoundingClientRect()) : null;
    // In landscape the badge sits up among the seats, so turn around the middle of the table instead.
    let t = bd ? { left: bd.left, top: bd.top, width: bd.width, height: bd.height } : tb;
    // On a short landscape screen the badge sits up among the seats; only then use the open space instead.
    const crowded = !bd || [1, 2, 3, 4, 5].some(k => {
      const e = $('#seat' + k); if (!e) return false;
      const q = localRect(e.getBoundingClientRect()), bx = bd.left + bd.width / 2, by = bd.top + bd.height / 2;
      const nx = Math.max(q.left, Math.min(bx, q.left + q.width)), ny = Math.max(q.top, Math.min(by, q.top + q.height));
      return Math.hypot(nx - bx, ny - by) < 70;
    });
    if (land && crowded) {
      // the open space below the seats and above your buttons
      const hr = localRect($('#hand').getBoundingClientRect());
      const s3 = localRect($('#seat3').getBoundingClientRect()); // the seat straight across from you
      const ctl = $('#controls'), ctlR = ctl && ctl.children.length ? localRect(ctl.getBoundingClientRect()) : null;
      const bottom = hr.top + 20; // the top of your cards: the middle stays put whether or not your buttons show
      const top = Math.min(s3.top + s3.height, bottom - 40);
      t = { left: tb.left, width: tb.width, top, height: Math.max(0, bottom - top) };
    }
    a.style.left = (t.left + t.width / 2 - tb.left) + 'px'; a.style.top = (t.top + t.height / 2 - tb.top) + 'px';
    const target = g.turn === 0 ? $('#hand') : $('#seat' + g.turn + ' .count');
    if (!target) return;
    const r = localRect(target.getBoundingClientRect());
    const dx = r.left + r.width / 2 - (t.left + t.width / 2), dy = r.top + r.height / 2 - (t.top + t.height / 2);
    let deg = Math.atan2(dy, dx) * 180 / Math.PI;
    if (arrowDeg != null) {
      // Always turn in the direction of play (seats go 0→5 clockwise on screen, and clockwise = increasing angle).
      let d = (((deg - arrowDeg) % 360) + 360) % 360; // 0..360, clockwise
      // Stepping backwards in a replay turns the arrow the other way, as if play were rewinding.
      const pdir = rp && rp.back ? -g.dir : g.dir;
      if (pdir === 1) { if (d > 340) d -= 360; }    // tiny wobble back: don't spin a full circle
      else if (d >= 20) d -= 360;                    // anti-clockwise
      deg = arrowDeg + d;
    }
    arrowDeg = deg;

    const R = land && crowded ? 14 : 26; // tail starts just outside the direction badge
    // Length: as long as fits. Pointing at you it may pass behind the played cards, down towards your hand;
    // pointing at a bot, the tip stops short of the bot's seat (avatar, name and card count).
    const cx = t.left + t.width / 2, cy = t.top + t.height / 2;
    let room;
    if (g.turn === 0) {
      // may tuck behind the top of your cards, but stays clear of your buttons in landscape
      const ctl = $('#controls'), ctlR = land && ctl && ctl.children.length ? localRect(ctl.getBoundingClientRect()) : null;
      room = ctlR && crowded ? ctlR.top - cy - 4 : r.top - cy + 24;
    }
    else {
      const seat = localRect($('#seat' + g.turn).getBoundingClientRect());
      const nx = Math.max(seat.left, Math.min(cx, seat.left + seat.width)), ny = Math.max(seat.top, Math.min(cy, seat.top + seat.height));
      room = Math.hypot(nx - cx, ny - cy) - 14; // distance to the nearest edge of the seat
    }
    // Only the shaft changes length: thickness and head stay full size.
    const L = Math.round(Math.max(g.turn === 0 && !(land && crowded) ? 64 : 32, Math.min(102, room - R))), svg = rot.firstChild;
    if (svg.dataset.len !== String(L)) {
      svg.dataset.len = L;
      svg.setAttribute('viewBox', `0 0 ${L} 36`);
      svg.innerHTML = `<path d="M4 18H${L - 22}" stroke="#fff" stroke-width="6.5" stroke-linecap="round"/><path d="M${L - 30} 5L${L - 3} 18L${L - 30} 31Z" fill="#fff"/>`;
      svg.style.width = L + 'px'; svg.style.height = '36px'; svg.style.top = '-18px';
    }
    rot.style.transform = `rotate(${deg}deg) translateX(${R}px)`;
  }
  // Re-aim after the layout settles: turning the phone fires resize before the new layout (and your hand) is laid out.
  let arrowFix = [];
  window.addEventListener('resize', () => {
    if (!$('#turnArrow')) return;
    arrowFix.forEach(clearTimeout);
    const again = () => { arrowDeg = null; pointArrow(); };
    requestAnimationFrame(again);
    arrowFix = [120, 350, 700].map(ms => setTimeout(again, ms));
  });

  function seatRect(s) {
    if (s === 0) { const r = $('#hand').getBoundingClientRect(); return { left: r.left, top: r.top + 20, width: r.width, height: r.height - 20 }; }
    return $('#seat' + s + ' .avatar').getBoundingClientRect();
  }
  const centerRect = () => $('#centerCards').getBoundingClientRect();

  function bubble(s, content, cls = '') {
    const b = $('#bub' + s);
    if (!b) return;
    b.className = 'bubble ' + (s === 0 ? 'mybubble ' : 'bpos' + s + ' ') + cls;
    b.innerHTML = '';
    if (content == null) return;
    b.append(...[].concat(content));
    requestAnimationFrame(() => b.classList.add('show'));
    if (cls === 'pass' && !(rp && rp.quiet)) Sfx.pass();
  }
  function comboBubble(s, combo) {
    const cs = Engine.sortCards(combo.cards);
    const shown = cs.slice(0, 7).map(c => cardEl(c, 'sm'));
    if (cs.length > 7) shown.push(h('span', { style: 'margin-left:4px' }, '+' + (cs.length - 7)));
    bubble(s, shown);
  }
  const clearBubbles = () => { for (let s = 0; s < 6; s++) bubble(s, null); };

  function setCenter(combo, seat) {
    const cc = $('#centerCards'); cc.innerHTML = '';
    // A trick-end fade cut short (Forward/Pause/Undo during it) would leave the middle invisible.
    cc.getAnimations().forEach(a => a.cancel());
    if (!combo) { $('#centerLabel').textContent = ''; return; }
    for (const c of Engine.sortCards(combo.cards)) cc.append(cardEl(c, 'md'));
    $('#centerLabel').textContent = `${names()[seat]}: ${Engine.describe(combo)}`;
    cc.animate([{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
  }

  /* ---------- Hand: sorting, layout, tap-to-select, drag-to-reorder ---------- */
  const SUIT_ORDER = { '♠': 0, '♥': 1, '♣': 2, '♦': 3, J: 4 };
  let custom = []; // remembered manual order (card ids) for this game
  let pending = new Set(); // middle cards that are mine but not yet picked up (hidden from the hand)
  const sortMode = () => (Store.get('sortMode', 'rank') === 'custom' ? 'custom' : 'rank');

  function displayCards() {
    if (shown !== 0) return Engine.sortCards(g.hands[shown]); // a bot's hand you're playing for: by rank
    const cs = g.hands[0].filter(c => !pending.has(c.id));
    const mode = sortMode();
    if (mode === 'custom' && custom.length) {
      const byId = new Map(cs.map(c => [c.id, c]));
      const out = custom.filter(id => byId.has(id)).map(id => byId.get(id));
      const missing = Engine.sortCards(cs.filter(c => !custom.includes(c.id)));
      return out.concat(missing);
    }
    return Engine.sortCards(cs);
  }

  function setSort(mode) {
    if (mode === 'custom' && !custom.length) custom = displayCards().map(c => c.id);
    Store.set('sortMode', mode);
    renderSortBar();
    layoutHand(true);
  }

  function renderSortBar() {
    const bar = $('#sortBar'); if (!bar) return;
    bar.innerHTML = '';
    for (const [m, l] of [['rank', 'Rank'], ['custom', 'Custom']])
      bar.append(h('button', { class: sortMode() === m ? 'on' : '', onclick: () => setSort(m) }, l));
  }

  // Slot positions for n cards: one row up to 10, two rows beyond. Card size scales with width.
  function slots(n, W) {
    const land = $('#app').classList.contains('landscape');
    const cw = land ? Math.max(48, Math.min(84, Math.floor($('#app').clientHeight * 0.155))) : Math.max(56, Math.min(90, Math.floor(W / 4.8)));
    const ch = Math.round(cw * 1.42);
    const needTwo = k => k > 1 && (W - cw - 8) / (k - 1) < cw * 0.42;
    const two = needTwo(n);
    const rows = two ? [Math.ceil(n / 2), n - Math.ceil(n / 2)] : [n];
    const out = [];
    rows.forEach((len, ri) => {
      const step = len > 1 ? Math.min(cw * 0.62, (W - cw - 8) / (len - 1)) : 0;
      const x0 = (W - (step * (len - 1) + cw)) / 2;
      for (let i = 0; i < len; i++) out.push({ x: x0 + i * step, y: 20 + ri * Math.round(ch * 0.5) });
    });
    return { pos: out, cw, ch, height: 20 + (needTwo(23) ? Math.round(ch * 0.5) : 0) + ch + 6 };
  }

  // Mark every card that could be part of a play on the current trick, while it's your turn to follow (class .can;
  // the colour, or none, comes from ⚙ Options › Highlight playable cards via a class on #app).
  let turnAt = null; // {g, n: plays so far, seat} of the turn you're on: out of date by itself once anything is played or undone
  function markPlayable() {
    const on = turnAt && !rp && turnAt.g === g && turnAt.n === g.played.length && turnAt.seat === shown && g.target;
    const ranks = on ? Engine.playableRanks(g.hands[shown], g.target) : null;
    const ids = new Set(on ? g.hands[shown].filter(c => ranks.has(c.p)).map(c => c.id) : []);
    document.querySelectorAll('#hand > .card').forEach(e => e.classList.toggle('can', ids.has(+e.dataset.id)));
  }

  function renderHand(animateIn = false, highlightIds = []) {
    const hand = $('#hand');
    hand.querySelectorAll(':scope > .card').forEach(e => e.remove());
    const cs = displayCards();
    cs.forEach((c, idx) => {
      const el = c.ph ? cardEl(c, '', true) : cardEl(c); // a watcher sees this hand face down
      if (c.ph) el.dataset.id = c.id;
      if (sel.has(c.id)) el.classList.add('sel');
      if (highlightIds.includes(c.id)) { el.classList.add('hint'); setTimeout(() => el.classList.remove('hint'), 2400); }
      hand.append(el);
      if (animateIn) el.animate([{ transform: 'translateY(50px) rotate(-8deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 340, delay: idx * 35, easing: 'cubic-bezier(.2,.9,.3,1)', fill: 'backwards' });
    });
    layoutHand(false);
    markPlayable();
    updatePreview();
  }

  // Position existing card elements in display order (animated when re-sorting).
  function layoutHand(animate = true, skipId = null) {
    const hand = $('#hand'); if (!hand) return;
    const order = displayCards();
    const W = hand.clientWidth || 360;
    const L2 = slots(order.length, W);
    hand.style.setProperty('--cw', L2.cw + 'px'); hand.style.setProperty('--ch', L2.ch + 'px');
    hand.style.height = L2.height + 'px';
    if (L2.pos[0]) { hand.style.setProperty('--hx', L2.pos[0].x + 'px'); hand.style.setProperty('--hy', L2.pos[0].y + 'px'); } // where your first card is, for the 🧠
    hand.classList.toggle('anim', animate);
    order.forEach((c, i) => {
      const el = hand.querySelector(`:scope > .card[data-id="${c.id}"]`); if (!el || c.id === skipId) return;
      el.style.left = L2.pos[i].x + 'px'; el.style.top = L2.pos[i].y + 'px'; el.style.zIndex = i + 1;
    });
    hand._slots = L2;
  }

  function setupHandInput() {
    const hand = $('#hand');
    hand.style.touchAction = 'none';
    // no tap gesture on the hand (we use pointer events), so Chrome's Touch to Search can't fire on a card
    hand.addEventListener('touchstart', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    let drag = null;
    hand.addEventListener('pointerdown', e => {
      const el = e.target.closest && e.target.closest('#hand > .card'); if (!el) return;
      const r = UI.localRect(el.getBoundingClientRect()), pt = UI.localPoint(e.clientX, e.clientY);
      if (shown !== 0) { const id = +el.dataset.id; sel.has(id) ? sel.delete(id) : sel.add(id); el.classList.toggle('sel', sel.has(id)); updatePreview(); return; } // a bot's cards: tap only
      drag = { el, id: +el.dataset.id, sx: e.clientX, sy: e.clientY, ox: pt.x - r.left, oy: pt.y - r.top, moving: false };
      try { hand.setPointerCapture(e.pointerId); } catch (_) {} // a pointer that has already gone (e.g. a synthetic tap) has nothing to capture
    });
    hand.addEventListener('pointermove', e => {
      if (!drag) return;
      if (!drag.moving) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 9) return;
        drag.moving = true; drag.order0 = custom ? custom.slice() : null; drag.sort0 = Store.get('sortMode');
        // dragging always works on the custom order, starting from whatever is on screen
        // start from exactly what is on screen (covers a fresh deal and newly picked-up cards)
        custom = displayCards().map(c => c.id); Store.set('sortMode', 'custom');
        drag.el.classList.add('dragging');
        hand.classList.remove('anim');
      }
      const hr = UI.localRect(hand.getBoundingClientRect()), pt = UI.localPoint(e.clientX, e.clientY);
      const x = pt.x - hr.left - drag.ox, y = pt.y - hr.top - drag.oy;
      drag.el.style.left = x + 'px'; drag.el.style.top = y + 'px';
      // drag a single card up to the middle = play it (only on your turn; a deliberate drag: well above the hand, over the middle)
      const inZone = overMiddle(pt, hr);
      if (inZone !== drag.zone) { drag.zone = inZone; $('#center').classList.toggle('dropzone', inZone); drag.el.classList.toggle('toplay', inZone); }
      if (pt.y < hr.top - 20) return; // off the hand: keep the order as it is
      // nearest slot → move card there in the custom order
      const { pos } = hand._slots;
      let best = 0, bd = 1e9;
      pos.forEach((p, i) => { const d = Math.hypot(p.x - x, (p.y - y) * 1.6); if (d < bd) { bd = d; best = i; } });
      const cur = custom.indexOf(drag.id);
      if (best !== cur) {
        custom.splice(cur, 1); custom.splice(best, 0, drag.id);
        hand.classList.add('anim');
        layoutHand(true, drag.id);
      }
    });
    const end = () => {
      if (!drag) return;
      const d = drag; drag = null;
      if (d.moving) {
        d.el.classList.remove('dragging', 'toplay'); $('#center').classList.remove('dropzone');
        if (d.zone && dropPlay(d)) return;
        layoutHand(true); return;
      }
      sel.has(d.id) ? sel.delete(d.id) : sel.add(d.id);
      d.el.classList.toggle('sel', sel.has(d.id));
      hand.querySelectorAll('.card.hint').forEach(x => x.classList.remove('hint'));
      updatePreview();
    };
    hand.addEventListener('pointerup', end);
    hand.addEventListener('pointercancel', end);
    window.addEventListener('resize', () => layoutHand(false));
  }

  // the middle as a drop target: only on your turn to play, the pointer over the middle area and at least 60px above the hand
  function overMiddle(pt, hr) {
    const btn = $('#btnPlay'), c = $('#center');
    if (!btn || !c || !g || g.phase !== 'play' || g.turn !== 0) return false;
    if (pt.y > hr.top - 60) return false;
    const r = UI.localRect(c.getBoundingClientRect());
    return pt.x >= r.left && pt.x <= r.left + r.width && pt.y >= r.top - 50 && pt.y <= r.top + r.height + 50;
  }
  function dropPlay(d) {
    const btn = $('#btnPlay'), card = g.hands[0].find(c => c.id === d.id);
    if (!btn || !card) return false;
    if (d.order0) custom = d.order0; // dragging over the hand on the way up may have moved it: put the rest back
    if (d.sort0 != null) Store.set('sortMode', d.sort0);
    const combo = Engine.classify([card]);
    if (g.target && !Engine.beats(combo, g.target)) { toast(`${Engine.describe(combo)} can't beat ${Engine.describe(g.target)}`); return false; }
    sel = new Set([d.id]);
    btn.disabled = false; btn.onclick();
    return true;
  }

  const selectedCards = () => g.hands[shown].filter(c => sel.has(c.id));

  function updatePreview() {
    const p = $('#preview');
    if (!p) return;
    const cs = selectedCards();
    p.className = '';
    const playBtn = $('#btnPlay');
    if (!cs.length) { p.textContent = ''; if (playBtn) playBtn.disabled = true; return; }
    const combo = Engine.classify(cs);
    let ok = !!combo;
    if (!combo) { p.textContent = 'Not a valid hand'; p.className = 'bad'; }
    else if (g.phase === 'play' && g.target && !Engine.beats(combo, g.target)) { ok = false; p.textContent = `${Engine.describe(combo)} ✗`; p.className = 'bad'; }
    else { p.textContent = `${Engine.describe(combo)} ✓`; p.className = 'ok'; }
    if (playBtn) playBtn.disabled = !(ok && g.phase === 'play' && g.turn === shown);
  }

  function setControls(btns) {
    const c = $('#controls'); c.innerHTML = '';
    c.append(...btns);
    markPlayable();
    if ($('#app').classList.contains('landscape')) pointArrow(); // buttons change the room the arrow has
  }

  /* ---------- Game flow ---------- */
  async function start() {
    running = true; epoch++; UI.zoomable(false); // a live game never zooms (e.g. 🎮 Play this deal from a zoomed replay)
    const ep = epoch;
    const dl = deal;
    if (net) { const o = netOpts; table = o.bots; nameOverride = o.names; }
    else {
    if (!seating || !dl) newSeating(); // a fresh draw of bots every game (a saved deal reseats its own bots below)
    deal = null; // a saved deal is played once; Next game / a new session deals fresh cards
    { const all = Bots.list(); table = seating.map(i => all[i]); }
    }
    if (dl) { // the bots that played this deal sit where they sat, if they still have those names
      const all = Bots.list(), used = new Set();
      const by = dl.rec.names.slice(1).map(n => { const i = all.findIndex((b, j) => !used.has(j) && b.name === n); if (i >= 0) used.add(i); return i; });
      table = by.map(i => all[i >= 0 ? i : (() => { const j = all.findIndex((b, k) => !used.has(k)); used.add(j); return j; })()]);
    }
    build();
    $('#play').classList.remove('hidden');
    sizeHand(); // full-hand height from the start, so seats never shift when the cards arrive
    const meta = Store.get('botMeta', { dir: 1, firstBidder: 0, gameNo: 1 });
    gameNo = meta.gameNo;
    g = Game.create({ dir: meta.dir, firstBidder: meta.firstBidder });
    if (net) { g = netOpts.g; gameNo = netOpts.gameNo; }
    else if (dl) { // Developer options → play a saved deal: same cards, first bidder and direction
      const r = dl.rec;
      g = Game.create({ dir: r.dir, firstBidder: r.firstBidder });
      g.hands = r.hands.map(hd => Engine.sortCards(hd.map(c => ({ ...c }))));
      g.initialHands = g.hands.map(hd => hd.slice());
      g.kitty = r.kitty.map(c => ({ ...c })); g.dealOrder = null;
      g.practice = { from: r.gameNo, keepBids: dl.keepBids, rec: r };
      if (dl.keepBids) { g.scriptBids = r.bids.map(b => ({ ...b })); if (r.bidder != null) g.scriptK = r.k; }
    }
    sel = new Set(); custom = []; pending = new Set();
    shown = 0; undoStack = []; devLog = []; liveDealt = false; lastScore = null;
    setTitle(); updateSeats(); setCenter(null);
    for (let s = 0; s < 6; s++) { const c = $('#cnt' + s); if (c) c.textContent = s ? '0' : ''; }
    setControls([]);
    if (!(net && net.skipDeal && net.skipDeal())) { // online rejoin: the cards were dealt already
      await shuffleAnimation(ep);
      if (!alive(ep)) return;
      await dealAnimation(ep);
      if (!alive(ep)) return;
    }
    liveDealt = true;
    renderHand(true);
    updateSeats();
    devRefresh();
    await wait(400);
    await biddingLoop(ep);
  }

  async function shuffleAnimation(ep) {
    const cc = $('#centerCards');
    const stack = h('div', { style: 'position:relative;width:42px;height:60px' });
    const halves = [0, 1].map(k => { const e = cardEl({ p: 3 }, 'md', true); e.style.position = 'absolute'; stack.append(e); return e; });
    cc.append(stack);
    $('#centerLabel').textContent = 'Shuffling…';
    Sfx.shuffle();
    for (let r = 0; r < 2; r++) {
      const a = [{ transform: 'translateX(0)' }, { transform: 'translateX(-30px) rotate(-8deg)' }, { transform: 'translateX(0)' }];
      const b = [{ transform: 'translateX(0)' }, { transform: 'translateX(30px) rotate(8deg)' }, { transform: 'translateX(0)' }];
      halves[0].animate(a, { duration: 380, easing: 'ease-in-out' });
      await new Promise(res => (halves[1].animate(b, { duration: 380, easing: 'ease-in-out' }).onfinish = res));
      if (!alive(ep)) return;
    }
    await wait(120);
    cc.innerHTML = ''; $('#centerLabel').textContent = '';
  }

  function toggleMute() {
    Sfx.setMuted(!Sfx.muted());
    const b = $('#muteBtn'); if (b) b.textContent = Sfx.muted() ? '🔇' : '🔊';
    toast(Sfx.muted() ? 'Sound off' : 'Sound on');
  }

  function announce(s) {
    const n = g.hands[s].length;
    Sfx.announce(n);
    toast(`📢 ${s === 0 && !watching() ? 'You announce' : names()[s] + ' announces'}: ${n} card${n > 1 ? 's' : ''} left!`, 2000);
    const el = s === 0 ? $('#meWho') : $('#seat' + s + ' .count');
    el && el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 450, iterations: 2 });
  }

  // The hand area always has room for a full hand (its height depends only on screen width).
  function sizeHand() { const hand = $('#hand'); if (hand) hand.style.height = slots(23, hand.clientWidth || 360).height + 'px'; }
  async function dealAnimation(ep) {
    sizeHand();
    const from = centerRect();
    const counts = [0, 0, 0, 0, 0, 0];
    const ps = [];
    const per = Store.get('speed', 'normal') === 'fast' ? 6 : 13;
    for (let i = 0; i < 102; i++) {
      const s = (g.firstBidder + i) % 6;
      setTimeout(() => { if (alive(ep)) Sfx.deal(); }, i * per);
      ps.push(fly({ p: 3 }, from, seatRect(s), { faceDown: true, size: 'sm', dur: 300, delay: i * per, rotate: (i % 7) * 25 }).then(() => {
        counts[s]++;
        const c = $('#cnt' + s);
        if (c && s) c.textContent = counts[s];
      }));
    }
    await Promise.all(ps);
  }

  async function biddingLoop(ep) {
    // A saved deal, keeping its bids (Vincent, v3.53): don't act the bidding out again, go straight to the middle cards.
    // (A bug report from mid-bidding holds only some of the bids: the live bidding carries on from there.)
    const kept = !!(g.scriptBids && g.scriptBids.length);
    if (kept) {
      while (g.phase === 'bidding' && g.scriptBids.length) Game.placeBid(g, g.turn, g.scriptBids.shift().amount);
      setTitle();
    }
    const skipped = kept && g.phase !== 'bidding';
    while (g.phase === 'bidding') {
      if (!alive(ep)) return;
      updateSeats();
      const s = g.turn;
      let amount;
      if (s === 0 && myMove()) { amount = await humanBid(); if (net && alive(ep)) net.mine('bid', amount); }
      else if (net) { if (net.host && net.isBot(s)) await wait(delay()); if (!alive(ep)) return; amount = await net.other('bid', s, () => { const a = AI.bid(g.hands[s], g.highBid, Math.random, profileOf(s)); net.why = bidReason(s, a); return a; }); if (alive(ep)) keepWhy('b', net.why); }
      else { await wait(delay()); if (alive(ep)) { amount = AI.bid(g.hands[s], g.highBid, Math.random, profileOf(s)); keepWhy('b', bidReason(s, amount)); } }
      if (!alive(ep)) return;
      if (s !== 0 && (!net || net.host)) {
        devNote(s, `${amount ? 'bids ' + amount : 'passes'} · ${bidReason(s, amount)}`, true);
      }
      Game.placeBid(g, s, amount);
      bubble(s, amount ? `Bid ${amount}` : 'Pass', amount ? 'bid' : 'pass');
      setTitle();
    }
    updateSeats();
    if (g.autoWin) {
      Sfx.ding();
      toast(`Everyone passed: ${names()[g.bidder]} takes it at 2 — automatic win for ${names()[g.bidder]} & ${names()[g.partner]}`, 2800);
      await wait(1800);
      if (!alive(ep)) return;
      clearBubbles(); $('#bidLog').innerHTML = '';
      await gameOver(ep);
      return;
    }
    if (g.phase === 'thrown') {
      setControls([]);
      $('#centerLabel').textContent = 'No one bid 3 — hand thrown in';
      toast('No bids. Dealing the next game…', 2200);
      await wait(2400);
      if (!alive(ep)) return;
      advanceMeta(); start();
      return;
    }
    const nm = names();
    Sfx.ding();
    toast(`${nm[g.bidder]} wins the bid at ${g.highBid}. Landlords: ${nm[g.bidder]} & ${nm[g.partner]}`, 2600);
    if (!skipped) await wait(1200);
    clearBubbles(); $('#bidLog').innerHTML = '';
    await kittyPhase(ep);
  }

  function bidChips() {
    const nm = names();
    return g.bids.map(b => h('span', { class: 'bl ' + (b.amount ? 'b' : 'p') }, `${nm[b.seat]} ${b.amount ? b.amount : 'pass'}`));
  }
  function renderBidLog() { const el = $('#bidLog'); if (el) { el.innerHTML = ''; el.append(...bidChips().slice(-8)); } }

  // Bid buttons live in the control row above your cards, so the table (and everyone's bids) stays visible.
  function humanBid() {
    return new Promise(res => {
      const adv = AI.bidAdvice(g.hands[0]);
      const done = v => { setControls([]); $('#myHint').textContent = ''; res(v); };
      const btns = [h('button', { class: 'btn bidbtn', onclick: () => done(0) }, 'Pass')];
      for (let b = 3; b <= 7; b++) btns.push(h('button', { class: 'btn bidbtn ' + (hintsOn() && b === adv.maxBid && b > g.highBid ? 'gold' : ''), disabled: b <= g.highBid, onclick: () => done(b) }, String(b)));
      setControls(btns);
      const dflt = g.highBid ? '' : ` · all pass → ${g.firstBidder === 0 ? 'you win' : names()[g.firstBidder] + ' wins'} at 2`;
      bubble(0, null); // my old bid chip would sit on top of the hint
      $('#myHint').textContent = hintsOn() ? (adv.maxBid ? (adv.maxBid > g.highBid ? `Hint: up to ${adv.maxBid}` : `Hint: worth ${adv.maxBid}, pass`) : 'Hint: weak hand, pass') + dflt : dflt.replace(' · ', '');
    });
  }

  // k random positions out of the 6 middle cards (sorted), so a quick pick isn't always the leftmost cards.
  const randPick = k => { const a = [0, 1, 2, 3, 4, 5]; for (let i = 5; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, k).sort((x, y) => x - y); };
  async function kittyPhase(ep) {
    const nm = names();
    const row = h('div', { class: 'kittyrow' });
    const panel = h('div', { class: 'panel' }, h('h3', {}, 'The middle cards'), h('p', { id: 'kTxt' }, `${nm[g.bidder]} chooses how many to take; the rest go to ${nm[g.partner]}.`), row);
    $('#table').append(panel);
    let els = g.kitty.map(c => { const e = cardEl(c, 'md', true); row.append(e); return e; });
    els.forEach((e, i) => e.animate([{ transform: 'translateY(-30px) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, delay: i * 70, fill: 'backwards' }));
    await wait(700);
    if (!alive(ep)) return;
    let k;
    if (g.scriptK != null) { // a saved deal, keeping its bids: the same split of the middle cards
      await wait(delay() + 300);
      k = g.scriptK;
      els.forEach((e, i) => e.classList.toggle('sel', i < k));
      $('#kTxt').textContent = `${nm[g.bidder]} takes ${k}, ${nm[g.partner]} gets ${6 - k} (as in the saved game).`;
      await wait(1100);
      if (!alive(ep)) return;
    }
    else if (g.bidder === 0 && myMove()) {
      // I choose exactly which cards to take; put them first so the rest of the game (and replays) sees take = first k.
      const idx = await humanKitty(panel, els);
      if (!alive(ep)) return;
      k = idx.length;
      const order = idx.concat([0, 1, 2, 3, 4, 5].filter(i => !idx.includes(i)));
      g.kitty = order.map(i => g.kitty[i]);
      els = order.map(i => els[i]);
      if (net) { if (net.host) await net.sendKitty([[g.partner, g.kitty.slice(k)]]); net.mine('kitty', idx); }
    }
    else if (net) { // online: the host's bot or another player picks; everyone reads it from the log
      if (net.host && net.isBot(g.bidder)) await wait(delay() + 300);
      if (!alive(ep)) return;
      const order = q => q.concat([0, 1, 2, 3, 4, 5].filter(i => !q.includes(i)));
      const idx = await net.other('kitty', g.bidder, () => { const n = AI.kittyCount(g.hands[g.bidder], profileOf(g.bidder)); net.why = kittyReason(n); return randPick(n); },
        q => { const kk = order(q).map(i => g.kitty[i]); return net.sendKitty([[g.bidder, kk.slice(0, q.length)], [g.partner, kk.slice(q.length)]]); });
      if (!alive(ep)) return;
      keepWhy('k', net.why);
      k = idx.length;
      els.forEach((e, i) => e.classList.toggle('sel', idx.includes(i)));
      $('#kTxt').textContent = `${nm[g.bidder]} takes ${k}, ${nm[g.partner]} gets ${6 - k}.`;
      await wait(1100);
      if (!alive(ep)) return; // g may be the next table's by now (the host left just then): don't shuffle its middle cards (v3.68)
      g.kitty = order(idx).map(i => g.kitty[i]);
      els = order(idx).map(i => els[i]);
    }
    else {
      await wait(delay() + 300);
      k = AI.kittyCount(g.hands[g.bidder], profileOf(g.bidder));
      keepWhy('k', kittyReason(k));
      devNote(g.bidder, kittyReason(k), true);
      const idx = randPick(k); // a bot takes k cards from random spots
      els.forEach((e, i) => e.classList.toggle('sel', idx.includes(i)));
      $('#kTxt').textContent = `${nm[g.bidder]} takes ${k}, ${nm[g.partner]} gets ${6 - k}.`;
      await wait(1100);
      if (!alive(ep)) return;
      const order = idx.concat([0, 1, 2, 3, 4, 5].filter(i => !idx.includes(i))); // taken cards first: take = first k
      g.kitty = order.map(i => g.kitty[i]);
      els = order.map(i => els[i]);
    }
    if (!alive(ep)) return;
    if (net && !net.host && !watching() && (g.bidder === 0 || g.partner === 0)) { // my real middle cards (the host sends them privately)
      const mineK = await net.myKitty();
      if (!alive(ep)) return;
      const at = g.bidder === 0 ? 0 : k;
      mineK.forEach((c, i) => { g.kitty[at + i] = c; });
    }
    const toOf = i => (i < k ? g.bidder : g.partner);
    // Cards for the other players fly off face down.
    await Promise.all(els.map((e, i) => i).filter(i => toOf(i) !== 0 || watching()).map((i, j) => {
      const e = els[i], r = e.getBoundingClientRect();
      e.style.visibility = 'hidden';
      return fly(g.kitty[i], r, seatRect(toOf(i)), { size: 'md', faceDown: true, dur: 450, delay: j * 80 });
    }));
    if (!alive(ep)) return;
    const gotMine = watching() ? [] : g.bidder === 0 ? g.kitty.slice(0, k).map(c => c.id) : g.partner === 0 ? g.kitty.slice(k).map(c => c.id) : [];
    Game.applyKitty(g, k);
    sel = new Set();
    if (gotMine.length) {
      // Mine stay face down in the middle until I pick them up.
      pending = new Set(gotMine);
      renderHand();
      await humanPickup(panel, els.map((e, i) => ({ e, i })).filter(x => toOf(x.i) === 0), ep);
      pending = new Set();
      if (!alive(ep)) return;
    }
    panel.remove();
    renderHand(false, gotMine);
    if (gotMine.length) toast(`You picked up ${g.kitty.filter(c => gotMine.includes(c.id)).map(c => L[c.p]).join(' ')}`, 2600);
    updateSeats(); setTitle();
    await playLoop(ep);
  }

  // Tap a middle card to pick it up, or pick up all the rest at once.
  function humanPickup(panel, items, ep) {
    return new Promise(res => {
      panel.querySelectorAll('.bidrow, .advice').forEach(x => x.remove());
      const txt = $('#kTxt');
      let left = items.length, queue = Promise.resolve();
      // Online: if the game was already past this point when we got here (rejoining), take them all at once. Otherwise the
      // pickup runs at normal speed even when the bidder has already played (the log moves on); the plays catch up after.
      const catchUp = quick();
      const pw = ms => UI.wait(catchUp ? 0 : ms);
      const pfly = (c, from, to, o) => UI.fly(c, from, to, catchUp ? { ...o, dur: 1, delay: 0 } : o);
      const allBtn = h('button', { class: 'btn gold' }, '');
      const upd = () => {
        txt.textContent = left ? 'Your cards: tap one to pick it up, or pick up the rest at once.' : 'Got them!';
        allBtn.textContent = `Pick up all (${left})`;
        allBtn.disabled = !left;
      };
      const take = x => {
        if (x.done) return;
        x.done = true; left--; upd();
        x.e.classList.remove('sel'); x.e.style.cursor = ''; x.e.onclick = null;
        queue = queue.then(async () => {
          if (!alive(ep)) return;
          const c = g.kitty[x.i];
          // Turn it face up in the middle for a moment, then fly it down to my hand.
          const up = cardEl(c, 'md'); x.e.replaceWith(up); x.e = up;
          up.animate([{ transform: 'rotateY(90deg)' }, { transform: 'rotateY(0)' }], { duration: 120, easing: 'ease-out' });
          await pw(320);
          if (!alive(ep)) return;
          const r = x.e.getBoundingClientRect();
          x.e.style.visibility = 'hidden';
          pending.delete(c.id);
          if (custom.length) custom.push(c.id);
          renderHand(false, [c.id]);
          const el = $(`#hand > .card[data-id="${c.id}"]`);
          if (!el) return;
          const to = el.getBoundingClientRect();
          el.style.visibility = 'hidden';
          Sfx.deal();
          await pfly(c, r, to, { size: 'md', dur: 380 });
          el.style.visibility = '';
        });
        if (!left) queue.then(() => setTimeout(res, 400));
      };
      items.forEach(x => {
        x.e.style.cursor = 'pointer';
        x.e.onclick = () => take(x);
        x.e.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-6px)' }, { transform: 'translateY(0)' }], { duration: 500, iterations: 2 });
      });
      allBtn.onclick = () => items.forEach(take);
      panel.append(h('div', { class: 'bidrow' }, allBtn));
      upd();
      if (catchUp) items.forEach(take); // online, rejoining: the game has moved on
    });
  }

  function humanKitty(panel, els) {
    return new Promise(res => {
      const nm = names();
      const sug = AI.kittyCount(g.hands[0]);
      $('#kTxt').textContent = `The 6 cards are face down. Tap the ones you want (1–5), or use a quick pick. Your partner ${nm[g.partner]} gets the rest.`;
      const picked = new Set();
      const takeBtn = h('button', { class: 'btn gold', disabled: true }, '');
      const refresh = () => {
        els.forEach((e, i) => e.classList.toggle('sel', picked.has(i)));
        const n = picked.size;
        takeBtn.disabled = n < 1 || n > 5;
        takeBtn.textContent = n < 1 ? 'Pick 1–5 cards' : n > 5 ? 'Max 5 cards' : `Take ${n} · partner gets ${6 - n}`;
      };
      els.forEach((e, i) => {
        e.style.cursor = 'pointer';
        e.onclick = () => { picked.has(i) ? picked.delete(i) : picked.add(i); Sfx.deal(); refresh(); };
      });
      const quick = [h('span', { class: 'sub', style: 'align-self:center' }, 'Quick:')];
      for (let k = 1; k <= 5; k++) {
        const b = h('button', { class: 'btn sm' + (hintsOn() && k === sug ? ' gold' : '') }, String(k));
        b.onclick = () => { picked.clear(); randPick(k).forEach(i => picked.add(i)); refresh(); }; // random spots each tap
        quick.push(b);
      }
      takeBtn.onclick = () => {
        els.forEach(e => { e.onclick = null; e.style.cursor = ''; });
        setTimeout(() => res([...picked].sort((a, b) => a - b)), 250);
      };
      refresh();
      panel.append(h('div', { class: 'bidrow' }, ...quick), h('div', { class: 'bidrow', style: 'margin-top:8px' }, takeBtn), !hintsOn() ? '' : h('div', { class: 'advice' }, sug <= 2 ? `Hint: your hand is strong, so take ${sug} and let your partner have the rest.` : sug === 3 ? 'Hint: an even 3–3 split suits this hand.' : `Hint: your hand needs help, so take ${sug}.`));
    });
  }

  async function playLoop(ep) {
    while (g.phase === 'play') {
      if (!alive(ep)) return;
      updateSeats();
      undoSnap();
      const s = g.turn;
      let res;
      // Nobody can beat the trick (sureBomb): pass by itself, one seat at a time at the usual pace. Online, each phone does
      // this for its own seat and the host for its bots; other seats' passes arrive as usual.
      if (s !== g.lastSeat && sureBomb() && (!net || (s === 0 && myMove()))) {
        await wait(delay());
        if (!alive(ep)) return;
        res = Game.play(g, s, null);
        if (net) net.mine('play', null);
        bubble(s, 'Pass', 'pass');
      }
      else if (s === 0 && myMove()) { res = await humanTurn(ep, 0); if (net && alive(ep)) { const last = g.played[g.played.length - 1]; net.mine('play', last && last.combo ? last.combo.cards.map(c => c.id) : null); } }
      else if (net) { // online: someone else's move, from the host (bots, checked moves) or the log
        if (net.host && net.isBot(s)) await wait(delay());
        if (!alive(ep)) return;
        const v = await net.other('play', s, () => { const r = AI.choosePlay(ctxFor(s)); net.why = playReason(r); return r.play ? r.play.cards.map(c => c.id) : null; });
        if (!alive(ep)) return;
        keepWhy('p', net.why);
        let cards = null;
        if (v && v.length) {
          const hm = new Map(g.hands[s].map(c => [c.id, c]));
          if (net.host || v.every(id => hm.has(id))) cards = v.map(id => hm.get(id)).filter(Boolean); // cards I can see (host, or my own when catching up)
          else { cards = v.map(net.card); const hd = g.hands[s].slice(); hd.splice(0, cards.length); g.hands[s] = Engine.sortCards([...hd, ...cards]); } // swap unseen cards for the real ones
        }
        res = Game.play(g, s, cards);
        if (!res.ok) res = Game.play(g, s, null); // safety
        if (res.ok && res.combo) await animatePlay(s, res.combo);
        else bubble(s, 'Pass', 'pass');
      }
      else if (ctl.has(s) && Dev.use('devControl')) res = await humanTurn(ep, s); // you're playing this bot's hand
      else {
        await wait(delay());
        if (!alive(ep)) return;
        const r = AI.choosePlay(ctxFor(s));
        keepWhy('p', playReason(r));
        devNote(s, botWhy(r));
        const cards = r.play ? r.play.cards : null;
        res = Game.play(g, s, cards);
        if (!res.ok) res = Game.play(g, s, null); // safety
        if (res.ok && res.combo) await animatePlay(s, res.combo);
        else bubble(s, 'Pass', 'pass');
      }
      if (!alive(ep)) return;
      updateSeats();
      if (res.event === 'play' && g.hands[s].length <= 3) announce(s);
      if (res.event === 'trickWon') {
        await wait(Math.max(350, delay() * 0.7));
        Sfx.trick();
        const winner = res.seat;
        const cc = $('#centerCards');
        cc.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.8)' }], { duration: 300, fill: 'forwards' });
        await wait(300);
        g.lastAction = {};
        clearBubbles(); setCenter(null);
        cc.getAnimations().forEach(a => a.cancel());
        $('#centerLabel').textContent = `${names()[winner]} takes the trick and leads`;
      }
      if (res.event === 'over') { await wait(700); return gameOver(ep); }
    }
  }

  // The trick holds a joker bomb nothing can beat: red+black or red+red (only two red jokers exist), or black+black
  // once a red joker has been played (no red pair left, and no black joker left for red+black).
  function sureBomb() {
    const t = g.target;
    if (!t || t.type !== 'jokerbomb') return false;
    if (t.key[0] >= 1) return true;
    return g.played.some(e => e.combo && e.combo !== t && e.combo.cards.some(c => c.p === Engine.RJ));
  }

  function ctxFor(s) {
    const counts = {}; for (let k = 0; k < 6; k++) counts[k] = g.hands[k].length;
    const maxBid = {}; for (let k = 0; k < 6; k++) maxBid[k] = 0;
    for (const b of g.bids) if (b.amount) maxBid[b.seat] = Math.max(maxBid[b.seat], b.amount);
    const seen = [], history = [];
    for (const e of g.played) { const ps = e.combo ? e.combo.cards.map(c => c.p) : null; if (ps) seen.push(...ps); history.push({ seat: e.seat, ps }); }
    return { hand: g.hands[s], target: g.target, lastSeat: g.lastSeat, me: s, bidder: g.bidder, teamOf: x => Game.team(g, x), counts, order: Game.orderAfter(g, s), maxBid, seen, history, profile: profileOf(s), names: names() };
  }

  async function animatePlay(s, combo) {
    const from = s === 0 ? $('#hand').getBoundingClientRect() : seatRect(s); // (a watcher's seat 0 cards aren't in the hand: they fly from it)
    // Lay the hand out invisibly where it will sit, so each card flies to its own spot (a pair arrives as two cards).
    const cs = Engine.sortCards(combo.cards);
    const ghost = $('#centerGhost');
    ghost.replaceChildren(...cs.map(c => cardEl(c, 'md')));
    const tos = [...ghost.children].map(e => e.getBoundingClientRect());
    ghost.innerHTML = '';
    const fromHand = s === shown; // your own cards, or a bot's you're playing for
    const flights = cs.map((c, i) => {
      const el = fromHand ? $(`#hand > .card[data-id="${c.id}"]`) : null;
      const fr = el ? el.getBoundingClientRect() : from;
      if (el) el.style.visibility = 'hidden';
      // hold: a card that lands first stays until the last one does (else the trick it covers blinks through).
      return fly(c, fr, tos[i] || centerRect(), { size: 'md', dur: 360, delay: i * 30, hold: true });
    });
    const landed = await Promise.all(flights);
    setCenter(combo, s);
    landed.forEach(e => e.remove());
    if (s !== 0) comboBubble(s, combo);
    if (fromHand) renderHand();
    if (combo.type === 'bomb' || combo.type === 'jokerbomb') {
      $('#table').animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 260, iterations: 2 });
      const sure = g.phase === 'play' && sureBomb();
      toast(`💥 ${s === 0 && !watching() ? 'You play' : names()[s] + ' plays'} a ${Engine.describe(combo).toLowerCase()}!${sure ? ' Nobody can beat it, so everyone passes.' : ''}`, sure ? 3500 : undefined);
    }
  }

  function humanTurn(ep, seat = 0) {
    if (seat !== 0) { // playing a bot's hand: its cards take over the hand area for this turn
      shown = seat; sel = new Set(); renderHand(true);
      $('#myHint').textContent = `🎮 Playing ${names()[seat]}'s hand`;
      updateSeats();
    }
    const back = r => { if (seat !== 0) { shown = 0; sel = new Set(); $('#myHint').textContent = ''; if (alive(ep)) renderHand(); } return r; };
    return new Promise(res0 => {
      const res = r => res0(back(r));
      const leading = !g.target;
      turnAt = { g, n: g.played.length, seat };
      const playBtn = h('button', { class: 'btn gold', id: 'btnPlay', disabled: true }, 'Play');
      const cantPlay = !leading && !Engine.allPlays(g.hands[seat], g.target).length;
      const passBtn = h('button', { class: 'btn' + (cantPlay ? ' gold' : ''), disabled: leading, 'aria-label': cantPlay ? 'Pass (no play possible)' : 'Pass' }, 'Pass');
      const hintBtn = h('button', { class: 'btn' }, 'Hint');
      hintCycle = { list: [], i: 0 };
      playBtn.onclick = async () => {
        const cs = selectedCards(), at = g.played.length;
        const r = Game.play(g, seat, cs);
        if (!r.ok) { toast(r.err); return; }
        if (seat !== 0) (g.why = g.why || { b: [], k: '', p: [] }).p[at] = 'played by you 🎮';
        setControls([]); sel = new Set();
        if (seat !== 0) devNote(seat, `${playText(r.combo)} · played by you 🎮`);
        await animatePlay(seat, r.combo);
        res(r);
      };
      passBtn.onclick = () => {
        const at = g.played.length, r = Game.play(g, seat, null);
        if (!r.ok) { toast(r.err); return; }
        if (seat !== 0) (g.why = g.why || { b: [], k: '', p: [] }).p[at] = 'played by you 🎮';
        setControls([]); sel = new Set(); renderHand(); bubble(seat, 'Pass', 'pass');
        if (seat !== 0) devNote(seat, 'pass · played by you 🎮');
        res(r);
      };
      hintBtn.onclick = () => {
        if (!hintCycle.list.length) {
          const r = AI.choosePlay(ctxFor(seat));
          const others = Engine.allPlays(g.hands[seat], g.target).filter(c => !r.play || c.cards.map(x => x.id).join() !== r.play.cards.map(x => x.id).join())
            .sort((a, b) => (Engine.isBomb(a) - Engine.isBomb(b)) || (a.key[0] - b.key[0]));
          hintCycle.list = [{ play: r.play, why: r.why }, ...others.slice(0, 12).map(c => ({ play: c, why: 'Another option.' }))];
          hintCycle.i = 0;
        } else hintCycle.i = (hintCycle.i + 1) % hintCycle.list.length;
        const hnt = hintCycle.list[hintCycle.i];
        sel = new Set(hnt.play ? hnt.play.cards.map(c => c.id) : []);
        renderHand();
        toast((hnt.play ? `Suggest: ${Engine.describe(hnt.play)}. ` : 'Suggest: pass. ') + hnt.why + (hintCycle.list.length > 1 ? ' (tap Hint again for more)' : ''), 3200);
      };
      if (!hintsOn() && seat === 0) { hintBtn.style.visibility = 'hidden'; hintBtn.onclick = null; } // keep Pass and Play in their usual spots
      if (seat !== 0) hintBtn.textContent = 'Bot\'s pick'; // what this bot would play
      setControls([passBtn, hintBtn, playBtn]);
      if (leading) $('#centerLabel').textContent = seat === 0 ? 'Your lead: play any hand' : `${names()[seat]}'s lead (🎮 you): play any hand`;
      updatePreview();
    });
  }

  // Running totals are kept per player (by name; you are '@me'), so they follow a bot to whichever seat it draws.
  const scoreKey = (nm, s) => (s === 0 ? '@me' : 'bot:' + nm[s]);
  function scoreMap() {
    let t = Store.get('botScores', {});
    if (Array.isArray(t)) { // older versions kept totals by seat
      const old = ['@me', 'bot:Mei', 'bot:Raj', 'bot:Tom', 'bot:Ana', 'bot:Kai'], m = {};
      t.forEach((v, i) => { m[old[i]] = v; }); t = m; Store.set('botScores', t);
    }
    return t;
  }
  function seatTotals(nm) { const t = scoreMap(); return nm.map((n, s) => t[scoreKey(nm, s)] || 0); }
  async function gameOver(ep) {
    if (!alive(ep)) return; // the next game is already being loaded: don't read the end of this one from its log
    const nm = names();
    lastScore = null;
    if (net) { await net.end(g); if (!alive(ep)) return; heldGameOver(); }
    if (!g.practice && !net) { // a saved deal played again (developer options) doesn't count towards the scores
      const map = scoreMap(), add = {};
      for (let s = 0; s < 6; s++) { map[scoreKey(nm, s)] = (map[scoreKey(nm, s)] || 0) + g.scores[s]; add[scoreKey(nm, s)] = g.scores[s]; }
      Store.set('botScores', map);
      // round-by-round log for the scores grid (last 60 rounds)
      const rounds = Store.get('botRounds', []), sc = {};
      for (let s = 0; s < 6; s++) sc[scoreKey(nm, s)] = g.scores[s];
      rounds.push({ sc, big: g.bidder != null ? scoreKey(nm, g.bidder) : null, small: g.partner != null ? scoreKey(nm, g.partner) : null, bid: g.highBid || 2, me: nm[0] });
      Store.set('botRounds', rounds.slice(-60));
      lastScore = { add, meta: Store.get('botMeta', { dir: 1, firstBidder: 0, gameNo: 1 }) };
    }
    const totals = seatTotals(nm);
    const rec = History.save(g, nm, gameNo);
    if (!g.practice && !net) advanceMeta();
    const lWin = Game.team(g, g.winner) === 'L';
    const iWon = g.scores[0] > 0;
    if (watching()) Sfx.win(); else if (iWon) { confetti(); Sfx.win(); } else Sfx.lose();
    const rows = [0, 1, 2, 3, 4, 5].map(s => h('div', { class: 'resrow' },
      h('div', { class: 'reshead' },
        h('b', {}, nm[s], botTag(s)), h('span', { class: 'sub' }, Game.team(g, s) === 'L' ? (s === g.bidder ? ' 👑 L' : ' L') : ''),
        h('span', { class: 'grow' }),
        h('span', { class: 'n ' + (g.scores[s] > 0 ? 'pos' : 'neg') }, (g.scores[s] > 0 ? '+' : '') + g.scores[s]),
        net ? null : h('span', { class: 'sub tot' }, 'total ' + totals[s])),
      h('div', { class: 'reshand' }, g.hands[s].length ? Engine.sortCards(g.hands[s]).map(c => cardEl(c, 'sm')) : h('span', { class: 'out' }, 'Out! 🎉'))));
    function showResults() {
    const m = modal([
      h('div', { class: 'result-title' }, lWin ? '👑 Landlords win!' : '🌾 Farmers win!'),
      h('div', { class: 'result-sub' }, `${g.autoWin ? `Everyone passed · ${nm[g.bidder]} wins automatically at 2` : `${nm[g.winner]} went out first · bid ${g.highBid}`} ${watching() ? '' : ` · ${iWon ? 'you win' : 'you lose'} ${Math.abs(g.scores[0])}`}${g.practice ? ` · deal of game ${g.practice.from}, not counted` : ''}`),
      h('div', { class: 'resrows' }, rows),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: () => { m.close(); goHome(); } }, 'Home'),
        h('button', { class: 'btn', onclick: () => Replay.open(rec, { from: 'game', results: showResults, closeResults: () => m.close(), saved: { g, table, gameNo } }) }, '▶ Replay'),
        !net && Dev.use('devUndo') && !g.autoWin && undoStack.length ? h('button', { class: 'btn', onclick: undoTrick }, '↶ Undo') : null,
        nextBtn(() => m.close()))], { center: true, sticky: true });
    // Fallback under the results box, in case it ever gets closed some other way.
    setControls([h('button', { class: 'btn', onclick: () => { m.close(); goHome(); } }, 'Home'), nextBtn(() => m.close())]);
    }
    showResults();
  }

  // After a normal game: deal the next one. After a practice deal (developer options): play the same deal
  // again, since a "next game" there would leave practice and start a new, counted game.
  function goHome() { const n0 = net || backNet; stop(); if (n0) n0.lobby(); else App.home(); }
  function nextBtn(close) {
    if (net) return net.host ? h('button', { class: 'btn gold', onclick: () => { close(); net.next(); } }, 'Next game')
      : h('button', { class: 'btn', disabled: true }, 'The host starts the next game');
    if (!g.practice) return h('button', { class: 'btn gold', onclick: () => { close(); start(); } }, 'Next game');
    const pr = g.practice;
    return h('button', { class: 'btn gold', onclick: () => { close(); playDeal(pr.rec, pr.keepBids); } }, '↻ Same deal');
  }
  function advanceMeta() {
    const meta = Store.get('botMeta', { dir: 1, firstBidder: 0, gameNo: 1 });
    Store.set('botMeta', { dir: -meta.dir, firstBidder: (meta.firstBidder + 1) % 6, gameNo: meta.gameNo + 1 });
  }

  function trackerModal() {
    if (!g) return;
    const cm = Engine.countMap(g.hands[0]);
    const played = {};
    for (const e of g.played) if (e.combo) for (const c of e.combo.cards) played[c.p] = (played[c.p] || 0) + 1;
    const grid = h('div', { class: 'tgrid' }, Engine.ALL_POWERS.map(p => {
      const out = Engine.COPIES(p) - (cm[p] || 0) - (played[p] || 0);
      return h('div', { class: 'tcell' + (out === 0 ? ' zero' : '') + (p >= 15 && out > 0 ? ' hot' : '') }, h('b', {}, L[p]), h('span', {}, `${out} out`));
    }));
    const nm = names();
    modal([h('h2', {}, 'Card tracker'), h('p', { class: 'sub' }, 'Cards not in your hand and not yet played.'), grid,
      h('h2', { style: 'margin-top:14px' }, 'Cards left'),
      h('div', { class: 'seatlist' }, [0, 1, 2, 3, 4, 5].map(s => h('div', { class: 'seatchip' + (g.turn === s ? ' turn' : '') }, nm[s], botTag(s), h('small', {}, `${g.hands[s].length} cards ${Game.team(g, s) ? '· ' + (Game.team(g, s) === 'L' ? 'Landlord' : 'Farmer') : ''}`))))]);
  }

  function scoresModal() {
    if (net && net.scoreTable) { modal([h('h2', {}, '🏆 Table scores'), net.scoreTable(), h('p', { class: 'sub', style: 'margin:8px 0 0;font-size:12px' }, 'Scores at the online table, the same on every phone. 🤖 = bot.')]); return; }
    const nm = names();
    const totals = seatTotals(nm);
    // Grid: a row per player, a column per round (landlords highlighted), total at the end of each row.
    const rounds = Store.get('botRounds', []), map = scoreMap();
    // Columns in a fixed order (you, then the bots as listed in Bots), so they don't shuffle as seats are redrawn.
    const keys = ['@me', ...Bots.list().map(b => 'bot:' + b.name)];
    for (const k of nm.map((n, s) => scoreKey(nm, s))) if (!keys.includes(k)) keys.push(k);
    for (const r of rounds) for (const k of Object.keys(r.sc)) if (!keys.includes(k)) keys.push(k);
    const label = k => (k === '@me' ? nm[0] : k.slice(4));
    const cls = v => 'n ' + (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
    // A row per round (grows downward), a column per player; landlords highlighted; totals in the last row.
    const head = h('tr', {}, h('th', { class: 'pl' }, '#'), ...keys.map(k => h('th', {}, label(k), k === '@me' ? null : h('small', {}, 'bot'))));
    const rows = rounds.map((r, i) => h('tr', {}, h('td', { class: 'pl' }, `R${i + 1}`, h('small', {}, `bid ${r.bid}`)),
      ...keys.map(k => {
        const v = r.sc[k], role = r.big === k ? 'big' : r.small === k ? 'small' : '';
        return h('td', { class: cls(v || 0) + ' ' + role, title: role === 'big' ? 'Landlord (won the bid)' : role === 'small' ? 'Small landlord' : '' },
          v == null ? '–' : (v > 0 ? '+' : '') + v, role ? h('i', {}, role === 'big' ? '👑' : '◆') : null);
      })));
    const foot = h('tr', { class: 'tot' }, h('td', { class: 'pl' }, 'Total'), ...keys.map(k => h('td', { class: cls(map[k] || 0) }, String(map[k] || 0))));
    const grid = h('div', { class: 'sgrid' }, h('table', {}, head, ...rows, foot));
    requestAnimationFrame(() => { grid.scrollTop = grid.scrollHeight; }); // latest rounds in view
    const m = modal([h('h2', {}, 'Scores vs bots'),
      rounds.length ? grid : h('table', { class: 'scores' }, nm.map((n, s) => h('tr', {}, h('td', {}, n), h('td', { class: cls(totals[s]) }, String(totals[s]))))),
      h('p', { class: 'sub', style: 'margin:8px 0 0;font-size:12px' }, rounds.length ? '👑 Landlord (won the bid) · ◆ Small landlord · gold cells are the landlords' : 'Round-by-round scores start from your next finished game.'),
      h('div', { class: 'actions' }, h('button', {
        class: 'btn red', onclick: async () => {
          if (await confirm('Reset scores?', 'This clears all bot-game scores. It can\'t be undone.', 'Reset')) { Store.set('botScores', {}); Store.set('botRounds', []); Store.set('botMeta', { dir: 1, firstBidder: 0, gameNo: 1 }); m.close(); toast('Scores reset'); }
        }
      }, 'Reset scores'))]);
  }

  async function leave() {
    const live = g && (g.phase === 'play' || g.phase === 'kitty' || g.phase === 'bidding');
    if (net && watching()) { const n0 = net; stop(); n0.lobby(); return; } // a watcher just goes back to the lobby
    if (live && net) { // online: a bot takes my seat; the host can also end the game for everyone
      const ch = await new Promise(res => {
        let m; const done = v => { res(v); m.close(); };
        m = modal([h('h2', {}, 'Leave this game?'), h('p', { class: 'sub' }, 'A bot takes your seat and plays your hand.' + (net.host ? ' The game carries on with another player as host.' : '')),
          h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'Cancel'),
            net.host ? h('button', { class: 'btn', onclick: () => done('end') }, '⏹ End game') : null,
            h('button', { class: 'btn red', onclick: () => done('leave') }, 'Leave'))], { center: true, onClose: () => res(null) });
      });
      if (!ch) return;
      const n0 = net; stop();
      if (ch === 'end') n0.endHere(); else n0.lobby();
      return;
    }
    if (live && !(await confirm('Leave this game?', 'The current hand will be abandoned. Scores from finished games are kept.', 'Leave'))) return;
    goHome();
  }

  function stop() { setTimeout(releaseHeld, 5000); running = false; epoch++; rp = null; nameOverride = null; document.querySelectorAll('.flyer').forEach(e => e.remove()); document.body.classList.remove('bidphase', 'replaying'); const p = document.getElementById('play'); if (p) p.classList.remove('replaying'); UI.zoomable(false); App.applyPrefs(); }

  /* ---------- Full replay lives in js/replay-table.js ----------
     It shares PlayMode's private state through this bridge: each name reads (and, for variables, writes)
     the real variable here, so the replay code is unchanged. Add a name here if replay-table.js needs a new one. */
  const _t = Object.create(null);
  Object.defineProperties(_t, {
    $: { get: () => $ },
    alive: { get: () => alive },
    animatePlay: { get: () => animatePlay },
    announce: { get: () => announce },
    botStyle: { get: () => botStyle },
    botWhy: { get: () => botWhy },
    bubble: { get: () => bubble },
    build: { get: () => build },
    cardEl: { get: () => cardEl },
    clearBubbles: { get: () => clearBubbles },
    comboBubble: { get: () => comboBubble },
    confetti: { get: () => confetti },
    ctxFor: { get: () => ctxFor },
    custom: { get: () => custom, set: v => { custom = v; } },
    deal: { get: () => deal, set: v => { deal = v; } },
    dealAnimation: { get: () => dealAnimation },
    delay: { get: () => delay },
    epoch: { get: () => epoch, set: v => { epoch = v; } },
    fly: { get: () => fly },
    g: { get: () => g, set: v => { g = v; } },
    gameNo: { get: () => gameNo, set: v => { gameNo = v; } },
    h: { get: () => h },
    miniHands: { get: () => miniHands },
    nameOverride: { get: () => nameOverride, set: v => { nameOverride = v; } },
    net: { get: () => net, set: v => { net = v; } },
    names: { get: () => names },
    pending: { get: () => pending, set: v => { pending = v; } },
    profileOf: { get: () => profileOf },
    renderHand: { get: () => renderHand },
    rp: { get: () => rp, set: v => { rp = v; } },
    rw: { get: () => rw },
    seatRect: { get: () => seatRect },
    sel: { get: () => sel, set: v => { sel = v; } },
    setCenter: { get: () => setCenter },
    setControls: { get: () => setControls },
    setTitle: { get: () => setTitle },
    showWhy: { get: () => showWhy },
    shuffleAnimation: { get: () => shuffleAnimation },
    sizeHand: { get: () => sizeHand },
    start: { get: () => start },
    table: { get: () => table, set: v => { table = v; } },
    toast: { get: () => toast },
    updateSeats: { get: () => updateSeats },
    wait: { get: () => wait }
  });
  const { replay, afterReplay, rpAllNotes, rpEnd, rpExit, rpPause, rpToSummary, rpToggleHands } = PlayReplay(_t);

  // Developer options → play a saved deal live against the current bots.
  function playDeal(rec, keepBids) {
    stop();
    // v3.52 (Vincent): after an online game `net` was still set, so start() dealt that finished game's leftover hands.
    // A practice deal is never online; if you're still at the online table, remember it for the way back.
    if (net && net.atTable) backNet = net;
    net = null; netOpts = null;
    document.querySelectorAll('.modal-bg').forEach(e => e.remove());
    $('#home').classList.add('hidden'); Replay.close();
    deal = { rec, keepBids };
    start();
  }
  const seatsChanged = () => { if (g && net && !$('#play').classList.contains('hidden')) updateSeats(); };
  return { start: startSession, startNet, online, seatsChanged, stop, COLORS, replay, afterReplay, devRefresh, playDeal };
})();

