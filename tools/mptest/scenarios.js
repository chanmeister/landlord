/* Multiplayer connectivity scenarios. Each one gets an empty table and fresh phones (new anonymous users).
   t = the world (lib.js T): t.phone(name, {ver, grace, away}), t.waitFor, t.ok, t.gameEnds, t.logOk. */
const { db, sleep, APP_VERSION } = require('./lib');

const log = async () => { const l = await db.get('log'); return Array.isArray(l) ? l.filter(Boolean) : Object.values(l || {}); };
const waitLog = (t, k, what) => t.waitFor(async () => (await log()).length >= k, 60000, what || `log reaches ${k} moves`);
const meta = () => db.get('meta');
const game = () => db.get('game');
const inPlay = async () => (await log()).some(e => e.t === 'play'); // past the bidding and middle cards
// Open phones, sit them at seats 0.. in order (the first to open hosts), returns them.
async function table(t, names, o = {}) {
  const ps = [];
  for (const [i, nm] of names.entries()) { const p = await t.phone(nm, o[nm]).open(); await p.sit(i); ps.push(p); }
  await t.waitFor(async () => (await meta() || {}).hostUid === await ps[0].uid(), 8000, names[0] + ' hosts');
  return ps;
}
async function startAll(t, ps, auto = {}) {
  // the first phone bids at least 3 when it can, so a game never ends in an all-pass auto-win (no plays to wait for)
  for (const [i, p] of ps.entries()) await p.auto(true, Object.assign(i === 0 ? { bid: 'min' } : {}, auto[p.name] || {}));
  await ps[0].start();
  await t.waitFor(async () => (await meta() || {}).phase === 'play', 10000, 'game starts');
  await t.waitFor(async () => (await Promise.all(ps.map(p => p.atTable()))).every(Boolean), 20000, 'every player at the table');
}
// v3.22: seats are shuffled at each game start, so find a player's seat by uid
const seatOf = async p => (await game()).uids.indexOf(await p.uid());
const botSeat = async () => (await game()).kinds.indexOf('bot');
const noJoinedToast = async (t, p, who) => { const ts = await p.toasts(); t.ok(!ts.some(x => x.includes(who + ' joined')), `${p.name} saw no false "${who} joined" toast (${JSON.stringify(ts)})`); };
// Watchers (part C): a watcher sees the table from the first human seat in game order.
const viewSeat = async () => (await game()).kinds.indexOf('human');
async function watchNow(t, w) {
  await w.clickText('.ol-actions button', /Watch the game/, 15000);
  await t.waitFor(() => w.atTable(), 15000, w.name + ' sees the table');
  t.ok(await w.ev(() => /watching/.test(document.getElementById('pTitle').textContent)), w.name + "'s title says watching");
}
// A watcher's ‹ at the table: straight back to the lobby (no Leave dialog)
const watcherBack = async (t, w) => { await w.ev(() => document.querySelector('#play .topbar .icon-btn[aria-label="Home"]').click()); await t.waitFor(() => w.screen().then(s => s === 'online'), 8000, w.name + ' back in the lobby'); };
// The name a watcher's table shows on the seat it views from (seat 0, bottom)
const viewName = w => w.ev(() => { const e = document.querySelector('#meWho > span:nth-child(2)'); return e ? e.textContent : null; });
const faceDown = w => w.ev(() => ({ backs: document.querySelectorAll('#hand > .card.back').length, faces: document.querySelectorAll('#hand > .card:not(.back)').length }));
// Start until `who` holds the first human seat (the one watchers view from): the host ends and restarts while the shuffle says otherwise.
async function startViewedBy(t, ps, who) {
  for (let k = 0; k < 8; k++) {
    await startAll(t, ps);
    if (await viewSeat() === await seatOf(who)) return;
    await ps[0].auto(false); await ps[0].leaveGame('End');
    await t.waitFor(async () => (await meta()).phase !== 'play', 8000, 'game ended');
    await db.patch('meta', { set: null }); // a new set, so the next start shuffles again
    await t.waitFor(async () => (await Promise.all(ps.map(p => p.screen()))).every(s => s === 'online'), 10000, 'everyone in the lobby');
  }
  throw new Error(who.name + ' never got the first human seat');
}

