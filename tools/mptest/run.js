/* Runs the multiplayer scenarios against the local Firebase emulators.
   node tools/mptest/run.js [filter words] [--list] [--headed] [--keep-going]
   See README.md for setup (emulators + firebase SDK). */
const L = require('./lib');
const SCEN = require('./scenarios');

// Console noise that is expected when a phone goes offline or a rules test is refused.
const BENIGN = /permission_denied|PERMISSION_DENIED|ERR_INTERNET_DISCONNECTED|net::ERR_|WebSocket|Failed to load resource|Client is offline|Permissions policy violation: unload/i;

(async () => {
  const args = process.argv.slice(2), words = args.filter(a => !a.startsWith('--'));
  const list = SCEN.map(([name, fn], i) => ({ i: i + 1, name, fn })).filter(s => !words.length || words.some(w => String(s.i) === w || s.name.toLowerCase().includes(w.toLowerCase())));
  if (args.includes('--list')) { list.forEach(s => console.log(String(s.i).padStart(2), s.name)); return; }
  if (!(await L.emulatorsUp())) { console.error('Firebase emulators not running (database :9000, auth :9099). See tools/mptest/README.md.'); process.exit(2); }
  await L.db.loadRules();
  const srv = await L.serve(+process.env.PORT || 8790);
  const browser = await L.chromium.launch({ headless: !args.includes('--headed') });
  const res = [];
  for (const s of list) {
    await L.db.clear();
    const t = new L.T({ browser, base: `http://127.0.0.1:${srv.address().port}` });
    const t0 = Date.now(); let err = null;
    try { await s.fn(t); for (const p of t.phones) await p.collect(); } catch (e) { err = e; }
    const bad = t.errors().filter(e => !BENIGN.test(e));
    if (!err && bad.length) err = new Error('errors on the phones:\n    ' + bad.slice(0, 8).join('\n    '));
    const sec = ((Date.now() - t0) / 1000).toFixed(0);
    if (err) {
      console.log(`✗ ${s.i}. ${s.name} (${sec}s)\n    ${err.message.split('\n').join('\n    ')}`);
      for (const p of t.phones) if (p.page) console.log(`    ${p.name}: screen ${await p.screen().catch(() => '?')}, toasts ${JSON.stringify((await p.toasts().catch(() => [])).slice(-4))}`);
      if (process.env.OL_DEBUG) for (const p of t.phones) if (p.page) console.log(`    ${p.name} state`, JSON.stringify(await p.ev(() => window.__ol && window.__ol()).catch(() => null)));
      const m = await L.db.get('meta').catch(() => null); console.log('    meta', JSON.stringify(m));
    } else console.log(`✓ ${s.i}. ${s.name} (${sec}s)`);
    res.push({ name: s.name, ok: !err, sec });
    await t.end();
    if (err && !args.includes('--keep-going') && list.length === 1) break;
  }
  const ok = res.filter(r => r.ok).length;
  console.log(`\n${ok}/${res.length} passed`);
  await browser.close(); srv.close();
  process.exit(ok === res.length ? 0 : 1);
})();
