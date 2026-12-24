/* ===== Net: the online backend (Firebase Realtime Database + anonymous sign-in). Only this file knows Firebase;
   online.js talks to it through the small API at the bottom, so another backend could replace it.
   The SDK is loaded from the gstatic CDN only when the Online table is opened: single-player and offline play never need it. */
const Net = (() => {
  // Firebase web config (public by design: the database rules are what protect the data). Paste from the Firebase console.
  const CONFIG = {
    apiKey: 'AIzaSyCO8JgDvgYOMlMv2mWxXYjGsEaAUNNdfBk',
    authDomain: 'sydneylandlords-3bd6e.firebaseapp.com',
    databaseURL: 'https://sydneylandlords-3bd6e-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'sydneylandlords-3bd6e',
    storageBucket: 'sydneylandlords-3bd6e.firebasestorage.app',
    messagingSenderId: '1012664251133',
    appId: '1:1012664251133:web:54d118085ee53c9a21c494',
  };
  const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
  // ?emu=1 → local Firebase emulators (tests): database on :9000, auth on :9099
  const EMU = /[?&]emu=1/.test(location.search);
  const EMU_CONFIG = { apiKey: 'demo-key', authDomain: 'demo-landlord.firebaseapp.com', projectId: 'demo-landlord', databaseURL: 'http://127.0.0.1:9000/?ns=demo-landlord' };
  let fb = null, db = null, uid = null, ready = null;

  // Only on the real site (the Firebase sign-in only allows chanmeister.github.io) or a local test server.
  const configured = () => EMU || (!!CONFIG && /(^|\.)github\.io$|^localhost$|^127\.0\.0\.1$/.test(location.hostname));

  function init() {
    if (ready) return ready;
    ready = (async () => {
      const [app, auth, rtdb] = await Promise.all(['firebase-app.js', 'firebase-auth.js', 'firebase-database.js'].map(f => import(SDK + f)));
      fb = rtdb;
      const a = app.initializeApp(EMU ? EMU_CONFIG : CONFIG);
      const au = auth.getAuth(a);
      db = rtdb.getDatabase(a);
      if (EMU) { auth.connectAuthEmulator(au, 'http://127.0.0.1:9099', { disableWarnings: true }); rtdb.connectDatabaseEmulator(db, '127.0.0.1', 9000); }
      // Anonymous sign-in: no account; the uid stays the same on this device (browser storage), so a returning player is recognised.
      const user = au.currentUser || await new Promise(res => { const off = auth.onAuthStateChanged(au, u => { if (u) { off(); res(u); } }); auth.signInAnonymously(au).catch(() => {}); });
      uid = user.uid;
      return uid;
    })();
    ready.catch(() => { ready = null; }); // let a later try start over
    return ready;
  }

  const r = p => fb.ref(db, p);
  const get = async p => (await fb.get(r(p))).val();
  const set = (p, v) => fb.set(r(p), v);
  const update = (p, v) => fb.update(r(p), v);
  const remove = p => fb.remove(r(p));
  // Listen to a path; cb(value). Returns a function that stops listening.
  // onErr(e) runs if the server refuses or cancels the listener (e.g. permission denied); it is then stopped.
  const on = (p, cb, onErr) => fb.onValue(r(p), s => cb(s.val()), e => { console.warn('listen', p, e && e.code); onErr && onErr(e); });
  // Atomic read-modify-write: fn(current) returns the new value, or undefined to leave it. Resolves to {committed, value}.
  // wait: this phone doesn't see the new value until the server has agreed to it.
  const txn = async (p, fn, wait) => { const t = await fb.runTransaction(r(p), fn, { applyLocally: !wait }); return { committed: t.committed, value: t.snapshot.val() }; };
  // Written now and removed by the server when this device's connection drops.
  async function presence(p, v) { await fb.onDisconnect(r(p)).remove(); await set(p, v); }
  // true/false whenever this device's connection to the database comes and goes
  const onConnected = cb => on('.info/connected', v => cb(!!v));
  const now = () => fb.serverTimestamp();
  // Drop the connection and make a new one now. A phone's socket can die without telling the page, and Firebase waits up to
  // 5 minutes between its own retries.
  const reconnect = () => { fb.goOffline(db); fb.goOnline(db); };

  return { configured, init, uid: () => uid, get, set, update, remove, on, txn, presence, onConnected, now, reconnect };
})();
