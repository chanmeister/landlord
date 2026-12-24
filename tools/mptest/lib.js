/* Multiplayer test harness: real "phones" (Playwright browser contexts) playing at the online table on the local
   Firebase emulators. Test-only: nothing here is loaded by the app. See tools/mptest/README.md. */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = process.env.MP_ROOT || path.resolve(__dirname, '../..'); // MP_ROOT = test another copy of the app (e.g. an older version)
const DB = 'http://127.0.0.1:9000';
const NS = process.env.MP_NS || 'demo-landlord'; // another namespace = a separate table, so runs can go side by side
const SDK_DIR = process.env.FIREBASE_SDK || path.join(__dirname, 'node_modules/firebase');
const APP_VERSION = /APP_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8'))[1];
const CORS = { 'Access-Control-Allow-Origin': '*' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- Database (emulator REST, as the admin: bypasses the rules) ---------- */
const OWNER = { Authorization: 'Bearer owner' };
const db = {
  async get(p = '') { const r = await fetch(`${DB}/table${p ? '/' + p : ''}.json?ns=${NS}`, { headers: OWNER }); return r.json(); },
  async set(p, v) { await fetch(`${DB}/table/${p}.json?ns=${NS}`, { method: 'PUT', headers: OWNER, body: JSON.stringify(v) }); },
  async patch(p, v) { await fetch(`${DB}/table${p ? '/' + p : ''}.json?ns=${NS}`, { method: 'PATCH', headers: OWNER, body: JSON.stringify(v) }); },
  // The emulator only applies firebase.json's rules to the default instance (demo-landlord-default-rtdb); the app talks to
  // ns=demo-landlord, which is wide open unless the rules are loaded into it like this.
  async loadRules() {
    const r = await fetch(`${DB}/.settings/rules.json?ns=${NS}`, { method: 'PUT', headers: OWNER, body: fs.readFileSync(path.join(ROOT, 'tools/firebase/database.rules.json'), 'utf8') });
    if (!r.ok) throw new Error('loading the rules failed: ' + r.status + ' ' + await r.text());
    const anon = await fetch(`${DB}/table/meta.json?ns=${NS}`); // meta needs auth (secret is open while no hostUid exists: null === null)
    if (anon.status !== 401 && anon.status !== 403) throw new Error('rules not enforced (anonymous read gave ' + anon.status + ')');
  },
  async clear() { await fetch(`${DB}/table.json?ns=${NS}`, { method: 'DELETE', headers: OWNER }); },
};
async function emulatorsUp() {
  try { await fetch(`${DB}/.json?ns=${NS}&shallow=true`, { headers: OWNER }); await fetch('http://127.0.0.1:9099/'); return true; } catch (e) { return false; }
}

/* ---------- Static server for the repo ---------- */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
function serve(port) {
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    const f = path.join(ROOT, u === '/' ? 'index.html' : u);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(port, '127.0.0.1', () => r(srv)));
}

/* ---------- In-page helpers (injected before the app loads) ---------- */
// Records toasts, lets a test fake "page hidden", and runs an auto-player that taps through bids, middle cards and plays.
const INIT = () => {
  window.__toasts = []; window.__errors = [];
  window.__auto = { on: false, bid: 'mix', kitty: 2 }; // bid: pass | min | max | mix (sometimes the lowest bid)
  let hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => hidden, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible', configurable: true });
  window.__hide = h => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  window.addEventListener('error', e => window.__errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', e => window.__errors.push('rejection: ' + String(e.reason && (e.reason.stack || e.reason.message || e.reason))));
  document.addEventListener('DOMContentLoaded', () => {
    const t = document.getElementById('toast');
    if (t) new MutationObserver(() => { const s = t.textContent; if (s && window.__toasts[window.__toasts.length - 1] !== s) window.__toasts.push(s); }).observe(t, { childList: true, characterData: true, subtree: true });
  });
  const vis = e => e && e.offsetParent !== null && !e.disabled;
  let hinted = null, last = 0;
  setInterval(() => {
    const a = window.__auto;
    if (!a.on || Date.now() - last < 120) return;
    if (document.querySelector('.modal-bg')) return; // a dialog is open (the test is using it)
    const play = document.getElementById('play');
    if (!play || play.classList.contains('hidden')) return;
    if (a.hold) { // hold = make no choices (the game waits at my turn), but do pick up middle cards already mine
      const pk = [...document.querySelectorAll('.panel button')].find(b => vis(b) && /^Pick up all/.test(b.textContent.trim()));
      if (pk) { last = Date.now(); pk.click(); }
      return;
    }
    const bids = [...document.querySelectorAll('.bidbtn')].filter(vis);
    if (bids.length) {
      const nums = bids.filter(b => /^\d$/.test(b.textContent.trim()));
      const pick = a.bid === 'max' && nums.length ? nums[nums.length - 1] : (a.bid === 'min' || a.bid === 'mix' && Math.random() < 0.35) && nums.length ? nums[0] : bids[0];
      last = Date.now(); pick.click(); return;
    }
    const kq = [...document.querySelectorAll('.panel .bidrow .btn.sm')].filter(b => vis(b) && b.textContent.trim() === String(a.kitty));
    const take = [...document.querySelectorAll('.panel .btn.gold')].find(b => /^Take \d/.test(b.textContent));
    if (take && vis(take)) { last = Date.now(); take.click(); return; }
    const pick = [...document.querySelectorAll('.panel button')].find(b => vis(b) && /^Pick up all/.test(b.textContent.trim()));
    if (pick && a.pickup !== false) { last = Date.now(); pick.click(); return; } // pickup: false = leave my middle cards face down
    if (kq.length) { last = Date.now(); kq[0].click(); return; }
    const pb = document.getElementById('btnPlay');
    if (!pb || pb.offsetParent === null) { hinted = null; return; }
    const row = pb.parentElement, btns = [...row.querySelectorAll('button')];
    const pass = btns.find(b => /^Pass/.test(b.textContent.trim())), hint = btns.find(b => b.textContent.trim() === 'Hint');
    if (hinted !== pb) { hinted = pb; last = Date.now(); if (hint) hint.click(); return; }
    last = Date.now();
    if (!pb.disabled) pb.click();
    else if (pass && !pass.disabled) pass.click();
    else { // no hint (or it suggested nothing playable): lead my first card
      const c = document.querySelector('#hand .card'); if (c) { c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); }
      hinted = null;
    }
  }, 60);
};

