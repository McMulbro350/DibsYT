/* Dibs: a watch-later library for YouTube links.
   Your list lives in this browser. Turn on Sync to share it with your other devices
   and with the Dibs button on YouTube. */
(() => {
  'use strict';

  const ID_RE = /^[\w-]{11}$/;
  const KEY = 'dibs.v1';
  const LKEY = 'dibs.lists.v1';
  const TKEY = 'dibs.tomb.v1';
  const SKEY = 'dibs.sync.v1';
  const TIP_KEY = 'dibs.tip.dismissed';
  const PKEY = 'dibs.prefs.v1';
  const DAY = 864e5;
  const TTL = 3 * DAY;
  const COLORS = ['red', 'blue', 'yellow'];
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- tiny DOM helper (text always goes in as text, never as HTML) ---------- */
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(kid));
    }
    return el;
  }

  const SVG = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">';
  const STROKE = 'fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"';
  const ICONS = {
    play: `${SVG}<path d="M8 4.8c0-1 1.1-1.6 1.9-1l9.4 6.6c.7.5.7 1.5 0 2l-9.4 6.6c-.8.6-1.9 0-1.9-1z" fill="currentColor"/></svg>`,
    check: `${SVG}<path d="M4.5 12.8l4.7 4.6L19.6 6.6" ${STROKE}/></svg>`,
    ext: `${SVG}<path d="M13.5 4.5H20v6.5M20 4.5l-9 9M17.5 14v4.5a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1H10" ${STROKE}/></svg>`,
    left: `${SVG}<path d="M14.5 5.5L8 12l6.5 6.5" ${STROKE}/></svg>`,
    right: `${SVG}<path d="M9.5 5.5L16 12l-6.5 6.5" ${STROKE}/></svg>`,
    plus: `${SVG}<path d="M12 5v14M5 12h14" ${STROKE}/></svg>`,
    pencil: `${SVG}<path d="M4.5 19.5l1-4L16.2 4.8a2.1 2.1 0 0 1 3 3L8.5 18.5z" ${STROKE}/></svg>`,
    trash: `${SVG}<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7" ${STROKE}/></svg>`,
  };
  function icon(name) {
    const t = document.createElement('template');
    t.innerHTML = ICONS[name];
    return t.content.firstElementChild;
  }

  const fmtTime = (s) => {
    s = Math.max(0, Math.floor(s));
    const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  };

  /* ---------- storage ---------- */
  const readJSON = (k, fallback) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; } catch { return fallback; } };
  const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked: list lasts this session */ } };

  function loadItems() {
    const d = readJSON(KEY, []);
    return Array.isArray(d) ? d.filter((i) => i && ID_RE.test(i.id)) : [];
  }
  function loadLists() {
    const d = readJSON(LKEY, []);
    if (!Array.isArray(d)) return [];
    return d.filter((l) => l && typeof l.id === 'string' && typeof l.name === 'string').map((l) => ({
      id: l.id, name: l.name.slice(0, 40), color: COLORS.includes(l.color) ? l.color : 'red',
      ids: Array.isArray(l.ids) ? l.ids.filter((x) => ID_RE.test(x)) : [], u: l.u || 0, _h: l._h,
    }));
  }

  // Auto-clear: a video lives 3 days from when it was added, unless it is Downloaded or in a playlist.
  // `since` is when this version first ran here, so videos saved earlier get a fresh 3 days.
  let prefs = readJSON(PKEY, null);
  if (!prefs || !prefs.since) { prefs = { since: Date.now(), expire: !prefs || prefs.expire !== false }; writeJSON(PKEY, prefs); }

  let items = loadItems();
  let lists = loadLists();
  let tombs = readJSON(TKEY, null) || { i: {}, l: {} };
  let sync = readJSON(SKEY, null) || { code: '', at: 0 };
  let tab = 'home';        // home | lists | creators
  let sort = 'new';        // new | old | creator | title | manual (playlist order)
  let creator = null;      // creator being browsed
  let listId = null;       // playlist being browsed
  let filter = 'all';
  let query = '';
  let heroPick = null;
  let currentId = null;
  let animate = false;
  const inflight = new Set();

  const get = (id) => items.find((i) => i.id === id);
  const getList = (id) => lists.find((l) => l.id === id);
  const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const kept = (i) => !!i.downloaded || lists.some((l) => l.ids.includes(i.id));
  const msLeft = (i) => Math.max(i.added || 0, prefs.since) + TTL - Date.now();
  const clearsSoon = (i) => prefs.expire && !kept(i) && msLeft(i) <= DAY;
  const inProgress = (i) => (i.t || 0) > 5 && !i.watched;
  const byNewest = () => [...items].sort((a, b) => b.added - a.added);

  // Every change stamps the records that differ from before, so sync knows which edit is newest.
  const hk = (i) => [i.title, i.channel, i.watched ? 1 : 0, i.downloaded ? 1 : 0, i.t || 0, i.dur || 0, i.added].join('\u0001');
  const lk = (l) => [l.name, l.color, l.ids.join(',')].join('\u0001');
  function stamp() {
    const now = Date.now();
    for (const i of items) { const k = hk(i); if (i._h !== k) { i._h = k; i.u = now; } }
    for (const l of lists) { const k = lk(l); if (l._h !== k) { l._h = k; l.u = now; } }
  }
  function persist() {
    writeJSON(KEY, items); writeJSON(LKEY, lists); writeJSON(TKEY, tombs);
  }
  function commit() { stamp(); persist(); scheduleSync(); }
  const save = commit;
  const saveLists = commit;

  /* ---------- reading YouTube links ---------- */
  function idFromToken(raw) {
    raw = raw.trim().replace(/^[<(\["']+|[>)\]"',.;]+$/g, '');
    if (!raw) return null;
    let u;
    try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch { return null; }
    const host = u.hostname.toLowerCase().replace(/^(www|m|music|gaming)\./, '');
    if (host === 'youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      return ID_RE.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v');
      if (v && ID_RE.test(v)) return v;
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v|e)\/([\w-]{11})(?:[/?#]|$)/);
      if (m) return m[1];
    }
    return null;
  }
  function idsFromText(text) {
    const out = [];
    for (const tok of String(text).split(/[\s,]+/)) {
      const id = idFromToken(tok);
      if (id && !out.includes(id)) out.push(id);
    }
    return out;
  }
  // A link with a time (?t=95, &t=1m5s, #t=95) remembers where to start.
  function startFromText(text) {
    const m = String(text).match(/[?&#]t=(\d+h)?(\d+m)?(\d+)?s?(?=[&#\s]|$)/);
    if (!m) return 0;
    const [, hh, mm, ss] = m;
    return (parseInt(hh || 0, 10) * 3600) + (parseInt(mm || 0, 10) * 60) + parseInt(ss || 0, 10) || 0;
  }

  /* ---------- list moving: link codes ---------- */
  function encodeList() {
    const rows = items.map((i) => [i.id, i.title || '', i.channel || '', (i.watched ? 1 : 0) | (i.downloaded ? 2 : 0)]);
    const at = new Map(items.map((i, k) => [i.id, k]));
    const pl = lists.map((l) => [l.name, l.color, l.ids.filter((id) => at.has(id)).map((id) => at.get(id))]);
    const bytes = new TextEncoder().encode(JSON.stringify(pl.length ? { r: rows, p: pl } : rows));
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decodeList(code) {
    const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const text = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const data = JSON.parse(text);
    const raw = Array.isArray(data) ? data : data.r;
    const now = Date.now();
    const rows = raw.map((r, k) => ({
      id: r[0], title: r[1], channel: r[2], watched: !!(r[3] & 1), downloaded: !!(r[3] & 2), added: now - k,
    }));
    const pls = Array.isArray(data) ? [] : (data.p || []).map(([name, color, idx]) => ({
      name, color, ids: (idx || []).map((k) => raw[k] && raw[k][0]).filter(Boolean),
    }));
    return { rows, lists: pls };
  }
  function mergeIn(list) {
    let added = 0;
    for (const r of list) {
      if (!r || !ID_RE.test(r.id)) continue;
      const ex = get(r.id);
      if (ex) {
        ex.watched = ex.watched || !!r.watched;
        ex.downloaded = ex.downloaded || !!r.downloaded;
        if (!ex.title && r.title) { ex.title = r.title; ex.channel = r.channel || ex.channel; }
      } else {
        items.push({
          id: r.id, title: r.title || '', channel: r.channel || '',
          added: (r.added && Date.now() - r.added < TTL) ? r.added : Date.now(), watched: !!r.watched, downloaded: !!r.downloaded,
          t: r.t || 0, dur: r.dur || 0,
        });
        added++;
      }
    }
    return added;
  }
  // Playlists merge by name. Call after mergeIn so the videos exist.
  function mergeLists(incoming) {
    let made = 0;
    for (const p of incoming || []) {
      const name = p && typeof p.name === 'string' ? p.name.trim().slice(0, 40) : '';
      if (!name) continue;
      let l = lists.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!l) {
        l = { id: newId(), name, color: COLORS.includes(p.color) ? p.color : COLORS[lists.length % 3], ids: [] };
        lists.push(l); made++;
      }
      for (const id of p.ids || []) if (ID_RE.test(id) && get(id) && !l.ids.includes(id)) l.ids.push(id);
    }
    return made;
  }

  /* ---------- adding ---------- */
  // Returns true when something recognisable was in the text.
  function addFromText(text) {
    text = String(text || '');
    const imp = text.match(/#import=([\w-]+)/);
    if (imp) {
      try {
        const d = decodeList(imp[1]);
        const n = mergeIn(d.rows);
        const m = mergeLists(d.lists);
        save(); render(); hydrate();
        toast(n || m
          ? `Brought in ${plural(n, 'video', 'videos')}${m ? ` and ${plural(m, 'playlist', 'playlists')}` : ''}.`
          : 'Everything in that list is already here.');
        return true;
      } catch {
        toast('That list link looks damaged. Copy it again.');
        return false;
      }
    }
    const ids = idsFromText(text);
    if (!ids.length) { toast("That doesn't look like a YouTube video link."); return false; }
    const start = ids.length === 1 ? startFromText(text) : 0;
    let fresh = 0, dupes = 0;
    const now = Date.now();
    ids.forEach((id, k) => {
      if (get(id)) dupes++;
      else { items.push({ id, title: '', channel: '', added: now - k, watched: false, downloaded: false, t: start > 5 ? start : 0, dur: 0 }); fresh++; }
    });
    save(); render(); hydrate();
    toast(fresh
      ? `Saved ${fresh === 1 ? 'it' : fresh + ' videos'}.${dupes ? ` ${dupes} already on your list.` : ''}`
      : 'Already on your list.');
    return true;
  }

  /* ---------- titles and creators (YouTube's oEmbed, then a backup) ---------- */
  async function fetchMeta(id) {
    const watch = `https://www.youtube.com/watch?v=${id}`;
    const endpoints = [
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`,
      `https://noembed.com/embed?url=${encodeURIComponent(watch)}`,
    ];
    for (const ep of endpoints) {
      try {
        const r = await fetch(ep);
        if (!r.ok) continue;
        const j = await r.json();
        if (j && j.title) return { title: j.title, channel: j.author_name || '' };
      } catch { /* try the next one */ }
    }
    return null;
  }
  async function hydrate() {
    if (!navigator.onLine) return;
    const todo = items.filter((i) => (!i.title || !i.channel) && (i.fails || 0) < 3 && !inflight.has(i.id)).slice(0, 60);
    let k = 0;
    const worker = async () => {
      while (k < todo.length) {
        const it = todo[k++];
        inflight.add(it.id);
        const m = await fetchMeta(it.id);
        inflight.delete(it.id);
        if (m) { it.title = it.title || m.title; it.channel = it.channel || m.channel; } else { it.fails = (it.fails || 0) + 1; }
        save(); scheduleRender();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  /* ---------- sync ---------- */
  let syncTimer = 0, syncing = false, syncAgain = false;
  const syncState = { text: '', bad: false };
  const pubItem = (i) => ({ id: i.id, title: i.title || '', channel: i.channel || '', added: i.added || 0, watched: !!i.watched, downloaded: !!i.downloaded, t: i.t || 0, dur: i.dur || 0, u: i.u || 0 });
  const pubList = (l) => ({ id: l.id, name: l.name, color: l.color, ids: l.ids, u: l.u || 0 });

  function scheduleSync(delay = 2500) {
    if (!sync.code) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, delay);
  }

  async function syncCall(body) {
    const r = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dibs-key': sync.code },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `http_${r.status}`);
    return j.data;
  }

  async function syncNow() {
    if (!sync.code || !navigator.onLine) return;
    if (syncing) { syncAgain = true; return; }
    syncing = true;
    syncState.text = 'Syncing…'; syncState.bad = false; paintSync();
    try {
      stamp(); persist();
      const sentI = new Map(items.map((i) => [i.id, hk(i)]));
      const sentL = new Map(lists.map((l) => [l.id, lk(l)]));
      const data = await syncCall({ op: 'merge', data: { items: items.map(pubItem), lists: lists.map(pubList), tombs: tombs.i, ltombs: tombs.l } });
      adopt(data, sentI, sentL);
      sync.at = Date.now(); writeJSON(SKEY, sync);
      syncState.text = ''; syncState.bad = false;
    } catch (e) {
      syncState.bad = true;
      syncState.text = e.message === 'not_configured' ? 'Sync is not set up on the server yet.' : "Couldn't sync. It will try again.";
    } finally {
      syncing = false; paintSync();
      if (syncAgain) { syncAgain = false; scheduleSync(800); }
    }
  }

  // Take the merged list back, but keep anything edited here while the request was in flight.
  function adopt(d, sentI, sentL) {
    const mineI = new Map(items.map((i) => [i.id, i]));
    const mineL = new Map(lists.map((l) => [l.id, l]));
    const next = [];
    for (const r of d.items || []) {
      if (tombs.i[r.id] && tombs.i[r.id] > (r.u || 0)) continue;
      const mine = mineI.get(r.id);
      if (mine && hk(mine) !== sentI.get(r.id)) { next.push(mine); continue; }
      const it = { title: '', channel: '', added: Date.now(), watched: false, downloaded: false, t: 0, dur: 0, ...r, fails: mine ? mine.fails : 0 };
      it._h = hk(it);
      next.push(it);
    }
    for (const mine of items) if (!sentI.has(mine.id) && !next.some((x) => x.id === mine.id)) next.push(mine);
    items = next;

    const nextL = [];
    for (const r of d.lists || []) {
      if (tombs.l[r.id] && tombs.l[r.id] > (r.u || 0)) continue;
      const mine = mineL.get(r.id);
      if (mine && lk(mine) !== sentL.get(r.id)) { nextL.push(mine); continue; }
      const l = { ...r, ids: (r.ids || []).filter((x) => items.some((i) => i.id === x)) };
      l._h = lk(l);
      nextL.push(l);
    }
    for (const mine of lists) if (!sentL.has(mine.id) && !nextL.some((x) => x.id === mine.id)) nextL.push(mine);
    lists = nextL;
    tombs = { i: d.tombs || {}, l: d.ltombs || {} };
    persist();
    if (!dragging()) scheduleRender();
  }

  const genCode = () => {
    const a = new Uint8Array(20);
    crypto.getRandomValues(a);
    const al = 'abcdefghjkmnpqrstuvwxyz23456789';
    return [...a].map((x) => al[x % al.length]).join('');
  };
  const prettyCode = (c) => c.match(/.{1,5}/g).join('-');
  const cleanCode = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

  function paintSync() {
    $('#syncDot').hidden = !(sync.code && syncState.bad);
    renderSyncSection();
  }
  function renderSyncSection() {
    const sec = $('#syncSec');
    if (!sec || !menuDlg.open) return;
    const nodes = [h('h3', {}, 'Sync')];
    if (!sync.code) {
      nodes.push(
        h('p', {}, 'Keep one list on your phone, your computer and the YouTube button. Resume times sync too.'),
        h('div', { class: 'row-btns' }, h('button', { class: 'btn btn-red', type: 'button', onclick: turnOnSync }, 'Turn on sync')),
        h('form', { class: 'copy-row join', onsubmit: joinSync },
          h('label', { class: 'sr', for: 'joinCode' }, 'Sync code'),
          h('input', { id: 'joinCode', type: 'text', placeholder: 'Have a code? Paste it here', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' }),
          h('button', { class: 'btn btn-paper', type: 'submit' }, 'Connect')));
    } else {
      const when = sync.at ? new Date(sync.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'not yet';
      nodes.push(
        h('p', {}, 'Sync is on. Paste this code into Dibs on your other devices and into the Dibs extension.'),
        h('div', { class: 'copy-row' },
          h('label', { class: 'sr', for: 'codeField' }, 'Your sync code'),
          h('input', { id: 'codeField', type: 'text', readonly: true, value: prettyCode(sync.code) }),
          h('button', { class: 'btn btn-red', type: 'button', onclick: async () => toast((await copyText(prettyCode(sync.code), $('#codeField'))) ? 'Code copied.' : 'Select the code and copy it.') }, 'Copy')),
        h('p', { class: syncState.bad ? 'warn' : 'p-hint' }, syncState.text || `Last synced ${when}.`),
        h('div', { class: 'row-btns' },
          h('button', { class: 'btn btn-paper', type: 'button', onclick: () => { syncNow(); } }, 'Sync now'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: turnOffSync }, 'Turn off on this device')));
    }
    sec.replaceChildren(...nodes);
  }
  async function connectWith(code) {
    sync = { code, at: 0 }; writeJSON(SKEY, sync);
    await syncNow();
    if (syncState.bad) { renderSyncSection(); return; }
    render(); hydrate();
    toast('Sync is on.');
  }
  async function turnOnSync() {
    sync = { code: genCode(), at: 0 }; writeJSON(SKEY, sync);
    await syncNow();
    if (syncState.bad && syncState.text.includes('not set up')) {
      sync = { code: '', at: 0 }; writeJSON(SKEY, sync);
      syncState.bad = false; syncState.text = '';
      renderSyncSection();
      toast('Sync is not set up on the server yet. See the README, step 1.');
      return;
    }
    renderSyncSection(); toast('Sync is on. Copy your code.');
  }
  function joinSync(e) {
    e.preventDefault();
    const code = cleanCode($('#joinCode').value);
    if (code.length < 16) { toast('That code looks too short. Copy the whole thing.'); return; }
    connectWith(code);
  }
  function turnOffSync() {
    sync = { code: '', at: 0 }; writeJSON(SKEY, sync);
    syncState.text = ''; syncState.bad = false; paintSync();
    toast('Sync is off here. Your list stays on this device.');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(400); });
  setInterval(() => { if (!document.hidden && !dragging() && !syncing) scheduleSync(0); }, 60000);

  /* ---------- rendering pieces ---------- */
  let raf = 0;
  function scheduleRender() { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); }

  function titleOf(it) { return it.title || ((it.fails || 0) >= 3 ? 'Untitled video' : 'Loading title…'); }
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

  function thumbImg(id, big) {
    const hq = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    const img = document.createElement('img');
    img.alt = ''; img.decoding = 'async'; img.draggable = false;
    if (!big) img.loading = 'lazy';
    img.src = big ? `https://i.ytimg.com/vi/${id}/maxresdefault.jpg` : hq;
    img.addEventListener('error', () => { if (img.src !== hq) img.src = hq; else img.classList.add('broken'); });
    if (big) img.addEventListener('load', () => { if (img.naturalWidth <= 120 && img.src !== hq) img.src = hq; });
    return img;
  }

  function progressBar(it) {
    if (!inProgress(it) || !it.dur) return null;
    return h('span', { class: 'prog' }, h('i', { style: `width:${Math.min(100, Math.max(3, Math.round((it.t / it.dur) * 100)))}%` }));
  }

  function card(it, k = 0) {
    const title = titleOf(it);
    return h('button', { class: `card${it.watched ? ' is-watched' : ''}`, type: 'button', 'data-play': it.id, style: `--i:${Math.min(k, 14)}`, draggable: 'false', 'aria-label': `Play ${title}` },
      h('span', { class: 'thumb' },
        thumbImg(it.id, false),
        h('span', { class: 'badges' },
          it.watched ? h('span', { class: 'badge badge-watched' }, icon('check')) : null,
          it.downloaded ? h('span', { class: 'badge badge-offline' }, 'Downloaded') : null,
          clearsSoon(it) ? h('span', { class: 'badge badge-soon' }, 'Last day') : null),
        h('span', { class: 'playbtn' }, icon('play')),
        progressBar(it)),
      h('span', { class: 'c-title' }, title),
      h('span', { class: 'c-sub' }, it.channel || ' '));
  }

  function shelf(title, list) {
    const rail = h('div', { class: 'rail' }, list.map(card));
    const wrap = h('div', { class: 'rail-wrap' },
      h('button', { class: 'rail-btn prev', type: 'button', 'aria-label': `Scroll ${title} left`, onclick: () => scrollRail(rail, -1) }, icon('left')),
      rail,
      h('button', { class: 'rail-btn next', type: 'button', 'aria-label': `Scroll ${title} right`, onclick: () => scrollRail(rail, 1) }, icon('right')));
    return h('section', { class: 'shelf', 'aria-label': title }, h('h2', { class: 'shelf-title' }, title), wrap);
  }
  function scrollRail(rail, dir) {
    rail.scrollBy({ left: dir * rail.clientWidth * 0.85, behavior: reduceMotion() ? 'auto' : 'smooth' });
  }
  function markScrollable() {
    $$('.rail-wrap').forEach((w) => w.classList.toggle('can-scroll', $('.rail', w).scrollWidth > $('.rail', w).clientWidth + 4));
  }

  function pickFeatured() {
    const going = items.filter(inProgress).sort((a, b) => (b.u || 0) - (a.u || 0));
    if (going.length) return { it: going[0], resume: true };
    const unwatched = byNewest().filter((i) => !i.watched);
    const pool = unwatched.length ? unwatched : byNewest();
    if (!pool.length) return null;
    const keep = heroPick && pool.find((i) => i.id === heroPick);
    return { it: keep || pool[Math.floor(Date.now() / 864e5) % pool.length], resume: false };
  }

  function renderHero(el) {
    const pick = pickFeatured();
    if (!pick) { el.replaceChildren(); return; }
    const { it, resume } = pick;
    const title = titleOf(it);
    el.replaceChildren(
      h('div', { class: 'hero-copy' },
        h('p', { class: 'hand hero-note' }, resume ? 'pick up where you left off' : "tonight's pick"),
        h('h1', { class: 'hero-title' }, title),
        h('p', { class: 'hero-channel' }, it.channel || ' '),
        h('div', { class: 'hero-actions' },
          h('button', { class: 'btn btn-red btn-big', type: 'button', 'data-play': it.id }, icon('play'), resume ? `Resume at ${fmtTime(it.t)}` : 'Play'))),
      h('div', { class: 'hero-media' },
        h('button', { class: 'hero-frame', type: 'button', 'data-play': it.id, 'aria-label': `Play ${title}` },
          thumbImg(it.id, true),
          h('span', { class: 'playbtn big' }, icon('play')),
          progressBar(it))));
  }

  function renderShelves() {
    const all = byNewest();
    const shelves = [];
    const going = all.filter(inProgress).sort((a, b) => (b.u || 0) - (a.u || 0));
    if (going.length) shelves.push(shelf('Continue watching', going));
    const next = all.filter((i) => !i.watched && !inProgress(i));
    if (next.length) shelves.push(shelf('Up next', next));
    const off = all.filter((i) => i.downloaded);
    if (off.length) shelves.push(shelf('Downloaded', off));
    $('#shelves').replaceChildren(...shelves);
  }

  function matches(i) {
    if (filter === 'next' && i.watched) return false;
    if (filter === 'offline' && !i.downloaded) return false;
    if (filter === 'watched' && !i.watched) return false;
    if (!query) return true;
    const hay = `${i.title} ${i.channel}`.toLowerCase();
    return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
  }

  const cmp = (a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
  function sorted(list) {
    const a = [...list];
    const ch = (i) => i.channel || '';
    if (sort === 'old') a.sort((x, y) => x.added - y.added);
    else if (sort === 'title') a.sort((x, y) => cmp(x.title || '~', y.title || '~'));
    else if (sort === 'creator') a.sort((x, y) => (!ch(x) - !ch(y)) || cmp(ch(x), ch(y)) || y.added - x.added);
    else if (sort === 'manual' && listId) { /* keep the playlist's own order */ }
    else a.sort((x, y) => y.added - x.added);
    return a;
  }

  function creatorsList() {
    const m = new Map();
    for (const i of items) if (i.channel) m.set(i.channel, (m.get(i.channel) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
  }
  const tint = (s) => COLORS[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % 3];
  const initial = (s) => ([...s.trim()][0] || '?').toUpperCase();

  function plTile(l) {
    const have = l.ids.map(get).filter(Boolean);
    return h('button', { class: `pl-tile c-${l.color}`, type: 'button', 'data-list': l.id, 'aria-label': `Open playlist ${l.name}, ${plural(have.length, 'video', 'videos')}` },
      h('span', { class: 'pl-text' },
        h('span', { class: 'pl-name' }, l.name),
        h('span', { class: 'pl-count' }, plural(have.length, 'video', 'videos'))),
      have.length ? h('span', { class: 'pl-pic' }, thumbImg(have[0].id, false)) : h('span', { class: 'pl-pic is-empty' }, icon('plus')));
  }
  function renderListTiles() {
    $('#listTiles').replaceChildren(
      ...lists.map(plTile),
      h('button', { class: 'pl-tile pl-new', type: 'button', 'data-newlist': '1' }, icon('plus'), 'New playlist'));
  }
  function renderCreatorTiles() {
    const cr = creatorsList();
    $('#creatorTiles').replaceChildren(...(cr.length
      ? cr.map(([n, c]) => h('button', { class: `cr-chip c-${tint(n)}`, type: 'button', 'data-creator': n },
        h('span', { class: 'cr-av', 'aria-hidden': 'true' }, initial(n)),
        h('span', { class: 'cr-name' }, n),
        h('span', { class: 'cr-n' }, String(c))))
      : [h('p', { class: 'hand' }, 'Creators show up once your titles have loaded.')]));
  }

  let delTimer = 0;
  function renderViewHead() {
    const el = $('#viewHead');
    clearTimeout(delTimer);
    const l = listId && getList(listId);
    if (l) {
      const n = l.ids.filter(get).length;
      el.hidden = false;
      el.replaceChildren(
        h('button', { class: 'btn btn-paper', type: 'button', onclick: () => setView() }, icon('left'), 'Back'),
        h('div', { class: 'vh-text' },
          h('h2', { class: 'vh-title' }, l.name),
          h('p', { class: 'vh-sub' }, plural(n, 'video', 'videos'))),
        h('div', { class: 'vh-actions' },
          h('button', { class: 'btn btn-yellow', type: 'button', onclick: () => openListDlg({ id: l.id }) }, icon('pencil'), 'Rename'),
          h('button', {
            class: 'btn btn-ghost', type: 'button',
            onclick: (e) => {
              const b = e.currentTarget;
              if (b.dataset.armed) { deleteList(l.id); return; }
              b.dataset.armed = '1';
              b.replaceChildren(icon('trash'), 'Tap again to delete');
              delTimer = setTimeout(() => { delete b.dataset.armed; b.replaceChildren(icon('trash'), 'Delete'); }, 3000);
            },
          }, icon('trash'), 'Delete')));
    } else if (creator) {
      const n = items.filter((i) => i.channel === creator).length;
      el.hidden = false;
      el.replaceChildren(
        h('button', { class: 'btn btn-paper', type: 'button', onclick: () => setView() }, icon('left'), 'Back'),
        h('div', { class: 'vh-text' },
          h('h2', { class: 'vh-title' }, creator),
          h('p', { class: 'vh-sub' }, plural(n, 'video', 'videos'))));
    } else {
      el.hidden = true; el.replaceChildren();
    }
  }

  function renderResults(found) {
    const box = $('#results');
    if (sort === 'creator' && !creator) {
      const groups = new Map();
      for (const i of found) {
        const k = i.channel || 'Unknown creator';
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(i);
      }
      box.replaceChildren(...[...groups].map(([n, l]) =>
        h('section', { class: 'group', 'aria-label': n },
          h('h2', { class: 'group-title' }, n, h('small', {}, String(l.length))),
          h('div', { class: 'grid' }, l.map(card)))));
    } else {
      box.replaceChildren(h('div', { class: 'grid' }, found.map(card)));
    }
  }

  function syncChips() { $$('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.filter === filter))); }

  function setView(next = {}) {
    listId = next.listId || null;
    creator = next.creator || null;
    if (listId) tab = 'lists';
    if (creator) tab = 'creators';
    sort = listId ? 'manual' : (sort === 'manual' ? 'new' : sort);
    if (listId || creator) { filter = 'all'; query = ''; $('#searchInput').value = ''; syncChips(); }
    animate = true;
    render();
    window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
  }
  function setTab(t) {
    tab = t; listId = null; creator = null;
    if (sort === 'manual') sort = 'new';
    animate = true;
    render();
  }

  function render() {
    const has = items.length > 0;
    if (listId && !getList(listId)) listId = null;
    if (creator && !items.some((i) => i.channel === creator)) creator = null;
    if (sort === 'manual' && !listId) sort = 'new';

    const inView = !!(listId || creator);
    const filtering = !!query || filter !== 'all' || (sort !== 'new' && sort !== 'manual');
    if (!inView && filtering) tab = 'home';

    const mode = !has ? 'empty'
      : inView || filtering ? 'results'
        : tab === 'lists' ? 'lists'
          : tab === 'creators' ? 'creators' : 'home';

    $('#empty').hidden = has;
    $('#tabs').hidden = !has;
    $('#hero').hidden = mode !== 'home';
    $('#shelves').hidden = mode !== 'home';
    $('#listTiles').hidden = mode !== 'lists';
    $('#creatorTiles').hidden = mode !== 'creators';
    $('#results').hidden = mode !== 'results';
    $('#noMatch').hidden = true;
    $('#viewHead').hidden = !inView;
    if (!has) {
      for (const s of ['#hero', '#shelves', '#listTiles', '#creatorTiles', '#results', '#viewHead']) $(s).replaceChildren();
      $('#searchRow').hidden = true; $('#optsRow').hidden = true;
      return;
    }

    $$('.tab-btn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
    $('#sortSel').value = sort;
    $('#sortSel').querySelector('[value="manual"]').disabled = !listId;
    $('#optsDot').hidden = !(filter !== 'all' || (sort !== 'new' && sort !== 'manual'));
    $('#searchBtn').classList.toggle('on', !!query);

    renderViewHead();
    if (mode === 'home') { renderHero($('#hero')); renderShelves(); }
    else if (mode === 'lists') renderListTiles();
    else if (mode === 'creators') renderCreatorTiles();
    else {
      let pool = listId ? getList(listId).ids.map(get).filter(Boolean) : items;
      if (creator) pool = pool.filter((i) => i.channel === creator);
      const found = sorted(pool.filter(matches));
      renderResults(found);
      const nm = $('#noMatch');
      nm.hidden = found.length > 0;
      nm.textContent = listId && !pool.length
        ? 'Nothing in here yet. Hold a video and drag it onto this playlist.'
        : 'Nothing matches that.';
    }
    if (animate) {
      animate = false;
      const boxes = [$('#results'), $('#shelves'), $('#listTiles'), $('#creatorTiles')];
      boxes.forEach((b) => b.classList.add('enter'));
      setTimeout(() => boxes.forEach((b) => b.classList.remove('enter')), 800);
    }
    syncPlayerButtons();
    requestAnimationFrame(markScrollable);
  }

  /* ---------- playlists ---------- */
  function addToList(lid, vid) {
    const l = getList(lid); if (!l) return;
    if (l.ids.includes(vid)) { toast(`Already in ${l.name}.`); return; }
    l.ids.push(vid); saveLists(); render();
    toast(`Added to ${l.name}.`);
    requestAnimationFrame(() => { const t = $(`.pl-tile[data-list="${lid}"]`); if (t) t.classList.add('landed'); });
  }
  function removeFromList(lid, vid) {
    const l = getList(lid); if (!l) return;
    l.ids = l.ids.filter((x) => x !== vid); saveLists(); render();
    toast(`Taken out of ${l.name}.`);
  }
  function toggleInList(lid, vid) {
    const l = getList(lid); if (!l) return;
    if (l.ids.includes(vid)) { l.ids = l.ids.filter((x) => x !== vid); saveLists(); render(); }
    else addToList(lid, vid);
  }
  function deleteList(lid) {
    const l = getList(lid); if (!l) return;
    lists = lists.filter((x) => x.id !== lid);
    tombs.l[lid] = Date.now();
    saveLists();
    setView();
    toast(`Deleted ${l.name}. Your videos are still saved.`);
  }
  function reorder(vid, beforeId) {
    const l = getList(listId); if (!l || vid === beforeId) return;
    l.ids = l.ids.filter((x) => x !== vid);
    const at = l.ids.indexOf(beforeId);
    l.ids.splice(at < 0 ? l.ids.length : at, 0, vid);
    saveLists(); render();
  }

  const listDlg = $('#listDlg');
  let listCtx = null;
  function openListDlg(ctx = {}) {
    listCtx = ctx;
    const l = ctx.id && getList(ctx.id);
    $('#listDlgTitle').textContent = l ? 'Rename playlist' : 'New playlist';
    $('#listSave').textContent = l ? 'Save' : 'Create';
    $('#listName').value = l ? l.name : '';
    const color = l ? l.color : COLORS[lists.length % 3];
    $$('input[name="listColor"]').forEach((r) => { r.checked = r.value === color; });
    listDlg.showModal();
    $('#listName').focus(); $('#listName').select();
  }
  $('#listForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#listName').value.trim().slice(0, 40);
    if (!name) { $('#listName').focus(); return; }
    const color = ($('input[name="listColor"]:checked') || {}).value || 'red';
    const ctx = listCtx || {};
    const l = ctx.id && getList(ctx.id);
    listDlg.close();
    if (l) { l.name = name; l.color = color; saveLists(); render(); toast('Saved.'); return; }
    const made = { id: newId(), name, color, ids: ctx.video && get(ctx.video) ? [ctx.video] : [] };
    lists.push(made); saveLists(); render();
    toast(made.ids.length ? `Made ${name} and added the video.` : `Made ${name}.`);
  });
  $('#listClose').addEventListener('click', () => listDlg.close());
  $('#listCancel').addEventListener('click', () => listDlg.close());
  listDlg.addEventListener('click', (e) => { if (e.target === listDlg) listDlg.close(); });
  listDlg.addEventListener('close', () => { listCtx = null; });

  function renderPlayerLists() {
    const box = $('#pLists');
    if (!currentId) { box.replaceChildren(); return; }
    box.replaceChildren(
      ...lists.map((l) => {
        const on = l.ids.includes(currentId);
        return h('button', { class: `pchip c-${l.color}`, type: 'button', 'aria-pressed': String(on), onclick: () => toggleInList(l.id, currentId) },
          on ? icon('check') : null, l.name);
      }),
      h('button', { class: 'pchip pchip-new', type: 'button', onclick: () => openListDlg({ video: currentId }) }, icon('plus'), 'New playlist'));
  }

  /* ---------- player ---------- */
  const dlg = $('#player');
  let ytp = null, ytTimer = 0, playerSeq = 0;

  function setToggle(btn, on, ico, offLabel, onLabel) {
    btn.setAttribute('aria-pressed', String(on));
    btn.replaceChildren(ico, on ? onLabel : offLabel);
  }
  function ytLink(it) {
    return `https://youtu.be/${it.id}${inProgress(it) ? `?t=${it.t}` : ''}`;
  }
  function syncPlayerButtons() {
    if (!currentId) return;
    const it = get(currentId);
    if (!it) return;
    setToggle($('#pWatched'), it.watched, icon('check'), 'Mark watched', 'Watched');
    setToggle($('#pDownloaded'), it.downloaded, icon('check'), 'I downloaded it', 'Downloaded');
    $('#pOpen').href = ytLink(it);
    const left = msLeft(it);
    $('#pKeep').textContent = !prefs.expire ? 'Download it in the YouTube app (needs Premium), then tick this so it shows under Downloaded.'
      : kept(it) ? 'This stays until you untick Downloaded and take it out of playlists.'
      : `Clears in ${left <= DAY ? 'under a day' : Math.ceil(left / DAY) + ' days'}. Download it in the YouTube app, then tick this to keep it.`;
    renderPlayerLists();
  }

  let removeTimer = 0;
  function resetRemoveBtn() {
    clearTimeout(removeTimer);
    const b = $('#pRemove');
    delete b.dataset.armed;
    b.replaceChildren(icon('trash'), 'Remove from Dibs');
  }

  let ytLoad = null;
  function loadYT() {
    if (window.YT && window.YT.Player) return Promise.resolve(true);
    if (!ytLoad) {
      ytLoad = new Promise((resolve) => {
        const done = (ok) => { if (!ok) ytLoad = null; resolve(ok); };
        const prev = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => { if (prev) prev(); done(true); };
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        s.onerror = () => done(false);
        document.head.append(s);
        setTimeout(() => done(false), 9000);
      });
    }
    return ytLoad;
  }

  function showOffline(frame, it, message) {
    frame.classList.remove('is-playing');
    frame.replaceChildren(h('div', { class: 'p-offline' },
      h('p', { class: 'hand' }, message || "You're offline."),
      h('p', {}, it.downloaded ? 'Your download is ready in the YouTube app.' : 'Open it in YouTube to watch.'),
      h('a', { class: 'btn btn-red btn-big', href: ytLink(it), target: '_blank', rel: 'noopener' }, icon('ext'), 'Open in YouTube')));
  }

  function saveProgress() {
    if (!ytp || !currentId || typeof ytp.getCurrentTime !== 'function') return;
    const it = get(currentId); if (!it) return;
    const t = Math.floor(ytp.getCurrentTime() || 0);
    const d = Math.floor(ytp.getDuration() || 0);
    if (d) it.dur = d;
    if (t > 5 && !(d && t > d - 15)) it.t = t;
    save();
  }
  function onYtState(e) {
    const S = window.YT && window.YT.PlayerState;
    if (!S) return;
    if (e.data === S.PLAYING) {
      $('#pFrame').classList.add('is-playing');
      clearInterval(ytTimer); ytTimer = setInterval(saveProgress, 5000);
    } else if (e.data === S.PAUSED) {
      clearInterval(ytTimer); saveProgress();
    } else if (e.data === S.ENDED) {
      clearInterval(ytTimer);
      const it = get(currentId);
      if (it) { it.watched = true; it.t = 0; save(); syncPlayerButtons(); }
    }
  }

  function openPlayer(id) {
    const it = get(id);
    if (!it) return;
    currentId = id;
    const seq = ++playerSeq;
    $('#pTitle').textContent = titleOf(it);
    $('#pChannel').textContent = it.channel || '';
    $('#pOpen').replaceChildren(icon('ext'), 'Open in YouTube');
    $('#pExtra').hidden = true;
    $('#pMore').setAttribute('aria-expanded', 'false');
    resetRemoveBtn();
    const frame = $('#pFrame');
    frame.classList.remove('is-playing');
    frame.replaceChildren(h('div', { class: 'p-poster' }, thumbImg(id, false), h('span', { class: 'spinner', 'aria-hidden': 'true' })));
    syncPlayerButtons();
    if (!dlg.open) dlg.showModal();

    if (!navigator.onLine) { showOffline(frame, it); return; }
    loadYT().then((ok) => {
      if (seq !== playerSeq || !dlg.open) return;
      if (!ok) { showOffline(frame, it, "Couldn't reach YouTube."); return; }
      const mount = h('div', { id: 'ytMount' });
      frame.append(mount);
      ytp = new window.YT.Player(mount, {
        host: 'https://www.youtube-nocookie.com',
        videoId: id,
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, start: inProgress(it) ? it.t : 0, origin: location.origin },
        events: {
          onStateChange: onYtState,
          onError: () => { if (seq === playerSeq) showOffline(frame, it, "This one can't play inside Dibs."); },
        },
      });
    });
  }

  function closePlayerCleanup() {
    clearInterval(ytTimer);
    try { saveProgress(); } catch { /* player already gone */ }
    try { if (ytp && ytp.destroy) ytp.destroy(); } catch { /* ignore */ }
    ytp = null;
    playerSeq++;
    $('#pFrame').replaceChildren();
    currentId = null;
    render();
  }

  function removeItem(id) {
    items = items.filter((i) => i.id !== id);
    lists.forEach((l) => { l.ids = l.ids.filter((x) => x !== id); });
    tombs.i[id] = Date.now();
    currentId = null;           // nothing to save progress for
    save();
    if (dlg.open) dlg.close();
    render();
    toast('Removed.');
  }

  dlg.addEventListener('close', closePlayerCleanup);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  $('#pClose').addEventListener('click', () => dlg.close());
  $('#pMore').addEventListener('click', (e) => {
    const open = $('#pExtra').hidden;
    $('#pExtra').hidden = !open;
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });
  $('#pWatched').addEventListener('click', () => {
    const it = get(currentId); if (!it) return;
    it.watched = !it.watched; if (it.watched) it.t = 0;
    save(); syncPlayerButtons();
  });
  $('#pDownloaded').addEventListener('click', () => {
    const it = get(currentId); if (!it) return;
    it.downloaded = !it.downloaded; save(); syncPlayerButtons();
    toast(it.downloaded ? 'It will show under Downloaded.' : 'Taken off Downloaded.');
  });
  $('#pRemove').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.armed) { const id = currentId; resetRemoveBtn(); removeItem(id); return; }
    btn.dataset.armed = '1';
    btn.replaceChildren(icon('trash'), 'Tap again to remove');
    removeTimer = setTimeout(resetRemoveBtn, 3000);
  });
  window.addEventListener('pagehide', () => { try { saveProgress(); } catch { /* ignore */ } });

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-play]');
    if (t) openPlayer(t.dataset.play);
  });

  /* ---------- tabs, search, sort, filters ---------- */
  $$('.tab-btn').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  function toggleRow(btn, row) {
    const open = row.hidden;
    row.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    return open;
  }
  $('#searchBtn').addEventListener('click', (e) => {
    if (toggleRow(e.currentTarget, $('#searchRow'))) $('#searchInput').focus();
  });
  $('#optsBtn').addEventListener('click', (e) => { toggleRow(e.currentTarget, $('#optsRow')); });
  $('#searchInput').addEventListener('input', (e) => { query = e.target.value.trim(); render(); });
  $$('.chip').forEach((chip) => chip.addEventListener('click', () => {
    filter = chip.dataset.filter;
    syncChips();
    animate = true;
    render();
  }));
  $('#sortSel').addEventListener('change', (e) => { sort = e.target.value; animate = true; render(); });

  document.addEventListener('click', (e) => {
    const l = e.target.closest('[data-list]');
    if (l) { setView({ listId: l.dataset.list }); return; }
    const c = e.target.closest('[data-creator]');
    if (c) { setView({ creator: c.dataset.creator }); return; }
    if (e.target.closest('[data-newlist]')) openListDlg();
  });

  /* ---------- hold and drag a video into a playlist ----------
     Mouse: press and move. Touch: press and hold, then drag (a quick swipe still scrolls). */
  const dock = $('#dock');
  let st = null;
  let swallowClick = false;
  const dragging = () => !!(st && st.active);

  function buildDock() {
    const tiles = lists.map((l) => h('div', { class: `dock-tile c-${l.color}`, 'data-drop': l.id },
      h('span', { class: 'dt-name' }, l.name), h('span', { class: 'dt-n' }, String(l.ids.length))));
    tiles.push(h('div', { class: 'dock-tile dock-new', 'data-drop': '+' }, icon('plus'), 'New playlist'));
    if (listId) tiles.push(h('div', { class: 'dock-tile dock-out', 'data-drop': '-' }, icon('trash'), 'Take out of this playlist'));
    dock.replaceChildren(h('p', { class: 'hand dock-hint' }, 'drop it on a playlist'), h('div', { class: 'dock-row' }, tiles));
  }

  function startDrag() {
    if (!st || st.active) return;
    clearTimeout(st.timer);
    st.active = true;
    st.ghost = h('div', { class: 'drag-ghost', 'aria-hidden': 'true' }, st.card.querySelector('.thumb').cloneNode(true));
    document.body.append(st.ghost);
    st.card.classList.add('is-dragging');
    document.body.classList.add('dragging');
    buildDock();
    dock.classList.add('open');
    try { navigator.vibrate && navigator.vibrate(12); } catch { /* not supported */ }
    tick();
  }

  function tick() {
    if (!st || !st.active) return;
    st.ghost.style.transform = `translate3d(${st.x - 100}px, ${st.y - 60}px, 0) rotate(-4deg)`;
    const el = document.elementFromPoint(st.x, st.y);
    let t = el && el.closest('[data-drop], .pl-tile[data-list], .card[data-play]');
    if (t && t.matches('.card') && !(listId && sort === 'manual' && t.dataset.play !== st.id)) t = null;
    if (t !== st.target) {
      if (st.target) st.target.classList.remove('drop-hot');
      if (t) t.classList.add('drop-hot');
      st.target = t;
    }
    const topEdge = $('.top').offsetHeight + 30;
    const botEdge = window.innerHeight - dock.offsetHeight - 10;
    if (st.y < topEdge) window.scrollBy(0, -Math.min(18, 4 + (topEdge - st.y) / 4));
    else if (st.y > botEdge - 60 && st.y < botEdge) window.scrollBy(0, Math.min(18, 4 + (st.y - (botEdge - 60)) / 3));
    const rail = el && el.closest('.rail');
    if (rail) {
      const r = rail.getBoundingClientRect();
      if (st.x < r.left + 56) rail.scrollLeft -= 12;
      else if (st.x > r.right - 56) rail.scrollLeft += 12;
    }
    requestAnimationFrame(tick);
  }

  function finishDrag(commitDrop) {
    const s = st; st = null;
    if (!s) return;
    clearTimeout(s.timer);
    if (!s.active) return;
    s.ghost.remove();
    s.card.classList.remove('is-dragging');
    if (s.target) s.target.classList.remove('drop-hot');
    document.body.classList.remove('dragging');
    dock.classList.remove('open');
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 400);
    const t = commitDrop && s.target;
    if (!t) return;
    if (t.dataset.drop) {
      const k = t.dataset.drop;
      if (k === '+') openListDlg({ video: s.id });
      else if (k === '-') removeFromList(listId, s.id);
      else addToList(k, s.id);
    } else if (t.dataset.list) addToList(t.dataset.list, s.id);
    else if (t.dataset.play) reorder(s.id, t.dataset.play);
  }

  document.addEventListener('pointerdown', (e) => {
    if (st || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const card = e.target.closest('.card[data-play]');
    if (!card) return;
    st = { id: card.dataset.play, card, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, touch: e.pointerType !== 'mouse', active: false, timer: 0, target: null };
    if (st.touch) st.timer = setTimeout(startDrag, 330);
  });
  document.addEventListener('pointermove', (e) => {
    if (!st || !e.isPrimary) return;
    st.x = e.clientX; st.y = e.clientY;
    if (st.active) return;
    const d = Math.hypot(st.x - st.x0, st.y - st.y0);
    if (st.touch) { if (d > 10) { clearTimeout(st.timer); st = null; } }
    else if (d > 6) startDrag();
  });
  document.addEventListener('pointerup', () => finishDrag(true));
  document.addEventListener('pointercancel', () => finishDrag(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st) finishDrag(false); });
  // Once a touch drag has started, the page must not scroll under the finger.
  document.addEventListener('touchmove', (e) => { if (st && st.active) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', (e) => { if (e.target.closest('.card')) e.preventDefault(); });
  // The click that follows a drag must not open the player.
  document.addEventListener('click', (e) => { if (swallowClick) { e.preventDefault(); e.stopPropagation(); swallowClick = false; } }, true);

  /* ---------- add bar, paste, drop ---------- */
  const form = $('#addForm');
  const input = $('#urlInput');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    if (addFromText(v)) input.value = '';
  });
  input.addEventListener('paste', () => setTimeout(() => form.dispatchEvent(new Event('submit', { cancelable: true })), 0));

  document.addEventListener('paste', (e) => {
    if (e.target.closest && e.target.closest('input, textarea, [contenteditable]')) return;
    const text = e.clipboardData && e.clipboardData.getData('text');
    if (!text) return;
    e.preventDefault();
    addFromText(text);
  });

  const dz = $('#dropzone');
  let dragDepth = 0;
  const hasPayload = (e) => {
    const t = e.dataTransfer && e.dataTransfer.types ? [...e.dataTransfer.types] : [];
    return t.includes('text/uri-list') || t.includes('text/plain') || t.includes('text/html');
  };
  function textFromDrop(dt) {
    const parts = [dt.getData('text/uri-list'), dt.getData('text/plain')];
    const html = dt.getData('text/html');
    if (html) new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]').forEach((a) => parts.push(a.href));
    return parts.join(' ');
  }
  window.addEventListener('dragenter', (e) => { if (!hasPayload(e)) return; e.preventDefault(); dragDepth++; dz.hidden = false; });
  window.addEventListener('dragover', (e) => { if (!hasPayload(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', (e) => {
    if (!hasPayload(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dz.hidden = true;
  });
  window.addEventListener('drop', (e) => {
    if (!hasPayload(e)) return;
    e.preventDefault();
    dragDepth = 0; dz.hidden = true;
    addFromText(textFromDrop(e.dataTransfer));
  });

  /* ---------- menu: sync, backup, link ---------- */
  const menuDlg = $('#menuDlg');
  async function copyText(text, field) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
    try { field.focus(); field.select(); field.setSelectionRange(0, text.length); return document.execCommand('copy'); } catch { return false; }
  }
  $('#menuBtn').addEventListener('click', () => {
    const base = location.origin + location.pathname;
    $('#linkField').value = items.length ? `${base}#import=${encodeList()}` : base;
    $('#fileWarn').hidden = location.protocol !== 'file:';
    menuDlg.showModal();
    renderSyncSection();
  });
  $('#menuClose').addEventListener('click', () => menuDlg.close());
  menuDlg.addEventListener('click', (e) => { if (e.target === menuDlg) menuDlg.close(); });
  $('#copyLink').addEventListener('click', async () => {
    toast((await copyText($('#linkField').value, $('#linkField'))) ? 'Link copied.' : 'Select the link and copy it.');
  });
  $('#backupBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ app: 'dibs', version: 2, items, playlists: lists }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `dibs-backup-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  });
  $('#restoreFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data) ? data : data.items;
      const n = mergeIn(Array.isArray(list) ? list : []);
      const m = mergeLists(Array.isArray(data.playlists) ? data.playlists : []);
      save(); render(); hydrate();
      menuDlg.close();
      toast(n || m ? `Restored ${plural(n, 'video', 'videos')}${m ? ` and ${plural(m, 'playlist', 'playlists')}` : ''}.` : 'Nothing new in that file.');
    } catch { toast("That file isn't a Dibs backup."); }
  });

  /* ---------- toast, offline, tip ---------- */
  let toastTimer = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
  }

  function syncOnline() { $('#offlineBar').hidden = navigator.onLine; }
  window.addEventListener('online', () => { syncOnline(); hydrate(); scheduleSync(300); });
  window.addEventListener('offline', syncOnline);

  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(markScrollable, 150); });

  function setupTip() {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    let dismissed = false;
    try { dismissed = !!localStorage.getItem(TIP_KEY); } catch { /* ignore */ }
    $('#tip').hidden = !(ios && !standalone && !dismissed);
    $('#tipClose').addEventListener('click', () => {
      $('#tip').hidden = true;
      try { localStorage.setItem(TIP_KEY, '1'); } catch { /* ignore */ }
    });
  }

  /* ---------- auto-clear ---------- */
  function sweep(quiet) {
    if (!prefs.expire) return;
    const gone = items.filter((i) => i.id !== currentId && !kept(i) && msLeft(i) <= 0);
    if (!gone.length) return;
    const now = Date.now();
    for (const i of gone) tombs.i[i.id] = now;
    const ids = new Set(gone.map((i) => i.id));
    items = items.filter((i) => !ids.has(i.id));
    save();
    render();
    if (!quiet) toast(gone.length === 1 ? 'Cleared 1 video older than 3 days.' : `Cleared ${gone.length} videos older than 3 days.`);
  }
  function syncAutoBtn() {
    const b = $('#autoClear');
    b.setAttribute('aria-pressed', String(prefs.expire));
    b.textContent = prefs.expire ? 'On' : 'Off';
  }
  $('#autoClear').addEventListener('click', () => {
    prefs.expire = !prefs.expire; writeJSON(PKEY, prefs); syncAutoBtn();
    if (prefs.expire) sweep(); else render();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sweep(); });
  setInterval(() => sweep(), 3600000);

  /* ---------- start ---------- */
  function handleLaunch() {
    const p = new URLSearchParams(location.search);
    const parts = ['add', 'url', 'text', 'title'].map((k) => p.get(k)).filter(Boolean);
    const importing = location.hash.startsWith('#import=');
    if (parts.length) addFromText(parts.join(' '));
    if (importing) addFromText(location.hash);
    if (parts.length || location.hash) history.replaceState(null, '', location.pathname);
  }

  setupTip();
  syncOnline();
  syncAutoBtn();
  render();
  sweep();
  handleLaunch();
  hydrate();
  scheduleSync(300);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline shell is a bonus, the app still works */ });
  }

  // Exposed for tests only.
  window.__dibs = { idsFromText, startFromText };
})();
