// Valor - AI + cloud backup server (Cloudflare Worker)
// Secrets/vars: ANTHROPIC_API_KEY (secret), APP_KEY (secret), ALLOWED_ORIGIN (text)
// Binding: BACKUP (KV namespace)
// Reminders: Cron Trigger every 5 minutes (*/5 * * * *) sends web push to the Home Screen app
// Apple Health: Health Auto Export posts to /health (REST API automation, JSON, header X-App-Key or ?key=)
const MODELS = { quick: 'claude-haiku-5-5', default: 'claude-sonnet-5-5', complex: 'claude-sonnet-5-5' };
const MAX = { quick: 2000, default: 8000, complex: 12000 };

export default {
  async scheduled(ev, env, ctx) { ctx.waitUntil(runReminders(env, ev.scheduledTime || Date.now())); },
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allow = (env.ALLOWED_ORIGIN || '').replace(/\/+$/, '');
    const cors = {
      'Access-Control-Allow-Origin': allow || '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-App-Key',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    };
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    // browsers must come from your app's address; the Health Auto Export app sends no Origin
    if (allow && origin && origin !== allow) return json({ error: 'Not allowed from this address.' }, 403);
    const url = new URL(req.url);
    // friends circle: open to anyone using the app (each member gets their own secret token)
    if (url.pathname.startsWith('/circle')) {
      try { return json(await circle(req, env, url), 200); }
      catch (e) { return json({ error: String(e && e.message || e) }, e.status || 400); }
    }
    const key = req.headers.get('X-App-Key') || url.searchParams.get('key');
    if (!env.APP_KEY || key !== env.APP_KEY) return json({ error: 'Wrong passcode.' }, 401);

    const path = url.pathname.replace(/\/+$/, '');

    if (path === '/link' && req.method === 'GET') {
      const u = url.searchParams.get('u') || '';
      if (!/^https?:\/\//i.test(u)) return json({ error: 'Bad link.' }, 400);
      try { return json(await linkInfo(u)); } catch (e) { return json({ error: 'Could not read that link.', detail: String(e && e.message || e) }, 502); }
    }
    if (path === '/preview' && req.method === 'GET') {
      const u = url.searchParams.get('u') || '';
      if (!/^https?:\/\//i.test(u)) return json({ error: 'Bad link.' }, 400);
      try { return json(await productPreview(u)); } catch (e) { return json({ error: 'Could not read that page.', detail: String(e && e.message || e) }, 502); }
    }
    if (path === '/push/key' && req.method === 'GET') {
      if (!env.BACKUP) return json({ error: 'Storage isn\u2019t connected (KV binding named BACKUP).' }, 500);
      const v = await vapid(env); return json({ key: v.pub });
    }
    if (path === '/push/sub' && req.method === 'POST') {
      const b = await req.json().catch(() => null); if (!b || !b.sub || !b.sub.endpoint) return json({ error: 'Bad subscription.' }, 400);
      await env.BACKUP.put('levelup:push', JSON.stringify({ sub: b.sub, tz: b.tz || 'America/New_York', rem: (b.rem || []).slice(0, 30) }));
      return json({ ok: true });
    }
    if (path === '/push/test' && req.method === 'POST') {
      const cfg = JSON.parse((await env.BACKUP.get('levelup:push')) || 'null'); if (!cfg) return json({ error: 'Turn on reminders first.' }, 400);
      const r = await sendPush(env, cfg.sub, { title: 'Valor', body: 'Reminders are working.', url: './' });
      return r.ok ? json({ ok: true }) : json({ error: 'Push failed (' + r.status + ')' }, 502);
    }
    if (path === '/quick') {   // Siri / Shortcuts: queue entries until the app opens
      if (!env.BACKUP) return json({ error: 'Storage isn\'t connected (KV binding named BACKUP).' }, 500);
      const cur = JSON.parse((await env.BACKUP.get('levelup:inbox')) || '[]');
      if (req.method === 'POST') {
        let b; try { b = await req.json(); } catch (_) { return json({ error: 'Bad JSON.' }, 400); }
        const t = String(b.type || '').toLowerCase(), num = v => parseFloat(String(v ?? '').replace(/[^0-9.]/g, ''));
        let e = null;
        if (t === 'water') { const oz = num(b.oz ?? b.value); if (oz > 0 && oz <= 200) e = { type: 'water', oz }; }
        else if (t === 'weight') { const lb = num(b.lb ?? b.value); if (lb >= 60 && lb <= 700) e = { type: 'weight', lb }; }
        else if (t === 'food') { const text = String(b.text ?? b.value ?? '').trim().slice(0, 300); if (text) e = { type: 'food', text }; }
        if (!e) return json({ error: 'Send type water (oz), weight (lb) or food (text).' }, 400);
        cur.push({ ...e, ts: Date.now() }); await env.BACKUP.put('levelup:inbox', JSON.stringify(cur.slice(-200)));
        const say = e.type === 'water' ? `Logged ${e.oz} ounces of water.` : e.type === 'weight' ? `Logged ${e.lb} pounds.` : `Got it: ${e.text}.`;
        return new Response(say, { headers: { ...cors, 'Content-Type': 'text/plain' } });
      }
      if (req.method === 'GET') { if (cur.length) await env.BACKUP.delete('levelup:inbox'); return json({ items: cur }); }
    }
    if (path === '/health') {
      if (!env.BACKUP) return json({ error: 'Storage isn\u2019t connected to this server yet (KV binding named BACKUP).' }, 500);
      if (req.method === 'POST') {
        let b; try { b = await req.json(); } catch (_) { return json({ error: 'Bad JSON.' }, 400); }
        const got = parseHAE(b);
        const cur = JSON.parse((await env.BACKUP.get('levelup:health')) || '{"days":{}}');
        for (const [d, v] of Object.entries(got)) {
          const o = cur.days[d] || (cur.days[d] = {});
          for (const [k, x] of Object.entries(v)) if (x != null) o[k] = x;
        }
        const cut = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
        for (const d of Object.keys(cur.days)) if (d < cut) delete cur.days[d];
        cur.at = Date.now();
        await env.BACKUP.put('levelup:health', JSON.stringify(cur));
        return json({ ok: true, days: Object.keys(got).length });
      }
      if (req.method === 'GET') return json(JSON.parse((await env.BACKUP.get('levelup:health')) || '{"days":{}}'));
    }

    if (path === '/ai' && req.method === 'POST') {
      let b; try { b = await req.json(); } catch (_) { return json({ error: 'Bad request.' }, 400); }
      const tier = MODELS[b.tier] ? b.tier : 'default';
      const content = [];
      for (const im of (b.images || []).slice(0, 4)) content.push({ type: 'image', source: { type: 'base64', media_type: im.type || 'image/jpeg', data: im.data } });
      content.push({ type: 'text', text: String(b.prompt || '').slice(0, 200000) });
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: MODELS[tier], max_tokens: MAX[tier], messages: [{ role: 'user', content }] })
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) return json({ error: 'Too many requests, try again in a minute.' }, 429);
      if (!r.ok) return json({ error: (j.error && j.error.message) || ('Claude API error ' + r.status) }, 502);
      const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
      return json({ text, truncated: j.stop_reason === 'max_tokens' });
    }

    if (path === '/backup') {
      if (!env.BACKUP) return json({ error: 'Backup storage isn\'t connected to this server yet (KV binding named BACKUP).' }, 500);
      if (req.method === 'PUT') {
        const body = await req.text();
        if (body.length > 24 * 1024 * 1024) return json({ error: 'Backup is too big for cloud storage. Use "Save backup file" instead.' }, 413);
        await env.BACKUP.put('levelup:latest', body);
        const day = new Date().toISOString().slice(0, 10);
        await env.BACKUP.put('levelup:' + day, body, { expirationTtl: 60 * 60 * 24 * 14 });
        return json({ ok: true });
      }
      if (req.method === 'GET') {
        const v = await env.BACKUP.get('levelup:latest');
        if (!v) return json({ error: 'No cloud backup yet.' }, 404);
        return new Response(v, { headers: { ...cors, 'Content-Type': 'application/json' } });
      }
    }
    return json({ error: 'Not found.' }, 404);
  }
};