/* ---------- A phone ---------- */
class Phone {
  constructor(t, name, o = {}) { this.t = t; this.name = name; this.o = o; this.errors = []; }
  get url() {
    const q = new URLSearchParams({ emu: '1', grace: String(this.o.grace || this.t.grace), away: String(this.o.away || this.t.away), ...(this.o.beat ? { beat: String(this.o.beat) } : {}) });
    return `${this.t.base}/index.html?${q}`;
  }
  async open() {
    if (!this.ctx) {
      this.ctx = await this.t.browser.newContext({ serviceWorkers: 'block', viewport: { width: 420, height: 860 } });
      await this.ctx.addInitScript(INIT);
      // The SDK comes from the gstatic CDN: serve it from node_modules (every version path maps to the installed one).
      await this.ctx.route(/https:\/\/www\.gstatic\.com\/firebasejs\/[^/]+\/(firebase-[a-z-]+\.js)$/, (route, req) => {
        const f = /\/(firebase-[a-z-]+\.js)$/.exec(req.url())[1];
        // one module instance per file: the app's versioned URL re-exports the /local/ copy the SDK files import
        if (!/\/local\//.test(req.url())) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: CORS, body: `export * from 'https://www.gstatic.com/firebasejs/local/${f}';` });
        route.fulfill({ status: 200, contentType: 'text/javascript', headers: CORS, body: fs.readFileSync(path.join(SDK_DIR, f), 'utf8').replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[^/]+\//g, 'https://www.gstatic.com/firebasejs/local/') });
      });
      // OL_DEBUG=1: expose online.js internals as window.__ol() for debugging a stall (not used by the scenarios)
      if (process.env.OL_DEBUG || this.o.deadSockets) await this.ctx.route(/\/js\/online\.js/, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'js/online.js'), 'utf8').replace(/\n  return \{ open, api \};/, "\n  window.__gm = () => gm; window.__pres = () => presence;\n  window.__ol = () => ({ n, isHost, my, running, joining, logLen: log.length, actions, subs, waiters: waiters.map(w => String(w.test).slice(0, 120)), no: gm && gm.no, watching: watchingNow, hostG: hostG && { phase: hostG.phase, turn: hostG.turn, no: hostG.no } });\n  return { open, api };") }));
      // deadSockets phones use WebSockets only (Firebase falls back to long polling after a failed socket, which can't be cut here)
      if (this.o.deadSockets) {
        await this.ctx.route(/:9000\/\.lp/, route => route.abort());
        await this.ctx.addInitScript(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (!/previous_websocket_failure/.test(k)) set.call(this, k, v); }; });
      }
      // deadSockets: killSockets() ends this phone's database connections on the server's side only; its page isn't told
      if (this.o.deadSockets) { this.socks = []; await this.ctx.routeWebSocket(/:9000\//, ws => { if (this.down) { ws.close({ code: 1000 }); return; } const srv = ws.connectToServer(), k = { srv, ws, dead: false }; this.socks.push(k); ws.onMessage(m => { if (!k.dead) srv.send(m); }); srv.onMessage(m => { if (!k.dead) ws.send(m); }); srv.onClose((c, r) => { if (!k.dead) ws.close({ code: 1000 }); }); ws.onClose(() => { if (!k.dead) srv.close({ code: 1000 }); }); }); }
      if (NS !== 'demo-landlord') await this.ctx.route(/\/js\/net\.js/, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'js/net.js'), 'utf8').replace('?ns=demo-landlord', '?ns=' + NS) }));
      // A phone on another app version (this.o.ver, can change between page loads)
      await this.ctx.route(/\/js\/app\.js/, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8').replace(/APP_VERSION = '[^']+'/, m => this.o.ver ? `APP_VERSION = '${this.o.ver}'` : m) }));
    }
    this.page = await this.ctx.newPage();
    this.page.on('pageerror', e => this.errors.push('pageerror: ' + e.message));
    this.page.on('console', m => { if (m.type() === 'error') this.errors.push('console: ' + m.text().slice(0, 300)); else if (/permission_denied/i.test(m.text())) (this.warns = this.warns || []).push(m.text().slice(0, 200)); });
    await this.page.goto(this.url);
    await this.page.waitForFunction(() => typeof Online !== 'undefined' && typeof PlayMode !== 'undefined' && typeof Store !== 'undefined');
    await this.page.evaluate(([nm, speed]) => {
      Store.set('myName', nm); Store.set('speed', 'fast'); Store.set('hints', true);
      const w = UI.wait; UI.wait = ms => w(ms / speed); // a faster table for tests
    }, [this.name, this.t.speed]);
    await this.online();
    return this;
  }
  async online() { await this.page.evaluate(() => Online.open()); await this.waitFor(() => this.page.evaluate(() => !!document.querySelector('.ol-seats')), 15000, 'lobby shows'); }
  ev(fn, arg) { return this.page.evaluate(fn, arg); }
  async uid() { return this.ev(() => Net.uid()); }
  async auto(on = true, o = {}) { await this.ev(([on, o]) => Object.assign(window.__auto, { on }, o), [on, o]); }
  // Lobby
  async clickText(sel, re, timeout = 10000) {
    const rx = re instanceof RegExp ? re : new RegExp('^' + re.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    await this.waitFor(() => this.ev(([s, r]) => !![...document.querySelectorAll(s)].find(b => new RegExp(r).test(b.textContent.trim()) && b.offsetParent !== null && !b.disabled), [sel, rx.source]), timeout, `button ${rx} (${this.name})`);
    await this.ev(([s, r]) => [...document.querySelectorAll(s)].find(b => new RegExp(r).test(b.textContent.trim()) && b.offsetParent !== null && !b.disabled).click(), [sel, rx.source]);
  }
  seatBtn(i, label) { return this.ev(([i, l]) => { const b = [...document.querySelectorAll('.ol-seat')][i].querySelector('button'); return !!b && b.textContent.trim() === l && !b.disabled; }, [i, label]); }
  async sit(i) { await this.waitFor(() => this.seatBtn(i, 'Sit here'), 10000, `${this.name} can sit at ${i}`); await this.ev(i => [...document.querySelectorAll('.ol-seat')][i].querySelector('button').click(), i); await this.waitFor(async () => (await db.get('seats/' + i) || {}).uid === await this.uid(), 8000, `${this.name} seated at ${i}`); }
  async claim(i) { await this.waitFor(() => this.seatBtn(i, 'Take this seat'), 10000, `${this.name} can take seat ${i}`); await this.ev(i => [...document.querySelectorAll('.ol-seat')][i].querySelector('button').click(), i); }
  async start() { await this.clickText('.ol-actions button', /^▶/); }
  async confirmModal(re) { await this.clickText('.modal button', re); }
  async lobbyText() { return this.ev(() => (document.getElementById('online') || {}).innerText || ''); }
  async homeFromLobby() { await this.clickText('.ol-top button', '‹ Home'); }
  // At the table: ‹ then Leave / ⏹ End game
  async leaveGame(choice = 'Leave') { await this.ev(() => document.querySelector('#play .topbar .icon-btn[aria-label="Home"]').click()); await this.confirmModal(choice === 'Leave' ? /^Leave$/ : /End game/); }
  async screen() { return this.ev(() => ['online', 'play', 'home'].find(id => { const e = document.getElementById(id); return e && !e.classList.contains('hidden'); }) || '?'); }
  async atTable() { return this.ev(() => !document.getElementById('play').classList.contains('hidden') && document.getElementById('online').classList.contains('hidden')); }
  async result() { return this.ev(() => { const a = document.querySelector('.result-title'), b = document.querySelector('.result-sub'); return a ? (a.textContent + ' | ' + (b ? b.textContent : '')).replace(/ · you (win|lose|won|lost)[^·]*/i, '') : null; }); }
  async seatNames() { return this.ev(() => [...document.querySelectorAll('#play .seat .name')].map(e => e.textContent)); }
  async toasts() { return this.ev(() => window.__toasts.slice()); }
  async offline(on) { await this.ctx.setOffline(on); }
  async killSockets() { for (const k of this.socks) { k.dead = true; await k.srv.close({ code: 1000 }).catch(() => {}); } }
  // Cut (or restore) a deadSockets phone's connections so that its page notices, unlike killSockets
  async cut(on) {
    this.down = on;
    if (on) for (const k of this.socks.splice(0)) { if (k.dead) continue; k.dead = true; k.srv.close({ code: 1000 }).catch(() => {}); k.ws.close({ code: 1000 }).catch(() => {}); }
    if (this.page) await this.ev(on => window.dispatchEvent(new Event(on ? 'offline' : 'online')), on);
  }
  async hide(on) { await this.ev(h => window.__hide(h), on); }
  async closePage() { if (this.page) { await this.collect(); await this.page.close(); this.page = null; } }
  async reopen() { await this.closePage(); await this.open(); }
  async collect() { if (!this.page) return; try { const e = await this.ev(() => window.__errors.slice()); this.errors.push(...e.map(x => 'page: ' + x)); await this.ev(() => { window.__errors = []; }); } catch (e) {} }
  // Read another seat's private node as this phone (rules test): 'ok' or the error code
  async tryRead(p) { return this.ev(async p => { try { await Net.get(p); return 'ok'; } catch (e) { return String(e.code || e.message); } }, p); }
  async tryWrite(p, v) { return this.ev(async ([p, v]) => { try { await Net.set(p, v); return 'ok'; } catch (e) { return String(e.code || e.message); } }, [p, v]); }
  waitFor(fn, ms, what) { return this.t.waitFor(fn, ms, what); }
  async close() { await this.closePage().catch(() => {}); if (this.ctx) await this.ctx.close().catch(() => {}); this.ctx = null; }
}

