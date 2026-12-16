/* Dibs: a watch-later library for YouTube links.
   Everything lives in this browser (localStorage). No account, no server. */
(() => {
  'use strict';

  const ID_RE = /^[\w-]{11}$/;
  const KEY = 'dibs.v1';
  const TIP_KEY = 'dibs.tip.dismissed';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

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
  const STROKE = 'fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"';
  const ICONS = {
    play: `${SVG}<path d="M8 4.8c0-1 1.1-1.6 1.9-1l9.4 6.6c.7.5.7 1.5 0 2l-9.4 6.6c-.8.6-1.9 0-1.9-1z" fill="currentColor"/></svg>`,
    check: `${SVG}<path d="M4.5 12.8l4.7 4.6L19.6 6.6" ${STROKE}/></svg>`,
    down: `${SVG}<path d="M12 3.6v11.5M6.6 9.9l5.4 5.4 5.5-5.4M5 20h14" ${STROKE}/></svg>`,
    ext: `${SVG}<path d="M13.5 4.5H20v6.5M20 4.5l-9 9M17.5 14v4.5a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1H10" ${STROKE}/></svg>`,
    left: `${SVG}<path d="M14.5 5.5L8 12l6.5 6.5" ${STROKE}/></svg>`,
    right: `${SVG}<path d="M9.5 5.5L16 12l-6.5 6.5" ${STROKE}/></svg>`,
    shuffle: `${SVG}<path d="M3.5 7.5h3c4 0 5 9 9 9H20M16.5 13.5l3.5 3-3.5 3M3.5 16.5h3c1.4 0 2.4-.9 3.2-2.2M20 7.5h-4.5c-1.6 0-2.7.7-3.6 1.8M16.5 4.5l3.5 3-3.5 3" ${STROKE}/></svg>`,
    plus: `${SVG}<path d="M12 5v14M5 12h14" ${STROKE}/></svg>`,
    pencil: `${SVG}<path d="M4.5 19.5l1-4L16.2 4.8a2.1 2.1 0 0 1 3 3L8.5 18.5z" ${STROKE}/></svg>`,
    trash: `${SVG}<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7" ${STROKE}/></svg>`,
  };
  function icon(name) {
    const t = document.createElement('template');
    t.innerHTML = ICONS[name];
    return t.content.firstElementChild;
  }

  /* ---------- storage ---------- */
  function loadItems() {
    try {
      const data = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(data) ? data.filter((i) => i && ID_RE.test(i.id)) : [];
    } catch { return []; }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* storage blocked: list lasts this session */ } }

  const LKEY = 'dibs.lists.v1';
  const COLORS = ['red', 'blue', 'yellow'];
  function loadLists() {
    try {
      const d = JSON.parse(localStorage.getItem(LKEY) || '[]');
      if (!Array.isArray(d)) return [];
      return d.filter((l) => l && typeof l.id === 'string' && typeof l.name === 'string').map((l) => ({
        id: l.id, name: l.name.slice(0, 40), color: COLORS.includes(l.color) ? l.color : 'red',
        ids: Array.isArray(l.ids) ? l.ids.filter((x) => ID_RE.test(x)) : [],
      }));
    } catch { return []; }
  }
  function saveLists() { try { localStorage.setItem(LKEY, JSON.stringify(lists)); } catch { /* storage blocked */ } }

  let items = loadItems();
  let lists = loadLists();
  let sort = 'new';        // new | old | creator | title | manual (playlist order)
  let creator = null;      // channel name being browsed
  let listId = null;       // playlist being browsed
  let animate = false;     // play the card entrance once after a view change
  let filter = 'all';
  let query = '';
  let heroPick = null;
  let heroId = null;
  let currentId = null;
  const inflight = new Set();

  const get = (id) => items.find((i) => i.id === id);
  const getList = (id) => lists.find((l) => l.id === id);
  const byNewest = () => [...items].sort((a, b) => b.added - a.added);
  const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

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
          added: r.added || Date.now(), watched: !!r.watched, downloaded: !!r.downloaded,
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
        save(); saveLists(); render(); hydrate();
        toast(n || m
          ? `Brought in ${n} ${n === 1 ? 'video' : 'videos'}${m ? ` and ${m} ${m === 1 ? 'playlist' : 'playlists'}` : ''}.`
          : 'Everything in that list is already here.');
        return true;
      } catch {
        toast('That list link looks damaged. Copy it again.');
        return false;
      }
    }
    const ids = idsFromText(text);
    if (!ids.length) { toast("That doesn't look like a YouTube video link."); return false; }
    let fresh = 0, dupes = 0;
    const now = Date.now();
    ids.forEach((id, k) => {
      if (get(id)) dupes++;
      else { items.push({ id, title: '', channel: '', added: now - k, watched: false, downloaded: false }); fresh++; }
    });
    save(); render(); hydrate();
    toast(fresh
      ? `Saved ${fresh} ${fresh === 1 ? 'video' : 'videos'}.${dupes ? ` ${dupes} already on your list.` : ''}`
      : 'Already on your list.');
    return true;
  }

  /* ---------- titles and channels (YouTube's oEmbed, then a backup) ---------- */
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
    const todo = items.filter((i) => !i.title && (i.fails || 0) < 3 && !inflight.has(i.id)).slice(0, 60);
    let k = 0;
    const worker = async () => {
      while (k < todo.length) {
        const it = todo[k++];
        inflight.add(it.id);
        const m = await fetchMeta(it.id);
        inflight.delete(it.id);
        if (m) { it.title = m.title; it.channel = m.channel; } else { it.fails = (it.fails || 0) + 1; }
        save(); scheduleRender();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  /* ---------- rendering ---------- */
  let raf = 0;
  function scheduleRender() { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); }

  function titleOf(it) { return it.title || ((it.fails || 0) >= 3 ? 'Untitled video' : 'Loading title…'); }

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

  function card(it, k = 0) {
    const title = titleOf(it);
    return h('button', { class: `card${it.watched ? ' is-watched' : ''}`, type: 'button', 'data-play': it.id, style: `--i:${Math.min(k, 14)}`, draggable: 'false', 'aria-label': `Play ${title}` },
      h('span', { class: 'thumb' },
        thumbImg(it.id, false),
        h('span', { class: 'badges' },
          it.watched ? h('span', { class: 'badge badge-watched' }, icon('check'), 'Watched') : null,
          it.downloaded ? h('span', { class: 'badge badge-offline' }, icon('down'), 'Offline') : null),
        h('span', { class: 'playbtn' }, icon('play'))),
      h('span', { class: 'c-title' }, title),
      h('span', { class: 'c-sub' }, it.channel || ' '));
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
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.scrollBy({ left: dir * rail.clientWidth * 0.85, behavior: reduce ? 'auto' : 'smooth' });
  }
  function markScrollable() {
    $$('.rail-wrap').forEach((w) => w.classList.toggle('can-scroll', $('.rail', w).scrollWidth > $('.rail', w).clientWidth + 4));
  }

  function pickFeatured() {
    const unwatched = byNewest().filter((i) => !i.watched);
    const pool = unwatched.length ? unwatched : byNewest();
    if (!pool.length) return null;
    if (heroPick && pool.some((i) => i.id === heroPick)) return get(heroPick);
    return pool[Math.floor(Date.now() / 864e5) % pool.length];
  }
  function shuffleHero() {
    const unwatched = items.filter((i) => !i.watched);
    const pool = unwatched.length ? unwatched : items;
    if (pool.length < 2) { toast("That's the only one on your list so far."); return; }
    let next;
    do { next = pool[Math.floor(Math.random() * pool.length)]; } while (next.id === heroId);
    heroPick = next.id;
    render();
  }

  function renderHero(el) {
    const pick = pickFeatured();
    if (!pick) { el.replaceChildren(); return; }
    heroId = pick.id;
    const title = titleOf(pick);
    el.replaceChildren(
      h('div', { class: 'hero-copy' },
        h('p', { class: 'hand hero-note' }, "tonight's pick"),
        h('h1', { class: 'hero-title' }, title),
        h('p', { class: 'hero-channel' }, pick.channel || ' '),
        h('div', { class: 'hero-actions' },
          h('button', { class: 'btn btn-red btn-big', type: 'button', 'data-play': pick.id }, icon('play'), 'Play'),
          h('button', { class: 'btn btn-yellow btn-big', type: 'button', onclick: shuffleHero }, icon('shuffle'), 'Another one'))),
      h('div', { class: 'hero-media' },
        h('button', { class: 'hero-frame', type: 'button', 'data-play': pick.id, 'aria-label': `Play ${title}` },
          thumbImg(pick.id, true),
          h('span', { class: 'playbtn big' }, icon('play')))));
  }

  function renderShelves() {
    const all = byNewest();
    const shelves = [];
    const next = all.filter((i) => !i.watched);
    if (next.length) shelves.push(shelf('Up next', next));
    const off = all.filter((i) => i.downloaded);
    if (off.length) shelves.push(shelf('Ready offline', off));
    const byChan = new Map();
    for (const i of all) {
      if (!i.channel) continue;
      if (!byChan.has(i.channel)) byChan.set(i.channel, []);
      byChan.get(i.channel).push(i);
    }
    [...byChan].filter(([, l]) => l.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 5)
      .forEach(([c, l]) => shelves.push(shelf(`More from ${c}`, l)));
    const seen = all.filter((i) => i.watched);
    if (seen.length) shelves.push(shelf('Watched', seen));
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
    return h('button', {
      class: `pl-tile c-${l.color}`, type: 'button', 'data-list': l.id,
      'aria-label': `Open playlist ${l.name}, ${have.length} ${have.length === 1 ? 'video' : 'videos'}`,
    },
      h('span', { class: 'pl-text' },
        h('span', { class: 'pl-name' }, l.name),
        h('span', { class: 'pl-count' }, `${have.length} ${have.length === 1 ? 'video' : 'videos'}`)),
      have.length ? h('span', { class: 'pl-pic' }, thumbImg(have[0].id, false)) : h('span', { class: 'pl-pic is-empty' }, icon('plus')));
  }

  function renderStrips() {
    $('#lists').replaceChildren(
      h('div', { class: 'strip-head' },
        h('h2', { class: 'shelf-title' }, 'Playlists'),
        h('span', { class: 'hand strip-hint' }, 'hold a video, drag it onto one')),
      h('div', { class: 'rail rail-tiles' },
        lists.map(plTile),
        h('button', { class: 'pl-tile pl-new', type: 'button', 'data-newlist': '1' }, icon('plus'), 'New playlist')));

    const cr = creatorsList();
    $('#creators').hidden = !cr.length;
    $('#creators').replaceChildren(
      h('div', { class: 'strip-head' }, h('h2', { class: 'shelf-title' }, 'Creators')),
      h('div', { class: 'rail rail-tiles' }, cr.map(([n, c]) =>
        h('button', { class: `cr-chip c-${tint(n)}`, type: 'button', 'data-creator': n, 'aria-pressed': String(creator === n) },
          h('span', { class: 'cr-av', 'aria-hidden': 'true' }, initial(n)),
          h('span', { class: 'cr-name' }, n),
          h('span', { class: 'cr-n' }, String(c))))));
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
          h('p', { class: 'hand vh-note' }, 'playlist'),
          h('h2', { class: 'vh-title' }, l.name),
          h('p', { class: 'vh-sub' }, `${n} ${n === 1 ? 'video' : 'videos'}`)),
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
          h('p', { class: 'hand vh-note' }, 'creator'),
          h('h2', { class: 'vh-title' }, creator),
          h('p', { class: 'vh-sub' }, `${n} ${n === 1 ? 'video' : 'videos'} saved`)));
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
    sort = listId ? 'manual' : (sort === 'manual' ? 'new' : sort);
    if (listId || creator) { filter = 'all'; query = ''; $('#searchInput').value = ''; syncChips(); }
    animate = true;
    render();
    if (listId || creator) $('#viewHead').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    else window.scrollTo({ top: 0 });
  }

  function render() {
    const has = items.length > 0;
    if (listId && !getList(listId)) listId = null;
    if (creator && !items.some((i) => i.channel === creator)) creator = null;
    if (sort === 'manual' && !listId) sort = 'new';
    const browsing = has && filter === 'all' && !query && !creator && !listId && sort === 'new';
    $('#empty').hidden = has;
    $('#toolbar').hidden = !has;
    $('#lists').hidden = !has;
    $('#hero').hidden = !browsing;
    $('#shelves').hidden = !browsing;
    $('#results').hidden = browsing || !has;
    $('#noMatch').hidden = true;

    if (!has) {
      $('#hero').replaceChildren(); $('#shelves').replaceChildren(); $('#results').replaceChildren();
      $('#creators').hidden = true; $('#viewHead').hidden = true;
      return;
    }
    const off = items.filter((i) => i.downloaded).length;
    const left = items.filter((i) => !i.watched).length;
    $('#stats').textContent = `${items.length} saved · ${left} to watch · ${off} ready offline`;
    $('#sortSel').value = sort;
    $('#sortSel').querySelector('[value="manual"]').disabled = !listId;

    renderStrips();
    renderViewHead();

    if (browsing) {
      renderHero($('#hero'));
      renderShelves();
    } else {
      let pool = listId ? getList(listId).ids.map(get).filter(Boolean) : items;
      if (creator) pool = pool.filter((i) => i.channel === creator);
      const found = sorted(pool.filter(matches));
      renderResults(found);
      const nm = $('#noMatch');
      nm.hidden = found.length > 0;
      nm.textContent = listId && !pool.length
        ? 'Nothing in here yet. Go back, then hold a video and drag it onto this playlist.'
        : 'Nothing matches that. Try fewer words.';
    }
    if (animate) {
      animate = false;
      const boxes = [$('#results'), $('#shelves')];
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
    lists = lists.filter((x) => x.id !== lid); saveLists();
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

  function setToggle(btn, on, ico, offLabel, onLabel) {
    btn.setAttribute('aria-pressed', String(on));
    btn.replaceChildren(ico, on ? onLabel : offLabel);
  }
  function syncPlayerButtons() {
    if (!currentId) return;
    const it = get(currentId);
    if (!it) return;
    setToggle($('#pWatched'), it.watched, icon('check'), 'Mark as watched', 'Watched');
    setToggle($('#pDownloaded'), it.downloaded, icon('down'), 'Mark as downloaded', 'Downloaded');
    renderPlayerLists();
  }

  let removeTimer = 0;
  function resetRemoveBtn() {
    clearTimeout(removeTimer);
    const b = $('#pRemove');
    delete b.dataset.armed;
    b.replaceChildren(icon('trash'), 'Remove');
  }

  function openPlayer(id) {
    const it = get(id);
    if (!it) return;
    currentId = id;
    $('#pTitle').textContent = titleOf(it);
    $('#pChannel').textContent = it.channel || '';
    const open = $('#pOpen');
    open.href = `https://youtu.be/${id}`;
    open.replaceChildren(icon('ext'), 'Open in YouTube');
    resetRemoveBtn();
    const frame = $('#pFrame');
    frame.replaceChildren();
    if (navigator.onLine) {
      frame.append(h('iframe', {
        src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`,
        title: titleOf(it),
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
        allowfullscreen: true,
        referrerpolicy: 'strict-origin-when-cross-origin',
      }));
    } else {
      frame.append(h('div', { class: 'p-offline' },
        h('p', { class: 'hand' }, "You're offline."),
        h('p', {}, 'Tap Open in YouTube to play your download.')));
    }
    syncPlayerButtons();
    if (!dlg.open) dlg.showModal();
  }

  function removeItem(id) {
    items = items.filter((i) => i.id !== id);
    lists.forEach((l) => { l.ids = l.ids.filter((x) => x !== id); });
    save(); saveLists();
    if (dlg.open) dlg.close();
    render();
    toast('Removed.');
  }

  dlg.addEventListener('close', () => { $('#pFrame').replaceChildren(); currentId = null; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  $('#pClose').addEventListener('click', () => dlg.close());
  $('#pWatched').addEventListener('click', () => {
    const it = get(currentId); if (!it) return;
    it.watched = !it.watched; save(); render();
  });
  $('#pDownloaded').addEventListener('click', () => {
    const it = get(currentId); if (!it) return;
    it.downloaded = !it.downloaded; save(); render();
    toast(it.downloaded ? 'It will show under Ready offline.' : 'Taken off Ready offline.');
  });
  $('#pRemove').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.armed) { const id = currentId; resetRemoveBtn(); removeItem(id); return; }
    btn.dataset.armed = '1';
    btn.replaceChildren(icon('trash'), 'Tap again to remove');
    removeTimer = setTimeout(resetRemoveBtn, 3000);
  });

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-play]');
    if (t) openPlayer(t.dataset.play);
  });

  /* ---------- search and filters ---------- */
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
    if (c) { setView(creator === c.dataset.creator ? {} : { creator: c.dataset.creator }); return; }
    if (e.target.closest('[data-newlist]')) openListDlg();
  });

  /* ---------- hold and drag a video into a playlist ----------
     Mouse: press and move. Touch: press and hold, then drag (a quick swipe still scrolls). */
  const dock = $('#dock');
  let st = null;
  let swallowClick = false;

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

  function finishDrag(commit) {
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
    const t = commit && s.target;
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

  /* ---------- send list / backup / bookmarklet ---------- */
  const phoneDlg = $('#phoneDlg');
  async function copyText(text, field) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
    try { field.focus(); field.select(); field.setSelectionRange(0, text.length); return document.execCommand('copy'); } catch { return false; }
  }
  $('#phoneBtn').addEventListener('click', () => {
    const base = location.origin + location.pathname;
    const field = $('#linkField');
    field.value = items.length ? `${base}#import=${encodeList()}` : base;
    $('#fileWarn').hidden = location.protocol !== 'file:';
    const bm = $('#bookmarklet');
    if (location.protocol.startsWith('http')) {
      bm.setAttribute('href', `javascript:(function(){window.open(${JSON.stringify(base)}+'?add='+encodeURIComponent(location.href),'_blank')})()`);
      $('#bmSec').hidden = false;
    } else {
      $('#bmSec').hidden = true;
    }
    phoneDlg.showModal();
  });
  $('#phoneClose').addEventListener('click', () => phoneDlg.close());
  phoneDlg.addEventListener('click', (e) => { if (e.target === phoneDlg) phoneDlg.close(); });
  $('#bookmarklet').addEventListener('click', (e) => { e.preventDefault(); toast('Drag this button up to your bookmarks bar.'); });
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
      save(); saveLists(); render(); hydrate();
      phoneDlg.close();
      toast(n || m ? `Restored ${n} ${n === 1 ? 'video' : 'videos'}${m ? ` and ${m} ${m === 1 ? 'playlist' : 'playlists'}` : ''}.` : 'Nothing new in that file.');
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
  window.addEventListener('online', () => { syncOnline(); hydrate(); });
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
  render();
  handleLaunch();
  hydrate();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline shell is a bonus, the app still works */ });
  }

  // Exposed for the parser test only.
  window.__dibs = { idsFromText };
})();
