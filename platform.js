/* Valor — standalone platform layer.
   Replaces the claude.ai artifact services with on-phone storage (IndexedDB),
   an AI proxy on your own Cloudflare Worker, and cloud/file backups. */
(() => {
  const DBN = 'levelup', VER = 1;
  let idb = null;
  const docs = new Map();      // id -> data
  const blobs = new Map();     // asset id -> Blob
  const urls = new Map();      // asset id -> object URL
  const subs = [];

  const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  function openIDB() {
    return new Promise((ok, no) => {
      const r = indexedDB.open(DBN, VER);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs'); if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs'); };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }
  const tx = (store, mode = 'readonly') => idb.transaction(store, mode).objectStore(store);
  async function loadAll() {
    idb = await openIDB();
    const [keys, vals] = await Promise.all([req(tx('docs').getAllKeys()), req(tx('docs').getAll())]);
    keys.forEach((k, i) => docs.set(k, vals[i]));
    const [bk, bv] = await Promise.all([req(tx('blobs').getAllKeys()), req(tx('blobs').getAll())]);
    bk.forEach((k, i) => { blobs.set(k, bv[i]); urls.set(k, URL.createObjectURL(bv[i])); });
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (_) {}
  }
  const ready = loadAll();

  const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));
  const snap = () => ({ docs: [...docs.entries()].map(([id, d]) => ({ id, data: () => clone(d) })), metadata: { fromCache: false } });
  let emitT = 0;
  const emit = () => { clearTimeout(emitT); emitT = setTimeout(() => { const s = snap(); subs.forEach(cb => { try { cb(s) } catch (e) { console.error(e) } }); }, 5); };
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
  let dirty = false;
  async function putDoc(id, d) { docs.set(id, clone(d)); await req(tx('docs', 'readwrite').put(clone(d), id)); dirty = true; emit(); }
  async function delDoc(id) { docs.delete(id); await req(tx('docs', 'readwrite').delete(id)); dirty = true; emit(); }

  const docRef = id => ({
    id,
    set: d => putDoc(id, d),
    update: d => putDoc(id, Object.assign(clone(docs.get(id)) || {}, d)),
    delete: () => delDoc(id),
    get: async () => ({ exists: docs.has(id), id, data: () => clone(docs.get(id)) })
  });
  const db = {
    collection: () => ({
      onSnapshot: (cb, err) => { subs.push(cb); ready.then(() => cb(snap())).catch(e => err && err({ code: 'storage', message: String(e) })); return () => { const i = subs.indexOf(cb); if (i >= 0) subs.splice(i, 1); }; },
      doc: id => docRef(id || rid())
    })
  };

  const assets = {
    upload: async blob => { const id = 'a_' + rid(); blobs.set(id, blob); urls.set(id, URL.createObjectURL(blob)); await req(tx('blobs', 'readwrite').put(blob, id)); dirty = true; return { id }; },
    delete: async id => { blobs.delete(id); const u = urls.get(id); if (u) URL.revokeObjectURL(u); urls.delete(id); await req(tx('blobs', 'readwrite').delete(id)); dirty = true; }
  };
  window.blobURL = id => urls.get(id) || '';

  /* ---------- settings ---------- */
  const CFG_KEY = 'levelup_cfg';
  const cfg = () => { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {} } catch (_) { return {} } };
  const setCfg = c => { try { localStorage.setItem(CFG_KEY, JSON.stringify(c)) } catch (_) {} };
  const server = () => (cfg().url || '').replace(/\/+$/, '');

  /* ---------- AI through your Cloudflare Worker ---------- */
  const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(blob); });
  async function sample(prompt, opts = {}) {
    const c = cfg();
    if (!c.url || !c.key) { const e = new Error('Set up AI first: tap VALOR at the top, then add your server address and passcode.'); e.code = 'not_granted'; throw e; }
    const images = [];
    for (const im of (opts.images || [])) { const d = typeof im === 'string' ? im : await b64(im); const m = d.match(/^data:([^;]+);base64,(.*)$/); if (m) images.push({ type: m[1], data: m[2] }); }
    let r;
    try {
      r = await fetch(server() + '/ai', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App-Key': c.key }, body: JSON.stringify({ prompt, images, tier: opts.modelTier || 'default' }) });
    } catch (e) { throw new Error('Couldn’t reach your AI server. Check your connection.'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 429) { const e = new Error('Too many requests, try again in a minute.'); e.code = 'rate_limited'; throw e; }
    if (!r.ok) throw new Error(j.error || ('AI server error ' + r.status));
    return { text: j.text || '', truncated: !!j.truncated };
  }

  /* product link preview (photos, name, price) through your worker */
  window.luLink = async u => { const c = cfg(); if (!c.url || !c.key) return null; const r = await fetch(server() + '/link?u=' + encodeURIComponent(u), { headers: { 'X-App-Key': c.key } }); if (!r.ok) return null; return r.json(); };
  window.luPreview = async u => { const c = cfg(); if (!c.url || !c.key) return null; const r = await fetch(server() + '/preview?u=' + encodeURIComponent(u), { headers: { 'X-App-Key': c.key } }); if (!r.ok) return null; return r.json(); };
  window.claude = {
    use: async name => {
      await ready;
      if (name === 'db') return db;
      if (name === 'user') return { id: async () => 'me' };
      if (name === 'sample') return sample;
      if (name === 'assets') return assets;
      return null;   // mcp (Strava) isn't available outside claude.ai
    }
  };

  /* ---------- backups ---------- */
  async function exportData() {
    const photos = {};
    for (const [id, b] of blobs) photos[id] = await b64(b);
    return { app: 'levelup', v: 1, at: new Date().toISOString(), docs: Object.fromEntries(docs), photos };
  }
  // backup file: data + demo videos in one file. Layout: "LUBK2" + 10-digit header length + header JSON + data JSON + video bytes
  const enc = new TextEncoder();
  const PART_MAX = 45e6; let PARTS = [];
  async function backupParts() {
    const data = enc.encode(JSON.stringify(await exportData()));
    let vids = [];
    try { vids = window.luVidList ? await window.luVidList() : []; } catch (_) { vids = []; }
    const groups = [[]]; let sz = 0;
    for (const x of vids) { const g = groups[groups.length - 1]; if (g.length && sz + x.blob.size > PART_MAX) { groups.push([x]); sz = x.blob.size; } else { g.push(x); sz += x.blob.size; } }
    const day = new Date().toISOString().slice(0, 10), N = groups.length;
    return groups.map((g, i) => {
      const d = i === 0 ? data : new Uint8Array(0);
      const hdr = enc.encode(JSON.stringify({ app: 'levelup', v: 2, part: i + 1, of: N, at: new Date().toISOString(), dataLen: d.length, vids: g.map(x => ({ key: x.key, size: x.blob.size, type: x.blob.type || 'video/mp4', meta: x.meta })) }));
      const bytes = d.length + g.reduce((a, x) => a + x.blob.size, 0);
      return { n: g.length, bytes, make: () => new File([enc.encode('LUBK2'), enc.encode(String(hdr.length).padStart(10, '0')), hdr, d, ...g.map(x => x.blob)], 'levelup-backup-' + day + (N > 1 ? '-part' + (i + 1) + 'of' + N : '') + '.lubk', { type: 'application/octet-stream' }) };
    });
  }
  async function restoreFile(f) {
    const head = await f.slice(0, 15).text();
    if (!head.startsWith('LUBK2')) return { n: await importData(JSON.parse(await f.text())), v: 0 };
    const hl = parseInt(head.slice(5, 15), 10); let pos = 15;
    const H = JSON.parse(await f.slice(pos, pos + hl).text()); pos += hl;
    const n = H.dataLen ? await importData(JSON.parse(await f.slice(pos, pos + H.dataLen).text())) : 0; pos += H.dataLen;
    let v = 0;
    const all = H.vids || [];
    for (const x of all) { const b = f.slice(pos, pos + x.size, x.type); pos += x.size; if (!window.luVidPut) break; if (window.__luMsg) window.__luMsg('Restoring video ' + (v + 1) + ' of ' + all.length + '…'); try { const copy = new Blob([await b.arrayBuffer()], { type: x.type }); await window.luVidPut(x.key, copy, x.meta || {}); v++; } catch (_) {} await new Promise(r => setTimeout(r, 50)); }
    if (v && window.luVidReload) await window.luVidReload();
    return { n, v };
  }
  async function importData(o, replace = true) {
    if (!o || typeof o !== 'object') throw new Error('That isn’t a Valor backup.');
    let d = o.docs;
    if (Array.isArray(o)) d = Object.fromEntries(o.map(x => [x.id, x.data || x]));
    if (!d || typeof d !== 'object') throw new Error('That isn’t a Valor backup.');
    if (replace) { await req(tx('docs', 'readwrite').clear()); docs.clear(); }
    const st = tx('docs', 'readwrite');
    for (const [id, v] of Object.entries(d)) { docs.set(id, v); st.put(v, id); }
    await new Promise(ok => { st.transaction.oncomplete = ok; st.transaction.onerror = ok; });
    for (const [id, du] of Object.entries(o.photos || {})) {
      const blob = await (await fetch(du)).blob();
      blobs.set(id, blob); if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob));
      await req(tx('blobs', 'readwrite').put(blob, id));
    }
    dirty = true; emit();
    return Object.keys(d).length;
  }
  async function cloudBackup() {
    const c = cfg(); if (!c.url || !c.key) throw new Error('Add your server address and passcode first.');
    const body = JSON.stringify(await exportData());
    const r = await fetch(server() + '/backup', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-App-Key': c.key }, body });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || ('Backup failed (' + r.status + ')')); }
    c.lastBackup = new Date().toISOString().slice(0, 10); setCfg(c); dirty = false;
  }
  async function cloudRestore() {
    const c = cfg(); if (!c.url || !c.key) throw new Error('Add your server address and passcode first.');
    const r = await fetch(server() + '/backup', { headers: { 'X-App-Key': c.key } });
    if (r.status === 404) throw new Error('No cloud backup yet.');
    if (!r.ok) throw new Error('Restore failed (' + r.status + ')');
    return importData(await r.json());
  }
  // daily automatic cloud backup when the app opens (phones don't let web apps run in the background)
  ready.then(() => setTimeout(async () => {
    const c = cfg(); const td = new Date(); const d = td.getFullYear() + '-' + String(td.getMonth() + 1).padStart(2, '0') + '-' + String(td.getDate()).padStart(2, '0');
    if (c.url && c.key && c.lastBackup !== d && docs.size) { try { await cloudBackup(); c.lastBackup = d; setCfg(c); } catch (_) {} }
  }, 4000));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty) { const c = cfg(); if (c.url && c.key) cloudBackup().catch(() => {}); } });

  /* ---------- Apple Health / Apple Watch (sent by Health Auto Export to your server) ---------- */
  let hSync = 0;
  async function pullHealth() {
    const c = cfg(); if (!c.url || !c.key || Date.now() - hSync < 60000) return; hSync = Date.now();
    try {
      const r = await fetch(server() + '/health', { headers: { 'X-App-Key': c.key } }); if (!r.ok) return;
      const j = await r.json(); const byM = {};
      for (const [d, v] of Object.entries(j.days || {})) (byM[d.slice(0, 7)] || (byM[d.slice(0, 7)] = {}))[d] = v;
      let changed = false;
      for (const [m, ds] of Object.entries(byM)) {
        const id = 'hk_' + m, cur = clone(docs.get(id)) || { kind: 'hk', month: m, days: {} };
        cur.days = cur.days || {};
        for (const [d, v] of Object.entries(ds)) { const before = JSON.stringify(cur.days[d] || {}); cur.days[d] = Object.assign(cur.days[d] || {}, v); if (JSON.stringify(cur.days[d]) !== before) changed = true; }
        cur.importedAt = j.at || Date.now(); cur.auto = true;
        if (changed || !docs.has(id)) await putDoc(id, cur);
      }
    } catch (_) {}
  }
  ready.then(() => setTimeout(pullHealth, 800));
  // Siri / Shortcuts entries waiting on the server
  let qSync = 0;
  async function pullQuick() {
    const c = cfg(); if (!c.url || !c.key || Date.now() - qSync < 20000) return; qSync = Date.now();
    try { const r = await fetch(server() + '/quick', { headers: { 'X-App-Key': c.key } }); if (!r.ok) return; const j = await r.json(); if ((j.items || []).length) window.dispatchEvent(new CustomEvent('lu-inbox', { detail: j.items })); } catch (_) {}
  }
  ready.then(() => setTimeout(pullQuick, 1500));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { pullHealth(); pullQuick(); } });
  setInterval(() => { if (document.visibilityState === 'visible') { pullHealth(); pullQuick(); } }, 60000);

  /* ---------- settings sheet (tap VALOR at the top) ---------- */
  const css = `#luSet{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.6);display:none;align-items:flex-end;justify-content:center}
#luSet.on{display:flex}#luSet .p{width:100%;max-width:560px;max-height:92vh;overflow:auto;background:#11141b;color:#f2f5f9;border-radius:22px 22px 0 0;padding:22px 18px calc(22px + env(safe-area-inset-bottom));font:15px/1.5 Inter,system-ui,sans-serif;border-top:1px solid rgba(255,255,255,.1)}
#luSet h3{letter-spacing:0;text-transform:none}#luSet .m:empty{display:none}#luSet .rem{display:grid;grid-template-columns:auto 124px minmax(0,1fr) auto;gap:8px;align-items:center;margin:8px 0}#luSet .rem input[type=checkbox]{width:22px;height:22px}#luSet .rem input[type=time]{padding:10px 6px}#luSet .rem .del{border:0;color:#8d96a5;padding:6px 8px;min-height:auto}#luSet #luMsg{color:#6fd8ff;font-weight:600}#luSet h2{font:700 22px Sora,Inter,sans-serif;margin:0 0 4px}#luSet h3{font:600 13px Inter,sans-serif;color:#8d96a5;margin:22px 0 8px}
#luSet label{display:block;font-size:13px;color:#8d96a5;margin:10px 0 4px}#luSet input,#luSet textarea{width:100%;box-sizing:border-box;font:16px Inter,sans-serif;color:#f2f5f9;background:#171b23;border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:12px}
#luSet textarea{height:90px}#luSet .r{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
#luSet button{font:600 15px Inter,sans-serif;border-radius:99px;padding:11px 16px;border:1px solid rgba(255,255,255,.16);background:none;color:#f2f5f9;min-height:44px}
#luSet button.pr{background:#6fd8ff;color:#05070c;border:0}#luSet .m{font-size:13.5px;color:#8d96a5;margin:8px 0 0;min-height:20px}#luSet .x{float:right;color:#8d96a5;border:0;padding:6px}`;
  function sheet() {
    let el = document.getElementById('luSet'); if (el) return el;
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
    el = document.createElement('div'); el.id = 'luSet';
    el.innerHTML = `<div class="p" role="dialog" aria-label="App settings"><button class="x" type="button" data-a="close">Close</button><h2>App settings</h2><p class="m" id="luMsg" role="status"></p>
<h3>AI server</h3><label for="luUrl">Server address</label><input id="luUrl" placeholder="https://levelup-ai.yourname.workers.dev" autocapitalize="off" autocorrect="off">
<label for="luKey">Passcode</label><input id="luKey" type="password" autocapitalize="off" autocorrect="off"><div class="r"><button class="pr" type="button" data-a="save">Save</button><button type="button" data-a="test">Test AI</button></div>
<h3>Reminders</h3><p class="m" id="luRemNote" style="margin-top:0"></p><div id="luRems"></div><div class="r"><button type="button" data-a="remadd">+ Add reminder</button><button class="pr" type="button" data-a="remon">Save reminders</button><button type="button" data-a="remtest">Send test</button></div>
<h3>Backups</h3><p class="m" id="luLast" style="margin-top:0"></p><div class="r"><button type="button" data-a="bk">Back up now</button><button type="button" data-a="rs">Restore from cloud</button></div>
<div class="r"><button type="button" data-a="file">Save backup file</button><button type="button" data-a="open">Restore from file</button></div><div id="luParts"></div>
<h3>Move data from the claude.ai version</h3><label for="luPaste">Paste the data you copied there</label><textarea id="luPaste" placeholder="Paste here"></textarea><div class="r"><button type="button" data-a="paste">Import pasted data</button></div>
<input type="file" id="luFile" multiple hidden></div>`;
    document.body.appendChild(el);
    const msg = t => { el.querySelector('#luMsg').textContent = t; };
    const fill = () => { const c = cfg(); el.querySelector('#luUrl').value = c.url || ''; el.querySelector('#luKey').value = c.key || ''; el.querySelector('#luLast').textContent = c.lastBackup ? 'Last cloud backup: ' + c.lastBackup : 'No cloud backup yet. It runs by itself once a day when you open the app.'; };
    el._fill = () => { fill(); remRows(el); };
    el.addEventListener('click', async e => {
      if (e.target === el) { el.classList.remove('on'); return; }
      const a = e.target.closest('[data-a]'); if (!a) return; const k = a.dataset.a;
      try {
        if (k === 'close') el.classList.remove('on');
        if (k === 'remadd') { const c = cfg(); c.rem = [...readRems(el), { id: 'r' + Date.now().toString(36), on: true, t: '12:00', title: 'Reminder', body: '' }]; setCfg(c); remRows(el); }
        if (k === 'remdel') { const c = cfg(), L = readRems(el); L.splice(+a.dataset.ri, 1); c.rem = L; setCfg(c); remRows(el); }
        if (k === 'remon') { msg('Saving reminders\u2026'); await saveRems(el); remRows(el); msg('Reminders saved. You\u2019ll get them even when the app is closed.'); }
        if (k === 'remtest') { const c = cfg(); msg('Sending\u2026'); const r = await fetch(server() + '/push/test', { method: 'POST', headers: { 'X-App-Key': c.key } }); const j = await r.json().catch(() => ({})); msg(r.ok ? 'Sent. It should pop up in a few seconds.' : (j.error || 'Test failed.')); }
        if (k === 'save') { const c = cfg(); c.url = el.querySelector('#luUrl').value.trim(); c.key = el.querySelector('#luKey').value.trim(); setCfg(c); msg('Saved.'); }
        if (k === 'test') { msg('Asking…'); const r = await sample('Reply with just the word OK.', { modelTier: 'quick' }); msg(/ok/i.test(r.text) ? 'AI is working.' : 'Got an answer: ' + r.text.slice(0, 60)); }
        if (k === 'bk') { msg('Backing up…'); await cloudBackup(); fill(); msg('Backed up to your Cloudflare account.'); }
        if (k === 'rs') { msg('Restoring…'); const n = await cloudRestore(); msg('Restored ' + n + ' items.'); }
        if (k === 'file') {
          msg('Preparing backup…'); PARTS = await backupParts(); const box = el.querySelector('#luParts');
          const mb = b => b > 1e6 ? (b / 1e6).toFixed(0) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
          box.innerHTML = PARTS.map((p, i) => `<div class="r"><button type="button" class="pr" data-a="part" data-pi="${i}">Save ${PARTS.length > 1 ? 'part ' + (i + 1) + ' of ' + PARTS.length : 'backup'} (${i === 0 ? 'your data' + (p.n ? ' + ' : '') : ''}${p.n ? p.n + ' video' + (p.n === 1 ? '' : 's') : ''}, ${mb(p.bytes)})</button></div>`).join('');
          msg(PARTS.length > 1 ? 'Your videos are split into ' + PARTS.length + ' files so the phone doesn’t run out of memory. Tap each one and pick "Save to Files".' : 'Tap Save backup, then pick "Save to Files".');
        }
        if (k === 'part') {
          const i = +a.dataset.pi, f = PARTS[i].make();
          if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); a.textContent = '✓ Saved ' + f.name; a.classList.remove('pr'); }
          else { const u = URL.createObjectURL(f), l = document.createElement('a'); l.href = u; l.download = f.name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); a.textContent = '✓ Downloaded ' + f.name; }
        }
        if (k === 'open') el.querySelector('#luFile').click();
        if (k === 'paste') { const t = el.querySelector('#luPaste').value.trim(); if (!t) { msg('Paste the data first.'); return; } const n = await importData(JSON.parse(t)); el.querySelector('#luPaste').value = ''; msg('Imported ' + n + ' items. You’re all set.'); }
      } catch (err) { if (err && err.name === 'AbortError') return; msg(err && err.message ? err.message : String(err)); }
    });
    el.querySelector('#luFile').onchange = async ev => { const fs = [...ev.target.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); ev.target.value = ''; if (!fs.length) return; let n = 0, v = 0; try { window.__luMsg = msg; for (const f of fs) { msg('Restoring ' + f.name + '…'); const r = await restoreFile(f); n += r.n; v += r.v; } msg('Restored ' + n + ' items' + (v ? ' and ' + v + ' demo video' + (v === 1 ? '' : 's') : '') + '.'); } catch (err) { msg(err.message || String(err)); } };
    return el;
  }
  /* ---------- reminders (Web Push from your Cloudflare server) ---------- */
  const REM_DEF = [
    { id: 'am', on: true, t: '07:00', title: 'Morning routine', body: 'Start your morning skin and hair routine.' },
    { id: 'water', on: true, t: '12:00', title: 'Water check', body: 'You should be about halfway to your water goal.' },
    { id: 'wk', on: true, t: '17:30', title: 'Workout time', body: 'Today’s workout is ready on the Week page.' },
    { id: 'dinner', on: true, t: '20:00', title: 'Log dinner', body: 'Log dinner so your calories stay right.' },
    { id: 'pm', on: true, t: '21:30', title: 'Evening routine', body: 'Floss, brush, adapalene and minoxidil.' }
  ];
  const rems = () => cfg().rem || REM_DEF.map(r => ({ ...r }));
  const r5 = t => { const [h, m] = (t || '07:00').split(':').map(Number); const x = Math.round((h * 60 + m) / 5) * 5 % 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
  function remRows(el) {
    const L = rems(), esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    el.querySelector('#luRems').innerHTML = L.map((r, i) => `<div class="rem" data-ri="${i}"><input type="checkbox" data-rk="on" ${r.on ? 'checked' : ''} aria-label="Reminder on"><input type="time" step="300" data-rk="t" value="${esc(r.t)}" aria-label="Time"><input data-rk="title" value="${esc(r.title)}" aria-label="Reminder text"><button type="button" class="del" data-a="remdel" data-ri="${i}" aria-label="Delete reminder">✕</button></div>`).join('');
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    el.querySelector('#luRemNote').textContent = !('PushManager' in window) || !standalone ? 'Reminders work when you open Valor from its Home Screen icon (iPhone with iOS 16.4 or newer).' : (typeof Notification !== 'undefined' && Notification.permission === 'granted' && cfg().remOn ? 'On. Times are rounded to 5 minutes.' : 'Set your times, then tap Save reminders and allow notifications.');
  }
  function readRems(el) { return [...el.querySelectorAll('.rem')].map((row, i) => { const o = rems()[i] || {}; return { ...o, id: o.id || 'r' + Date.now().toString(36) + i, on: row.querySelector('[data-rk=on]').checked, t: r5(row.querySelector('[data-rk=t]').value), title: row.querySelector('[data-rk=title]').value.trim() || 'Valor', body: o.body && o.title === row.querySelector('[data-rk=title]').value.trim() ? o.body : '' }; }); }
  async function saveRems(el) {
    const c = cfg(); if (!c.url || !c.key) throw new Error('Add your server address and passcode first.');
    if (!('PushManager' in window) || !('serviceWorker' in navigator)) throw new Error('Open Valor from its Home Screen icon to turn on reminders.');
    c.rem = readRems(el); setCfg(c);
    const perm = await Notification.requestPermission(); if (perm !== 'granted') throw new Error('Notifications are off. Turn them on in iPhone Settings > Notifications > Valor.');
    const kr = await fetch(server() + '/push/key', { headers: { 'X-App-Key': c.key } }); const kj = await kr.json(); if (!kr.ok) throw new Error(kj.error || 'Server error');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(kj.key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((kj.key.length + 3) % 4)), ch => ch.charCodeAt(0)) });
    const r = await fetch(server() + '/push/sub', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App-Key': c.key }, body: JSON.stringify({ sub: sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, rem: c.rem }) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Couldn’t save reminders.'); }
    c.remOn = true; setCfg(c);
  }

  window.openAppSettings = () => { const el = sheet(); el._fill(); el.classList.add('on'); };
  document.addEventListener('click', e => { if (e.target.closest('.logo, [data-appsettings]')) window.openAppSettings(); });
  // first launch: open settings once so AI and backups get set up
  ready.then(() => setTimeout(() => { const c = cfg(); let inv = false; try { inv = !!localStorage.getItem('lu_join') || /[?&]join=/.test(location.search) } catch (_) {} if (!c.url && !c.seen && !inv) { c.seen = 1; setCfg(c); window.openAppSettings(); } }, 1500));

  if ('serviceWorker' in navigator) {
    // apply new versions on the first launch: reload once when a fresh service worker takes over
    const hadCtl = !!navigator.serviceWorker.controller; let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!hadCtl || reloaded) return; reloaded = true; location.reload(); });
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').then(reg => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {}));
  }
})();
