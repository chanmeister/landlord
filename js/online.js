/* ===== Online table: lobby + keeping every phone's game in step (multiplayer part A).
   One shared table in the database (Net). One phone is the HOST: it deals, plays the bots, checks the other players'
   moves and writes every move to a public log. Every phone (host included) runs the normal table (play.js) from that log,
   seen from its own seat: seat numbers in the database are absolute (0-5); play.js always has "me" at seat 0.
   Database (/table): meta {hostUid, phase lobby|play|over, gameNo, appVersion}; seats/0-5 {kind human|bot, uid, name, bot};
   presence/{uid} {name} (removed by the server on disconnect); game {no, dir, fb, names, kinds, uids};
   log/{n} {t bid|kitty|play|end, s, v}; actions/{seat} {n, t, v} (a player's move, for the host);
   priv/{seat} {no, hand, kitty} (that player's cards: only they and the host can read it); secret (host only). */
const Online = (() => {
  const { $, h, toast, confirm } = UI;
  const T = 'table';
  const DECK = Engine.buildDeck();
  const card = id => ({ ...DECK[id] });
  const ids = cs => cs.map(c => c.id);
  let uid = null, meta = null, seats = {}, presence = {}, gameInfo = null, offs = [], scr = null, opened = false;
  // the running game
  let gm = null, my = -1, isHost = false, n = 0, log = [], actions = {}, priv = null, waiters = [], gameOffs = [], running = 0, phId = 1000;

  const v = a => (a - my + 6) % 6; // absolute seat → my view (me = 0)
  const ab = s => (s + my) % 6;    // my view → absolute seat
  const ph = k => Array.from({ length: k }, () => ({ id: phId++, p: 3, suit: '?', ph: true })); // someone else's unseen card
  const myName = () => (Store.get('myName', '') || '').trim();
  const amHost = () => meta && meta.hostUid === uid;
  const seatOf = u => { for (let i = 0; i < 6; i++) if (seats[i] && seats[i].uid === u) return i; return -1; };

  // Resolve waiters whose condition now holds (called on every database update).
  function poke() { waiters = waiters.filter(w => { const x = w.test(); if (x === undefined) return true; w.res(x); return false; }); }
  const until = test => new Promise(res => { const x = test(); if (x !== undefined) res(x); else waiters.push({ test, res }); });

  /* ---------- Lobby ---------- */
  async function open() {
    if (!Net.configured()) { toast('The online table isn\'t set up yet'); return; }
    $('#home').classList.add('hidden'); $('#play').classList.add('hidden');
    scr = $('#online'); scr.classList.remove('hidden');
    scr.innerHTML = ''; scr.append(h('div', { class: 'ol-wait' }, 'Connecting…'));
    if (!opened) {
      try { uid = await Net.init(); } catch (e) { scr.innerHTML = ''; scr.append(h('div', { class: 'ol-wait' }, 'Couldn\'t reach the online table. Check your connection.'), h('button', { class: 'btn', onclick: close }, 'Back')); return; }
      opened = true;
      offs.push(Net.on(T + '/meta', x => { meta = x; render(); poke(); claimHost(); stampVersion(); maybeJoin().catch(e => console.error('join', e)); }));
      offs.push(Net.on(T + '/seats', x => { seats = toObj(x); render(); poke(); }));
      offs.push(Net.on(T + '/presence', x => { presence = x || {}; render(); }));
      offs.push(Net.on(T + '/game', x => { gameInfo = x; render(); maybeJoin().catch(e => console.error('join', e)); }));
      offs.push(Net.onConnected(c => { if (c) Net.presence(T + '/presence/' + uid, { name: myName() || 'Guest' }); }));
    }
    render();
  }
  const toObj = x => { const o = {}; if (Array.isArray(x)) x.forEach((s, i) => { if (s) o[i] = s; }); else if (x) Object.assign(o, x); return o; };
  function close() { $('#online').classList.add('hidden'); App.home(); }

  // The first person at an empty table opens it and becomes the host; a host who has gone (no presence) between games can be replaced.
  async function claimHost(force) {
    if (!uid || (meta && meta.hostUid && !force)) return;
    await Net.txn(T + '/meta', cur => {
      if (cur && cur.hostUid && !force) return undefined;
      return { phase: 'lobby', gameNo: 0, ...(cur || {}), hostUid: uid, appVersion: APP_VERSION };
    }).catch(e => toast('Couldn\'t take over as host'));
  }

  // The table's version is the host's: a host on a newer app restamps it between games (a table opened on an older app kept its old number).
  function stampVersion() { if (amHost() && meta.phase !== 'play' && meta.appVersion !== APP_VERSION) Net.update(T + '/meta', { appVersion: APP_VERSION }).catch(() => {}); }
  async function setName(nm) {
    nm = nm.trim().slice(0, 14);
    Store.set('myName', nm);
    Net.set(T + '/presence/' + uid + '/name', nm || 'Guest');
    const s = seatOf(uid);
    if (s >= 0) Net.set(T + '/seats/' + s + '/name', nm || 'Guest');
  }

  async function sit(i) {
    if (!myName()) { toast('Type your name first'); $('#olName') && $('#olName').focus(); return; }
    const old = seatOf(uid);
    const t = await Net.txn(T + '/seats/' + i, cur => (!cur || cur.kind === 'bot' || cur.uid === uid) ? { kind: 'human', uid, name: myName() } : undefined).catch(() => null);
    if (!t || !t.committed) { toast('Someone else took that seat'); return; }
    if (old >= 0 && old !== i) Net.remove(T + '/seats/' + old);
  }
  const stand = () => { const s = seatOf(uid); if (s >= 0) Net.remove(T + '/seats/' + s); };

  function render() {
    if (!scr || scr.classList.contains('hidden') || !uid) return;
    const phase = meta ? meta.phase : 'lobby', mine = seatOf(uid), hostHere = meta && presence[meta.hostUid];
    const busy = phase === 'play';
    const status = !meta ? 'Opening the table…' : busy ? `Game ${meta.gameNo} in progress` : meta.gameNo ? `Between games (game ${meta.gameNo} finished)` : 'Waiting for players';
    const seatEl = i => {
      const s = seats[i], me = s && s.uid === uid, bot = s && s.kind === 'bot';
      const online = s && !bot && presence[s.uid];
      return h('div', { class: 'ol-seat' + (me ? ' me' : '') + (s ? '' : ' empty') },
        h('div', { class: 'ol-av' }, !s ? '·' : bot ? '🤖' : '👤'),
        h('div', { class: 'ol-nm' }, s ? s.name : 'Empty seat'),
        h('div', { class: 'ol-sub' }, !s ? 'a bot plays here' : bot ? 'bot' : (me ? 'you' : online ? 'player' : 'player · offline') + (meta && s.uid === meta.hostUid ? ' · host' : '')),
        !busy && !me && (!s || bot) ? h('button', { class: 'btn sm', onclick: () => sit(i) }, 'Sit here') : null,
        !busy && me ? h('button', { class: 'btn sm ghost', onclick: stand }, 'Stand up') : null);
    };
    const watching = Object.entries(presence).filter(([u]) => seatOf(u) < 0).map(([u, p]) => (p && p.name) || 'Guest');
    const verBad = meta && meta.appVersion && meta.appVersion !== APP_VERSION && !amHost();
    const inGame = busy && gameInfo && gameInfo.uids && gameInfo.uids.includes(uid);
    scr.innerHTML = '';
    scr.append(...[
      h('div', { class: 'ol-top' }, h('button', { class: 'btn sm ghost', onclick: close }, '‹ Home'), h('b', {}, '🌐 Online table')),
      h('div', { class: 'ol-status' }, status),
      verBad ? h('div', { class: 'ol-warn' }, `The host's app is version ${meta.appVersion}; you have ${APP_VERSION}. Everyone needs the same version: whoever has the older one, close and reopen the app.`) : null,
      h('label', { class: 'ol-name' }, 'Your name ', h('input', { id: 'olName', maxlength: 14, value: myName(), placeholder: 'Name', onchange: e => setName(e.target.value) })),
      h('div', { class: 'ol-seats' }, [0, 1, 2, 3, 4, 5].map(seatEl)),
      h('div', { class: 'ol-watch' }, watching.length ? '👀 Watching: ' + watching.join(', ') : ''),
      h('div', { class: 'ol-actions' },
        inGame ? h('div', { class: 'ol-sub' }, 'You left this game; you can rejoin from the next one.') : null,
        amHost() && !busy ? h('button', { class: 'btn gold', disabled: mine < 0, onclick: startGame }, mine < 0 ? 'Sit down to start' : (meta.gameNo ? '▶ Next game' : '▶ Start game')) : null,
        !amHost() && !busy && meta && !hostHere ? h('button', { class: 'btn', onclick: () => claimHost(true) }, 'Host has left: take over as host') : null,
        !amHost() && !busy && hostHere ? h('div', { class: 'ol-sub' }, `${(presence[meta.hostUid] || {}).name || 'The host'} starts the game. Empty seats get bots.`) : null),
      h('div', { class: 'ol-note' }, 'The host\'s phone deals and runs the bots, so it can see every hand. Play with friends.')].filter(Boolean));
  }

  /* ---------- Host: deal a game ---------- */
  let hostG = null;
  async function startGame() {
    const mine = seatOf(uid);
    if (!amHost() || mine < 0) return;
    // Bots fill the empty seats: a random draw of the bots not already at the table.
    const all = Bots.list(), taken = new Set(Object.values(seats).filter(s => s.kind === 'bot').map(s => s.name));
    const pool = all.map((b, i) => i).filter(i => !taken.has(all[i].name));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const st = {};
    for (let i = 0; i < 6; i++) st[i] = seats[i] || (() => { const b = pool.shift(); return { kind: 'bot', name: all[b].name, bot: b }; })();
    const no = (meta.gameNo || 0) + 1, dir = no % 2 ? 1 : -1, fb = (no - 1) % 6;
    my = mine;
    hostG = Game.create({ dir, firstBidder: v(fb) });
    const up = {};
    for (let i = 0; i < 6; i++) { up['seats/' + i] = st[i]; up['priv/' + i] = st[i].kind === 'human' ? { no, hand: ids(hostG.hands[v(i)]) } : null; up['actions/' + i] = null; }
    up.secret = { no, hands: [0, 1, 2, 3, 4, 5].map(i => ids(hostG.hands[v(i)])), kitty: ids(hostG.kitty) };
    up.log = null;
    up.game = { no, dir, fb, names: [0, 1, 2, 3, 4, 5].map(i => st[i].name), kinds: [0, 1, 2, 3, 4, 5].map(i => st[i].kind), uids: [0, 1, 2, 3, 4, 5].map(i => st[i].uid || ''), bots: [0, 1, 2, 3, 4, 5].map(i => st[i].kind === 'bot' ? st[i].bot : -1) };
    up.meta = { ...meta, phase: 'play', gameNo: no, appVersion: APP_VERSION, hostUid: uid };
    await Net.update(T, up).catch(e => { console.error('startGame', e); toast('Couldn\'t start the game'); });
  }

  /* ---------- Every seated phone: join the running game ---------- */
  async function maybeJoin() {
    const gi = gameInfo;
    if (!gi || !meta || meta.phase !== 'play' || gi.no !== meta.gameNo || running === gi.no) return;
    const s = gi.uids.indexOf(uid);
    if (s < 0) return; // watching (spectators come in part C)
    running = gi.no;
    gameOffs.forEach(f => f()); gameOffs = []; waiters = [];
    gm = gi; my = s; isHost = meta.hostUid === uid; n = 0; log = []; actions = {}; priv = null;
    gameOffs.push(Net.on(T + '/log', x => { log = Array.isArray(x) ? x : x ? Object.keys(x).sort((a, b) => a - b).map(k => x[k]) : []; poke(); }));
    if (isHost) gameOffs.push(Net.on(T + '/actions', x => { actions = toObj(x); poke(); }));
    else gameOffs.push(Net.on(T + '/priv/' + my, x => { priv = x; poke(); }));
    let g;
    if (isHost && hostG) g = hostG;
    else {
      const p = await until(() => priv && priv.no === gi.no ? priv : undefined);
      g = Game.create({ dir: gi.dir, firstBidder: v(gi.fb) });
      g.hands = [0, 1, 2, 3, 4, 5].map(k => k ? ph(17) : Engine.sortCards(p.hand.map(card)));
      g.initialHands = g.hands.map(x => x.slice());
      g.kitty = ph(6); g.dealOrder = null;
    }
    const all = Bots.list();
    const names = [0, 1, 2, 3, 4, 5].map(k => gi.names[ab(k)]);
    const bots = [1, 2, 3, 4, 5].map(k => gi.kinds[ab(k)] === 'bot' ? all[gi.bots[ab(k)]] || all.find(b => b.name === gi.names[ab(k)]) || all[0] : null);
    $('#online').classList.add('hidden');
    document.querySelectorAll('.modal-bg').forEach(e => e.remove());
    PlayMode.startNet({ g, names, bots, net: api, gameNo: gi.no });
  }

  /* ---------- The game log (what play.js calls) ---------- */
  function pushLog(t, s, val) { const e = { t, s: ab(s), g: gm.no }; if (val != null) e.v = val; Net.set(T + '/log/' + n, e); n++; }
  // Wait for log entry n (clients).
  async function nextLog() { const i = n; const e = await until(() => log[i] && log[i].g === gm.no ? log[i] : undefined); n++; return e; }
  const api = {
    get host() { return isHost; },
    isBot: s => gm.kinds[ab(s)] === 'bot',
    // My own move (already applied on this phone).
    mine(t, val) {
      if (isHost) pushLog(t, 0, val);
      else { Net.set(T + '/actions/' + my, { n, t, g: gm.no, v: val == null ? null : val }); n++; }
    },
    // Another seat's move: the host plays bots / waits for players and logs it; other phones read it from the log.
    // before(val) runs on the host before the move is logged (used to send the middle cards privately).
    async other(t, s, botFn, before) {
      let val;
      if (isHost) {
        if (gm.kinds[ab(s)] === 'bot') val = botFn();
        else { const i = n, a = ab(s); const x = await until(() => { const q = actions[a]; return q && q.n === i && q.g === gm.no && q.t === t ? q : undefined; }); val = x.v == null ? null : x.v; }
        if (before) await before(val);
        pushLog(t, s, val);
        return val;
      }
      const e = await nextLog();
      return e.v == null ? null : e.v;
    },
    // Host: give the bidder and partner the middle cards they get (only they can read them).
    async sendKitty(parts) { const up = {}; for (const [s, cs] of parts) if (gm.kinds[ab(s)] === 'human' && s !== 0) up['priv/' + ab(s) + '/kitty'] = { no: gm.no, ids: ids(cs) }; await Net.update(T, up); },
    // Client: the middle cards I get.
    myKitty: () => until(() => priv && priv.kitty && priv.kitty.no === gm.no ? priv.kitty.ids.map(card) : undefined),
    card, ph,
    // Game over: the host reveals every hand; other phones fill in the real cards.
    async end(g) {
      if (isHost) {
        pushLog('end', 0, { hands: [0, 1, 2, 3, 4, 5].map(a => ids(g.initialHands[v(a)])), kitty: ids(g.kitty) });
        Net.update(T + '/meta', { phase: 'over' });
        return;
      }
      const e = await nextLog();
      const hs = e.v.hands, kit = e.v.kitty.map(card);
      g.initialHands = [0, 1, 2, 3, 4, 5].map(k => Engine.sortCards(hs[ab(k)].map(card)));
      g.kitty = kit;
      if (g.kittyKeep) { const k = g.kittyKeep.bidder.length; g.kittyKeep = { bidder: kit.slice(0, k), partner: kit.slice(k) }; }
      g.hands = g.initialHands.map((hd, k) => {
        const extra = g.kittyKeep && k === g.bidder ? g.kittyKeep.bidder : g.kittyKeep && k === g.partner ? g.kittyKeep.partner : [];
        const gone = new Set(); for (const p of g.played) if (p.seat === k && p.combo) p.combo.cards.forEach(c => gone.add(c.id));
        return Engine.sortCards([...hd, ...extra].filter(c => !gone.has(c.id)));
      });
    },
    // Back to the lobby (the seat stays: dropping out and bots standing in come in part B).
    lobby() { open(); },
    next() { startGame(); },
  };

  return { open, api };
})();