module.exports = [

  /* ---------- Basics ---------- */
  ['solo host plays a full game against 5 bots, then the next game rotates', async t => {
    const [a] = await table(t, ['Ann']);
    await startAll(t, [a]);
    const g1 = await game();
    t.ok(g1.no === 1 && g1.dir === 1 && g1.fb === 0, 'game 1: dir 1, first bidder seat 0');
    t.ok(g1.kinds.filter(k => k === 'bot').length === 5, '5 bots fill the empty seats');
    t.ok(new Set(g1.names.map(n => n.toLowerCase())).size === 6, 'six different names');
    await t.gameEnds([a]); await t.logOk();
    await a.clickText('.modal button', /^Next game$/, 15000);
    await t.waitFor(async () => (await game() || {}).no === 2, 10000, 'game 2 starts');
    const g2 = await game();
    t.ok(g2.dir === -1 && g2.fb === 1, 'game 2: direction flips, first bidder moves on');
    await t.gameEnds([a]); await t.logOk();
  }],

  ['two players: both phones see the same game and result', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    await startAll(t, ps);
    const nA = await ps[0].seatNames(), nB = await ps[1].seatNames();
    t.ok(nA.length === 5 && nB.length === 5, 'five other seats on each table');
    t.ok(nA.includes('Ben') && nB.includes('Ann'), 'each phone shows the other player');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['full table: six players on six phones, every hand private', async t => {
    const ps = await table(t, ['Ann', 'Ben', 'Cat', 'Dan', 'Eve', 'Fay']);
    await startAll(t, ps);
    const g = await game();
    t.ok(g.kinds.every(k => k === 'human'), 'no bots at a full table');
    const [a, b] = ps;
    const sb = await seatOf(b), other = [0, 1, 2, 3, 4, 5].filter(i => i !== sb), hs = await seatOf(a);
    // the security rules: a player reads only their own cards; only the host reads the deal and the moves
    t.ok(await b.tryRead('table/priv/' + sb) === 'ok', 'Ben reads his own hand');
    for (const p of ['table/priv/' + other[0], 'table/priv/' + other[4], 'table/secret', 'table/actions', 'table/claims'])
      t.ok(/permission/i.test(await b.tryRead(p)), `Ben can't read ${p}`);
    t.ok(await a.tryRead('table/priv/' + other[2]) === 'ok' && await a.tryRead('table/secret') === 'ok', 'the host reads every hand');
    for (const [p, v] of [['table/log/999', { t: 'x' }], ['table/actions/' + other[1], { n: 0 }], ['table/game/no', 9], ['table/subs/' + other[1], 'gone'], ['table/meta/phase', 'over'], ['table/seats/' + other[1], null], ['table/priv/' + sb + '/hand', [1]]])
      t.ok(/permission/i.test(await b.tryWrite(p, v)), `Ben can't write ${p}`);
    t.ok(await b.tryWrite('table/subs/' + sb, null) === 'ok', 'Ben may clear his own sub');
    await t.gameEnds(ps, 300000); await t.logOk();
  }],

  ['watchers: listed in the lobby, not pulled into the game, and blocked by the rules', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w1 = await t.phone('Wes').open(), w2 = await t.phone('Wyn').open();
    await t.waitFor(async () => /Watching: .*Wes.*Wyn|Watching: .*Wyn.*Wes/.test(await ps[0].lobbyText()), 8000, 'host lobby lists both watchers');
    await startAll(t, ps);
    await sleep(2000);
    t.ok(await w1.screen() === 'online' && await w2.screen() === 'online', 'watchers stay in the lobby');
    t.ok(/game 1 of 3 in progress/.test(await w1.lobbyText()), 'watcher sees the game in progress');
    const rd = await w1.tryRead('table/priv/' + await seatOf(ps[1]));
    t.ok(/permission/i.test(rd), "a watcher can't read a hand: " + rd);
    t.ok(/permission/i.test(await w1.tryWrite('table/seats/' + await botSeat(), { kind: 'human', uid: await w1.uid(), name: 'Wes' })), "a watcher can't sit mid-game");
    t.ok(/permission/i.test(await w1.tryWrite('table/claims/' + await seatOf(ps[1]), { uid: await w1.uid(), name: 'Wes' })), "a watcher can't claim a player's seat");
    await t.gameEnds(ps);
  }],

  ['a watcher takes over a bot seat mid-game and plays it to the end', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    await w.auto(true);
    const k3 = await botSeat();
    await w.claim(k3);
    await t.waitFor(async () => (await game()).uids[k3] === await w.uid(), 15000, 'bot seat handed to Wes');
    await t.waitFor(() => w.atTable(), 20000, 'Wes at the table');
    t.ok((await game()).kinds[k3] === 'human' && (await db.get('seats/' + k3)).name === 'Wes', 'the seat is Wes now');
    await t.waitFor(async () => (await ps[0].seatNames()).includes('Wes'), 8000, "Ann's table shows Wes");
    await t.waitFor(async () => (await ps[0].toasts()).some(x => /Wes joined/.test(x)), 8000, 'Ann told Wes joined');
    await t.gameEnds([...ps, w]); await t.logOk();
  }],

  ['two watchers claim the same bot seat at once: exactly one gets it', async t => {
    const [a] = await table(t, ['Ann']);
    const w1 = await t.phone('Wes').open(), w2 = await t.phone('Wyn').open();
    await startAll(t, [a]);
    await waitLog(t, 3);
    const k4 = await botSeat();
    await w1.waitFor(() => w1.seatBtn(k4, 'Take this seat'), 10000, 'Wes can claim'); await w2.waitFor(() => w2.seatBtn(k4, 'Take this seat'), 10000, 'Wyn can claim');
    await Promise.all([w1.claim(k4), w2.claim(k4)]);
    await t.waitFor(async () => (await game()).kinds[k4] === 'human', 15000, 'seat handed over');
    await sleep(3000);
    const g = await game(), u1 = await w1.uid(), u2 = await w2.uid();
    t.ok([u1, u2].includes(g.uids[k4]) && g.uids.filter(u => u === u1 || u === u2).length === 1, 'exactly one watcher seated');
    const winner = g.uids[k4] === u1 ? w1 : w2, loser = winner === w1 ? w2 : w1;
    await winner.auto(true);
    t.ok(await loser.screen() === 'online', 'the other stays watching');
    t.ok(!(await db.get('claims')), 'claims cleared');
    await t.gameEnds([a, winner]);
  }],

  /* ---------- Dropping out and coming back ---------- */
  ['a player drops (offline) mid-game: a bot stands in after the grace, they rejoin and catch up', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sb = await seatOf(b);
    await b.offline(true);
    await sleep(1000);
    t.ok(!(await db.get('subs/' + sb)), 'no bot before the grace');
    await t.waitFor(async () => await db.get('subs/' + sb) === 'gone', 15000, 'Ben marked gone');
    await t.waitFor(async () => (await a.seatNames()).some(n => n === '🤖 for Ben'), 8000, 'Ann sees "🤖 for Ben"');
    const k = (await log()).length;
    await waitLog(t, k + 3, 'the game goes on without Ben');
    await b.offline(false);
    await t.waitFor(async () => !(await db.get('subs/' + sb)), 20000, "Ben's sub cleared when he's back");
    await t.waitFor(() => b.atTable(), 20000, 'Ben back at the table');
    await noJoinedToast(t, a, 'Ben');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['a player reloads the page mid-game: back in the same seat, no re-deal, no seat change', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sb = await seatOf(b);
    await b.reopen(); await b.auto(true);
    await t.waitFor(() => b.atTable(), 20000, 'Ben rejoins on opening the lobby');
    t.ok(!(await db.get('subs/' + sb)), 'no sub for a quick reload');
    t.ok((await game()).uids[sb] === await b.uid(), 'Ben keeps his seat (same device user)');
    await noJoinedToast(t, a, 'Ben');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['switching apps (page hidden) gets the long grace before a bot steps in', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sb = await seatOf(b);
    await b.hide(true);
    await t.waitFor(async () => ((await db.get('presence/' + await b.uid())) || {}).away === true, 5000, 'presence says away');
    await b.offline(true);
    await sleep(3000 + 3000); // past the normal grace (3 s)
    t.ok(!(await db.get('subs/' + sb)), 'no bot after the short grace while away');
    await t.waitFor(async () => await db.get('subs/' + sb) === 'gone', 15000, 'bot after the away grace (8 s)');
    await b.offline(false); await b.hide(false);
    await t.waitFor(() => b.atTable(), 25000, 'Ben back at the table');
    await t.waitFor(async () => !(await db.get('subs/' + sb)), 15000, 'sub cleared');
    await t.gameEnds(ps);
  }],

  ['a second tab of the same browser closing does not take the player off the table', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    const u = await b.uid();
    const tab2 = await b.ctx.newPage();
    await tab2.goto(b.url); await tab2.waitForFunction(() => typeof Online !== 'undefined');
    await tab2.evaluate(() => Online.open());
    await sleep(2500);
    await tab2.close();
    await sleep(500);
    await t.waitFor(async () => !!(await db.get('presence/' + u)), 6000, "Ben's presence restored by the first tab");
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sb = await seatOf(b);
    await sleep(4000);
    t.ok(!(await db.get('subs/' + sb)), 'no bot for Ben');
    await t.gameEnds(ps);
  }],

  ['a player leaves on purpose (‹ Leave): a real bot takes the seat; they take it back', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sb = await seatOf(b);
    await b.auto(false);
    await b.leaveGame('Leave');
    await t.waitFor(async () => (await game()).kinds[sb] === 'bot', 10000, "Ben's seat becomes a bot's");
    const g = await game();
    t.ok(!g.uids[sb] && g.names[sb] !== 'Ben' && new Set(g.names.map(n => n.toLowerCase())).size === 6, 'a new bot, not a duplicate name');
    t.ok(await b.screen() === 'online', 'Ben is in the lobby');
    await t.waitFor(async () => (await a.toasts()).some(x => /bot plays for Ben/.test(x)), 8000, 'Ann told a bot plays for Ben');
    await sleep(1500);
    await noJoinedToast(t, a, g.names[sb].replace(/-bot$/, ''));
    await noJoinedToast(t, a, 'Ben');
    await b.auto(true);
    await b.claim(sb);
    await t.waitFor(async () => (await game()).uids[sb] === await b.uid(), 15000, 'Ben has his seat again');
    await t.waitFor(() => b.atTable(), 20000, 'Ben at the table');
    await t.waitFor(async () => (await a.toasts()).some(x => /Ben joined/.test(x)), 8000, 'Ann told Ben joined');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['a player goes Home mid-game: seat to a bot, and free for the next game', async t => {
    const ps = await table(t, ['Ann', 'Ben', 'Cat']); const [a, b, c] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sc = await seatOf(c);
    await c.auto(false); await c.leaveGame('Leave');
    await t.waitFor(() => c.screen().then(s => s === 'online'), 8000, 'Cat in the lobby');
    await c.homeFromLobby();
    await t.waitFor(async () => !(await db.get('presence/' + await c.uid())), 5000, 'Cat off the table (presence removed)');
    await t.waitFor(async () => (await game()).kinds[sc] === 'bot', 10000, "Cat's seat is a bot's");
    await t.gameEnds([a, b]);
    await t.waitFor(async () => { const s = await db.get('seats/' + sc); return !s || s.kind === 'bot'; }, 10000, "Cat's seat free after the game");
  }],

  /* ---------- Host switching ---------- */
  ['the host leaves during the bidding: another player hosts at once and the game goes on', async t => {
    const o = { grace: 30 }; // a long grace: the hand-off must not wait for it
    const ps = await table(t, ['Ann', 'Ben', 'Cat'], { Ann: o, Ben: o, Cat: o }); const [a, b, c] = ps;
    await startAll(t, ps, { Ann: { on: false } });
    await t.waitFor(() => a.ev(() => [...document.querySelectorAll('.bidbtn')].some(b => b.offsetParent !== null)), 20000, "Ann's turn to bid");
    const sa = await seatOf(a), t0 = Date.now();
    await a.leaveGame('Leave');
    const ub = await b.uid(), uc = await c.uid();
    await t.waitFor(async () => [ub, uc].includes((await meta()).hostUid), 8000, 'Ben or Cat hosts');
    t.ok(Date.now() - t0 < 8000, 'hand-off without waiting for the grace');
    await t.waitFor(async () => (await game()).kinds[sa] === 'bot', 10000, "Ann's seat becomes a bot's");
    await t.waitFor(async () => (await log()).length >= 1, 20000, 'the bidding goes on');
    t.ok(await a.screen() === 'online', 'Ann is in the lobby');
    await t.gameEnds([b, c]); await t.logOk();
  }],

  ['the host leaves while picking the middle cards: the new host finishes the game', async t => {
    const o = { grace: 30 };
    const ps = await table(t, ['Ann', 'Ben'], { Ann: o, Ben: o }); const [a, b] = ps;
    await startAll(t, ps, { Ann: { bid: 'max', kitty: 0 } }); // Ann bids first (seat 0) and bids 7; she never picks
    await t.waitFor(() => a.ev(() => [...document.querySelectorAll('.panel .btn.sm')].some(b => b.offsetParent !== null && b.textContent.trim() === '2')), 60000, 'Ann picks the middle cards');
    await a.auto(false);
    await a.leaveGame('Leave');
    await t.waitFor(async () => (await meta()).hostUid === await b.uid(), 8000, 'Ben hosts');
    await t.waitFor(async () => (await log()).some(e => e.t === 'kitty'), 20000, 'a bot picks the middle cards for Ann');
    await t.gameEnds([b]); await t.logOk();
  }],

  ['a player leaves while their partner picks the middle cards, then takes the seat back', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps, { Ben: { bid: 'max', kitty: 0 } }); // Ben bids 7 and stalls at the pick (Ann passes)
    await t.waitFor(() => b.ev(() => [...document.querySelectorAll('.panel .btn.sm')].some(b => b.offsetParent !== null && b.textContent.trim() === '2')), 60000, 'Ben picks the middle cards');
    const sb = await seatOf(b);
    await b.auto(false); await b.leaveGame('Leave');
    await t.waitFor(async () => (await game()).kinds[sb] === 'bot', 10000, "Ben's seat becomes a bot's");
    await t.waitFor(async () => (await log()).some(e => e.t === 'kitty'), 20000, 'the bot picks');
    await b.auto(true, { kitty: 2 }); await b.claim(sb);
    await t.waitFor(() => b.atTable(), 20000, 'Ben back at the table with his hand and middle cards');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['the host drops (offline) mid-game: the next player takes over after the grace; the old host comes back as a player', async t => {
    const ps = await table(t, ['Ann', 'Ben', 'Cat']); const [a, b, c] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sa = await seatOf(a);
    await a.offline(true);
    const ub = await b.uid(), uc = await c.uid();
    await t.waitFor(async () => [ub, uc].includes((await meta()).hostUid), 20000, 'Ben or Cat (first player here in seat order) hosts');
    t.ok((await meta()).phase === 'play', 'the game keeps going');
    await t.waitFor(async () => await db.get('subs/' + sa) === 'gone', 15000, 'a bot plays for Ann');
    const k = (await log()).length;
    await waitLog(t, k + 3, 'moves after the takeover');
    await a.offline(false);
    await t.waitFor(async () => !(await db.get('subs/' + sa)), 25000, 'Ann back');
    await t.waitFor(() => a.atTable(), 20000, 'Ann at the table as a player');
    t.ok([ub, uc].includes((await meta()).hostUid), 'the new host stays host');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['host change twice in one game (Ann drops, then the new host leaves): the last player finishes as host', async t => {
    const ps = await table(t, ['Ann', 'Ben', 'Cat']); const [a, b, c] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    await a.offline(true);
    const ub = await b.uid(), uc = await c.uid();
    await t.waitFor(async () => [ub, uc].includes((await meta()).hostUid), 20000, 'Ben or Cat hosts');
    const h1 = (await meta()).hostUid === ub ? b : c, last = h1 === b ? c : b;
    await waitLog(t, (await log()).length + 2);
    await h1.auto(false); await h1.leaveGame('Leave');
    await t.waitFor(async () => (await meta()).hostUid === await last.uid(), 10000, last.name + ' hosts');
    await t.gameEnds([last]); await t.logOk();
    await a.offline(false);
  }],

  ['the host closes the app between games: the next phone in the lobby adopts the table', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await t.gameEnds(ps);
    await b.clickText('.modal button', /^Home$/); // back to the lobby
    await t.waitFor(() => b.screen().then(s => s === 'online'), 8000, 'Ben in the lobby');
    const ua = await a.uid();
    await a.closePage();
    await t.waitFor(async () => (await meta()).hostUid === await b.uid(), 15000, 'Ben adopts the table');
    t.ok(!/older version|runs version/.test(await b.lobbyText()), 'no version warning');
    await t.waitFor(async () => !Object.values(await db.get('seats') || {}).some(x => x && x.uid === ua), 15000, "Ann's seat freed after the grace"); // seats shuffle each game: find hers by uid
    await b.start();
    await t.waitFor(async () => (await game()).no === 2, 10000, 'Ben starts game 2');
    await t.gameEnds([b]);
  }],

  ['"Take over the table" from a host on an older version (ends their running game)', async t => {
    const a = await t.phone('Ann', { ver: '3.00' }).open(); await a.sit(0);
    await t.waitFor(async () => (await meta() || {}).hostUid === await a.uid(), 8000, 'Ann hosts at 3.00');
    await startAll(t, [a]);
    const b = await t.phone('Ben').open();
    await t.waitFor(async () => /older version/.test(await b.lobbyText()), 8000, 'Ben told the host is older');
    await b.clickText('.ol-actions button', /Take over the table/);
    await b.confirmModal(/^Take over$/);
    await t.waitFor(async () => (await meta()).hostUid === await b.uid(), 8000, 'Ben hosts');
    const m = await meta();
    t.ok(m.appVersion === APP_VERSION && m.phase === 'over' && m.ended === 1, 'table at the new version, old game ended');
    await t.waitFor(() => a.screen().then(s => s === 'online'), 10000, "Ann's phone back in the lobby");
    t.ok((await a.toasts()).some(x => /game was ended/.test(x)), 'Ann told the game was ended');
    // Ann (still on 3.00) blocks a new game while she's seated and here: she closes the app, her seat frees after the grace
    const ua = await a.uid(); await a.closePage();
    await t.waitFor(async () => !Object.values(await db.get('seats') || {}).some(s => s && s.uid === ua), 15000, "Ann's seat freed");
    await b.sit(1); await b.auto(true); await b.start();
    await t.waitFor(async () => (await meta()).phase === 'play', 8000, 'Ben starts a game');
  }],

  ['"Host has left: take over as host" between games', async t => {
    const [a] = await table(t, ['Ann'], { Ann: { grace: 60 } });
    const b = await t.phone('Ben', { grace: 60 }).open(); await b.sit(1);
    await a.offline(true); // presence gone (no adopt while ... the adopt rule takes 3 s anyway)
    await t.waitFor(async () => (await meta()).hostUid === await b.uid(), 15000, 'Ben becomes host (adopt or button)');
    await a.offline(false);
    await t.waitFor(async () => !!(await db.get('presence/' + await a.uid())), 10000, 'Ann back');
    t.ok((await meta()).hostUid === await b.uid(), 'Ann does not take it back');
    t.ok(/starts the game/.test(await a.lobbyText()), 'Ann told Ben starts the game');
  }],

  /* ---------- Versions ---------- */
  ['an older phone can\'t sit at a newer table and is offered Update now', async t => {
    const [a] = await table(t, ['Ann']);
    const o = await t.phone('Old', { ver: '3.00' }).open();
    await t.waitFor(async () => /This table runs version/.test(await o.lobbyText()), 8000, 'Old told to update');
    t.ok(await o.ev(() => [...document.querySelectorAll('#online button')].some(b => /Update now/.test(b.textContent))), 'Update now button');
    t.ok(await o.ev(() => [...document.querySelectorAll('.ol-seat button')].every(b => b.disabled)), 'Sit buttons disabled');
  }],

  ['the host can\'t start while a seated player runs another version', async t => {
    const ps = await table(t, ['Ann', 'Ben'], { Ann: { grace: 60 }, Ben: { grace: 60 } }); const [a, b] = ps;
    b.o.ver = '3.00'; await b.reopen();
    await t.waitFor(async () => ((await db.get('presence/' + await b.uid())) || {}).ver === '3.00', 8000, "Ben's presence says 3.00");
    await a.start();
    await t.waitFor(async () => (await a.toasts()).some(x => /Ben must close and reopen/.test(x)), 5000, 'host told Ben must update');
    t.ok((await meta()).phase !== 'play', 'no game started');
    b.o.ver = null; await b.reopen();
    await t.waitFor(async () => ((await db.get('presence/' + await b.uid())) || {}).ver === APP_VERSION, 8000, 'Ben updated');
    await startAll(t, ps);
  }],

  /* ---------- Ending games ---------- */
  ['the host ends the game from the table: everyone goes back to the lobby', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await waitLog(t, 3);
    await a.auto(false); await a.leaveGame('End');
    await t.waitFor(async () => { const m = await meta(); return m.phase === 'over' && m.ended === 1; }, 8000, 'game ended');
    await t.waitFor(() => b.screen().then(s => s === 'online'), 10000, 'Ben in the lobby');
    t.ok((await b.toasts()).some(x => /game was ended/.test(x)), 'Ben told the game was ended');
    t.ok(await a.screen() === 'online', 'Ann in the lobby');
  }],

  ['everyone leaves mid-game: the game ends by itself', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await waitLog(t, 3);
    await b.auto(false); await b.leaveGame('Leave');
    await a.auto(false); await a.leaveGame('Leave');
    await t.waitFor(async () => (await meta()).phase === 'over', 15000, 'game ended');
  }],

  ['all players drop: whoever is left ends it (End this game shows once the host is gone)', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await waitLog(t, 3);
    await a.offline(true); await b.offline(true);
    await t.waitFor(async () => /End this game/.test(await w.lobbyText()), 15000, 'the watcher sees End this game');
    await t.waitFor(async () => (await meta()).phase === 'over', 30000, 'the game ends by itself (nobody playing)');
    await a.offline(false); await b.offline(false);
  }],

  /* ---------- Seats and names ---------- */
  ['a player named like a bot means that bot does not play', async t => {
    const [a] = await table(t, ['Ann']);
    const bm = await t.phone('maz').open(); await bm.sit(1);
    const mazIdx = await a.ev(() => Bots.list().findIndex(b => /^maz/i.test(b.name)));
    await db.set('seats/3', { kind: 'bot', name: 'Maz', bot: mazIdx });
    await startAll(t, [a, bm]);
    const g = await game();
    t.ok(g.names.filter(n => /^maz(-bot)?$/i.test(n)).length === 1, 'only one Maz at the table: ' + g.names.join(', '));
    t.ok(!g.names.includes('Maz-bot') && g.kinds[g.names.findIndex(n => /^maz$/i.test(n))] === 'human', 'the Maz bot swapped out');
  }],

  ['sitting: two phones race for one seat, stand up, change name', async t => {
    const [a] = await table(t, ['Ann']);
    const b = await t.phone('Ben').open(), c = await t.phone('Cat').open();
    await b.waitFor(() => b.seatBtn(2, 'Sit here'), 8000, 'free seat'); await c.waitFor(() => c.seatBtn(2, 'Sit here'), 8000, 'free seat');
    await Promise.all([b.ev(() => [...document.querySelectorAll('.ol-seat')][2].querySelector('button').click()), c.ev(() => [...document.querySelectorAll('.ol-seat')][2].querySelector('button').click())]);
    await sleep(2000);
    const s = await db.get('seats/2'), ub = await b.uid(), uc = await c.uid();
    t.ok(s && (s.uid === ub || s.uid === uc), 'one of them has the seat');
    const loser = s.uid === ub ? c : b;
    t.ok((await loser.toasts()).some(x => /Someone else took that seat/.test(x)), 'the other is told');
    const winner = loser === b ? c : b;
    await winner.clickText('.ol-seat button', /^Stand up$/);
    await t.waitFor(async () => !(await db.get('seats/2')), 5000, 'seat free after Stand up');
    await winner.sit(4);
    await winner.ev(() => { const i = document.getElementById('olName'); i.value = 'Zed'; i.dispatchEvent(new Event('change')); });
    await t.waitFor(async () => (await db.get('seats/4') || {}).name === 'Zed', 5000, 'seat shows the new name');
  }],

  ['a seated player who closes the app between games loses the seat after the grace', async t => {
    const [a, b] = await table(t, ['Ann', 'Ben']);
    const ub = await b.uid();
    await b.closePage();
    await t.waitFor(async () => !(await db.get('seats/1')), 15000, "Ben's seat freed");
    await a.auto(true); await a.start();
    await t.waitFor(async () => (await game() || {}).no === 1 && (await game()).kinds.filter(k => k === 'bot').length === 5 && !(await game()).uids.includes(ub), 8000, 'a bot plays instead of Ben');
  }],

  ['the host going Home between games hands the table on (adopt), seats stay', async t => {
    const [a, b, c] = await table(t, ['Ann', 'Ben', 'Cat']);
    await a.homeFromLobby();
    await t.waitFor(async () => [await b.uid(), await c.uid()].includes((await meta()).hostUid), 15000, 'Ben or Cat hosts');
    const s = await db.get('seats');
    t.ok(s && s[1] && s[2], "Ben's and Cat's seats kept");
  }],

  /* ---------- Several games ---------- */
  ['three games in a row with 3 players: the same results on every phone each time', async t => {
    const ps = await table(t, ['Ann', 'Ben', 'Cat']);
    await startAll(t, ps);
    for (let n = 1; n <= 3; n++) {
      await t.gameEnds(ps); await t.logOk();
      t.ok((await game()).no === n, 'game ' + n);
      if (n < 3) await ps[0].clickText('.modal button', /^Next game$/, 15000);
      if (n < 3) await t.waitFor(async () => (await game()).no === n + 1 && (await Promise.all(ps.map(p => p.result()))).every(r => !r), 20000, 'next game on every phone');
    }
  }],
  /* ---------- Kicking a player (v3.24) ---------- */
  ['the host kicks an idle old-version player between games, then starts', async t => {
    const ps = await table(t, ['Ann', 'Ben', 'Cat'], { Ann: { grace: 60 }, Ben: { grace: 60 }, Cat: { grace: 60 } }); const [a, b, c] = ps;
    b.o.ver = '3.00'; await b.reopen();
    await t.waitFor(async () => ((await db.get('presence/' + await b.uid())) || {}).ver === '3.00', 8000, "Ben's presence says 3.00");
    const kickBtn = (p, i) => p.ev(i => [...[...document.querySelectorAll('.ol-seat')][i].querySelectorAll('button')].some(x => x.textContent.trim() === 'Kick'), i);
    await t.waitFor(() => kickBtn(a, 1), 5000, 'Ann sees Kick on Ben');
    t.ok(!(await kickBtn(a, 0)), 'no Kick on the host\'s own seat');
    t.ok(!(await kickBtn(c, 0)) && !(await kickBtn(c, 1)), 'Cat (not host) sees no Kick');
    t.ok(/permission/i.test(await c.tryWrite('table/seats/1', null)), "Cat can't remove Ben's seat");
    await a.ev(() => [...[...document.querySelectorAll('.ol-seat')][1].querySelectorAll('button')].find(x => x.textContent.trim() === 'Kick').click());
    await a.clickText('.modal button', /^Kick$/, 5000);
    await t.waitFor(async () => !(await db.get('seats/1')), 5000, "Ben's seat freed");
    await t.waitFor(async () => (await b.toasts()).some(x => /took you off your seat/.test(x)), 5000, 'Ben told he was kicked');
    t.ok(!(await c.toasts()).some(x => /took you off/.test(x)), 'Cat got no kick toast');
    const cs = await db.get('seats/2'); t.ok(cs && cs.uid === await c.uid(), 'Cat still seated');
    await startAll(t, [a, c]);
    t.ok(!(await game()).uids.includes(await b.uid()), 'Ben not in the game');
    t.ok(!(await a.ev(() => [...document.querySelectorAll('.ol-seat button')].some(x => x.textContent.trim() === 'Kick'))), 'no Kick during play');
    // Standing up yourself is not a kick
    await a.auto(false); await a.leaveGame('End');
    await t.waitFor(async () => (await meta()).phase === 'over', 8000, 'game ended');
    await t.waitFor(() => c.screen().then(s => s === 'online'), 10000, 'Cat in the lobby');
    const n0 = (await c.toasts()).length;
    await c.clickText('.ol-seat button', /^Stand up$/, 5000);
    const cu = await c.uid();
    await t.waitFor(async () => !Object.values((await db.get('seats')) || {}).some(s => s && s.uid === cu), 5000, 'Cat stood up');
    await sleep(800);
    t.ok(!(await c.toasts()).slice(n0).some(x => /took you off/.test(x)), 'no kick toast when standing up');
  }],
  ['the host kicks a player during a game: a bot plays their hand, they go to the lobby', async t => {
    const ps = await table(t, ['Ann', 'Ben', 'Cat']); const [a, b, c] = ps;
    await startAll(t, ps);
    await waitLog(t, 3);
    const bs = await seatOf(b);
    const avatarOf = (p, nm) => p.ev(nm => { const s = [...document.querySelectorAll('#play .seat')].find(e => (e.querySelector('.name') || {}).textContent === nm); if (s) s.querySelector('.avatar').click(); return !!s; }, nm);
    t.ok(await avatarOf(c, 'Ben'), "Cat taps Ben's avatar");
    await sleep(500);
    t.ok(!(await c.ev(() => !!document.querySelector('.modal-bg'))), 'no Kick dialog for a non-host');
    t.ok(await avatarOf(a, 'Ben'), "Ann (host) taps Ben's avatar");
    await a.clickText('.modal button', /^Kick$/, 5000);
    await t.waitFor(async () => (await game()).kinds[bs] === 'bot', 5000, "Ben's seat is a bot's");
    await t.waitFor(() => b.screen().then(s => s === 'online'), 10000, 'Ben back in the lobby');
    t.ok((await b.toasts()).some(x => /took you off the table/.test(x)), 'Ben told he was kicked');
    t.ok(!(await game()).uids.includes(await b.uid()), 'Ben not in the game');
    t.ok(!(await db.get('seats/' + bs)) || (await db.get('seats/' + bs)).kind === 'bot', "Ben's lobby seat is a bot's");
    await t.gameEnds([a, c]);
  }],

  // ---- Part C (v3.27) ----
  ['shared scoreboard: the host adds each game once, every phone shows it, only the host writes or resets it', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    await startAll(t, ps);
    await t.gameEnds(ps);
    const sc = await t.waitFor(async () => { const x = await db.get('scores'); return x && x.game === 1 && x; }, 10000, 'scores for game 1');
    const rows = Object.values(sc.p);
    t.ok(rows.length === 6 && rows.every(r => r.games === 1), '6 names, 1 game each: ' + JSON.stringify(rows));
    t.ok(rows.filter(r => r.bot).length === 4 && rows.filter(r => !r.bot).map(r => r.name).sort().join() === 'Ann,Ben', 'bots marked, players by name');
    const g1 = (await log()).find(e => e.t === 'end');
    t.ok(!!g1, 'log has the end');
    t.ok(/permission/i.test(await ps[1].tryWrite('table/scores/game', 99)), "a player who isn't host can't write scores");
    for (const p of ps) await p.clickText('.actions button, .ol-actions button', /^Home$/, 5000).catch(() => {});
    await t.waitFor(async () => (await Promise.all(ps.map(p => p.lobbyText()))).every(x => /Table scores/.test(x) && /🤖/.test(x) && /Ann/.test(x)), 10000, 'both lobbies show the scoreboard');
    // a second game adds to it, once
    await startAll(t, ps);
    await t.gameEnds(ps);
    const sc2 = await t.waitFor(async () => { const x = await db.get('scores'); return x && x.game === 2 && x; }, 10000, 'scores for game 2');
    const ann = Object.values(sc2.p).find(r => r.name === 'Ann');
    t.ok(ann && ann.games === 2, 'Ann has 2 games: ' + JSON.stringify(ann));
    for (const p of ps) await p.clickText('.actions button, .ol-actions button', /^Home$/, 5000).catch(() => {});
    await ps[0].clickText('.ol-board button', /^Reset scores$/);
    await ps[0].confirmModal(/^Reset$/);
    await t.waitFor(async () => !(await db.get('scores')), 5000, 'scores reset');
    t.ok(!(await meta()).set, 'reset scores starts the sets again');
  }],

  ['a watcher watches the game live with every hand face down, then goes back to the lobby', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await w.clickText('.ol-actions button', /Watch the game/);
    await t.waitFor(() => w.atTable(), 15000, 'Wes sees the table');
    await t.waitFor(inPlay, 60000, 'cards being played');
    await sleep(1500);
    const v = await w.ev(() => ({ backs: document.querySelectorAll('#hand > .card.back').length, faces: document.querySelectorAll('#hand > .card:not(.back)').length, title: document.getElementById('pTitle').textContent, btns: [...document.querySelectorAll('#controls button, .bidrow button')].filter(b => b.offsetParent).map(b => b.textContent) }));
    t.ok(v.backs > 0 && v.faces === 0, 'hand face down: ' + JSON.stringify(v));
    t.ok(/watching/.test(v.title), 'title says watching');
    { const acts = Object.keys(await db.get('actions') || {}).map(Number), mine = [await seatOf(ps[0]), await seatOf(ps[1])]; t.ok(acts.every(k => mine.includes(k)), 'moves only from the players: ' + acts); }
    t.ok(!(await game()).uids.includes(await w.uid()), 'Wes is not in the game');
    await t.gameEnds([...ps, w]);
    t.ok(!(await db.get('subs')), 'nobody was marked as left');
    await w.ev(() => document.querySelectorAll('.modal-bg').forEach(e => e.remove()));
    await w.clickText('#play button', /^Home$/, 5000);
    await t.waitFor(() => w.screen().then(s => s === 'online'), 8000, 'Wes back in the lobby');
  }],

  ['end of a set of 3 with someone waiting: the host chooses who sits out', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open();
    await db.patch('meta', { gameNo: 2, set: { no: 1, start: 1 } }); // the next game is game 3, the last of set 1
    await startAll(t, ps);
    t.ok(/set 1, game 3 of 3/i.test(await w.lobbyText()), 'lobby shows the set');
    await t.gameEnds(ps);
    await ps[0].clickText('.actions button', /^Home$/, 5000);
    await t.waitFor(async () => /Set 1 is done/.test(await ps[0].lobbyText()), 10000, 'host told the set is done');
    t.ok(/Set 1 is done/.test(await w.lobbyText()), 'watcher told the host chooses');
    const sb = await seatOf(ps[1]);
    t.ok(await ps[0].seatBtn(sb, 'Sit out'), 'host has Sit out on Ben');
    await ps[0].ev(i => [...document.querySelectorAll('.ol-seat')][i].querySelector('button.ghost').click(), sb);
    await ps[0].confirmModal(/^Sit out$/);
    await t.waitFor(async () => !(await db.get('seats/' + sb)), 5000, "Ben's seat is free");
    await t.waitFor(async () => (await ps[1].toasts()).some(x => /sit out the next set/.test(x)), 5000, 'Ben told he sits out');
    await w.sit(sb);
    t.ok((await db.get('seats/' + sb)).name === 'Wes', 'Wes sits down');
  }],

  // ---- v3.29 (Vincent): seats (so partners) stay the same for a set of 3 games; set scores; an old-version game ends ----
  ['a set of 3 keeps the same seats and partners, the next set reshuffles; scores per set', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    await startAll(t, ps);
    const g1 = await game();
    t.ok(JSON.stringify((await meta()).set) === JSON.stringify({ no: 1, start: 1 }), 'game 1 starts set 1: ' + JSON.stringify((await meta()).set));
    await t.gameEnds(ps);
    const sc = await t.waitFor(async () => { const x = await db.get('scores'); return x && x.game === 1 && x; }, 10000, 'scores for game 1');
    t.ok(sc.set === 's1' && Object.keys(sc.sets.s1).length === 6, 'set 1 column has 6 names: ' + JSON.stringify(sc.sets));
    await ps[0].clickText('.modal button', /^Next game$/, 15000);
    await t.waitFor(async () => (await game() || {}).no === 2 && (await meta()).phase === 'play', 10000, 'game 2 starts');
    const g2 = await game();
    t.ok(g2.names.join() === g1.names.join() && g2.uids.join() === g1.uids.join(), 'same seats in game 2: ' + g1.names + ' / ' + g2.names);
    await t.gameEnds(ps);
    await t.waitFor(async () => { const x = await db.get('scores'); return x && x.game === 2; }, 10000, 'scores for game 2');
    const sc2 = await db.get('scores'), ann = Object.entries(sc2.p).find(([, r]) => r.name === 'Ann');
    t.ok(sc2.sets.s1[ann[0]] === ann[1].pts, 'Ann set 1 = total after 2 games: ' + sc2.sets.s1[ann[0]] + ' / ' + ann[1].pts);
    const full = await ps[1].ev(() => { document.querySelector('#play [aria-label="Scores"]').click(); const m = [...document.querySelectorAll('.modal')].pop(); return m ? m.innerText : ''; });
    t.ok(/Ann/.test(full) && /👑/.test(full) && /S1·2/.test(full), 'scores button shows a row per game with the landlords marked: ' + full.slice(0, 160));
    { const r = sc2.games && sc2.games.g2; t.ok(r && r.bid >= 2 && r.set === 1 && Object.keys(r.sc).length === 6 && r.big && r.sc[r.big] != null && (r.dir === 1 || r.dir === -1) && !!r.first && /^[LF]$/.test(r.win), 'game 2 row: ' + JSON.stringify(r)); }
    if (process.env.SHOT) { await ps[1].ev(() => { document.querySelectorAll('.modal-bg').forEach(e => e.remove()); document.querySelector('#play [aria-label="Scores"]').click(); }); await sleep(500); await ps[1].page.screenshot({ path: process.env.SHOT }); }
    await ps[1].ev(() => document.querySelectorAll('.modal-bg').forEach(e => e.remove()));
    await db.patch('meta', { gameNo: 3 }); // pretend game 3 was played: the next game starts set 2
    await ps[0].clickText('.modal button', /^Next game$/, 15000);
    await t.waitFor(async () => (await game() || {}).no === 4 && (await meta()).phase === 'play', 10000, 'game 4 starts');
    t.ok(JSON.stringify((await meta()).set) === JSON.stringify({ no: 2, start: 4 }), 'game 4 starts set 2: ' + JSON.stringify((await meta()).set));
    await t.gameEnds(ps);
  }],

  ['a game started on an older version ends by itself when the updated host is at the table; no false "host is older" warning', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    await startAll(t, ps);
    await db.patch('meta', { appVersion: '3.0' }); // as if this game was started before everyone updated
    await t.waitFor(async () => { const m = await meta(); return m.phase === 'over' && m.appVersion !== '3.0'; }, 10000, 'host ends the old game and restamps the version');
    for (const p of ps) await t.waitFor(() => p.screen().then(s => s === 'online'), 10000, 'back in the lobby');
    const txt = await ps[1].lobbyText();
    t.ok(!/older version/.test(txt) && !/Take over/.test(txt), "Ben isn't told the host is older: " + txt.slice(0, 200));
  }],

  /* ---------- Watching: following games, dropping in and out, seats changing under a watcher ---------- */
  ['a watcher carries on into the next game by themselves, still face down, then the one after', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await watchNow(t, w);
    await t.gameEnds([...ps, w]);
    for (const no of [2, 3]) {
      await ps[0].clickText('.modal button', /^Next game$/, 15000);
      await t.waitFor(async () => (await game() || {}).no === no && (await meta()).phase === 'play', 10000, `game ${no} starts`);
      await t.waitFor(async () => await w.atTable() && new RegExp(`Game ${no}\\b`).test(await w.ev(() => document.getElementById('pTitle').textContent)), 20000, `Wes follows into game ${no}`);
      await t.waitFor(inPlay, 60000, `game ${no}: cards being played`);
      await sleep(800);
      const v = await faceDown(w);
      t.ok(v.backs > 0 && v.faces === 0, `game ${no}: Wes still sees backs only ` + JSON.stringify(v));
      t.ok(!(await game()).uids.includes(await w.uid()), `game ${no}: Wes not in the game`);
      await t.gameEnds([...ps, w]);
    }
    t.ok(!(await db.get('subs')), 'nobody was marked as left');
    t.ok(!(await w.toasts()).some(x => /You announce/.test(x)), `a watcher never sees "You announce" ${JSON.stringify((await w.toasts()).filter(x => /announce/.test(x)))}`);
  }],

  ['a watcher goes back to the lobby mid-game, takes a bot seat and plays it out', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await watchNow(t, w);
    await t.waitFor(inPlay, 60000, 'cards being played');
    await watcherBack(t, w);
    t.ok(!(await db.get('subs')), 'a watcher going back writes no "left" for anyone');
    t.ok(/Watch the game/.test(await w.lobbyText()), 'Wes is offered Watch again');
    await w.auto(true);
    const k = await botSeat();
    await w.claim(k);
    await t.waitFor(async () => (await game()).uids[k] === await w.uid(), 15000, 'bot seat handed to Wes');
    await t.waitFor(() => w.atTable(), 20000, 'Wes at the table as a player');
    await sleep(1000);
    t.ok(!(await w.ev(() => /watching/.test(document.getElementById('pTitle').textContent))), 'title no longer says watching');
    const v = await faceDown(w);
    t.ok(v.faces > 0 || (await db.get('priv/' + k + '/hand') || []).length === 0, 'Wes sees his own cards face up ' + JSON.stringify(v));
    await t.gameEnds([...ps, w]); await t.logOk();
  }],

  ['a watcher with a seat-change under them: another watcher takes a bot seat, both watchers see it', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open(), x = await t.phone('Wyn').open();
    await startAll(t, ps);
    await watchNow(t, w);
    await t.waitFor(inPlay, 60000, 'cards being played');
    await x.auto(true);
    const k = await botSeat();
    await x.claim(k);
    await t.waitFor(async () => (await game()).uids[k] === await x.uid(), 15000, 'bot seat handed to Wyn');
    await t.waitFor(async () => (await w.seatNames()).includes('Wyn'), 10000, "the watcher's table shows Wyn");
    t.ok(await w.atTable(), 'Wes still watching');
    await t.gameEnds([...ps, w, x]); await t.logOk();
  }],

  ['a watcher reloads the page mid-game: lands in the lobby, watches again and sees the end', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await watchNow(t, w);
    await t.waitFor(inPlay, 60000, 'cards being played');
    await w.reopen();
    t.ok(await w.screen() === 'online', 'after a reload the watcher is in the lobby');
    t.ok(!(await game()).uids.includes(await w.uid()), 'the reload did not seat Wes');
    await watchNow(t, w);
    await sleep(800);
    const v = await faceDown(w);
    t.ok(v.backs > 0 && v.faces === 0, 'still face down after the catch-up ' + JSON.stringify(v));
    await t.gameEnds([...ps, w]); await t.logOk();
    t.ok(!(await db.get('subs')), 'nobody was marked as left');
  }],

  ['a watcher drops offline mid-game and comes back: still watching, catches up, nobody affected', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await watchNow(t, w);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const k = (await log()).length, uw = await w.uid();
    await w.offline(true);
    await t.waitFor(async () => !(await db.get('presence/' + uw)), 15000, "Wes's presence goes");
    await waitLog(t, k + 4, 'the game goes on without the watcher');
    t.ok(!(await db.get('subs')), 'a watcher dropping puts no bot anywhere');
    await w.offline(false);
    await t.waitFor(async () => !!(await db.get('presence/' + uw)), 20000, "Wes's presence back");
    t.ok(await w.atTable(), 'Wes still at the table');
    await t.gameEnds([...ps, w]); await t.logOk();
  }],

  ['the host drops while someone watches: the new host carries on and the watcher sees the end', async t => {
    const ps = await table(t, ['Ann', 'Ben', 'Cat']); const [a, b, c] = ps;
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await watchNow(t, w);
    await t.waitFor(inPlay, 60000, 'cards being played');
    await a.offline(true);
    const ub = await b.uid(), uc = await c.uid(), uw = await w.uid();
    await t.waitFor(async () => [ub, uc].includes((await meta()).hostUid), 20000, 'Ben or Cat hosts');
    t.ok((await meta()).hostUid !== uw, 'the watcher is never made host');
    const k = (await log()).length;
    await waitLog(t, k + 3, 'moves after the takeover');
    t.ok(await w.atTable(), 'Wes still watching');
    await t.gameEnds([b, c, w]); await t.logOk();
    await a.offline(false);
  }],

  ['the host leaves on purpose while someone watches: the host job moves at once, the watcher follows into the next game', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await watchNow(t, w);
    await waitLog(t, 3);
    await a.auto(false); await a.leaveGame('Leave');
    await t.waitFor(async () => (await meta()).hostUid === await b.uid(), 10000, 'Ben hosts at once');
    t.ok(await w.atTable(), 'Wes still watching');
    await t.gameEnds([b, w]); await t.logOk();
    // the new host starts the next game: the watcher comes along
    await b.clickText('.modal button', /^Next game$/, 15000);
    await t.waitFor(async () => (await game() || {}).no === 2, 10000, 'game 2 starts');
    await t.waitFor(async () => await w.atTable() && /Game 2/.test(await w.ev(() => document.getElementById('pTitle').textContent)), 20000, 'Wes follows into game 2');
    await t.gameEnds([b, w]);
  }],

  ['the player a watcher views from leaves mid-game: a bot takes their seat, the watcher keeps watching', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    const w = await t.phone('Wes').open();
    await startViewedBy(t, ps, b);
    await watchNow(t, w);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sb = await seatOf(b);
    await b.auto(false); await b.leaveGame('Leave');
    await t.waitFor(async () => (await game()).kinds[sb] === 'bot', 10000, "Ben's seat is a bot's");
    await sleep(1500);
    t.ok(await w.atTable(), 'Wes still at the table');
    const v = await faceDown(w);
    t.ok(v.faces === 0, 'the watcher still sees no cards face up ' + JSON.stringify(v));
    t.ok(!(await game()).uids.includes(await w.uid()), 'Wes was not put in the seat');
    const bn = (await game()).names[sb];
    await t.waitFor(async () => await viewName(w) === bn, 8000, `the watcher's bottom seat shows ${bn}, not Ben (shows ${await viewName(w)})`);
    await t.gameEnds([a, w]); await t.logOk();
  }],

  ['the player a watcher views from is kicked: the watcher keeps watching (and is not kicked too)', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    const w = await t.phone('Wes').open();
    await startViewedBy(t, ps, b);
    await watchNow(t, w);
    await waitLog(t, 3);
    const sb = await seatOf(b);
    t.ok(await a.ev(nm => { const s = [...document.querySelectorAll('#play .seat')].find(e => (e.querySelector('.name') || {}).textContent === nm); if (s) s.querySelector('.avatar').click(); return !!s; }, 'Ben'), "Ann taps Ben's avatar");
    await a.clickText('.modal button', /^Kick$/, 5000);
    await t.waitFor(async () => (await game()).kinds[sb] === 'bot', 5000, "Ben's seat is a bot's");
    await t.waitFor(() => b.screen().then(s => s === 'online'), 10000, 'Ben back in the lobby');
    await sleep(1500);
    t.ok(await w.atTable(), 'Wes still at the table');
    t.ok(!(await w.toasts()).some(x => /took you off/.test(x)), 'Wes was not told he was kicked');
    const bn = (await game()).names[sb];
    await t.waitFor(async () => await viewName(w) === bn, 8000, `the watcher's bottom seat shows ${bn}, not Ben (shows ${await viewName(w)})`);
    await t.gameEnds([a, w]); await t.logOk();
  }],

  ['a player who left mid-game watches the rest of it, then plays the next game', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards being played');
    const sb = await seatOf(b);
    await b.auto(false); await b.leaveGame('Leave');
    await t.waitFor(async () => (await game()).kinds[sb] === 'bot', 10000, "Ben's seat is a bot's");
    await watchNow(t, b);
    await sleep(800);
    t.ok((await faceDown(b)).faces === 0, 'Ben now sees every hand face down');
    t.ok(!(await game()).uids.includes(await b.uid()), 'watching did not give Ben his seat back');
    await t.gameEnds([a, b]);
    await watcherBack(t, b).catch(async () => { await b.ev(() => document.querySelectorAll('.modal-bg').forEach(e => e.remove())); await b.clickText('#play button', /^Home$/, 5000); });
    await t.waitFor(() => b.screen().then(s => s === 'online'), 8000, 'Ben in the lobby');
    await a.clickText('.actions button', /^Home$/, 5000);
    await t.waitFor(async () => { const s = await db.get('seats/1'); return !s || s.kind !== 'human'; }, 10000, "Ben's lobby seat freed after the game");
    await b.sit(1);
    await startAll(t, ps);
    t.ok((await game()).uids.includes(await b.uid()), 'Ben plays game 2');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['the host ends the game while someone watches: the watcher goes back to the lobby too', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Wes').open();
    await startAll(t, ps);
    await watchNow(t, w);
    await waitLog(t, 3);
    await ps[0].auto(false); await ps[0].leaveGame('End');
    await t.waitFor(async () => (await Promise.all([...ps, w].map(p => p.screen()))).every(s => s === 'online'), 10000, 'everyone, the watcher too, in the lobby');
    t.ok((await w.toasts()).some(x => /game was ended/.test(x)), 'Wes told the game was ended');
    t.ok(!/Watch the game/.test(await w.lobbyText()), 'nothing left to watch');
  }],

  ['a watcher on an older version is not offered Watch and can update; the table is not disturbed', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    const w = await t.phone('Old', { ver: '3.00' }).open();
    await startAll(t, ps);
    await t.waitFor(async () => /Update before playing/.test(await w.lobbyText()), 8000, 'Old told to update');
    const txt = await w.lobbyText();
    t.ok(!/Watch the game/.test(txt), 'no Watch button on an older version');
    t.ok(/Update now/.test(txt), 'Update now offered');
    await sleep(1500);
    t.ok(await w.screen() === 'online', 'Old stays in the lobby');
    t.ok((await meta()).appVersion !== '3.00', 'the table keeps its version');
    // updating (same user, new version) lets them watch
    w.o.ver = null; await w.reopen();
    await watchNow(t, w);
    await t.gameEnds([...ps, w]);
  }],
  // ---- v3.30 (Vincent): the partner picks up after the bidder has already led; the reveal must not run at catch-up speed ----
  ['the partner picks up the middle cards after the bidder has led: normal-speed reveal, then the plays catch up', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    let sa, sb;
    for (let k = 0; ; k++) { // restart until Ann and Ben sit opposite (partners)
      await startAll(t, ps, { Ann: { bid: 'max', kitty: 3 }, Ben: { bid: 'pass', pickup: false } });
      sa = await seatOf(a); sb = await seatOf(b);
      if ((sa + 3) % 6 === sb) break;
      if (k >= 12) throw new Error('Ann and Ben never sat opposite');
      await a.auto(false); await a.leaveGame('End');
      await t.waitFor(async () => (await meta()).phase !== 'play', 8000, 'game ended');
      await t.waitFor(async () => (await Promise.all(ps.map(p => p.screen()))).every(s => s === 'online'), 10000, 'everyone in the lobby');
      await db.patch('meta', { set: null }); // next start reshuffles the seats
    }
    await t.waitFor(() => b.ev(() => [...document.querySelectorAll('.panel button')].some(x => x.offsetParent !== null && /^Pick up all/.test(x.textContent.trim()))), 60000, "Ben's middle cards wait for him");
    await t.waitFor(async () => (await log()).some(e => e.t === 'play' && e.s === sa), 30000, 'Ann (bidder) leads before Ben picks up');
    await sleep(500);
    const ms = await b.ev(() => new Promise(res => {
      const c = [...document.querySelectorAll('.panel .card')].find(e => e.style.cursor === 'pointer');
      const n0 = document.querySelectorAll('#hand > .card').length, t0 = performance.now();
      c.click();
      const iv = setInterval(() => {
        const hs = [...document.querySelectorAll('#hand > .card')];
        if (hs.length > n0 && hs.every(e => e.style.visibility !== 'hidden')) { clearInterval(iv); res(Math.round(performance.now() - t0)); }
        else if (performance.now() - t0 > 5000) { clearInterval(iv); res(-1); }
      }, 5);
    }));
    t.ok(ms >= 250, `Ben's tapped card turned over and flew to his hand at normal speed (${ms} ms)`);
    t.ok(await b.ev(() => [...document.querySelectorAll('.panel button')].some(x => x.offsetParent !== null && /^Pick up all \(2\)/.test(x.textContent.trim()))), "Ben's other 2 cards still wait for him (no auto pick-up)");
    await b.auto(true, { pickup: true });
    await t.gameEnds(ps); await t.logOk();
  }],
  // ---- v3.52 (Vincent): 🎮 in the replay of a finished online game dealt that game's leftover hands (net was still set) ----
  ['🎮 Play this deal from an online game\'s replay: full 17-card hands, a working bug report, table untouched, back to the lobby', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    await startAll(t, ps);
    await t.gameEnds(ps);
    for (const p of ps) await p.auto(false);
    const before = JSON.stringify([await log(), (await meta()).gameNo, await db.get('scores')]);
    const practise = async (p, full) => {
      await p.ev(full => { Store.set('dev', false); Store.set('replayMode', full ? 'full' : 'summary'); }, full);
      await p.clickText('.modal button', /▶ Replay/);
      if (full) await t.waitFor(() => p.ev(() => !!document.querySelector('#rpDealBtn')), 8000, 'full replay opens');
      await p.ev(() => { Store.set('dev', true); PlayMode.devRefresh(); }); // turned on inside the replay, as he did
      if (!full) { await p.ev(() => [...document.querySelectorAll('#replay button')].find(x => /Full/.test(x.textContent)).click()); await p.ev(() => document.querySelector('#play [aria-label="Summary view"], #play .rp-mode').click()); }
      const sel = full ? '#rpDealBtn' : '#replay [aria-label="Play this deal"]';
      await t.waitFor(() => p.ev(s => !!document.querySelector(s), sel), 8000, '🎮 shows');
      await p.ev(s => document.querySelector(s).click(), sel);
      await p.clickText('.modal button', /^Bid again$/);
      await t.waitFor(() => p.ev(() => document.querySelectorAll('#hand > .card').length > 0), 20000, p.name + "'s practice hand is dealt");
      const r = await p.ev(() => {
        let rec = null, err = null; const old = History.toCode;
        History.toCode = x => { rec = x; try { return old(x); } catch (e) { err = String(e); throw e; } };
        document.querySelector('#play [aria-label="Report a bug"]').click(); History.toCode = old;
        const ok = [...document.querySelectorAll('.modal h2')].some(e => /Report a bug/.test(e.textContent));
        const c = [...document.querySelectorAll('.modal button')].find(e => e.textContent === 'Close'); if (c) c.click();
        const back = ok && History.fromCode(old(rec));
        return { hand: document.querySelectorAll('#hand > .card').length, hands: rec && rec.hands.map(x => x.length), title: document.querySelector('#pTitle').textContent, ok, err, back: back && back.hands.map(x => x.length), plays: rec && rec.plays.length };
      });
      const all17 = x => !!x && x.length === 6 && x.every(k => k === 17);
      t.ok(r.hand === 17 && all17(r.hands) && r.plays === 0, `${p.name} practises with 17 cards each: ${JSON.stringify(r)}`);
      t.ok(r.ok && all17(r.back), `${p.name}'s bug report opens and its code loads: ${JSON.stringify(r)}`);
      t.ok(/practice/.test(r.title), 'the title says practice: ' + r.title);
    };
    await practise(a, true);
    await practise(b, false);
    t.ok(JSON.stringify([await log(), (await meta()).gameNo, await db.get('scores')]) === before, 'the online game\'s log and scores are untouched');
    // ‹ from the practice deal: back to the online lobby, then the next online game starts normally (Ben is still practising)
    await a.leaveGame('Leave');
    await t.waitFor(async () => await a.screen() === 'online', 8000, 'Ann is back in the lobby');
    await startAll(t, ps);
    t.ok((await meta()).gameNo === 2, 'game 2 runs');
    await t.gameEnds(ps); await t.logOk();
  }],
  // ---- v3.54 (Vincent): a mid-game bug report from a phone that isn't the host's made a code that wouldn't load ----
  ['🐞 mid-game from a player and a watcher: the code loads, and it is sent with the real cards at the end (a partial game if they leave)', async t => {
    const ps = await table(t, ['Ann', 'Ben']); const [a, b] = ps;
    const w = await t.phone('Cat').open();
    const posts = {};
    const relay = async p => { // the relay button needs https: switch that check off, and catch what is sent
      posts[p.name] = [];
      await p.ctx.route(/\/js\/play\.js/, async route => { const r = await route.fetch(); await route.fulfill({ response: r, body: (await r.text()).replace("&& location.hostname === 'chanmeister.github.io'", '') }); });
      await p.ctx.route(/landlord-bug-relay/, route => { if (route.request().method() === 'POST') posts[p.name].push(JSON.parse(route.request().postData())); return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: '{}' }); });
      await p.reopen();
    };
    await relay(b); await relay(w); await relay(a);
    const report = async (p, note) => {
      await p.ev(note => { document.querySelector('#play [aria-label="Report a bug"]').click(); document.querySelector('.modal .codebox').value = note; }, note);
      await p.clickText('.modal button', /Send to Vincent/);
    };
    // load a code and play it through the rules: every play must come from that player's own cards
    const check = (p, code) => p.ev(code => {
      const r = History.fromCode(code), g = Game.create({ dir: r.dir, firstBidder: r.firstBidder });
      g.hands = r.hands.map(h => h.slice()); g.initialHands = g.hands.map(h => h.slice()); g.kitty = r.kitty;
      r.bids.forEach(x => Game.placeBid(g, x.seat, x.amount));
      if (r.plays.length) Game.applyKitty(g, r.k);
      let bad = 0; for (const x of r.plays) { if (r.partial && x.ids) g.hands[x.seat] = History.reveal(g.hands[x.seat], x.ids); const cs = x.ids ? x.ids.map(id => g.hands[x.seat].find(c => c.id === id)) : null; if ((cs && cs.some(c => !c)) || !Game.play(g, x.seat, cs).ok) bad++; }
      // v3.56: the code holds the reason each bot gave (bids, middle cards, plays), also on phones that can't see its hand
      const bot = s => !['Ann', 'Ben', 'Cat'].includes(r.names[s]), W = r.why || [], nb = r.bids.length;
      const noWhy = r.bids.filter((x, i) => bot(x.seat) && !W[i]).length + (r.plays.length && bot(r.bidder) && !W[nb] ? 1 : 0) + r.plays.filter((x, i) => bot(x.seat) && !W[nb + 1 + i]).length;
      const whys = W.filter(Boolean).length;
      return { bad, noWhy, whys, len: code.length, partial: !!r.partial, unseen: r.hands.map(h => h.filter(c => c.ph).length).join(), counts: g.hands.map(h => h.length).join(), last: JSON.stringify(r.plays[r.plays.length - 1]), plays: r.plays.length, lens: r.hands.map(h => h.length).join(), me: r.hands[0].map(c => c.id).sort((x, y) => x - y).join(), all: r.hands.map(h => h.map(c => c.id).sort((x, y) => x - y).join()).sort().join('|') };
    }, code).then(c => { t.ok(!c.noWhy && c.whys > 5, `${p.name}: every bot move in the code has its reason (${c.whys}, ${c.len} letters)`); return c; });
    const deal = async () => (await db.get('secret')).hands.map(h => h.slice().sort((x, y) => x - y).join()).sort().join('|');
    const priv = async p => (await db.get('priv/' + await seatOf(p))).hand.slice().sort((x, y) => x - y).join();
    const held = p => p.ev(() => Store.get('bugWait', []));

    // game 1: both report mid-game, then the game ends
    await startAll(t, ps); await watchNow(t, w);
    await waitLog(t, 25);
    const real = await deal(), mine = await priv(b);
    await report(b, 'from Ben'); await report(w, 'from Cat'); await report(a, 'from Ann');
    await t.waitFor(() => posts.Ann.length === 1, 5000, "the host's report goes at once");
    const ca = await check(a, posts.Ann[0].code);
    t.ok(ca.all === real && !ca.bad, "the host's report has the real cards: " + JSON.stringify(ca));
    for (const p of [b, w]) {
      const q = await held(p);
      t.ok(q.length === 1 && posts[p.name].length === 0, p.name + "'s report waits for the end of the game");
      const c = await check(p, q[0].code);
      t.ok(!c.bad && c.plays > 0 && c.partial && c.unseen === (p === b ? '0,17,17,17,17,17' : '17,17,17,17,17,17'), p.name + "'s own code loads as a partial game, unseen cards unknown: " + JSON.stringify(c));
      if (p === b) t.ok(c.me === mine, "Ben's own hand is his real one");
    }
    await t.gameEnds([...ps, w]);
    for (const p of [b, w]) {
      await t.waitFor(() => posts[p.name].length === 1, 8000, p.name + "'s report is sent at the end");
      const x = posts[p.name][0], c = await check(p, x.code);
      t.ok(c.all === real && !c.partial && !c.bad && x.note === 'from ' + p.name && x.play < c.plays, p.name + "'s sent report has the real cards: " + JSON.stringify([c, x.note, x.play]));
      t.ok((await held(p)).length === 0, 'nothing left waiting');
    }
    // game 2: Ben reports and leaves, Cat reports and closes the app; both still arrive, as partial games
    await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await meta()).gameNo === 2 && (await log()).filter(e => e.g === 2).length >= 20, 60000, 'game 2 is under way');
    await sleep(500);
    const mine2 = await priv(b);
    await b.auto(false); await report(b, 'Ben again'); await report(w, 'Cat again');
    await b.leaveGame('Leave'); await w.reopen();
    for (const p of [b, w]) {
      await t.waitFor(() => posts[p.name].length === 2, 15000, p.name + "'s second report is sent");
      const x = posts[p.name][1], c = await check(p, x.code);
      t.ok(!c.bad && c.partial && c.plays === x.play && /^.*\nPartial game/.test(x.note), p.name + ' sent a partial game up to that play and says so: ' + JSON.stringify([c, x.note]));
      if (p === b) t.ok(c.me === mine2, "Ben's own hand is real");
      // both replay views: face-down cards for the unseen hands, ending right after the reported play
      const v = await p.ev(async code => {
        const r = History.fromCode(code), out = {}, nap = ms => new Promise(f => setTimeout(f, ms));
        document.querySelectorAll('.modal-bg').forEach(e => e.remove());
        PlayMode.replay(r, { from: 'home' }); await nap(100);
        const click = l => document.querySelector(`#play [aria-label="${l}"]`).click();
        click('End'); await nap(200);
        out.end = document.querySelector('#centerLabel').textContent; out.mini = [...document.querySelectorAll('#play .mc')].map(e => e.textContent).join('');
        out.counts = [1, 2, 3, 4, 5].map(s => +document.querySelector('#cnt' + s).textContent);
        click('Back'); await nap(200); out.step = document.querySelector('#preview').textContent; out.centre = document.querySelectorAll('#centerCards .card').length;
        document.querySelector('#play .rp-mode').click(); await nap(200);
        const last = document.querySelector('#replay [aria-label="End"]'); last.click(); await nap(200);
        out.sumEnd = document.querySelector('#rpLabel').textContent; out.sumCounts = [0, 1, 2, 3, 4, 5].map(s => +document.querySelector('#rpN' + s).textContent);
        out.backs = document.querySelectorAll('#replay .rp-hand .card.back').length;
        return out;
      }, x.code);
      const cnt = c.counts.split(',').map(Number);
      t.ok(/Partial game: it stops at the reported play/.test(v.end) && /Partial game/.test(v.sumEnd), 'both replays end there: ' + JSON.stringify(v));
      t.ok(/^\?*$/.test(v.mini) && v.counts.join() === cnt.slice(1).join() && v.sumCounts.join() === cnt.join(), 'unseen cards stay unknown and the counts are right: ' + JSON.stringify([v, cnt]));
      t.ok(v.backs === cnt.reduce((q, k, s) => q + (p === b && s === 0 ? 0 : k), 0) || p === b, 'summary shows them face down: ' + JSON.stringify([v, cnt]));
    }
    await t.gameEnds([a]);
  }],

  /* ---------- A phone out of touch just as the next game starts (Vincent, 24 Dec) ---------- */
  ['a player who drops for a moment as a new set starts keeps their seat', async t => {
    const o = { grace: 20, away: 60, deadSockets: true }, ps = await table(t, ['Ann', 'Ben'], { Ann: o, Ben: o }), [a, b] = ps, ub = await b.uid();
    await startAll(t, ps); await t.gameEnds(ps);
    await db.patch('meta', { gameNo: 3, set: { no: 1, start: 1 } }); // as if game 3 of the set just ended: the next one shuffles the seats
    await b.hide(true); await b.cut(true); // the phone locks
    await t.waitFor(async () => !(await db.get('presence/' + ub)), 15000, "Ben's presence goes");
    await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 4, 10000, 'the next set starts');
    t.ok((await meta()).set.no === 2, 'a new set');
    t.ok(await seatOf(b) >= 0, 'Ben still has a seat: ' + JSON.stringify((await game()).names));
    await t.waitFor(async () => (await a.seatNames()).includes('Ben'), 15000, 'Ann sees Ben');
    await b.cut(false); await b.hide(false);
    await t.waitFor(async () => b.atTable().then(async x => x && (await b.seatNames()).includes('Ann') && !(await b.result())), 20000, 'Ben is at the new game');
    t.ok(!(await db.get('subs')), 'no bot stood in');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['a player gone too long when the next game starts lands in the lobby and can take a seat', async t => {
    const ps = await table(t, ['Ann', 'Ben']), [a, b] = ps, ub = await b.uid();
    await startAll(t, ps); await t.gameEnds(ps);
    await b.offline(true);
    await t.waitFor(async () => !(await db.get('presence/' + ub)), 15000, "Ben's presence goes");
    await sleep(5000); // past the grace (3 s)
    await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 2, 10000, 'game 2 starts');
    t.ok(await seatOf(b) < 0, 'a bot has the seat');
    await b.offline(false);
    await t.waitFor(async () => await b.screen() === 'online', 15000, 'Ben is not left on the old results');
    t.ok((await b.toasts()).some(x => /started without you/.test(x)), 'and is told why: ' + JSON.stringify(await b.toasts()));
    await b.claim(await botSeat());
    await t.waitFor(async () => await seatOf(b) >= 0 && b.atTable(), 20000, 'Ben is back at the table');
    await t.waitFor(async () => (await a.seatNames()).includes('Ben'), 15000, 'Ann sees Ben');
    await t.gameEnds(ps);
  }],

  ['a player who closed the app: the next game only waits out what is left of the grace', async t => {
    const o = { grace: 12, away: 12 }, ps = await table(t, ['Ann', 'Ben'], { Ann: o, Ben: o }), [a, b] = ps, ub = await b.uid();
    await startAll(t, ps); await t.gameEnds(ps);
    await b.closePage();
    await t.waitFor(async () => !(await db.get('presence/' + ub)), 15000, "Ben's presence goes");
    const t0 = Date.now();
    await sleep(6000);
    await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 2, 10000, 'game 2 starts');
    const sb = (await game()).uids.indexOf(ub);
    t.ok(sb >= 0, 'Ben keeps the seat for now');
    await t.waitFor(async () => await db.get('subs/' + sb) === 'gone', 15000, 'a bot stands in');
    const s = (Date.now() - t0) / 1000;
    t.ok(s < 16, 'about 12 s after he went, not 18: ' + s);
  }],

  ['a watcher who took a seat and later loses it is told, not turned back into a watcher', async t => {
    const [a] = await table(t, ['Ann']);
    await startAll(t, [a]);
    const b = await t.phone('Ben').open(), ub = await b.uid();
    await b.auto(true);
    await watchNow(t, b); await watcherBack(t, b);
    // watch again, and take a seat for the next game straight from the lobby claim
    await b.claim(await botSeat());
    await t.waitFor(async () => await seatOf(b) >= 0 && b.atTable(), 20000, 'Ben plays');
    await b.ev(() => 0); await t.gameEnds([a, b]);
    await b.offline(true);
    await t.waitFor(async () => !(await db.get('presence/' + ub)), 15000, "Ben's presence goes");
    await sleep(5000);
    await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 2, 10000, 'game 2 starts');
    await b.offline(false);
    await t.waitFor(async () => await b.screen() === 'online', 15000, 'Ben lands in the lobby');
    t.ok((await b.toasts()).some(x => /started without you/.test(x)), 'and is told why');
  }],

  ["a connection that dies without the page noticing: the player's table catches up by itself", async t => {
    const ps = await table(t, ['Ann', 'Ben'], { Ben: { deadSockets: true } }), [a, b] = ps;
    await startAll(t, ps); await waitLog(t, 14);
    const sb = await seatOf(b);
    await b.killSockets(); // the server sees Ben go, his page doesn't
    await t.waitFor(async () => await db.get('subs/' + sb) === 'gone', 15000, 'a bot plays for Ben');
    await t.waitFor(async () => (await a.seatNames()).includes('🤖 for Ben'), 8000, 'Ann sees that a bot plays for Ben');
    await sleep(800);
    t.ok((await a.toasts()).some(x => /A bot plays for Ben now/.test(x)) && !(await a.toasts()).some(x => /for Ben joined/.test(x)), 'and is told so: ' + JSON.stringify(await a.toasts()));
    await t.waitFor(async () => !(await db.get('subs/' + sb)), 40000, 'Ben is back by himself');
    await t.gameEnds(ps); await t.logOk();
  }],

  ['short drops all through a game never leave the tables out of step', async t => {
    const ps = await table(t, ['Ann', 'Ben']), [a, b] = ps;
    await b.ev(() => { const w = UI.wait; UI.wait = ms => w(ms * 4); }); // a slower phone: often in the middle of an animation
    await startAll(t, ps);
    for (let k = 0; k < 6 && (await meta()).phase === 'play'; k++) {
      await sleep(1500 + 700 * k);
      await b.offline(true); await sleep(5500); await b.offline(false);
    }
    await t.gameEnds(ps, 120000); await t.logOk();
  }],

  ['the host starts the next game while a slow phone is still on the last tricks', async t => {
    const ps = await table(t, ['Ann', 'Ben']), [a, b] = ps;
    await b.ev(() => { const w = UI.wait; UI.wait = ms => w(ms * 8); });
    await startAll(t, ps);
    await t.gameEnds([a]);
    await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 2, 10000, 'game 2 starts');
    await t.gameEnds(ps, 100000); await t.logOk();
  }],

  /* ---------- Found by the random play test (soak.js), fixed in v3.64 ---------- */
  ['a phone that is offline never thinks it became the host', async t => {
    const o = { deadSockets: true }, ps = await table(t, ['Ann', 'Ben'], { Ann: o, Ben: o }), [a, b] = ps, ua = await a.uid();
    await startAll(t, ps); await waitLog(t, 8);
    await a.cut(true); // the host drops: Ben sees that, then drops too, and Ann is back before he is
    await b.waitFor(() => b.ev(u => !window.__pres()[u], ua), 10000, 'Ben sees Ann gone');
    await b.cut(true);
    await a.cut(false); await sleep(7000);
    t.ok(!(await b.toasts()).some(x => /You are now the host/.test(x)), 'Ben, offline, does not take over: ' + JSON.stringify(await b.toasts()));
    await b.cut(false);
    await t.gameEnds(ps); await t.logOk();
  }],

  ["the host's phone wakes up and starts the next game at once: not told to update", async t => {
    const ps = await table(t, ['Ann', 'Ben']), [a] = ps, ua = await a.uid();
    await startAll(t, ps); await t.gameEnds(ps);
    await db.set('presence/' + ua, null); await a.hide(true); await a.hide(false); // the entry went while the phone slept
    await t.waitFor(async () => !!(await db.get('presence/' + ua)), 5000, "Ann's entry is back");
    t.ok((await db.get('presence/' + ua)).ver === APP_VERSION, 'whole, with her version: ' + JSON.stringify(await db.get('presence/' + ua)));
    await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 2, 5000, 'game 2 starts');
    t.ok(!(await a.toasts()).some(x => /to update first/.test(x)), 'no update message');
    await t.gameEnds(ps);
  }],

  ['a join that can no longer finish is given up: the player gets into the next game', async t => {
    const ps = await table(t, ['Ann', 'Ben']), [a, b] = ps;
    await startAll(t, ps); await t.gameEnds(ps);
    // game 2 starts, but Ben's hand is gone before his phone could read it, so his join waits for ever
    await b.ev(() => { const on = Net.on; Net.on = (p, cb, e) => /\/priv\//.test(p) && !window.__hands ? () => {} : on(p, cb, e); });
    await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 2, 5000, 'game 2 starts');
    await sleep(2000);
    await b.ev(() => { window.__hands = true; });
    await a.auto(false); await a.leaveGame('End');
    await t.waitFor(async () => (await meta()).phase === 'over', 8000, 'game 2 ended');
    await a.auto(true); await a.start();
    await t.waitFor(async () => (await game()).no === 3, 8000, 'game 3 starts');
    await t.waitFor(async () => (await b.seatNames()).includes('Ann') && await b.atTable(), 15000, 'Ben is at the table');
    await t.gameEnds(ps); await t.logOk();
  }],

  ["the host's connection drops as the game ends: its points still reach the table scores, once", async t => {
    const o = { deadSockets: true }, ps = await table(t, ['Ann', 'Ben'], { Ann: o, Ben: o }), [a] = ps;
    await a.ev(() => { const x = Net.txn; Net.txn = (p, f, w) => /scores/.test(p) && !window.__cut ? (window.__cut = true, Promise.reject(new Error('disconnect'))) : x(p, f, w); }); // what Firebase does to a transaction cut off by a drop
    await startAll(t, ps); await t.gameEnds(ps);
    t.ok(await a.ev(() => window.__cut), 'the first try was cut off');
    await t.waitFor(async () => ((await db.get('scores')) || {}).game === 1, 8000, 'game 1 is in the scores');
    await sleep(2500);
    const sc = await db.get('scores');
    t.ok(Object.values(sc.p).every(x => x.games === 1), 'counted once: ' + JSON.stringify(sc.p));
  }],

  ['the host updates while a player is away and starts the next game: the player is shown the update, not left on the old results', async t => {
    const o = { deadSockets: true }, ps = await table(t, ['Ann', 'Ben'], { Ann: { away: 40, grace: 40 }, Ben: o }), [a, b] = ps, ub = await b.uid();
    await startAll(t, ps); await t.gameEnds(ps);
    await b.cut(true);
    await t.waitFor(async () => !(await db.get('presence/' + ub)), 10000, 'Ben is gone');
    a.o.ver = '99.00'; await a.reopen(); await a.auto(true);
    await a.start();
    await t.waitFor(async () => (await game()).no === 2, 8000, 'game 2 starts');
    t.ok(await seatOf(b) >= 0, 'Ben still has his seat');
    await b.cut(false);
    await t.waitFor(async () => await b.screen() === 'online' && /Update now/.test(await b.lobbyText()), 15000, 'Ben sees Update now');
  }],

  // ---- v3.66 (Vincent): developer options are off in an online game, but work in replays and bot games ----
  ['developer options do nothing in an online game (players and watchers), and work in its replays and in bot games', async t => {
    const ps = await table(t, ['Ann', 'Ben']), [a, b] = ps, w = await t.phone('Wes').open();
    const all = [a, b, w];
    for (const p of all) await p.ev(() => { ['dev', 'devHands', 'devWhy', 'devUndo', 'devControl'].forEach(k => Store.set(k, true)); Store.set('layout', 'landscape'); Store.set('replayMode', 'full'); });
    const look = p => p.ev(() => {
      const vis = s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; };
      return { dev: Dev.on(), mini: !!document.querySelector('.mini'), bar: vis('#devBar'), note: !!document.querySelector('#devWhy.show'),
        ctl: !!document.querySelector('.seat.ctl'), forced: document.getElementById('app').classList.contains('rot') };
    });
    const off = async (p, when) => { const r = await look(p); t.ok(!Object.values(r).some(Boolean), `${p.name}, ${when}: ${JSON.stringify(r)}`); };
    await startAll(t, ps); await watchNow(t, w);
    await waitLog(t, 9);
    await a.ev(() => document.querySelectorAll('#play .seat .avatar').forEach((e, i) => { if (/🤖/.test(e.textContent)) e.click(); })); // would take over a bot
    await a.ev(() => { const x = [...document.querySelectorAll('.modal button')].find(e => /Cancel/.test(e.textContent)); if (x) x.click(); });
    for (const p of all) await off(p, 'during the game');
    const opts = await a.ev(() => { App.optionsModal(); const m = [...document.querySelectorAll('.modal')].pop(), s = m.textContent; [...m.querySelectorAll('button')].find(e => e.textContent === 'Done').click(); return s; });
    t.ok(/Off during online games/.test(opts) && !/Undo button/.test(opts), 'Options says they are off');
    await t.gameEnds(ps);
    for (const p of ps) await p.auto(false);
    await off(a, 'at the results');
    for (const mode of ['full', 'summary']) {
      await a.ev(m => Store.set('replayMode', m), mode);
      await a.clickText('.modal button', /▶ Replay/);
      const sel = mode === 'full' ? '#rpDealBtn' : '#replay [aria-label="Play this deal"]';
      await t.waitFor(() => a.ev(s => { const e = document.querySelector(s); return !!e && e.style.display !== 'none'; }, sel), 8000, `🎮 in the ${mode} replay`);
      const r = await look(a);
      t.ok(r.dev && r.forced && (mode === 'summary' || r.bar), `on in the ${mode} replay: ${JSON.stringify(r)}`);
      if (mode === 'full') await a.ev(() => PlayMode.afterReplay && document.querySelector('#play .topbar .icon-btn').click());
      else await a.ev(() => document.querySelector('#replay .topbar .icon-btn').click());
      await t.waitFor(() => a.ev(() => !!document.querySelector('.result-title')), 8000, 'back at the results');
      await off(a, `back from the ${mode} replay`);
    }
    // Ben is still in the summary replay when the next game starts: the replay closes and the game has no tools
    await b.ev(() => Store.set('replayMode', 'summary'));
    await b.clickText('.modal button', /▶ Replay/);
    await a.auto(true); await a.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 2 && await b.atTable(), 15000, 'game 2');
    await t.waitFor(() => b.ev(() => document.getElementById('replay').classList.contains('hidden')), 8000, "Ben's replay closed");
    await b.auto(true); await waitLog(t, 9);
    await off(b, 'in game 2');
    await a.leaveGame('End'); await t.waitFor(async () => await b.screen() === 'online', 10000, 'Ben in the lobby');
    await b.homeFromLobby();
    await b.ev(() => { document.getElementById('home').classList.add('hidden'); PlayMode.start(); });
    await t.waitFor(async () => { const r = await look(b); return r.dev && r.mini && r.bar && r.forced; }, 30000, 'they work in a bot game');
  }],
  // ---- Vincent, 24 Dec: does a deal played again from an online game's replay count? It must not, anywhere. ----
  ['🎮 a deal played again from an online game\'s replay, to the end and twice, counts in no scores (table or phone)', async t => {
    const ps = await table(t, ['Ann', 'Ben']);
    await startAll(t, ps);
    await t.gameEnds(ps);
    for (const p of ps) await p.auto(false);
    await t.waitFor(async () => { const s = await db.get('scores'); return s && s.games && s.games.g1; }, 8000, 'game 1 is in the table scores');
    const shared = async () => JSON.stringify([await db.get('scores'), await log(), await meta()]);
    const own = p => p.ev(() => JSON.stringify(['botScores', 'botRounds', 'botMeta'].map(k => Store.get(k, null))));
    const before = await shared(), mine = await Promise.all(ps.map(own));
    // Finished practice game: its own results say so, and nothing was added.
    const finished = (p, n) => t.waitFor(() => p.ev(() => /not counted/.test((document.querySelector('.modal .result-sub') || {}).textContent || '')), 120000, `${p.name}'s practice game ${n} ends, marked "not counted"`);
    await Promise.all(ps.map(async p => { // the host (who writes the table scores) and a player
      await p.ev(() => { Store.set('dev', true); Store.set('replayMode', 'full'); PlayMode.devRefresh(); });
      await p.clickText('.modal button', /▶ Replay/);
      await t.waitFor(() => p.ev(() => !!document.querySelector('#rpDealBtn')), 8000, 'full replay opens');
      await p.ev(() => document.querySelector('#rpDealBtn').click());
      await p.clickText('.modal button', /^Keep the bids$/);
      await p.auto(true);
      await finished(p, 1);
      await p.auto(false);
      await p.clickText('.modal button', /Same deal/);
      await t.waitFor(() => p.ev(() => !document.querySelector('.modal .result-sub')), 8000, 'the same deal starts again');
      await p.auto(true);
      await finished(p, 2);
      await p.auto(false);
    }));
    t.ok(await shared() === before, 'the table scores, log and game number are untouched');
    for (const [i, p] of ps.entries()) t.ok(await own(p) === mine[i], `${p.name}'s own vs-bots scores are untouched`);
    for (const p of ps) { await p.clickText('.modal button', /^Home$/); await t.waitFor(async () => await p.screen() === 'online', 8000, p.name + ' is back in the lobby'); }
    // The next online game counts as usual: once.
    await startAll(t, ps);
    await t.gameEnds(ps); await t.logOk();
    await t.waitFor(async () => Object.keys((await db.get('scores')).games).join() === 'g1,g2', 8000, 'only games 1 and 2 are in the table scores');
  }],
  // ---- v3.68: the four bugs the 100,000 simulated online games found (each one fails on v3.67) ----
  ['a player who bids 7 and picks the middle cards while the host is out of touch: both moves count and the game goes on', async t => {
    t.grace = 30; t.away = 60;
    const ps = await table(t, ['Ann', 'Ben']), [a, b] = ps;
    await a.auto(true, { bid: 'pass' }); await b.auto(true, { hold: true, bid: 'max', kitty: 3 });
    await a.start();
    await t.waitFor(() => b.ev(() => [...document.querySelectorAll('.bidbtn')].some(x => x.offsetParent)), 60000, 'Ben is asked to bid');
    await a.offline(true);
    const k0 = (await log()).length;
    await b.auto(true, { hold: false });
    await t.waitFor(() => b.ev(() => !!document.querySelector('.kittyrow')), 20000, 'Ben picks middle cards');
    await sleep(4000);
    t.ok((await log()).length === k0, 'the host logged nothing meanwhile');
    await a.offline(false);
    await t.waitFor(inPlay, 40000, 'the game goes on once the host is back');
    const l = await log(), sb = await seatOf(b);
    t.ok(l.some(e => e.t === 'bid' && e.s === sb && e.v === 7), "Ben's bid of 7 was logged");
    t.ok(l.some(e => e.t === 'kitty' && e.s === sb && Object.values(e.v).length === 3), 'and so was his pick of 3 middle cards');
    await t.gameEnds(ps); await t.logOk();
  }],
  ['the host taps Leave while their connection is dead: the other player still becomes the host', async t => {
    t.grace = 20; t.away = 60;
    const ps = await table(t, ['Ann', 'Ben'], { Ann: { deadSockets: true } }), [a, b] = ps, ua = await a.uid(), ub = await b.uid();
    await startAll(t, ps, { Ben: { bid: 'pass' } });
    await t.waitFor(inPlay, 60000, 'cards are played');
    await a.killSockets(); await a.leaveGame('Leave'); // dead, and her page hasn't noticed
    await t.waitFor(async () => (await meta()).hostUid === ub, 30000, 'Ben is the host');
    const k = (await log()).length;
    await t.waitFor(async () => (await log()).length > k + 2 || (await meta()).phase === 'over', 30000, 'the game goes on');
    await t.gameEnds([b]); await t.logOk();
    t.ok(await a.screen() === 'online' && (await game()).uids.indexOf(ua) < 0, 'Ann is in the lobby and a bot has her seat');
  }],
  ['the host changes right after the middle cards were picked: bidder and partner keep the cards they were given', async t => {
    t.speed = 1; t.grace = 20; t.away = 60; // normal speed: the new host must be in the 1.1 s pause that shows the pick
    const ps = await table(t, ['Ann', 'Ben', 'Cat']), [a, b, c] = ps, uc = await c.uid();
    await a.auto(true, { bid: 'pass' }); await c.auto(true, { bid: 'pass' }); await b.auto(true, { bid: 'max', kitty: 4 });
    await a.start();
    const kt = await (async () => { const end = Date.now() + 90000; while (Date.now() < end) { const e = (await log()).find(x => x.t === 'kitty'); if (e) return e; await sleep(40); } })();
    t.ok(kt && kt.s === await seatOf(b), 'Ben picked middle cards');
    await sleep(350); await db.set('meta/hostUid', uc);
    const idx = Object.values(kt.v), sec = Object.values((await db.get('secret')).kitty), want = [...idx, ...[0, 1, 2, 3, 4, 5].filter(i => !idx.includes(i))].map(i => sec[i]);
    await t.waitFor(() => c.ev(() => PlayMode.online()).then(async () => (await c.toasts()).some(x => /You are now the host/.test(x))), 15000, 'Cat is the host');
    for (const p of ps) await p.ev(() => { const w = UI.wait; UI.wait = ms => w(ms / 6); }).catch(() => {});
    await sleep(3000);
    const mine = Object.values((await db.get(`priv/${kt.s}/kitty`)).ids);
    t.ok(mine.join() === want.slice(0, idx.length).join(), `Ben's middle cards are unchanged (${mine} / ${want.slice(0, idx.length)})`);
    await t.gameEnds(ps);
    const l = await t.logOk();
    t.ok(Object.values(l[l.length - 1].v.kitty).join() === want.join(), 'and the finished game has the same split');
    const used = l.filter(e => e.t === 'play' && e.v).flatMap(e => Object.values(e.v));
    t.ok(new Set(used).size === used.length, 'no card was played twice');
  }],
  ['a host who drops out and comes back after the game has ended sees how it ended', async t => {
    const ps = await table(t, ['Ann', 'Ben'], { Ann: { deadSockets: true } }), [a, b] = ps;
    await startAll(t, ps);
    await t.waitFor(inPlay, 60000, 'cards are played');
    await a.cut(true);
    const ub = await b.uid();
    await t.waitFor(async () => (await meta()).hostUid === ub, 60000, 'Ben takes over as host');
    await t.gameEnds([b]);
    t.ok(!(await a.result()), 'Ann has no result yet');
    await a.cut(false);
    await t.gameEnds(ps); await t.logOk();
    const s = await db.get('scores');
    t.ok(Object.keys(s.games).length === 1, 'the game is in the table scores once');
    await b.clickText('.modal button', /^Next game$/);
    await t.waitFor(async () => (await game()).no === 2 && await a.atTable() && !(await a.result()), 20000, 'Ann is in the next game');
  }],
];
