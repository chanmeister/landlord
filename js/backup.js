/* ===== Backup: export / import every saved setting, score and game (all 'landlord6:' keys) ===== */
const Backup = (() => {
  const KEY = 'landlord6:';
  const { h } = UI;
  const keys = () => { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(KEY)) out.push(k); } } catch (e) {} return out; };

  function snapshot() {
    const data = {};
    keys().forEach(k => { try { data[k.slice(KEY.length)] = JSON.parse(localStorage.getItem(k)); } catch (e) {} });
    return { app: 'landlord6', version: APP_VERSION, savedAt: new Date().toISOString(), data };
  }

  const framed = () => { try { return window.top !== window; } catch (e) { return true; } };

  async function exportSave() {
    const snap = snapshot(), text = JSON.stringify(snap);
    const n = (snap.data.history || []).length;
    // Inside the claude.ai viewer, downloads and sharing are blocked: copy the save as text instead.
    if (framed()) return copyModal(text, n);
    const name = `landlord-save-${snap.savedAt.slice(0, 10)}.json`;
    const blob = new Blob([text], { type: 'application/json' });
    const file = typeof File === 'function' ? new File([blob], name, { type: 'application/json' }) : null;
    // Phones: the share sheet sends it to Drive, Messages or the other phone. Elsewhere: a download.
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Landlord save' }); UI.toast(`Save shared (${n} games)`); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    UI.toast(`Save downloaded (${n} games)`, 2500);
  }

  function copyModal(text, n) {
    let m;
    const copy = async () => {
      try { await navigator.clipboard.writeText(text); UI.toast('Save copied: paste it into Import in the other app', 3000); m.close(); }
      catch (e) { ta.select(); UI.toast('Select all and copy the text instead', 2500); }
    };
    const ta = h('textarea', { class: 'txt', readonly: true, rows: 4, style: 'width:100%;font-size:11px' }, text);
    m = UI.modal([h('h2', {}, '⬆ Export save'),
      h('p', { class: 'sub' }, `${n} games plus scores, bot settings and options. Copy it, then in the other app open Import and paste it in (sending it to yourself in a message works).`),
      ta, h('div', { class: 'actions' },
        h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn gold', onclick: copy }, '📋 Copy'))]);
  }

  async function apply(raw) {
    let snap;
    try { snap = JSON.parse(raw); } catch (e) { snap = null; }
    if (!snap || snap.app !== 'landlord6' || typeof snap.data !== 'object' || !snap.data) { UI.toast('That isn\'t a Landlord save', 2500); return false; }
    const n = (snap.data.history || []).length;
    const when = (snap.savedAt || '').slice(0, 10) || 'an unknown date';
    if (!await UI.confirm('Replace saved data?',
      `This replaces all scores, history, bot settings and options on this device with the save from ${when} (${n} games, version ${snap.version || '?'}). What's here now can't be got back unless you export it first.`, 'Replace')) return false;
    try {
      keys().forEach(k => localStorage.removeItem(k));
      Object.entries(snap.data).forEach(([k, v]) => localStorage.setItem(KEY + k, JSON.stringify(v)));
    } catch (e) { UI.toast('Couldn\'t save on this device', 2500); return false; }
    location.reload(); return true;
  }

  function importSave() {
    let m;
    const ta = h('textarea', { class: 'txt', rows: 4, placeholder: 'Paste a copied save here', style: 'width:100%;font-size:13px' });
    const inp = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
    inp.onchange = async () => { const f = inp.files && inp.files[0]; if (!f) return; const t = await f.text(); inp.value = ''; if (await apply(t)) m.close(); };
    m = UI.modal([h('h2', {}, '⬇ Import save'),
      h('p', { class: 'sub' }, 'Choose a save file, or paste a save you copied.'),
      inp, h('button', { class: 'btn', style: 'width:100%;margin-bottom:8px', onclick: () => inp.click() }, '📁 Choose file…'),
      ta, h('div', { class: 'actions' },
        h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn gold', onclick: async () => { if (ta.value.trim() && await apply(ta.value.trim())) m.close(); } }, 'Import'))]);
  }

  // Rows for the settings grid
  function rows() {
    return [h('span', { class: 'sub' }, 'Saved data'),
      h('div', { class: 'seg' },
        h('button', { onclick: exportSave }, '⬆ Export'),
        h('button', { onclick: importSave }, '⬇ Import'))];
  }
  return { snapshot, exportSave, importSave, rows };
})();