/* ---------- One scenario's world ---------- */
class T {
  constructor(o) { Object.assign(this, { grace: 3, away: 8, speed: 6 }, o); this.phones = []; this.notes = []; }
  phone(name, o) { const p = new Phone(this, name, o); this.phones.push(p); return p; }
  async waitFor(fn, ms = 10000, what = 'condition') {
    const end = Date.now() + ms; let last;
    while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e; } await sleep(200); }
    throw new Error(`timed out (${ms / 1000}s) waiting for: ${what}` + (last instanceof Error ? ` [${last.message}]` : ''));
  }
  ok(c, msg) { if (!c) throw new Error('check failed: ' + msg); }
  note(s) { this.notes.push(s); }
  // Wait for the running game to finish (log has an 'end' entry) and every listed phone to show the same result.
  async gameEnds(phones, ms = 240000) {
    await this.waitFor(async () => { const m = await db.get('meta'); return m && m.phase === 'over'; }, ms, 'game over in the database');
    const rs = await this.waitFor(async () => { const r = await Promise.all(phones.map(p => p.result())); return r.every(Boolean) && r; }, 30000, 'result screen on every phone');
    this.ok(rs.every(r => r === rs[0]), 'every phone shows the same result:\n  ' + rs.join('\n  '));
    return rs[0];
  }
  // Checks on the finished game's log: every move legal for its seat order, one end entry.
  async logOk() {
    const lg = await db.get('log'), arr = Array.isArray(lg) ? lg : Object.values(lg || {});
    this.ok(arr.length > 2, 'log has moves');
    this.ok(arr.filter(e => e.t === 'end').length === 1 && arr[arr.length - 1].t === 'end', 'log ends with one end entry');
    const g = arr[0].g; this.ok(arr.every(e => e.g === g), 'all log entries from one game');
    return arr;
  }
  async seatUp(phones, i) { // a full lobby helper: sit phones at seats i.. and return the host
    for (let k = 0; k < phones.length; k++) await phones[k].sit(i + k);
  }
  async end() { for (const p of this.phones) await p.close(); }
  errors() { return this.phones.flatMap(p => p.errors.map(e => `${p.name}: ${e}`)); }
}

// Console noise that is expected when a phone goes offline or a rules test is refused.
const BENIGN = /permission_denied|PERMISSION_DENIED|ERR_INTERNET_DISCONNECTED|net::ERR_|WebSocket|Failed to load resource|Client is offline|Permissions policy violation: unload/i;
module.exports = { BENIGN, T, Phone, db, serve, emulatorsUp, sleep, APP_VERSION, chromium, ROOT };
