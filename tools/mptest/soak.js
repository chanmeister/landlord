/* Random play at the online table: several phones play game after game while drops, dead connections, app switches, reloads,
   leaving, watching, slow phones and kicks happen at random. After each burst everything is put right and every phone must
   agree with the database (same game, same move, same names, same card counts), or the run fails with its seed and trace.
   node tools/mptest/soak.js [--seed N] [--minutes M] [--phones 3|4] [--trace]     See README.md. */
process.env.OL_DEBUG = '1';
const L = require('./lib');
const { db, sleep } = L;
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : +args[i + 1]; };
const QUIET = /(takeHost|adopt) Error: disconnect/; // a takeover cut off by its own connection dropping: watch() tries again
const SETTLE = 60000; // the app's own checks: grace 3-8 s, heartbeat up to 18 s, then a rejoin
const STUCK = 0;

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const list = x => Array.isArray(x) ? x.filter(Boolean) : Object.values(x || {});

// What one phone shows
const look = p => p.ev(() => {
  const vis = id => { const e = document.getElementById(id); return !!e && !e.classList.contains('hidden'); };
  const o = window.__ol(), t = document.querySelector('.result-title');
  const shut = !t && [...document.querySelectorAll('#play button')].some(b => /^(Next game|The host starts the next game)$/.test(b.textContent.trim()) && b.offsetParent !== null); // results closed, the buttons under them still there
  return { uid: Net.uid(), screen: vis('online') ? 'online' : vis('play') ? 'play' : 'home', result: t ? t.textContent : shut ? 'closed' : null,
    n: o.n, my: o.my, running: o.running, joining: o.joining, isHost: o.isHost, watching: o.watching, no: o.no,
    names: [...document.querySelectorAll('#play .seat .name')].map(e => e.textContent),
    counts: [0, 1, 2, 3, 4, 5].map(k => { const c = document.getElementById('cnt' + k); return c ? +c.textContent.replace(/\D/g, '') || 0 : -1; }) };
});
async function truth() { const x = await db.get(''); return { meta: x.meta || {}, game: x.game || {}, log: list(x.log), subs: x.subs || {}, scores: x.scores || {}, presence: x.presence || {} }; }
// Cards each seat holds after the logged moves
function countsOf(d) {
  const c = Array(6).fill(17); let bid = null, best = 0;
  for (const e of d.log) {
    if (e.t === 'bid' && e.v > best) { best = e.v; bid = e.s; }
    if (e.t === 'kitty') { c[bid] += e.v.length; c[(bid + 3) % 6] += 6 - e.v.length; }
    if (e.t === 'play' && e.v) c[e.s] -= e.v.length;
  }
  return c;
}
// '' if every phone agrees with the database, else what is wrong
async function disagree(phones) {
  const d = await truth(), { meta, game } = d, out = [], seen = [];
  const hosts = phones.filter(p => p.id === meta.hostUid);
  if (hosts.length !== 1) out.push('the host is not one of the phones: ' + meta.hostUid);
  const live = meta.phase === 'play', want = live ? countsOf(d) : null;
  for (const p of phones) {
    const s = await look(p); seen.push([p.name, s]);
    if (!d.presence[s.uid]) out.push(p.name + ' has no presence');
    const seat = live ? game.uids.indexOf(s.uid) : -1, sub = seat >= 0 && d.subs[seat];
    if (sub === 'gone') out.push(`a bot still plays for ${p.name}`);
    if (live && seat >= 0 && sub !== 'left' && s.screen !== 'play') out.push(`${p.name} has a seat but shows ${s.screen}`);
    if (live && seat < 0 && s.screen === 'play' && !s.watching) out.push(`${p.name} sits at a table without a seat`);
    if (live && s.screen === 'play') {
      if (s.running !== game.no || s.no !== game.no) out.push(`${p.name} is at game ${s.no}, not ${game.no}`);
      if (s.isHost !== (s.uid === meta.hostUid)) out.push(`${p.name} ${s.isHost ? 'thinks they are' : 'does not know they are'} the host`);
      if (seat >= 0 && s.my !== seat) out.push(`${p.name} sits at ${s.my}, not ${seat}`);
      if (s.n !== d.log.length) out.push(`${p.name} is at move ${s.n} of ${d.log.length}`);
      for (let k = 0; k < 6; k++) {
        const a = (k + s.my) % 6, nm = game.kinds[a] === 'bot' ? game.names[a] + ' bot' : d.subs[a] ? '🤖 for ' + game.names[a] : game.names[a];
        if (k && s.names[k - 1] !== nm) out.push(`${p.name} sees "${s.names[k - 1]}" instead of "${nm}"`);
        if (s.counts[k] !== want[a]) out.push(`${p.name} sees ${s.counts[k]} cards at ${nm}, not ${want[a]}`);
      }
    }
    if (!live && s.screen === 'play' && !s.result) out.push(`${p.name} is stuck at a finished game`);
  }
  if (!live) { const rs = new Set(seen.filter(([, s]) => s.screen === 'play' && s.result && s.no === meta.gameNo).map(([, s]) => s.result.replace(/^(\S+ )?You\b.*$/, ''))); rs.delete(''); rs.delete('closed'); if (rs.size > 1) out.push('different results: ' + [...rs].join(' / ')); }
  if (!live && meta.gameNo && meta.ended !== meta.gameNo && !(d.scores.games || {})['g' + meta.gameNo]) out.push(`game ${meta.gameNo} is missing from the table scores`);
  const now = await truth(); // the game moved on while I looked: not a fair comparison
  if (now.log.length !== d.log.length || now.meta.phase !== meta.phase || now.meta.gameNo !== meta.gameNo) return { why: 'the game keeps moving', seen };
  return { why: out.join('; '), seen, live };
}