// ---- Health Auto Export JSON -> one summary per day ----
// Cumulative metrics are summed per source and the biggest source wins (iPhone and Watch overlap, like the Health app).
function parseHAE(b) {
  const data = (b && b.data) || b || {}, days = {}, srcSum = {};
  const day = s => String(s || '').slice(0, 10);
  const get = d => days[d] || (days[d] = {});
  const add = (d, k, src, v) => { const key = d + '|' + k; const o = srcSum[key] || (srcSum[key] = {}); o[src] = (o[src] || 0) + v; };
  const mins = s => { const m = String(s || '').match(/ (\d\d):(\d\d)/); return m ? ((+m[1] + 12) % 24) * 60 + +m[2] : null; };
  const kcal = (v, u) => /kj/i.test(u || '') ? v / 4.184 : v;
  const miles = (v, u) => /^km$/i.test(u || '') ? v * 0.6214 : /^m$/i.test(u || '') ? v / 1609.34 : v;
  for (const m of (data.metrics || [])) {
    const n = String(m.name || '').toLowerCase(), u = m.units || '';
    for (const p of (m.data || [])) {
      const d = day(p.date || p.startDate || p.start); if (!/^\d{4}-\d\d-\d\d$/.test(d)) continue;
      const q = +p.qty, src = p.source || 'x';
      if (n === 'step_count') { if (!isNaN(q)) add(d, 'steps', src, q); }
      else if (n === 'walking_running_distance') { if (!isNaN(q)) add(d, 'dist', src, miles(q, u)); }
      else if (n === 'active_energy') { if (!isNaN(q)) add(d, 'active', src, kcal(q, u)); }
      else if (/basal_energy|resting_energy/.test(n)) { if (!isNaN(q)) add(d, 'basal', src, kcal(q, u)); }
      else if (n === 'resting_heart_rate') { if (!isNaN(q)) get(d).rhr = Math.round(q); }
      else if (n === 'heart_rate_variability') { if (!isNaN(q)) { const g = get(d); g._hs = (g._hs || 0) + q; g._hn = (g._hn || 0) + 1; } }
      else if (n === 'dietary_water') { if (!isNaN(q)) add(d, 'water', src, /ml/i.test(u) ? q / 29.5735 : /^l$/i.test(u) ? q * 33.814 : q); }
      else if (n === 'vo2_max') { if (!isNaN(q)) get(d).vo2 = +q.toFixed(1); }
      else if (/^(weight_body_mass|body_mass|weight)$/.test(n)) { if (!isNaN(q)) get(d).weight = +(/kg/i.test(u) ? q * 2.20462 : q).toFixed(1); }
      else if (n === 'body_fat_percentage') { if (!isNaN(q)) get(d).bf = +(q <= 1 ? q * 100 : q).toFixed(1); }
      else if (n === 'heart_rate') { const a = +(p.Avg ?? p.avg ?? p.qty); if (!isNaN(a)) { const g = get(d); g._rs = (g._rs || 0) + a; g._rn = (g._rn || 0) + 1; } }
      else if (n === 'sleep_analysis') {
        if (p.totalSleep != null || p.asleep != null) {        // summarized: one entry per night
          const tot = +(p.totalSleep ?? ((+p.asleep || 0) + (+p.core || 0) + (+p.deep || 0) + (+p.rem || 0)));
          const de = day(p.sleepEnd || p.date), g = get(de);
          if (tot > 0) g.sleep = Math.round(tot * 60);
          const bm = mins(p.sleepStart || p.inBedStart); if (bm != null && bm >= 360 && bm <= 1140) g.bed = bm;
        } else if (/asleep|core|deep|rem/i.test(p.value || '')) {  // segments
          const de = day(p.end || p.endDate || p.date); add(de, 'sleep', src, (+p.qty || 0) * 60);
          const bm = mins(p.start || p.startDate); if (bm != null && bm >= 360 && bm <= 1140) { const g = get(de); g.bed = Math.min(g.bed ?? 1e9, bm); }
        }
      }
    }
  }
  for (const [key, o] of Object.entries(srcSum)) { const [d, k] = key.split('|'); const v = Math.max(...Object.values(o)); get(d)[k] = k === 'dist' ? +v.toFixed(2) : Math.round(v); }
  for (const g of Object.values(days)) {
    if (g._hn) g.hrv = Math.round(g._hs / g._hn); if (g._rn) g.hr = Math.round(g._rs / g._rn);
    delete g._hs; delete g._hn; delete g._rs; delete g._rn;
  }
  const wkDays = {};
  for (const w of (data.workouts || [])) {
    const d = day(w.start); if (!d) continue;
    let sec = +w.duration; if (!sec && w.start && w.end) sec = (Date.parse(String(w.end).replace(' ', 'T').replace(/ ([+-]\d\d)(\d\d)$/, '$1:$2')) - Date.parse(String(w.start).replace(' ', 'T').replace(/ ([+-]\d\d)(\d\d)$/, '$1:$2'))) / 1000;
    const e = w.activeEnergyBurned || w.activeEnergy, dist = w.distance;
    (wkDays[d] || (wkDays[d] = [])).push({ type: String(w.name || 'Workout'), min: Math.round((sec || 0) / 60), sec: Math.round(sec || 0),
      kcal: e && !isNaN(+e.qty) ? Math.round(kcal(+e.qty, e.units)) : null,
      dist: dist && !isNaN(+dist.qty) ? +miles(+dist.qty, dist.units).toFixed(2) : null });
  }
  for (const [d, list] of Object.entries(wkDays)) get(d).wk = list;
  return days;
}

