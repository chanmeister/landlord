/* ===== Online table: lobby + keeping every phone's game in step (multiplayer part A).
   One shared table in the database (Net). One phone is the HOST: it deals, plays the bots, checks the other players'
   moves and writes every move to a public log. Every phone (host included) runs the normal table (play.js) from that log,
   seen from its own seat: seat numbers in the database are absolute (0-5); play.js always has "me" at seat 0.
   Database (/table): meta {hostUid, phase lobby|play|over, gameNo, appVersion}; seats/0-5 {kind human|bot, uid, name, bot};
   presence/{uid} {name} (removed by the server on disconnect); game {no, dir, fb, names, kinds, uids};
   log/{n} {t bid|kitty|play|end, s, v}; actions/{seat}/{n} {n, t, v, k} (a player's moves, for the host);
   priv/{seat} {no, hand, kitty} (that player's cards: only they and the host can read it); secret (host only).
   Part B: subs/{seat} 'gone' (dropped: a bot stands in after GRACE) or 'left' (left on purpose); claims/{seat} {uid, name}
   (a watcher asks the host for a bot's seat mid-game). Rejoining / taking over as host / a new seat = start the table again
   and catch up from the log at full speed (catching()). presence/{uid} {name, ver}. */
const Online = (() => {
  const { $, h, toast, confirm } = UI;
  const T = 'table';
  const DECK = Engine.buildDeck();
  const card = id => ({ ...DECK[id] });
  const ids = cs => cs.map(c => c.id);
  let uid = null, meta = null, seats = {}, presence = {}, gameInfo = null, offs = [], scr = null, opened = false;
  // the running game
  let gm = null, my = -1, isHost = false, n = 0, log = [], actions = {}, priv = null, waiters = [], gameOffs = [], running = 0, phId = 1000;
  // part B: who is away (subs), seat requests (claims, host only), moves I sent (to spot a bot move logged in my place)
  let emptySince = 0, seatAway = {}, dealtNo = 0, conn = false, lastHello = 0, subs = {}, claims = {}, kitSent = {}, logLoaded = false, sent = {}, gmNames = null, away = {}, hostAway = 0, tick = null, joining = false;
  let endNo = 0; // the last game this phone, as host, brought to its end
  const GRACE = (+new URLSearchParams(location.search).get('grace') || 20) * 1000; // ?grace=3 in tests
  // A player whose phone went to another app (page hidden) before it lost touch gets much longer before a bot steps in.
  const AWAY_GRACE = (+new URLSearchParams(location.search).get('away') || 180) * 1000;
  const wasAway = {}; // uid -> their presence said "away" when last seen
  const graceFor = u => wasAway[u] ? AWAY_GRACE : GRACE;
  const lostAt = {}; // uid -> when a seated player's presence went missing (kept up to date by watch(), in the lobby and during games)
  const lostTooLong = u => !presence[u] && !!lostAt[u] && Date.now() - lostAt[u] >= graceFor(u);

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
    here = true;
    if (opened) hello();
    if (!opened) {
      try { uid = await Net.init(); } catch (e) { scr.innerHTML = ''; scr.append(h('div', { class: 'ol-wait' }, 'Couldn\'t reach the online table. Check your connection.'), h('button', { class: 'btn', onclick: close }, 'Back')); return; }
      opened = true;
      offs.push(Net.on(T + '/meta', x => { meta = x; render(); poke(); claimHost(); stampVersion(); hostChanged(); ended(); maybeJoin().catch(e => console.error('join', e)); }));
      offs.push(Net.on(T + '/seats', x => { seats = toObj(x); kicked(); render(); poke(); }));
      offs.push(Net.on(T + '/presence', x => { presence = x || {}; for (const [u, p] of Object.entries(presence)) wasAway[u] = !!(p && p.away); render(); }));
      offs.push(Net.on(T + '/subs', x => { subs = toObj(x); render(); poke(); bumped(); if (running && gm) PlayMode.seatsChanged(); }));
      offs.push(Net.on(T + '/game', x => { gameInfo = x; liveGame(); render(); poke(); maybeJoin().catch(e => console.error('join', e)); }));
      offs.push(Net.on(T + '/scores', x => { scores = x; if (scoresErr === 'read') scoresErr = ''; render(); }, e => { console.error('scores read', e); if (permErr(e)) { scoresErr = 'read'; render(); } }));
      offs.push(Net.onConnected(c => { conn = c; if (c && here) hello(); }));
      tick = setInterval(watch, 1000);
    }
    render();
  }
  const toObj = x => { const o = {}; if (Array.isArray(x)) x.forEach((s, i) => { if (s) o[i] = s; }); else if (x) Object.assign(o, x); return o; };
  // presence = "at the online table" (lobby or playing). Going back to the home screen leaves the table:
  // between games I stand up (a bot gets my seat); during a game a bot plays for me after GRACE, and I'm not seated next game.
  let here = false;
  // Part C: wantWatch = I asked to watch the running game (👀 Watch); watchingNow = this phone shows a game as a watcher.
  let wantWatch = false, watchingNow = false;
  // Part C: the table's running scores, the same on every phone: scores {game: last game counted, p: {key: {name, bot, pts, games}}, last: {key: points}}.
  // The host adds each finished game once (a transaction keyed by the game number, so a new host can't count it twice).
  let scores = null, scoresErr = '';
  // Sets of 3 games (house rule, v3.29): meta.set = {no, start} = the set number and its first game number. Seats (so the
  // partners, who sit opposite) are shuffled only when a set starts and stay put for its 3 games. Reset scores starts again at set 1.
  const setNow = () => { const st = meta && meta.set; return st && meta.gameNo >= st.start ? { no: st.no, k: meta.gameNo - st.start + 1 } : null; };
  const setDone = () => { const st = setNow(); return !!(st && st.k >= 3 && meta.phase !== 'play'); };
  const permErr = e => /permission/i.test(String(e && (e.code || e.message || e)));
  const scoreKey = (name, bot) => (bot ? 'b_' : 'p_') + String(name || 'Guest').toLowerCase().replace(/[.#$\[\]\/]/g, '_');
  function addScores(g) {
    const no = gm.no, setNo = (meta && meta.set && meta.set.no) || 0, sk = 's' + setNo;
    const ka = a => scoreKey(gm.names[a], gm.kinds[a] === 'bot'), absOf = s => [0, 1, 2, 3, 4, 5].find(a => v(a) === s);
    // One row per game for the spreadsheet (v3.31): winning bid, each seat's points, who the landlords were.
    const round = { no, set: setNo, bid: g.highBid || 2, dir: g.dir, first: ka(absOf(g.firstBidder)), win: g.winner != null ? (Game.team(g, g.winner) === 'L' ? 'L' : 'F') : null, sc: {}, big: g.bidder != null ? ka(absOf(g.bidder)) : null, small: g.partner != null ? ka(absOf(g.partner)) : null };
    for (let a = 0; a < 6; a++) round.sc[ka(a)] = (round.sc[ka(a)] || 0) + (g.scores[v(a)] || 0);
    const rows = [0, 1, 2, 3, 4, 5].map(a => ({ name: gm.names[a], bot: gm.kinds[a] === 'bot', pts: g.scores[v(a)] || 0 }));
    const save = tries => Net.txn(T + '/scores', cur => {
      cur = cur || {};
      if (cur.game === no || (cur.games && cur.games['g' + no])) return undefined; // already counted
      const p = { ...(cur.p || {}) }, last = {}, sets = { ...(cur.sets || {}) }, sp = { ...(sets[sk] || {}) };
      for (const r of rows) {
        const k = scoreKey(r.name, r.bot), o = p[k] || { name: r.name, bot: r.bot, pts: 0, games: 0 };
        p[k] = { name: r.name, bot: r.bot, pts: o.pts + r.pts, games: o.games + 1 };
        last[k] = (last[k] || 0) + r.pts;
        sp[k] = (sp[k] || 0) + r.pts;
      }
      sets[sk] = sp;
      const games = { ...(cur.games || {}) }; games['g' + no] = round;
      return { game: no, p, last, sets, set: sk, games };
    }).then(() => { if (scoresErr) { scoresErr = ''; render(); } }).catch(e => {
      // My connection dropped at that very moment: the transaction is lost, not queued. Try again (a game is only counted once) (v3.64).
      if (!permErr(e) && tries > 0) { setTimeout(() => save(tries - 1), 1500); return; }
      console.error('scores', e); scoresErr = permErr(e) && amHost() ? 'write' : ''; render();
    });
    return save(40);
  }
  // The scoreboard (lobby, and 🏆 at the table), laid out like Vincent's paper sheet (v3.31): a row per game with the direction
  // (CW/AC), the winning bid and which side won (L = landlords, F = farmers); then a column per player (people first, then bots)
  // with their side (L shaded, 👑 on the bidder), that game's points and their running total. The first bidder's cell is outlined.
  // A line between sets of 3 and a Set row after each finished set; the table total at the bottom.
  function scoreTable() {
    const p = (scores && scores.p) || {}, games = (scores && scores.games) || {};
    const err = scoresErr ? h('div', { class: 'ol-warn' }, 'The table scores can\'t be ' + (scoresErr === 'read' ? 'read' : 'saved') +
      ': the database rules in the Firebase console are out of date. Paste tools/firebase/database.rules.json into Realtime Database › Rules and Publish.') : null;
    const rounds = Object.values(games).filter(r => r && r.sc).sort((a, b) => a.no - b.no);
    if (!Object.keys(p).length) return h('div', {}, err, h('div', { class: 'ol-sub' }, 'No games finished yet.'));
    const seen = [];
    for (const r of rounds) for (const k of Object.keys(r.sc)) if (!seen.includes(k)) seen.push(k);
    for (const k of Object.keys(p)) if (!seen.includes(k)) seen.push(k);
    const isB = k => (p[k] && p[k].bot) || k.startsWith('b_');
    const keys = [...seen.filter(k => !isB(k)), ...seen.filter(isB)];
    const nm = k => (p[k] && p[k].name) || k.slice(2);
    const cls = x => 'n ' + (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
    const pts = x => (x > 0 ? '+' : '') + x;
    const head = h('tr', {}, h('th', { class: 'pl' }, '#'), h('th', {}, 'Dir'), h('th', {}, 'Bid'), h('th', {}, 'Won'),
      ...keys.map(k => h('th', {}, nm(k), h('small', {}, isB(k) ? 'bot' : '👤'))));
    const body = [], run = {};
    const setTot = (sn, rs) => {
      const t = {}; for (const r of rs) for (const [k, x] of Object.entries(r.sc)) t[k] = (t[k] || 0) + x;
      body.push(h('tr', { class: 'settot' }, h('td', { class: 'pl' }, `Set ${sn}`), h('td'), h('td'), h('td'), ...keys.map(k => h('td', { class: cls(t[k] || 0) }, k in t ? pts(t[k]) : ''))));
    };
    let cur = null, inSet = [];
    for (const r of rounds) {
      if (cur !== null && r.set !== cur) { if (cur) setTot(cur, inSet); inSet = []; }
      cur = r.set; inSet.push(r);
      body.push(h('tr', { class: inSet.length === 1 ? 'setstart' : '' },
        h('td', { class: 'pl' }, r.set ? `S${r.set}·${inSet.length}` : String(r.no)),
        h('td', {}, r.dir === -1 ? 'AC' : 'CW'), h('td', {}, r.bid === 2 ? '2*' : String(r.bid)), h('td', { class: r.win === 'L' ? 'big' : '' }, r.win || ''),
        ...keys.map(k => {
          if (!(k in r.sc)) return h('td', { class: 'out' }, '');
          const x = r.sc[k], L = r.big === k || r.small === k;
          run[k] = (run[k] || 0) + x;
          return h('td', { class: (L ? (r.big === k ? 'big' : 'small') : '') + (r.first === k ? ' first' : ''), title: r.big === k ? 'Landlord (won the bid)' : r.small === k ? 'Landlord (partner)' : 'Farmer' },
            h('i', { class: 'side' }, L ? (r.big === k ? '👑L' : 'L') : 'F'), h('span', { class: cls(x) }, pts(x)), h('small', {}, String(run[k])));
        })));
    }
    if (cur && inSet.length >= 3) setTot(cur, inSet);
    const foot = h('tr', { class: 'tot' }, h('td', { class: 'pl' }, 'Total'), h('td'), h('td'), h('td'), ...keys.map(k => h('td', { class: cls((p[k] || {}).pts || 0) }, String((p[k] || {}).pts || 0))));
    const grid = h('div', { class: 'sgrid ol-sgrid' }, h('table', {}, head, ...body, foot));
    requestAnimationFrame(() => { grid.scrollTop = grid.scrollHeight; });
    return h('div', {}, err, grid, h('div', { class: 'ol-sub' }, 'L = landlord (👑 won the bid), F = farmer · points, then running total · outlined = bid first · 2* = everyone passed'));
  }
  async function resetScores() {
    if (!amHost() || !meta || meta.phase === 'play') return;
    if (!(await confirm('Reset the table scores?', 'Everyone\'s running scores at this table go back to 0.', 'Reset'))) return;
    Net.update(T + '/meta', { set: null }).catch(() => {});
    Net.remove(T + '/scores').then(() => toast('Scores reset')).catch(e => { console.error('reset', e); toast('Couldn\'t reset the scores'); });
  }
  const hello = () => Net.presence(T + '/presence/' + uid, { name: myName() || 'Guest', ver: APP_VERSION, away: document.hidden || null }).catch(() => {});
  // Switching to another app isn't leaving: say so, so the host waits longer if this phone then loses touch.
  document.addEventListener('visibilitychange', () => { if (opened && here && uid) hello(); }); // the whole entry: with only `away` written, a phone whose entry had just gone looked like one on an old version
  function close() {
    here = false; wantWatch = false; callOffJoin();
    if (meta && meta.phase !== 'play') stand();
    else if (meta && gameInfo && gameInfo.no === meta.gameNo) { const s = gameInfo.uids.indexOf(uid); if (s >= 0 && !subs[s]) Net.set(T + '/subs/' + s, 'left').catch(() => {}); }
    handOff();
    Net.remove(T + '/presence/' + uid).catch(() => {});
    $('#online').classList.add('hidden'); App.home();
  }

  // The first person at an empty table opens it and becomes the host; a host who has gone (no presence) between games can be replaced.
  async function claimHost(force) {
    if (!uid || (meta && meta.hostUid && !force)) return;
    await Net.txn(T + '/meta', cur => {
      if (cur && cur.hostUid && !force) return undefined;
      return { phase: 'lobby', gameNo: 0, ...(cur || {}), hostUid: uid, appVersion: APP_VERSION };
    }).catch(e => toast('Couldn\'t take over as host'));
  }

  // The table's version is the host's: a host on a newer app restamps it between games (a table opened on an older app kept its old number).
  function stampVersion() {
    if (!amHost() || !meta || meta.appVersion === APP_VERSION) return;
    // The host updated during a game: that game was started on the old version and can't go on, so end it (nobody scores).
    if (meta.phase === 'play') { if (!stamping && newer(APP_VERSION, meta.appVersion || '0')) { stamping = true; toast(`The game started on version ${meta.appVersion} was ended: start a new one`, 6000); endGame(false).finally(() => { stamping = false; }); } return; }
    Net.update(T + '/meta', { appVersion: APP_VERSION }).catch(() => {});
  }
  let stamping = false;
  async function setName(nm) {
    nm = nm.trim().slice(0, 14);
    Store.set('myName', nm);
    hello();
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
  const lc = x => Bots.bare(x).toLowerCase(); // names compared without case or a -bot ending
  const newer = (a, b) => parseFloat(a) > parseFloat(b); // versions are decimals: 3.02 < 3.03 < 3.1
  let standing = 0; // when I stood up myself (so losing my seat isn't taken as a kick)
  const stand = () => { const s = seatOf(uid); if (s >= 0) { standing = Date.now(); Net.remove(T + '/seats/' + s); } };
  // Host, between games: take a player off their seat (idle, or on an old version and blocking the start).
  async function kick(i, sitOut) {
    const s = seats[i];
    if (!amHost() || !meta || meta.phase === 'play' || !s || s.kind !== 'human' || s.uid === uid) return;
    if (sitOut) { // end of a set: this player gives their seat to someone waiting (part C)
      if (!(await confirm(s.name + ' sits out?', s.name + ' gives up this seat for the next set and watches. Someone waiting can sit here.', 'Sit out'))) return;
      const cur = seats[i];
      if (!cur || cur.uid !== s.uid || meta.phase === 'play') return;
      await Net.remove(T + '/seats/' + i).then(() => toast(s.name + ' sits out: the seat is free')).catch(e => { console.error('sitOut', e); toast('Couldn\'t free the seat'); });
      return;
    }
    if (!(await confirm('Kick ' + s.name + '?', s.name + ' is taken off this seat and a bot plays there. They can sit down again later.', 'Kick'))) return;
    const cur = seats[i];
    if (!cur || cur.uid !== s.uid || meta.phase === 'play') return;
    await Net.remove(T + '/seats/' + i).then(() => toast(s.name + ' was kicked')).catch(e => { console.error('kick', e); toast('Couldn\'t kick ' + s.name); });
  }
  // My seat vanished between games and I didn't stand up: the host kicked me.
  let mySeat = -1;
  function kicked() {
    const now = seatOf(uid), was = mySeat;
    mySeat = now;
    if (was >= 0 && now < 0 && meta && meta.phase !== 'play' && Date.now() - standing > 3000 && here) toast(setDone()
      ? 'You sit out the next set so someone waiting can play. Watch the game, or sit down again when a seat is free.'
      : 'The host took you off your seat. Tap Sit here to sit down again.', 6000);
  }

  /* ---------- Part B: away players, rejoining, new seats mid-game, host takeover ---------- */
  // A watcher asks for a bot's seat mid-game; the host hands it over (seat, hand, middle cards) and we join from the log.
  let myClaim = -1;
  async function claim(i) {
    if (!myName()) { toast('Type your name first'); $('#olName') && $('#olName').focus(); return; }
    myClaim = i; render();
    await Net.set(T + '/claims/' + i, { uid, name: myName(), ver: APP_VERSION, g: meta.gameNo }).catch(() => { myClaim = -1; toast('Couldn\'t ask for that seat'); render(); });
    setTimeout(() => { if (myClaim === i) { myClaim = -1; render(); } }, 8000);
  }
  // Watch the running game from a player's seat, every hand face down (part C). The next games follow on by themselves.
  function watchGame() {
    if (meta && meta.appVersion !== APP_VERSION) { toast(`This game was started on version ${meta.appVersion}: update first`); return; }
    wantWatch = true; running = 0; maybeJoin(true).catch(e => console.error('watch', e));
  }
  // Back into my game after leaving it (or after a bot stood in for me).
  function rejoin() {
    if (meta && meta.appVersion !== APP_VERSION) { toast(`This game was started on version ${meta.appVersion}: end it and start a new one`); return; }
    running = 0; maybeJoin(true).catch(e => console.error('join', e));
  }
  // Get the newest app: drop the offline copy (service worker cache) and reload from the site.
  async function updateNow() {
    try {
      if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
    } catch (e) { console.error('updateNow', e); }
    location.reload();
  }
  // End the running game (the host's ⏹ button, or nobody is left playing). Phones still at the table go back to the lobby.
  async function endGame(ask) {
    if (!meta || meta.phase !== 'play') return;
    if (ask && !(await confirm('End this game?', 'It ends for everyone, and nobody wins or loses points.', 'End game'))) return;
    const no = meta.gameNo;
    await Net.update(T + '/meta', { phase: 'over', ended: no }).catch(e => { console.error('endGame', e); toast('Couldn\'t end the game'); });
    if (amHost()) Net.update(T, { subs: null, claims: null }).catch(() => {});
  }
  // The game I'm at was ended: back to the lobby.
  function ended() {
    if (!running || !gm || !meta || meta.ended !== gm.no || $('#play').classList.contains('hidden')) return;
    toast('The game was ended');
    wantWatch = false; watchingNow = false;
    dropTable();
    open();
  }
  // Start this phone's table again from the log (rejoin, or I became / stopped being the host).
  function restart(msg) {
    if (!running || joining) return;
    if (msg) toast(msg);
    running = 0; hostG = null;
    maybeJoin(true).catch(e => console.error('join', e));
  }
  // A bot took my seat while this phone was still playing (I was offline too long): catch up again.
  function bumped() { if (running && !watchingNow && gm && meta && meta.phase === 'play' && subs[my] === 'gone' && !$('#play').classList.contains('hidden')) restart('You were offline: catching up'); }
  // The host changed while I'm playing: the new host takes over the game, the old one carries on as a player.
  function hostChanged() {
    // I was the host, dropped out, and the game was finished without me: my table waits for moves that won't come. Read the rest
    // from the log and show the result (v3.68).
    if (running && isHost && !joining && gm && meta && meta.phase === 'over' && missedEnd(meta.gameNo) && !$('#play').classList.contains('hidden')) { restart('The game went on without you: catching up'); return; }
    if (running && !watchingNow && gm && meta && meta.phase === 'play' && meta.gameNo === gm.no && isHost !== (meta.hostUid === uid) && !$('#play').classList.contains('hidden')) restart(meta.hostUid === uid ? 'You are now the host' : null);
  }
  const missedEnd = no => gm.no === no && meta.ended !== no && endNo !== no && log.some(e => e && e.t === 'end' && e.g === no);
  // Keep the running game's seats/names up to date (a watcher took a bot's seat).
  function liveGame() {
    const x = gameInfo;
    if (!gm || !x || x.no !== gm.no) return;
    gm.kinds = x.kinds; gm.uids = x.uids; gm.names = x.names;
    if (gmNames) for (let k = watchingNow ? 0 : 1; k < 6; k++) gmNames[k] = x.names[ab(k)]; // a watcher's seat 0 is someone else's (v3.28)
    if (running === x.no) PlayMode.seatsChanged();
    // The host kicked me mid-game (my seat is a bot's now): back to the lobby.
    if (running === x.no && !isHost && !watchingNow && uid && !x.uids.includes(uid) && !$('#play').classList.contains('hidden')) {
      dropTable(); open();
      toast('The host took you off the table. A bot plays your hand for the rest of this game.', 6000);
    }
  }
  // Every second: the host puts bots in for players who have been gone for GRACE and hands out claimed seats;
  // the other players take over as host if the host has been gone for GRACE.
  let noHostSince = 0, adopting = false;
  // Every BEAT, write my presence again (same value, so nobody else is told) and wait for the server's answer. No answer = the
  // connection is dead even if the page hasn't noticed: my table would stand still while a bot plays my hand. Connect afresh (v3.62).
  const BEAT = (+new URLSearchParams(location.search).get('beat') || 10) * 1000, BEAT_WAIT = BEAT * 0.8; // ?beat=3 in tests
  let beatAt = 0, beating = false, lostToast = false;
  function heartbeat() {
    if (!here || !uid || document.hidden || beating || Date.now() - beatAt < BEAT) return;
    beating = true; beatAt = Date.now();
    let done = false;
    const end = ok => {
      if (done) return;
      done = true; beating = false;
      if (ok) { if (lostToast) toast('Connected again'); lostToast = false; return; }
      if (document.hidden) return; // a sleeping phone's timers prove nothing
      if (!lostToast && running) toast('Connection lost: reconnecting…', 5000);
      lostToast = true; beatAt = 0; Net.reconnect();
    };
    hello().then(() => end(true));
    setTimeout(() => end(false), BEAT_WAIT);
  }
  function watch() {
    if (!uid || !meta) return;
    // My own presence vanished while I'm still here (another tab or window of this browser closed and took it with it,
    // or a brief network drop): put it back at once, so nobody thinks I left.
    if (here && conn && !presence[uid] && Date.now() - lastHello > 2000) { lastHello = Date.now(); hello(); }
    // A bot was put in for me while I was rejoining (the 'gone' arrived mid-join, when restart can't run): catch up now.
    if (!joining) { bumped(); hostChanged(); }
    // The game I'm joining is over and the next one runs already, or my seat in it changed: start again with what is true now.
    else if (gameInfo && gameInfo.no === meta.gameNo && gm && (running !== meta.gameNo || (watchingNow ? -1 : my) !== gameInfo.uids.indexOf(uid))) {
      if (gameInfo.uids.includes(uid) || wantWatch) { callOffJoin(); running = 0; } else { dropTable(); open(); }
    }
    heartbeat();
    // Offline, I can't see who is here: judge nobody (and don't take over as host) until I'm connected again (v3.64).
    if (!conn) { away = {}; seatAway = {}; hostAway = 0; emptySince = 0; noHostSince = 0; for (const u of Object.keys(lostAt)) delete lostAt[u]; return; }
    // Between games with no host at the table (they went Home, or closed the app): the first phone here quietly becomes
    // the host and stamps its version, so nobody is told to wait for a host who isn't there (v3.20).
    if (here && conn && meta.phase !== 'play' && meta.hostUid && meta.hostUid !== uid && !presence[meta.hostUid]) {
      if (!noHostSince) noHostSince = Date.now();
      else if (Date.now() - noHostSince > 3000 && !adopting) {
        adopting = true; const old = meta.hostUid;
        Net.txn(T + '/meta', cur => cur && cur.hostUid === old && cur.phase !== 'play' ? { ...cur, hostUid: uid, appVersion: APP_VERSION } : undefined, true)
          .catch(e => console.error('adopt', e)).then(() => { adopting = false; noHostSince = 0; });
      }
    } else noHostSince = 0;
    // Host, between games: bot seats carry the host's current bot names (seats saved before the -bot rename kept "Maz").
    if (amHost() && meta.phase !== 'play') {
      const all = Bots.list(), up = {};
      for (let i = 0; i < 6; i++) { const st = seats[i]; if (st && st.kind === 'bot' && all[st.bot] && st.name !== all[st.bot].name) up['seats/' + i + '/name'] = all[st.bot].name; }
      if (Object.keys(up).length) Net.update(T, up).catch(e => console.error('botNames', e));
    }
    // Safety net: I'm in the running game but not at its table (a missed update): join it.
    const gs = gameInfo && gameInfo.uids && gameInfo.no === meta.gameNo ? gameInfo.uids.indexOf(uid) : -1;
    if (here && gs >= 0 && subs[gs] !== 'left' && meta.appVersion === APP_VERSION && running !== meta.gameNo && !joining && meta.phase === 'play') maybeJoin().catch(e => console.error('join', e));
    // I left the game but I'm still its host: the hand-off was lost because my connection was dead when I tapped Leave (v3.68). Again.
    if (here && gs >= 0 && subs[gs] === 'left' && amHost() && meta.phase === 'play' && !running && !joining && Date.now() - handOffAt > 3000) handOff();
    const t = Date.now(), phase = meta.phase, gi = gameInfo, playing = phase === 'play' && gi && gi.no === meta.gameNo;
    for (const u of new Set([...Object.values(seats), ...((gi && gi.uids) || []).map(x => ({ uid: x }))].map(x => x.uid).filter(Boolean))) { if (presence[u]) delete lostAt[u]; else lostAt[u] = lostAt[u] || t; }
    // I'm still looking at the last game's table, but the next game runs without me (my seat went while I was out of touch).
    if (here && conn && playing && gm && running && running !== gi.no && !joining && (meta.appVersion !== APP_VERSION || (!wantWatch && !gi.uids.includes(uid))) && !$('#play').classList.contains('hidden')) {
      dropTable(); watchingNow = false; open();
      toast(meta.appVersion !== APP_VERSION ? 'The next game runs on another version of the app: see below' : 'The next game started without you. Tap Take this seat on a bot to play, or watch the game.', 8000);
    }
    if (amHost() && playing) {
      for (let a = 0; a < 6; a++) {
        if (gi.kinds[a] !== 'human' || subs[a] || gi.uids[a] === uid || presence[gi.uids[a]]) { delete away[a]; continue; }
        away[a] = away[a] || t;
        if (t - away[a] >= graceFor(gi.uids[a])) { delete away[a]; Net.set(T + '/subs/' + a, 'gone').catch(() => {}); }
      }
      for (const [a, c] of Object.entries(claims)) handOver(+a, c);
      // A player who left on purpose (‹ Home) leaves the table: their seat becomes a bot's for the rest of the game.
      for (let a = 0; a < 6; a++) if (subs[a] === 'left' && gi.kinds[a] === 'human' && gi.uids[a] !== uid) toBot(a);
      // Make sure every player who gets middle cards can read them (a seat handed over around the kitty step).
      const g = hostG;
      if (g && g.kittyKeep && g.no === gi.no) for (const [s, ks] of [[g.bidder, g.kittyKeep.bidder], [g.partner, g.kittyKeep.partner]]) {
        const a = ab(s);
        if (a !== my && gi.kinds[a] === 'human' && kitSent[a] !== gi.uids[a]) { kitSent[a] = gi.uids[a]; Net.set(T + '/priv/' + a + '/kitty', { no: gi.no, ids: ids(ks) }).catch(() => { kitSent[a] = null; }); }
      }
    }
    // Between games: a player who has gone (closed the app, or ‹ Home) for GRACE leaves the table, so their seat is free.
    if (amHost() && phase !== 'play') {
      for (let a = 0; a < 6; a++) {
        const st = seats[a];
        if (!st || st.kind !== 'human' || st.uid === uid || presence[st.uid]) { delete seatAway[a]; continue; }
        seatAway[a] = seatAway[a] || t;
        if (t - seatAway[a] >= graceFor(st.uid)) { delete seatAway[a]; Net.remove(T + '/seats/' + a).catch(() => {}); }
      }
    }
    if (meta.hostUid && meta.hostUid !== uid && !presence[meta.hostUid]) {
      hostAway = hostAway || t;
      if (t - hostAway < graceFor(meta.hostUid)) return;
      // The first seated player who is here takes over (in the running game: the first one playing).
      const here = [0, 1, 2, 3, 4, 5].map(a => playing ? { kind: gi.kinds[a], uid: gi.uids[a] } : seats[a]).filter(s => s && s.kind === 'human' && presence[s.uid] && !(playing && subs[[0, 1, 2, 3, 4, 5].find(a => gi.uids[a] === s.uid)] === 'left'));
      if (here.length && here[0].uid === uid) { hostAway = 0; takeHost(meta.hostUid); }
    } else hostAway = 0;
    // Nobody is playing any more (every player left or dropped): end the game rather than let bots play bots.
    if (playing && (amHost() || !presence[meta.hostUid])) {
      const active = [0, 1, 2, 3, 4, 5].some(a => gi.kinds[a] === 'human' && !subs[a] && presence[gi.uids[a]] && presence[gi.uids[a]].ver === meta.appVersion && !(a === seatOf(uid) && $('#play').classList.contains('hidden')));
      if (active) emptySince = 0;
      else {
        const g2 = Math.max(GRACE, ...[0, 1, 2, 3, 4, 5].filter(a => gi.kinds[a] === 'human').map(a => graceFor(gi.uids[a])));
        emptySince = emptySince || t; if (t - emptySince >= g2) { emptySince = 0; endGame(false); }
      }
    } else emptySince = 0;
  }
  // The host leaves a running game: hand the host's job straight to another player who is here (no waiting for GRACE);
  // with nobody else playing, end it (bots don't play on their own).
  let handingOff = false, handOffAt = 0;
  async function handOff() {
    const gi = gameInfo;
    if (handingOff || !amHost() || !meta || meta.phase !== 'play' || !gi || gi.no !== meta.gameNo) return;
    const next = [0, 1, 2, 3, 4, 5].filter(a => gi.kinds[a] === 'human' && gi.uids[a] && gi.uids[a] !== uid && !subs[a] && presence[gi.uids[a]] && presence[gi.uids[a]].ver === APP_VERSION).map(a => gi.uids[a])[0];
    handOffAt = Date.now();
    if (!next) { await endGame(false); return; }
    handingOff = true;
    await Net.txn(T + '/meta', cur => cur && cur.hostUid === uid ? { ...cur, hostUid: next } : undefined).catch(e => console.warn('handOff', e)); // watch() tries again
    handingOff = false;
  }
  // The host has gone, or runs an older version: anyone with the newer app can take over the table (ends a running game).
  function hostStale() {
    if (!meta || !meta.hostUid || amHost()) return false;
    const p = presence[meta.hostUid];
    return !p || newer(APP_VERSION, p.ver || '0'); // (a present host on my version stamps the table's version itself)
  }
  async function takeTable() {
    const busy = meta && meta.phase === 'play';
    if (!(await confirm('Take over the table?', busy ? 'You become the host. The current game ends, and nobody wins or loses points.' : 'You become the host and can start the next game.', 'Take over'))) return;
    const old = meta.hostUid;
    let ok = false;
    await Net.txn(T + '/meta', cur => {
      if (!cur || cur.hostUid !== old) return undefined;
      ok = true;
      return { ...cur, hostUid: uid, appVersion: APP_VERSION, ...(cur.phase === 'play' ? { phase: 'over', ended: cur.gameNo } : {}) };
    }, true).catch(e => { ok = false; console.error('takeTable', e); toast('Couldn\'t take over: ' + String(e && (e.code || e.message)).slice(0, 80), 6000); });
    if (ok) { Net.update(T, { subs: null, claims: null }).catch(() => {}); toast('You\'re the host now'); }
  }
  async function takeHost(old) {
    await Net.txn(T + '/meta', cur => cur && cur.hostUid === old ? { ...cur, hostUid: uid } : undefined, true).catch(e => console.error('takeHost', e));
  }
  // Host: give a claimed bot seat to the watcher who asked.
  let handing = {};
  async function toBot(a) {
    if (handing[a]) return;
    handing[a] = true;
    const gi = gameInfo, all = Bots.list(), taken = new Set(gi.names.map(lc));
    const pool = all.map((b, i) => i).filter(i => !taken.has(lc(all[i].name)));
    const b = pool.length ? pool[Math.floor(Math.random() * pool.length)] : 0;
    const up = { ['game/kinds/' + a]: 'bot', ['game/uids/' + a]: '', ['game/names/' + a]: all[b].name, ['game/bots/' + a]: b,
      ['seats/' + a]: { kind: 'bot', name: all[b].name, bot: b }, ['subs/' + a]: null, ['priv/' + a]: null, ['actions/' + a]: null };
    await Net.update(T, up).catch(e => console.error('toBot', e));
    handing[a] = false;
  }
  async function handOver(a, c) {
    if (handing[a]) return;
    const gi = gameInfo, g = hostG;
    if (g && g.phase === 'kitty') return; // the middle cards are being handed out: next second
    const ok = c && gi && g && c.g === gi.no && gi.kinds[a] === 'bot' && !gi.uids.includes(c.uid) && c.ver === APP_VERSION;
    handing[a] = true;
    const up = { ['claims/' + a]: null };
    if (ok) {
      const s = v(a), kit = g.kittyKeep ? (s === g.bidder ? g.kittyKeep.bidder : s === g.partner ? g.kittyKeep.partner : null) : null;
      up['game/kinds/' + a] = 'human'; up['game/uids/' + a] = c.uid; up['game/names/' + a] = c.name;
      up['seats/' + a] = { kind: 'human', uid: c.uid, name: c.name };
      up['priv/' + a] = { no: gi.no, hand: ids(g.initialHands[s]), ...(kit ? { kitty: { no: gi.no, ids: ids(kit) } } : {}) };
      up['actions/' + a] = null;
    }
    await Net.update(T, up).catch(e => console.error('handOver', e));
    handing[a] = false;
  }

  function render() {
    if (!scr || scr.classList.contains('hidden') || !uid) return;
    const phase = meta ? meta.phase : 'lobby', mine = seatOf(uid), hostHere = meta && presence[meta.hostUid];
    const busy = phase === 'play';
    // A table version only matters while its host is here or a game runs (a host who went Home isn't hosting any more).
    const verBad = meta && meta.appVersion && meta.appVersion !== APP_VERSION && !amHost() && (hostHere || phase === 'play');
    // The host is here on my version but the table (or its running game) still says an older one: the host ends/restamps it.
    const hostVer = hostHere && hostHere.ver, oldGame = verBad && hostVer === APP_VERSION;
    const inGame = busy && gameInfo && gameInfo.uids && gameInfo.uids.includes(uid);
    const canClaim = busy && !inGame && !verBad && gameInfo && gameInfo.no === meta.gameNo;
    // Games come in sets of 3 (house rule); after a set the host chooses who sits out when more people want to play (Vincent, part C).
    const st = setNow(), setEnd = setDone();
    const setTxt = st ? (setEnd ? `set ${st.no} done` : `set ${st.no}, game ${st.k} of 3`) : '';
    const status = !meta ? 'Opening the table…' : busy ? (st ? `Set ${st.no}, game ${st.k} of 3 in progress` : `Game in progress`)
      : meta.gameNo ? `Between games${setTxt ? ' (' + setTxt + ')' : ''}` + (st && !setEnd ? ': same seats and partners until the set ends' : '') : 'Waiting for players';
    const seatEl = i => {
      const s = seats[i], me = s && s.uid === uid, bot = s && s.kind === 'bot';
      const online = s && !bot && presence[s.uid], sub = busy && s && !bot && subs[i];
      const asked = claims[i] || (busy && myClaim === i);
      const host = !!(s && !bot && meta && s.uid === meta.hostUid);
      return h('div', { class: 'ol-seat' + (me ? ' me' : '') + (s ? '' : ' empty') + (host ? ' host' : '') },
        host ? h('div', { class: 'ol-host' }, '👑 HOST') : null,
        h('div', { class: 'ol-av' }, !s ? '·' : bot || sub ? '🤖' : '👤'),
        h('div', { class: 'ol-nm' }, s ? (sub ? '🤖 for ' + s.name : s.name) : 'Empty seat'),
        h('div', { class: 'ol-sub' }, !s ? 'a bot plays here' : bot ? 'bot' : (me ? 'you' : sub === 'left' ? 'player · left' : online ? 'player' : 'player · offline') + ''),
        !busy && !me && (!s || bot) ? h('button', { class: 'btn sm', disabled: !!verBad, onclick: () => sit(i) }, 'Sit here') : null,
        canClaim && bot ? h('button', { class: 'btn sm', disabled: !!asked, onclick: () => claim(i) }, asked ? 'Asking…' : 'Take this seat') : null,
        !busy && me ? h('button', { class: 'btn sm ghost', onclick: stand }, 'Stand up') : null,
        !busy && !me && s && !bot && amHost() ? h('button', { class: 'btn sm ghost', onclick: () => kick(i, setEnd && watching.length) }, setEnd && watching.length ? 'Sit out' : 'Kick') : null);
    };
    const watching = Object.entries(presence).filter(([u]) => seatOf(u) < 0).map(([u, p]) => (p && p.name) || 'Guest');
    scr.innerHTML = '';
    scr.append(...[
      h('div', { class: 'ol-top' }, h('button', { class: 'btn sm ghost', onclick: close }, '‹ Home'), h('b', {}, '🌐 Online table')),
      h('div', { class: 'ol-status' }, status),
      verBad ? h('div', { class: 'ol-warn' }, oldGame
        ? (busy ? `This game was started on version ${meta.appVersion}, before the update, so it can't go on. The host ends it and starts a new one.` : `The host has updated to ${APP_VERSION} too: wait a moment.`)
        : hostVer && newer(APP_VERSION, hostVer)
        ? `The host has an older version (${hostVer}; you have ${APP_VERSION}). They need to close and reopen the app to update before you can play.`
        : newer(APP_VERSION, meta.appVersion) && !hostVer
        ? `This game was started on version ${meta.appVersion}; you have ${APP_VERSION}. It can't go on: end it and start a new one.`
        : newer(APP_VERSION, meta.appVersion)
        ? `The host has an older version (${meta.appVersion}; you have ${APP_VERSION}). They need to close and reopen the app to update before you can play.`
        : `This table runs version ${meta.appVersion}; you have ${APP_VERSION}. Update before playing.`) : null,
      verBad && newer(meta.appVersion, APP_VERSION) ? h('button', { class: 'btn gold', onclick: updateNow }, '⟳ Update now') : null,
      h('label', { class: 'ol-name' }, 'Your name ', h('input', { id: 'olName', maxlength: 14, value: myName(), placeholder: 'Name', onchange: e => setName(e.target.value) })),
      h('div', { class: 'ol-seats' }, [0, 1, 2, 3, 4, 5].map(seatEl)),
      h('div', { class: 'ol-watch' }, watching.length ? '👀 Watching: ' + watching.join(', ') : ''),
      setEnd && watching.length ? h('div', { class: 'ol-warn ol-set' }, amHost()
        ? `Set ${st.no} is done (see the Set ${st.no} row in the scores) and ${watching.length === 1 ? watching[0] + ' is' : watching.length + ' people are'} waiting to play. Tap Sit out on the players who give up their seat (Stand up for yourself), then the people waiting can sit down.`
        : `Set ${st.no} is done (see the Set ${st.no} row in the scores). The host chooses who sits out so the people waiting can play.`) : null,
      h('div', { class: 'ol-actions' },
        inGame && !verBad && meta.appVersion === APP_VERSION ? h('button', { class: 'btn gold', onclick: rejoin }, '↩ Back to the game') : null,
        busy && meta.appVersion !== APP_VERSION ? h('div', { class: 'ol-sub' }, `This game was started on version ${meta.appVersion}, so it can't go on: end it and start a new one.`) : null,
        inGame && amHost() && meta.appVersion === APP_VERSION ? h('div', { class: 'ol-sub' }, 'You\'re the host: the game waits while you\'re here.') : null,
        busy && (amHost() || !hostHere) ? h('button', { class: 'btn', onclick: () => endGame(true) }, '⏹ End this game') : null,
        hostStale() ? h('button', { class: 'btn gold', onclick: takeTable }, '👑 Take over the table') : null,
        hostStale() ? h('div', { class: 'ol-sub' }, !presence[meta.hostUid] ? 'The host has left.' : `The host runs an older version (${(presence[meta.hostUid] || {}).ver || meta.appVersion}).`) : null,
        inGame && !amHost() && meta.appVersion === APP_VERSION ? h('div', { class: 'ol-sub' }, 'A bot plays your hand while you\'re away.') : null,
        canClaim ? h('button', { class: 'btn gold', onclick: watchGame }, '👀 Watch the game') : null,
        canClaim ? h('div', { class: 'ol-sub' }, 'Game in progress: watch it (every hand stays face down), or take over a bot\'s seat and its hand.') : null,
        amHost() && !busy ? h('button', { class: 'btn gold', disabled: mine < 0, onclick: startGame }, mine < 0 ? 'Sit down to start' : (meta.gameNo ? '▶ Next game' : '▶ Start game')) : null,
        !amHost() && !busy && meta && !hostHere ? h('button', { class: 'btn', onclick: () => claimHost(true) }, 'Host has left: take over as host') : null,
        !amHost() && !busy && hostHere ? h('div', { class: 'ol-sub' }, `${(presence[meta.hostUid] || {}).name || 'The host'} starts the game. Empty seats get bots.`) : null),
      h('div', { class: 'ol-board' }, h('b', {}, '🏆 Table scores'), scoreTable(),
        amHost() && !busy && scores ? h('button', { class: 'btn sm ghost', onclick: resetScores }, 'Reset scores') : null),
      h('div', { class: 'ol-note' }, 'The host\'s phone deals and runs the bots, so it can see every hand. Play with friends.'),
      h('div', { class: 'version' }, 'Version ' + APP_VERSION)].filter(Boolean)); // same spot as on the home screen
  }

  /* ---------- Host: deal a game ---------- */
  let hostG = null;
  async function startGame() {
    const mine = seatOf(uid);
    if (!amHost() || mine < 0) return;
    const old = Object.values(seats).filter(s => s.kind === 'human' && s.uid !== uid && presence[s.uid] && presence[s.uid].ver !== APP_VERSION).map(s => s.name);
    if (old.length) { toast(`${old.join(', ')} must close and reopen the app to update first`); return; }
    // Bots fill the empty seats: a random draw of the bots not already at the table.
    // A player who has gone (closed the app) for longer than the grace loses their seat: a bot gets it. One who only just
    // dropped (locked phone, another app, a network blip) keeps it: they join when they're back, or a bot stands in (v3.62).
    const gone = i => seats[i] && seats[i].kind === 'human' && seats[i].uid !== uid && lostTooLong(seats[i].uid);
    // No bot shares a player's name (a player called Maz means no Maz bot at the table).
    const humans = new Set([0, 1, 2, 3, 4, 5].filter(i => seats[i] && seats[i].kind === 'human' && !gone(i)).map(i => lc(seats[i].name)));
    const clash = i => seats[i] && seats[i].kind === 'bot' && humans.has(lc(seats[i].name));
    const all = Bots.list(), taken = new Set([...humans, ...Object.values(seats).filter(s => s.kind === 'bot').map(s => lc(s.name))]);
    const pool = all.map((b, i) => i).filter(i => !taken.has(lc(all[i].name)));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const st = {};
    for (let i = 0; i < 6; i++) st[i] = (!gone(i) && !clash(i) && seats[i]) || (() => { const b = pool.shift(); return { kind: 'bot', name: all[b].name, bot: b }; })();
    // Vincent (v3.22, v3.29): everyone at the table (players and bots) gets a random seat when a set of 3 starts; the seats,
    // so the partners (opposite seats), stay the same for the set's 3 games. Someone joining mid-set takes the seat they sat in.
    const no = (meta.gameNo || 0) + 1, prevSet = meta.set, newSet = !prevSet || !(no > prevSet.start && no - prevSet.start < 3);
    const set = newSet ? { no: ((prevSet && prevSet.no) || 0) + 1, start: no } : prevSet;
    const vals = [0, 1, 2, 3, 4, 5].map(i => st[i]);
    if (newSet) for (let i = 5; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [vals[i], vals[j]] = [vals[j], vals[i]]; }
    vals.forEach((x, i) => { st[i] = x; });
    const dir = no % 2 ? 1 : -1, fb = (no - 1) % 6;
    my = vals.findIndex(x => x.kind === 'human' && x.uid === uid);
    for (let i = 0; i < 6; i++) { delete away[i]; const u = st[i].uid; if (u && u !== uid && !presence[u] && lostAt[u]) away[i] = lostAt[u]; } // the grace runs on, it doesn't start again
    hostG = Game.create({ dir, firstBidder: v(fb) }); hostG.no = no;
    const up = {};
    for (let i = 0; i < 6; i++) { up['seats/' + i] = st[i]; up['priv/' + i] = st[i].kind === 'human' ? { no, hand: ids(hostG.hands[v(i)]) } : null; up['actions/' + i] = null; }
    up.secret = { no, hands: [0, 1, 2, 3, 4, 5].map(i => ids(hostG.hands[v(i)])), kitty: ids(hostG.kitty) };
    up.log = null; up.subs = null; up.claims = null;
    up.game = { no, dir, fb, names: [0, 1, 2, 3, 4, 5].map(i => st[i].name), kinds: [0, 1, 2, 3, 4, 5].map(i => st[i].kind), uids: [0, 1, 2, 3, 4, 5].map(i => st[i].uid || ''), bots: [0, 1, 2, 3, 4, 5].map(i => st[i].kind === 'bot' ? st[i].bot : -1) };
    up.meta = { ...meta, set, phase: 'play', gameNo: no, appVersion: APP_VERSION, hostUid: uid, ended: null };
    await Net.update(T, up).catch(e => {
      // The server refused it (Firebase showed it here first, so this phone may already be at the table): back to the lobby.
      console.error('startGame', e);
      const denied = /permission/i.test(String(e && (e.code || e.message)));
      if (denied && !amHost()) { toast('Your connection dropped, so someone else is the host now', 6000); if (running === no) { dropTable(); hostG = null; open(); } return; }
      toast(denied ? 'The server refused to start the game (permission denied): check that the latest database rules are published' : 'Couldn\'t start the game: ' + String(e && (e.code || e.message)).slice(0, 80), 8000);
      if (running === no) { dropTable(); hostG = null; open(); }
    });
  }

  /* ---------- Every seated phone: join the running game ---------- */
  // Join (or rejoin) the running game I have a seat in. Not after leaving it on purpose, unless asked (force).
  // Take this phone away from its table. A join still on its way is called off: its waits were thrown away with the table, so it
  // could never finish, and `joining` would keep this phone out of every later game (v3.64).
  let joinNo = 0;
  const callOffJoin = () => { joinNo++; joining = false; };
  function dropTable() { callOffJoin(); PlayMode.stop(); gameOffs.forEach(f => f()); gameOffs = []; waiters = []; running = 0; }
  async function maybeJoin(force) {
    const gi = gameInfo;
    if (!gi || !meta || gi.no !== meta.gameNo || joining || !here) return; // !here: gone Home (e.g. just after asking for a bot's seat)
    const s = gi.uids.indexOf(uid), late = meta.phase === 'over' && force && s >= 0 && !!gm && missedEnd(gi.no); // late: only to see how it ended
    if (meta.phase !== 'play' && !late) return;
    if (running === gi.no && !(watchingNow && s >= 0)) return; // a watcher who was just given a seat joins as a player
    const w = s < 0;
    if (w && !wantWatch) return; // in the lobby, not watching
    if (!w && subs[s] === 'left' && !force) { render(); return; }
    if (meta.appVersion !== APP_VERSION) { render(); return; }
    running = gi.no; joining = true; myClaim = -1;
    const mine = ++joinNo, off = () => mine !== joinNo; // off = called off, or another join has started since
    // Freeze the table on show: if it went on playing while this one loads, it would take moves from the new game's log and
    // the new table would start out of step (v3.62).
    PlayMode.stop();
    try {
    gameOffs.forEach(f => f()); gameOffs = []; waiters = [];
    // A watcher sees the table from the first player's seat (else seat 0), every hand face down.
    watchingNow = w;
    if (!w) wantWatch = false; // I have a seat now: losing it later must not turn me into a watcher without a word (v3.62)
    gm = { ...gi }; my = w ? Math.max(0, gi.kinds.indexOf('human')) : s; isHost = !w && !late && meta.hostUid === uid; n = 0; log = []; actions = {}; priv = null; logLoaded = false; sent = {}; claims = {}; kitSent = {};
    // A new host's own copy of meta says "host" before the server has agreed (the takeover transaction is still on its way),
    // so a host-only listener started now can be refused once; keep trying while this game runs (v3.24: the game froze).
    const keep = (path, cb) => {
      const no = gi.no; let off = null, dead = false;
      const go = () => { if (dead || running !== no) return; off = Net.on(path, cb, () => { off = null; setTimeout(go, 1000); }); };
      go(); return () => { dead = true; off && off(); };
    };
    gameOffs.push(Net.on(T + '/log', x => { log = Array.isArray(x) ? x : x ? Object.keys(x).sort((a, b) => a - b).map(k => x[k]) : []; logLoaded = true; checkSent(); poke(); }));
    if (isHost) {
      gameOffs.push(keep(T + '/actions', x => { actions = toObj(x); poke(); }));
      gameOffs.push(keep(T + '/claims', x => { claims = toObj(x); render(); }));
    }
    else if (!w) gameOffs.push(keep(T + '/priv/' + my, x => { priv = x; poke(); }));
    if (!w && subs[s]) await Net.remove(T + '/subs/' + s).catch(() => {}); // I'm back: no bot for me
    if (off()) return;
    await until(() => logLoaded || undefined);
    if (off()) return;
    let g;
    if (isHost && hostG && hostG.no === gi.no) g = hostG;
    else if (isHost) { // I took over as host: the whole deal is in secret
      let sec = null;
      for (let k = 0; k < 10 && !sec && amHost() && !off(); k++) { sec = await Net.get(T + '/secret').catch(() => null); if (!sec) await new Promise(r => setTimeout(r, 1000)); }
      if (off()) return;
      if (!amHost()) { running = 0; return; } // somebody else is the host after all: watch() joins again as a player
      if (!sec || sec.no !== gi.no) throw new Error('no secret for game ' + gi.no);
      g = Game.create({ dir: gi.dir, firstBidder: v(gi.fb) });
      g.hands = [0, 1, 2, 3, 4, 5].map(k => Engine.sortCards(sec.hands[ab(k)].map(card)));
      g.initialHands = g.hands.map(x => x.slice());
      g.kitty = sec.kitty.map(card); g.dealOrder = null;
    }
    else {
      const p = w ? null : await until(() => priv && priv.no === gi.no ? priv : undefined);
      if (off()) return;
      g = Game.create({ dir: gi.dir, firstBidder: v(gi.fb) });
      g.hands = [0, 1, 2, 3, 4, 5].map(k => k || w ? ph(17) : Engine.sortCards(p.hand.map(card)));
      g.initialHands = g.hands.map(x => x.slice());
      g.kitty = ph(6); g.dealOrder = null;
    }
    if (isHost) { g.no = gi.no; hostG = g; }
    const all = Bots.list();
    const names = gmNames = [0, 1, 2, 3, 4, 5].map(k => gi.names[ab(k)]);
    const bots = [1, 2, 3, 4, 5].map(k => gi.kinds[ab(k)] === 'bot' ? all[gi.bots[ab(k)]] || all.find(b => b.name === gi.names[ab(k)]) || all[0] : null);
    $('#online').classList.add('hidden');
    document.querySelectorAll('.modal-bg').forEach(e => e.remove());
    PlayMode.startNet({ g, names, bots, net: api, gameNo: gi.no });
    } catch (e) { if (off()) return; running = 0; throw e; } finally { if (!off()) joining = false; }
    ended(); // called off while I was joining
  }
  const same = v => JSON.stringify(v == null ? null : v); // moves compared
  // Host: the move seat a sent for log entry i, if it still counts. A player who made two moves in a row while out of touch made the
  // second without knowing the first was replaced by a bot's: then it doesn't count (their phone catches up and asks them again).
  function sentMove(a, i, t) {
    const all = actions[a], q = all && all[i];
    if (!q || q.g !== gm.no || q.t !== t) return null;
    for (let m = q.k; m < i; m++) { const p = all[m]; if (!p || p.g !== gm.no || !log[m] || same(p.v) !== same(log[m].v)) return null; }
    return q;
  }
  // A move I sent came back in the log as something else (a bot played for me while I was away): catch up again.
  function checkSent() {
    for (const i of Object.keys(sent)) {
      const e = log[i];
      if (!e || e.g !== gm.no) continue;
      const ok = same(e.v) === sent[i];
      delete sent[i];
      if (!ok) { setTimeout(() => restart('A bot played for you while you were away: catching up'), 0); return; }
    }
  }

  /* ---------- The game log (what play.js calls) ---------- */
  // w: a bot's reason (play.js keeps it for replays and bug reports)
  function pushLog(t, s, val, why) { const e = { t, s: ab(s), g: gm.no }; if (val != null) e.v = val; if (why) e.w = why; Net.set(T + '/log/' + n, e); n++; }
  // Wait for log entry n (clients).
  async function nextLog() { const i = n; const e = await until(() => log[i] && log[i].g === gm.no ? log[i] : undefined); n++; return e; }
  const api = {
    get host() { return isHost; },
    get watching() { return watchingNow; },
    get atTable() { return here; }, // still at the online table (lobby or game), not gone Home
    scoreTable,
    // A bot plays this seat (a bot seat, or a bot standing in for a player who is away).
    isBot: s => gm.kinds[ab(s)] === 'bot' || !!subs[ab(s)],
    isHost: s => !!meta && !!gm && gm.uids[ab(s)] === meta.hostUid && gm.kinds[ab(s)] === 'human',
    // The next move is already in the log (rejoining / new host): play.js takes it from there, at full speed.
    catching: () => !!(log[n] && log[n].g === gm.no),
    // Joining a game that's already under way (or seen here before): don't shuffle and deal the cards again.
    skipDeal() { const r = dealtNo === gm.no || log.some(e => e && e.g === gm.no); dealtNo = gm.no; return r; },
    // The name on a seat: "🤖 for Ann" while a bot plays for a player who is away.
    // The host can kick another player during the game: a bot plays their hand from now on (v3.25).
    canKick: s => isHost && !!gm && !!meta && meta.phase === 'play' && gm.kinds[ab(s)] === 'human' && gm.uids[ab(s)] !== uid,
    async kick(s) {
      const a = ab(s), nm = gm.names[a], u = gm.uids[a];
      if (!(await confirm('Kick ' + nm + '?', 'A bot plays ' + nm + '\'s hand for the rest of this game, and ' + nm + ' goes back to the lobby.', 'Kick'))) return;
      if (!api.canKick(s) || gm.uids[a] !== u) return;
      await toBot(a); toast(nm + ' was kicked: a bot plays their hand');
    },
    botSeat: s => !!gm && gm.kinds[ab(s)] === 'bot', // a real bot (isBot is also true while a bot stands in for a player)
    label: s => { const a = ab(s); return gm.kinds[a] === 'bot' ? gm.names[a] : subs[a] ? '🤖 for ' + gm.names[a] : gm.names[a]; },
    // My own move (already applied on this phone).
    mine(t, val) {
      if (isHost) pushLog(t, 0, val);
      else {
        // Each move has its own place: with one place per seat, my second move in a row (bid 7 then the middle cards, or those then
        // the first lead) wiped out the first if the host hadn't read it yet, and the game stood still (v3.68).
        // k = how much of the log I had seen; my moves from k on were made without knowing what was logged for them.
        let k = n; while (k > 0 && !(log[k - 1] && log[k - 1].g === gm.no)) k--;
        sent[n] = same(val); Net.set(T + '/actions/' + my + '/' + n, { n, t, g: gm.no, k, v: val == null ? null : val }); n++; checkSent();
      }
    },
    // Another seat's move: the host plays bots / waits for players and logs it; other phones read it from the log.
    // before(val) runs on the host before the move is logged (used to send the middle cards privately).
    async other(t, s, botFn, before) {
      let val;
      api.why = '';
      if (api.catching()) { const e = log[n]; n++; api.why = e.w || ''; return e.v == null ? null : e.v; } // already played (catching up)
      if (isHost) {
        if (gm.kinds[ab(s)] === 'bot') val = botFn();
        else {
          const i = n, a = ab(s);
          // the player's move, or a bot's if they are away (or go away while we wait)
          const x = await until(() => { const q = sentMove(a, i, t); return q ? q : subs[a] || gm.kinds[a] === 'bot' ? { bot: true } : undefined; });
          if (n !== i) return null; // the table was restarted meanwhile
          val = x.bot ? botFn() : x.v == null ? null : x.v;
        }
        if (before) await before(val);
        pushLog(t, s, val, api.why);
        return val;
      }
      const e = await nextLog();
      api.why = e.w || '';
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
        endNo = gm.no;
        pushLog('end', 0, { hands: [0, 1, 2, 3, 4, 5].map(a => ids(g.initialHands[v(a)])), kitty: ids(g.kitty) });
        addScores(g);
        Net.update(T + '/meta', { phase: 'over' });
        // Players who left the game (‹ Home) leave the table too: their seats are free again.
        for (let a = 0; a < 6; a++) if (subs[a] === 'left' && seats[a] && seats[a].uid === gm.uids[a]) Net.remove(T + '/seats/' + a).catch(() => {});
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
    // Back to the lobby in the middle of a game: a bot plays for me until I come back (↩ Back to the game).
    lobby() {
      const leaving = !watchingNow && meta && meta.phase === 'play' && gm && gm.no === meta.gameNo;
      wantWatch = false; watchingNow = false; callOffJoin();
      running = 0; // not at the table any more: taking a seat again joins afresh (and a host change doesn't pull me back in)
      if (leaving) { Net.set(T + '/subs/' + my, 'left').catch(() => {}); handOff(); }
      open();
    },
    next() { startGame(); },
    // The host ends the game for everyone from the table (‹ → End game).
    endHere() { running = 0; endGame(false); open(); },
  };

  return { open, api };
})();