async function world(browser, base, seed, until, nPhones, stats) {
  const r = rng(seed), pick = a => a[Math.floor(r() * a.length)], between = (a, b) => Math.round(a + r() * (b - a));
  const t = new L.T({ browser, base }), trace = [], say = s => { trace.push(`${((Date.now() - t0) / 1000).toFixed(0)}s ${s}`); if (args.includes('--trace')) console.log(trace[trace.length - 1]); };
  const t0 = Date.now();
  await db.clear();
  const phones = [];
  for (const nm of ['Ann', 'Ben', 'Cat', 'Dan'].slice(0, nPhones)) { const p = await t.phone(nm, { deadSockets: true, beat: 3 }).open(); p.id = await p.uid(); phones.push(p); }
  for (const [i, p] of phones.slice(0, Math.max(2, nPhones - 1)).entries()) await p.sit(i); // the last one starts as a watcher
  const autoOn = () => Promise.all(phones.map((p, i) => p.auto(true, { bid: i ? 'mix' : 'min', hold: false })));
  await autoOn();
  const click = (p, sel, re) => p.ev(([s, x]) => { const b = [...document.querySelectorAll(s)].find(b => new RegExp(x).test(b.textContent.trim()) && b.offsetParent !== null && !b.disabled); if (b) b.click(); return !!b; }, [sel, re]);
  const nextGame = async () => { const m = await db.get('meta'), h = phones.find(p => m && p.id === m.hostUid); if (h && m.phase !== 'play' && (await click(h, '#play button, .modal button', '^Next game$') || await click(h, '.ol-actions button', '^▶'))) say(h.name + ' starts the next game'); };
  // Phones in the lobby come back in some way or other
  const lobby = async () => {
    const m = await db.get('meta') || {};
    for (const p of phones) {
      const s = await look(p); if (s.screen !== 'online') continue;
      const seats = await db.get('seats') || {}, mine = Object.values(seats).some(x => x && x.uid === p.id);
      if (m.phase === 'play' && !mine) {
        if (r() < 0.65) { if (await click(p, '.ol-seat button', '^Take this seat$')) say(p.name + ' takes a seat'); }
        else if (await click(p, '.ol-actions button', 'Watch the game')) say(p.name + ' watches');
      } else if (m.phase !== 'play' && !mine && (r() < 0.6 || p.id === m.hostUid)) { if (await click(p, '.ol-seat button', '^Sit here$')) say(p.name + ' sits down'); }
    }
  };
  const FAULTS = {
    blip: async p => { await p.cut(true); await sleep(between(200, 2000)); await p.cut(false); },
    drop: async p => { await p.cut(true); await sleep(between(3000, 8000)); await p.cut(false); },
    dead: async p => { await p.killSockets(); await sleep(between(500, 6000)); },
    lock: async p => { await p.hide(true); await p.cut(true); await sleep(between(1000, 11000)); await p.cut(false); await p.hide(false); },
    away: async p => { await p.hide(true); await sleep(between(500, 5000)); await p.hide(false); },
    reload: async p => { await p.reopen(); await p.auto(true, { bid: 'min' }); },
    leave: async p => { if (!(await p.atTable())) return; await p.ev(() => { const b = document.querySelector('#play .topbar .icon-btn[aria-label="Home"]'); b && b.click(); }); await sleep(150); await click(p, '.modal button', '^Leave$'); },
    home: async p => { if (await click(p, '.ol-top button', 'Home')) { await sleep(between(200, 4000)); await p.online(); } },
    slow: async p => { await p.ev(k => { window.__w = window.__w || UI.wait; UI.wait = ms => window.__w(ms * k); }, pick([1, 3, 6])); },
    kick: async p => { const m = await db.get('meta'), g = await db.get('game'), h = phones.find(x => x.id === m.hostUid); if (!h || h === p || m.phase !== 'play' || !g.uids.includes(p.id) || !(await h.atTable())) return; await h.ev(u => { const o = window.__ol(), a = window.__gm().uids.indexOf(u); const e = document.querySelector('#seat' + ((a - o.my + 6) % 6) + ' .avatar'); e && e.click(); }, p.id); await sleep(150); await click(h, '.modal button', '^Kick$'); },
  };
  const BAG = ['blip', 'blip', 'drop', 'drop', 'dead', 'dead', 'lock', 'lock', 'away', 'reload', 'reload', 'leave', 'home', 'slow', 'kick'];
  let err = null, last = null;
  try {
    await phones[0].start(); say('game 1 starts');
    for (let round = 1; Date.now() < until; round++) {
      await sleep(between(300, 5000));
      if (r() < 0.35) { const lim = Date.now() + 45000; while (Date.now() < lim && (await db.get('meta')).phase === 'play') await sleep(300); await sleep(between(0, 1500)); } // now and then: play on to the end of the game, where the next one starts
      await lobby();
      const m = await db.get('meta');
      // 1-3 phones get something, partly at the same time; between games the host may press Next game in the middle of it
      const who = phones.slice().sort(() => r() - 0.5).slice(0, pick([1, 1, 2, 2, 3]));
      const jobs = who.map(p => { const f = pick(BAG), d = between(0, 1500); return (async () => { await sleep(d); say(`${p.name}: ${f}`); stats.faults[f] = (stats.faults[f] || 0) + 1; await FAULTS[f](p); })(); });
      if (m && m.phase !== 'play') jobs.push((async () => { await sleep(between(0, 2500)); await nextGame(); })());
      await Promise.all(jobs);
      await lobby();
      // Everybody stops choosing: the game comes to rest at a person's turn (or ends), then every phone must agree
      await Promise.all(phones.map(p => p.auto(true, { hold: true })));
      const end = Date.now() + SETTLE; let ok = 0;
      while (ok < 2) {
        last = await disagree(phones);
        ok = last.why ? 0 : ok + 1;
        if (ok < 2 && Date.now() > end) throw new Error('phones never agreed: ' + last.why);
        await sleep(500);
      }
      stats.rounds++; say(`round ${round} ok (${last.live ? 'playing' : 'between games'}, log ${(await truth()).log.length})`);
      await autoOn();
      if (!last.live) { await lobby(); if (r() < 0.6) await nextGame(); }
      for (const p of phones) await p.collect();
      const bad = t.errors().filter(e => !L.BENIGN.test(e) && !QUIET.test(e));
      if (bad.length) throw new Error('errors on the phones: ' + [...new Set(bad)].slice(0, 5).join(' | '));
    }
  } catch (e) { err = e; }
  if (err) {
    console.log(`✗ seed ${seed}: ${err.message}\n  trace:\n    ${trace.slice(-25).join('\n    ')}`);
    for (const p of phones) if (p.page) console.log(`  ${p.name}`, JSON.stringify(await look(p).catch(e => e.message)), '\n    ', JSON.stringify(await p.ev(() => { const o = window.__ol(); return { waiters: o.waiters, subs: o.subs, logLen: o.logLen, hostG: o.hostG, toasts: window.__toasts.slice(-5) }; }).catch(() => null)));
    const d = await truth(); console.log('  database', JSON.stringify({ meta: d.meta, uids: d.game.uids, names: d.game.names, subs: d.subs, log: d.log.length, last: d.log.slice(-3).map(({ w, ...e }) => e), who: phones.map(p => p.name + '=' + p.id) }));
  }
  stats.games += ((await db.get('meta')) || {}).gameNo || 0;
  await t.end();
  return !err;
}

(async () => {
  if (!(await L.emulatorsUp())) { console.error('Firebase emulators not running. See tools/mptest/README.md.'); process.exit(2); }
  await L.db.loadRules();
  const srv = await L.serve(+process.env.PORT || 8790), browser = await L.chromium.launch();
  const until = Date.now() + opt('minutes', 5) * 60000, stats = { rounds: 0, games: 0, faults: {} };
  let seed = opt('seed', Math.floor(Math.random() * 1e6)), fails = 0, worlds = 0;
  // a fresh table every 2 minutes at most, or after a failure
  while (Date.now() < until - 5000) { worlds++; if (!(await world(browser, `http://127.0.0.1:${srv.address().port}`, seed, Math.min(until, Date.now() + 120000), opt('phones', 3), stats))) fails++; seed++; }
  console.log(`${fails ? '✗' : '✓'} ${stats.rounds} rounds agreed, ${fails} failures at ${worlds} tables, ${stats.games} games, faults ${JSON.stringify(stats.faults)}`);
  await browser.close(); srv.close(); process.exit(fails ? 1 : 0);
})();