// ---- reminders (Web Push, RFC 8291 + VAPID RFC 8292) ----
async function runReminders(env, when) {
  if (!env.BACKUP) return;
  const cfg = JSON.parse((await env.BACKUP.get('levelup:push')) || 'null'); if (!cfg || !cfg.sub) return;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: cfg.tz || 'America/New_York', hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(when)).map(p => [p.type, p.value]));
  const now = (+parts.hour % 24) * 60 + +parts.minute, dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  for (const r of (cfg.rem || [])) {
    if (!r.on || !/^\d\d:\d\d$/.test(r.t || '')) continue;
    if (Array.isArray(r.days) && r.days.length && !r.days.includes(dow)) continue;
    const m = +r.t.slice(0, 2) * 60 + +r.t.slice(3);
    if (now >= m && now < m + 5) {
      const res = await sendPush(env, cfg.sub, { title: r.title || 'Valor', body: r.body || '', url: './', tag: r.id });
      if (res.status === 404 || res.status === 410) { await env.BACKUP.delete('levelup:push'); return; }
    }
  }
}
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const te = new TextEncoder();
async function vapid(env) {
  let v = JSON.parse((await env.BACKUP.get('levelup:vapid')) || 'null');
  if (!v) {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    v = { priv: await crypto.subtle.exportKey('jwk', k.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)) };
    await env.BACKUP.put('levelup:vapid', JSON.stringify(v));
  }
  return v;
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
async function encrypt(sub, text) {
  const uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(auth, secret, cat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(te.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([65]), asPub, ct);
}
async function sendPush(env, sub, msg) {
  const v = await vapid(env), aud = new URL(sub.endpoint).origin;
  const head = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(te.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: (env.ALLOWED_ORIGIN || 'https://github.io').replace(/\/+$/, '') })));
  const pk = await crypto.subtle.importKey('jwk', v.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pk, te.encode(head + '.' + claims)));
  const body = await encrypt(sub, JSON.stringify(msg));
  return fetch(sub.endpoint, { method: 'POST', body, headers: { Authorization: `vapid t=${head}.${claims}.${sig}, k=${v.pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' } });
}


/* ---------- product link preview: title, price and photos ---------- */
// recipe links (TikTok, Instagram, YouTube, blogs): caption/description + thumbnail, no video download
async function linkInfo(u) {
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const out = { url: u };
  let html = '', full = u;
  try { const r = await fetch(u, { redirect: 'follow', headers: { 'User-Agent': UA, 'Accept': 'text/html', 'Accept-Language': 'en-US,en;q=0.9' } }); full = r.url || u; html = (await r.text()).slice(0, 3_000_000); } catch (_) {}
  out.full = full;
  const meta = n => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*>`, 'i')); const c = m && m[0].match(/content=["']([^"']*)["']/i); return c ? c[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'") : ''; };
  if (/tiktok\.com/i.test(full)) {
    out.provider = 'TikTok'; out.videoId = (full.match(/\/(?:video|photo)\/(\d+)/) || [])[1] || '';
    try { const o = await (await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(full))).json(); out.title = o.title || ''; out.author = o.author_name || ''; out.thumb = o.thumbnail_url || ''; } catch (_) {}
    const d = html.match(/"desc":"((?:[^"\\]|\\.)*)"/); if (d) { try { out.desc = JSON.parse('"' + d[1] + '"'); } catch (_) {} }
  } else if (/youtu\.?be/i.test(full)) {
    out.provider = 'YouTube'; out.videoId = (full.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/) || [])[1] || '';
    try { const o = await (await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(full))).json(); out.title = o.title || ''; out.author = o.author_name || ''; out.thumb = o.thumbnail_url || ''; } catch (_) {}
    out.desc = meta('og:description') || meta('description');
  } else {
    out.provider = /instagram\.com/i.test(full) ? 'Instagram' : (new URL(full)).hostname.replace(/^www\./, '');
    out.title = meta('og:title') || (html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || '';
    out.desc = meta('og:description') || meta('description'); out.thumb = meta('og:image');
    // recipe blogs: schema.org Recipe
    for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { const j = JSON.parse(m[1].trim()); const all = [].concat(j, j['@graph'] || []); const R = all.find(x => x && /Recipe/.test([].concat(x['@type'] || []).join())); if (R) { out.schema = { name: R.name, ingredients: R.recipeIngredient, steps: [].concat(R.recipeInstructions || []).map(x => typeof x === 'string' ? x : x.text).filter(Boolean), servings: R.recipeYield, nutrition: R.nutrition }; break; } } catch (_) {} }
  }
  if (out.thumb) { try { const ir = await fetch(out.thumb, { headers: { 'User-Agent': UA } }); const buf = await ir.arrayBuffer(); if (ir.ok && buf.byteLength < 900000) { let bin = ''; const u8 = new Uint8Array(buf); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); out.thumbData = 'data:' + (ir.headers.get('content-type') || 'image/jpeg') + ';base64,' + btoa(bin); } } catch (_) {} }
  out.desc = String(out.desc || '').slice(0, 6000); out.title = String(out.title || '').slice(0, 3000);
  return out;
}
async function productPreview(u) {
  const r = await fetch(u, { redirect: 'follow', headers: {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' } });
  const html = (await r.text()).slice(0, 2_500_000);
  const base = r.url || u;
  const abs = x => { try { return new URL(x.replace(/&amp;/g, '&'), base).href } catch (_) { return null } };
  const meta = (name) => { const re = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${name}["'][^>]*>`, 'gi'); const out = []; let m; while ((m = re.exec(html))) { const c = m[0].match(/content=["']([^"']+)["']/i); if (c) out.push(c[1]); } return out; };
  const imgs = [], add = x => { const a = x && abs(String(x)); if (a && /^https?:/i.test(a) && !imgs.includes(a) && !/sprite|logo|icon|favicon|pixel|1x1|\.svg/i.test(a)) imgs.push(a); };
  let title = '', price = null, currency = '';
  // JSON-LD Product
  const ld = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  const walk = o => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(walk);
    const t = [].concat(o['@type'] || []).join(',');
    if (/Product/i.test(t)) { if (!title && o.name) title = String(o.name);
      [].concat(o.image || []).forEach(im => add(typeof im === 'string' ? im : im && (im.url || im.contentUrl)));
      const of = [].concat(o.offers || [])[0]; if (of && price == null) { const p = of.price ?? of.lowPrice ?? (of.priceSpecification && of.priceSpecification.price); if (p != null && !isNaN(+p)) { price = +p; currency = of.priceCurrency || ''; } } }
    if (o['@graph']) walk(o['@graph']); Object.values(o).forEach(v => { if (v && typeof v === 'object') walk(v) }); };
  ld.forEach(t => { try { walk(JSON.parse(t.trim())) } catch (_) {} });
  // Open Graph / Twitter / itemprop
  meta('og:image').concat(meta('og:image:secure_url'), meta('twitter:image'), meta('image')).forEach(add);
  if (!title) title = (meta('og:title')[0] || meta('twitter:title')[0] || (html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || '').trim();
  if (price == null) { const p = meta('product:price:amount')[0] || meta('og:price:amount')[0] || meta('price')[0]; if (p && !isNaN(+p)) { price = +p; currency = meta('product:price:currency')[0] || ''; } }
  // Amazon / Shopify style image lists
  for (const m of html.matchAll(/"hiRes":"(https:[^"]+)"/g)) add(m[1]);
  for (const m of html.matchAll(/data-old-hires=["'](https:[^"']+)["']/g)) add(m[1]);
  if (imgs.length < 3) for (const m of html.matchAll(/"(https:\/\/cdn\.shopify\.com\/[^"]+?\.(?:jpe?g|png|webp)[^"]*)"/g)) add(m[1].replace(/\\\//g, '/'));
  const dec = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  return { title: dec(title).slice(0, 120), price, currency, images: imgs.slice(0, 8), host: new URL(base).hostname.replace(/^www\./, '') };
}


/* ===================== Friends circle ===================== */
// KV keys:  circle:CODE  -> { code, name, created, members: { MID: { name, joined, tok } } }
//           cpts:CODE    -> { MID: { 'YYYY-MM-DD': { p, w, wa, wg, st, sg, mi } } }   (last 90 days kept)
const CERR = (m, status = 400) => { const e = new Error(m); e.status = status; return e; };
const rid = n => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = crypto.getRandomValues(new Uint8Array(n)); return [...b].map(x => a[x % a.length]).join(''); };
const clean = (v, n) => String(v || '').replace(/[<>]/g, '').trim().slice(0, n);
const num = (v, max) => { v = +v; return isFinite(v) && v > 0 ? Math.min(v, max) : 0; };
function points(s) {
  const pct = (a, b) => b > 0 ? Math.min(1, a / b) : 0;
  return Math.round((s.w ? 100 : 0) + 50 * pct(s.wa, s.wg) + 50 * pct(s.st, s.sg) + (s.mi >= 1 ? 50 : 0));
}
async function circle(req, env, url) {
  if (!env.BACKUP) throw CERR('Server storage is not set up.', 500);
  const kv = env.BACKUP, path = url.pathname.replace(/\/+$/, '');
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  const code = clean(body.code || url.searchParams.get('code'), 8).toUpperCase();
  const load = async c => { const v = await kv.get('circle:' + c, 'json'); if (!v) throw CERR('That circle was not found. Check the invite link.', 404); return v; };
  const auth = (C, mid, tok) => { const m = C.members[mid]; if (!m || m.tok !== tok) throw CERR('You are not in this circle.', 403); return m; };

  if (path === '/circle/create' && req.method === 'POST') {
    const name = clean(body.name, 30) || 'My Circle', me = clean(body.me, 24) || 'Me';
    let c; do { c = rid(6); } while (await kv.get('circle:' + c));
    const mid = rid(10), tok = rid(24);
    const C = { code: c, name, created: Date.now(), owner: mid, members: { [mid]: { name: me, joined: Date.now(), tok } } };
    await kv.put('circle:' + c, JSON.stringify(C));
    return { code: c, mid, tok, name };
  }
  if (path === '/circle/join' && req.method === 'POST') {
    const C = await load(code), me = clean(body.me, 24) || 'Friend';
    if (Object.keys(C.members).length >= 30) throw CERR('This circle is full (30 people).');
    const mid = rid(10), tok = rid(24);
    C.members[mid] = { name: me, joined: Date.now(), tok };
    await kv.put('circle:' + code, JSON.stringify(C));
    return { code, mid, tok, name: C.name };
  }
  if (path === '/circle/info' && req.method === 'GET') {
    const C = await load(code); return { code, name: C.name, count: Object.keys(C.members).length };
  }
  if (path === '/circle/score' && req.method === 'POST') {
    const C = await load(code); auth(C, body.mid, body.tok);
    const days = Array.isArray(body.days) ? body.days.slice(0, 14) : [];
    const P = (await kv.get('cpts:' + code, 'json')) || {}, mine = P[body.mid] || {};
    for (const d of days) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) continue;
      const s = { w: d.w ? 1 : 0, wa: num(d.wa, 400), wg: num(d.wg, 400) || 64, st: num(d.st, 100000), sg: num(d.sg, 100000) || 10000, mi: num(d.mi, 100) };
      if (d.r) s.r = 1;
      s.p = points(s); mine[d.date] = s;
    }
    const cut = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
    for (const k of Object.keys(mine)) if (k < cut) delete mine[k];
    P[body.mid] = mine; await kv.put('cpts:' + code, JSON.stringify(P));
    return { ok: true };
  }
  if (path === '/circle/board' && req.method === 'GET') {
    const C = await load(code); auth(C, url.searchParams.get('mid'), url.searchParams.get('tok'));
    const P = (await kv.get('cpts:' + code, 'json')) || {};
    const members = Object.entries(C.members).map(([mid, m]) => ({ mid, name: m.name, pic: m.pic || '', joined: m.joined, owner: mid === C.owner, days: P[mid] || {} }));
    return { code, name: C.name, members, fund: C.fund || null };
  }
  if (path === '/circle/fund' && req.method === 'POST') {
    const C = await load(code); auth(C, body.mid, body.tok); const f = body.fund, D = /^\d{4}-\d{2}-\d{2}$/;
    if (!f) delete C.fund;
    else {
      if (!D.test(f.start || '') || !D.test(f.end || '') || f.end < f.start) throw CERR('Pick a start and end date.');
      C.fund = { name: clean(f.name, 30) || 'Date Fund', start: f.start, end: f.end, done: num(f.done, 1000), miss: num(f.miss, 1000), by: body.mid, ts: Date.now() };
    }
    await kv.put('circle:' + code, JSON.stringify(C)); return { ok: true, fund: C.fund || null };
  }
  if (path === '/circle/photo' && req.method === 'POST') {
    const C = await load(code), m = auth(C, body.mid, body.tok), img = String(body.img || '');
    if (img && (img.length > 60000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img))) throw CERR('That photo could not be used.');
    if (img) m.pic = img; else delete m.pic;
    await kv.put('circle:' + code, JSON.stringify(C)); return { ok: true };
  }
  if (path === '/circle/rename' && req.method === 'POST') {
    const C = await load(code), m = auth(C, body.mid, body.tok);
    if (body.me) m.name = clean(body.me, 24) || m.name;
    if (body.name && body.mid === C.owner) C.name = clean(body.name, 30) || C.name;
    await kv.put('circle:' + code, JSON.stringify(C)); return { ok: true };
  }
  if (path === '/circle/leave' && req.method === 'POST') {
    const C = await load(code); auth(C, body.mid, body.tok);
    delete C.members[body.mid];
    const P = (await kv.get('cpts:' + code, 'json')) || {}; delete P[body.mid];
    if (!Object.keys(C.members).length) { await kv.delete('circle:' + code); await kv.delete('cpts:' + code); return { ok: true }; }
    if (C.owner === body.mid) C.owner = Object.keys(C.members)[0];
    await kv.put('circle:' + code, JSON.stringify(C)); await kv.put('cpts:' + code, JSON.stringify(P));
    return { ok: true };
  }
  throw CERR('Unknown circle request.', 404);
}
