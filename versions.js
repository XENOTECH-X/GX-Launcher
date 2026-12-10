/* ============================================================
   VERSIONS.JS — home screen + versions screen
   ------------------------------------------------------------
   Home:      bottom shelf (recently played + newest releases,
              max HOME_SHELF_MAX) and the hero panel.
   Versions:  full-height sheet with All / Clients / Custom,
              a search field, your uploaded instances and a
              details pane for the selected instance.

   Artwork convention: resources/version-art/<version id>.jpg
   (see resources/version-art/README.md)
   ============================================================ */

const HOME_ART_DIR      = 'resources/version-art/';
const HOME_ART_FALLBACK = HOME_ART_DIR + '_default.jpg?v=4';
const HOME_RECENTS_KEY  = 'recentVersions';
const HOME_LAST_KEY     = 'lastSelectedVersion';
const HOME_TIMES_KEY    = 'recentPlayedAt';
const HOME_SHELF_MAX    = 4;
const CUSTOM_KEY        = 'customInstances';

const HOME_GROUP_LABEL = { release: 'Release', beta: 'Beta', legacy: 'Legacy' };

/* ============================================================
   CATALOG HELPERS
   ============================================================ */

function customInstances() {
  try {
    const raw = JSON.parse(_lsGet(CUSTOM_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter(x => x && x.id && x.name) : [];
  } catch (e) {
    return [];
  }
}

let CUSTOM_LIST = customInstances();

function catalogById(id) {
  return VERSION_CATALOG.find(v => v.id === id)
      || CLIENT_CATALOG.find(v => v.id === id)
      || CUSTOM_LIST.find(v => v.id === id)
      || null;
}

function itemLabel(item) {
  if (!item) return '';
  if (item.label) return item.label;
  return item.tag ? item.name + ' (' + item.tag + ')' : item.name;
}

function itemMeta(item) {
  if (!item) return '';
  if (item.group === 'custom') {
    var parts = ['Custom build'];
    if (typeof item.size === 'number' && typeof CustomBuilds !== 'undefined') {
      parts.push(CustomBuilds.formatSize(item.size));
    }
    if (item.stored) parts.push('stored in this browser');
    return parts.join(' · ');
  }
  if (item.group === 'clients') return (item.tag ? item.tag + ' · ' : '') + 'Client';
  return (HOME_GROUP_LABEL[item.group] || 'Release') + ' · ' + (item.wasm ? 'WASM' : 'JavaScript');
}

/* ============================================================
   RECENTLY PLAYED
   ============================================================ */

function homeRecents() {
  try {
    const raw = JSON.parse(_lsGet(HOME_RECENTS_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter(x => typeof x === 'string') : [];
  } catch (e) {
    return [];
  }
}

function recentTimes() {
  try {
    const raw = JSON.parse(_lsGet(HOME_TIMES_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch (e) {
    return {};
  }
}

/** Called from playGame() right before a launch. */
function recordRecentVersion(id) {
  if (!id || !catalogById(id)) return;
  const list = homeRecents().filter(x => x !== id);
  list.unshift(id);
  _lsSet(HOME_RECENTS_KEY, JSON.stringify(list.slice(0, 16)));

  const times = recentTimes();
  times[id] = Date.now();
  _lsSet(HOME_TIMES_KEY, JSON.stringify(times));
}

function relativeTime(ts) {
  if (!ts) return 'Never';
  const diff = Date.now() - ts;
  if (diff < 0 || diff < 45000) return 'Just now';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return mins + ' min ago';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + ' hour' + (hours === 1 ? '' : 's') + ' ago';
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return days + ' days ago';
  return new Date(ts).toLocaleDateString();
}

/* ============================================================
   ARTWORK
   ============================================================ */

function homeArtUrl(id) {
  return HOME_ART_DIR + id + '.jpg';
}

function setHomeHeroArt(id) {
  const img = document.getElementById('hero-art');
  if (!img) return;

  img.classList.add('is-loading');
  img.onload = () => img.classList.remove('is-loading');
  img.onerror = () => {
    if (img.dataset.fellBack !== '1') {
      img.dataset.fellBack = '1';
      img.src = HOME_ART_FALLBACK;
      return;
    }
    img.onerror = null;
    img.removeAttribute('src');
    img.classList.remove('is-loading');
  };
  img.dataset.fellBack = '';
  img.src = homeArtUrl(id);
}

function setHomeHeroFallback() {
  const img = document.getElementById('hero-art');
  if (!img) return;
  img.classList.remove('is-loading');
  img.src = HOME_ART_FALLBACK;
}

/* ============================================================
   HERO + DETAILS
   ============================================================ */

function onHomeVersionSelected(id) {
  const v = catalogById(id);
  if (!v) return;

  setHomeHeroArt(v.id);

  const title = document.getElementById('hero-title');
  if (title) title.textContent = v.name;

  const edition = document.getElementById('hero-edition');
  if (edition) {
    edition.textContent = v.group === 'clients' ? 'Client' : (HOME_GROUP_LABEL[v.group] || v.group);
  }

  const chip = document.getElementById('hero-chip');
  if (chip) {
    chip.textContent = v.wasm ? 'WASM' : 'JAVASCRIPT';
    chip.classList.remove('is-hidden');
  }

  document.querySelectorAll('.version-card').forEach(card => {
    card.classList.toggle('selected', card.dataset.id === id);
  });
  document.querySelectorAll('.vcard').forEach(card => {
    card.classList.toggle('is-selected', card.dataset.id === id);
  });

  _lsSet(HOME_LAST_KEY, id);
  updateDetails(v);
}

/** Called when a custom instance is picked (or uploaded). */
function onHomeCustomSelected(name) {
  document.querySelectorAll('.version-card').forEach(card => card.classList.remove('selected'));
  setHomeHeroFallback();

  const title = document.getElementById('hero-title');
  if (title) title.textContent = 'Custom';

  const edition = document.getElementById('hero-edition');
  if (edition) edition.textContent = name || 'uploaded file';

  const chip = document.getElementById('hero-chip');
  if (chip) chip.classList.add('is-hidden');
}

function updateDetails(item) {
  if (!item) return;
  const art = document.getElementById('detail-art');
  if (art) {
    art.onerror = () => { art.onerror = null; art.src = HOME_ART_FALLBACK; };
    art.src = item.banner ? item.banner
      : item.group === 'custom' ? HOME_ART_FALLBACK : homeArtUrl(item.id);
  }

  const name = document.getElementById('detail-name');
  if (name) name.textContent = item.name;

  const meta = document.getElementById('detail-meta');
  if (meta) meta.textContent = itemMeta(item);

  const mc = document.getElementById('detail-mc');
  if (mc) mc.textContent = item.group === 'clients' ? (item.tag || '—') : item.name;

  const loader = document.getElementById('detail-loader');
  if (loader) {
    loader.textContent = item.group === 'custom'
      ? (item.stored ? 'Imported HTML' : 'Uploaded HTML')
      : (item.wasm ? 'WASM' : 'JavaScript');
  }

  const last = document.getElementById('detail-last');
  if (last) last.textContent = relativeTime(recentTimes()[item.id]);

  const desc = document.getElementById('detail-desc');
  if (desc) desc.textContent = describeItem(item);

  document.querySelectorAll('.vcard').forEach(card => {
    card.classList.toggle('is-selected', card.dataset.id === item.id);
  });

  document.querySelectorAll('.version-card').forEach(card => {
    card.classList.toggle('selected', card.dataset.id === item.id);
  });
}

function describeItem(item) {
  const runtime = item.wasm ? 'WASM' : 'JavaScript';
  if (item.group === 'custom') {
    if (item.stored) {
      var size = (typeof CustomBuilds !== 'undefined') ? CustomBuilds.formatSize(item.size) : '';
      return 'A client you imported' + (size ? ' (' + size + ')' : '') +
        '. It is stored in this browser only, served back to the game from its own ' +
        'same-origin URL, and is not part of the catalog.';
    }
    return 'Your own uploaded instance. It lives in this browser only and is not part of the catalog.';
  }
  if (item.group === 'clients') {
    return item.name + ' is a community client' + (item.tag ? ' built on Minecraft ' + item.tag : '') + '.';
  }
  if (item.group === 'release') {
    return 'Release build of Minecraft ' + item.name + ', running on the ' + runtime + ' runtime.';
  }
  return 'Historic build — Minecraft ' + item.name + ', running on the ' + runtime + ' runtime.';
}

/* ============================================================
   SELECTION
   ============================================================ */

function selectHomeVersion(item) {
  if (!item) return;
  if (item.group === 'custom') {
    selectCustomInstance(item);
    return;
  }
  if (typeof selectVersion === 'function') {
    selectVersion(item.id, itemLabel(item), item.wasm);
  } else {
    onHomeVersionSelected(item.id);
  }
}

function selectCustomInstance(inst) {
  window._customActive = true;
  // An imported build is a Blob in IndexedDB, not a string: holding 120 MB of
  // HTML as text costs twice that once decoded, so it is only read when a build
  // is small enough for the old text path.
  if (typeof inst.html === 'string') {
    window._customHtml = inst.html;
    window._customBuildId = null;
  } else {
    window._customHtml = null;
    window._customBuildId = inst.stored ? inst.id : null;
  }
  window._customName = inst.name;

  const btn = document.getElementById('play-btn');
  if (btn) btn.disabled = false;

  const lbl = document.getElementById('version-label');
  if (lbl) lbl.textContent = 'Custom: ' + inst.name;

  document.querySelectorAll('.version-card').forEach(c => c.classList.remove('selected'));
  document.querySelectorAll('.vcard').forEach(c => c.classList.toggle('is-selected', c.dataset.id === inst.id));

  const safe = String(inst.name).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  setStatus('CUSTOM GAME: <span class="hl">' + safe + '</span>');
  onHomeCustomSelected(inst.name);
  updateDetails(inst);
}

/* ============================================================
   CUSTOM INSTANCES (uploads)
   ============================================================ */

function persistCustomInstances() {
  // The list itself always fits; one oversized html value used to throw and take
  // every other instance with it, so only metadata is written.
  const slim = CUSTOM_LIST.map(function (i) {
    return (typeof CustomBuilds !== 'undefined') ? CustomBuilds.metadata(i) : {
      id: i.id, name: i.name, group: 'custom', addedAt: i.addedAt, size: i.size, stored: i.stored
    };
  });
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(slim));
    return true;
  } catch (e) {
    try {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(slim.map(function (i) {
        return { id: i.id, name: i.name, group: 'custom', addedAt: i.addedAt, stored: i.stored };
      })));
      return false;
    } catch (e2) {
      return false;
    }
  }
}

/** Hook used by onCustomHtml() in script.js. */
function addCustomInstance(name, html) {
  const inst = {
    id: 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    name: String(name || 'instance').replace(/\.html?$/i, ''),
    html: html,
    group: 'custom',
    addedAt: Date.now()
  };
  CUSTOM_LIST.unshift(inst);
  const saved = persistCustomInstances();

  if (!saved) {
    showToast('Instance added, but it is too large to keep after a reload.', true, 6000);
  } else {
    showToast('Instance added: ' + inst.name);
  }

  selectCustomInstance(inst);
  renderVersions();
  closeVersions();
  return inst;
}

/**
 * Import a build from the client builder: the file is stored as a Blob in
 * IndexedDB, never as text, so a 120 MB client does not turn into 240 MB of
 * string first. Returns the instance that was added.
 */
function describeStoreError(e) {
  const text = String((e && (e.name || '')) + ' ' + (e && e.message ? e.message : e));
  if (/quota|storage|space/i.test(text)) {
    return 'The browser refused to store the build: it is out of space. Delete a build from Custom builds and try again.';
  }
  return 'Could not store the build: ' + (e && e.message ? e.message : e);
}

async function addCustomBuild(file, name) {
  if (typeof CustomBuilds === 'undefined' || !CustomBuilds.supported()) {
    // No IndexedDB: keep it for this session only, and say so rather than
    // pretending it was saved.
    const text = await file.text();
    const inst = addCustomInstance(name || file.name, text);
    showToast('No IndexedDB here — the build is gone after a reload.', true, 7000);
    return inst;
  }

  // A build is ~115 MB, and browsers give an origin a quota, not a promise.
  // Ask before writing, so the failure is a sentence instead of a silent no.
  if (typeof CustomBuilds.estimate === 'function') {
    const room = await CustomBuilds.estimate().catch(() => null);
    if (room && room.quota && file.size > room.free * 0.95) {
      showToast('Not enough browser storage: this build needs ' + CustomBuilds.formatSize(file.size)
        + ' and only ' + CustomBuilds.formatSize(room.free) + ' is free. Delete a build you no longer use, then try again.',
        true, 12000);
      return null;
    }
  }

  let record;
  try {
    record = await CustomBuilds.save(name || file.name, file);
  } catch (e) {
    showToast(describeStoreError(e), true, 12000);
    return null;
  }

  const meta = window._pendingBuildMeta || {};
  const inst = {
    id: record.id,
    name: record.name,
    size: record.size,
    stored: true,
    group: 'custom',
    addedAt: record.addedAt
  };
  if (meta.banner) inst.banner = meta.banner;
  CUSTOM_LIST.unshift(inst);
  persistCustomInstances();
  selectCustomInstance(inst);
  renderVersions();
  closeVersions();
  const room = (typeof CustomBuilds.estimate === 'function')
    ? await CustomBuilds.estimate().catch(() => null)
    : null;
  showToast('Custom build imported: ' + inst.name + ' (' + CustomBuilds.formatSize(inst.size) + ')'
    + (room && room.quota ? ' — ' + CustomBuilds.formatSize(room.free) + ' of storage left' : ''));
  return inst;
}

/** Merge builds that are in IndexedDB but missing from the saved list. */
async function refreshCustomBuilds() {
  if (typeof CustomBuilds === 'undefined' || !CustomBuilds.supported()) return;
  let records;
  try {
    records = await CustomBuilds.all();
  } catch (e) {
    return;
  }
  if (!records.length) return;

  const known = new Set(CUSTOM_LIST.map(i => i.id));
  let added = 0;
  records.forEach(rec => {
    if (known.has(rec.id)) return;
    CUSTOM_LIST.push({
      id: rec.id, name: rec.name, size: rec.size,
      stored: true, group: 'custom', addedAt: rec.addedAt || Date.now()
    });
    added++;
  });

  // Drop entries whose file is gone: a build listed but unplayable is a liar.
  const stored = new Set(records.map(r => r.id));
  const before = CUSTOM_LIST.length;
  CUSTOM_LIST = CUSTOM_LIST.filter(i => !i.stored || stored.has(i.id));
  const removed = before - CUSTOM_LIST.length + added;

  if (removed) {
    persistCustomInstances();
    renderVersions();
    renderHomeShelf();
  }
}

function removeCustomInstance(id, ev) {
  if (ev) { ev.stopPropagation(); ev.preventDefault(); }
  const gone = CUSTOM_LIST.find(i => i.id === id);
  CUSTOM_LIST = CUSTOM_LIST.filter(i => i.id !== id);
  if (gone && gone.stored && typeof CustomBuilds !== 'undefined') {
    // Free the ~120 MB, not just the row in the list.
    CustomBuilds.remove(id).catch(() => {});
  }
  persistCustomInstances();
  renderVersions();
  showToast('Instance removed.');
}

/* ============================================================
   HOME SHELF
   ============================================================ */

function homeVersionById(id) {
  return catalogById(id);
}

function homeShelfIds() {
  const ids = [];
  homeRecents().forEach(id => {
    if (ids.length < HOME_SHELF_MAX && catalogById(id) && !ids.includes(id)) ids.push(id);
  });
  VERSION_CATALOG.forEach(v => {
    if (ids.length < HOME_SHELF_MAX && v.group === 'release' && !ids.includes(v.id)) ids.push(v.id);
  });
  return ids;
}

function buildHomeCard(v, isRecent) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'version-card no-art';
  card.dataset.id = v.id;
  card.title = v.label || v.name;
  card.setAttribute('aria-label', 'Select ' + (v.label || v.name));

  const art = document.createElement('img');
  art.className = 'card-art';
  art.alt = '';
  art.loading = 'lazy';
  art.addEventListener('load', () => card.classList.remove('no-art'));
  art.addEventListener('error', () => {
    art.remove();
    card.classList.add('no-art');
  });
  art.src = homeArtUrl(v.id);

  const shade = document.createElement('span');
  shade.className = 'card-shade';

  const tag = document.createElement('span');
  tag.className = 'card-tag';
  tag.textContent = v.wasm ? 'WASM' : 'JS';

  const name = document.createElement('span');
  name.className = 'card-name';
  name.textContent = v.name;

  card.append(art, shade, tag);
  if (isRecent) {
    const recent = document.createElement('span');
    recent.className = 'card-recent';
    recent.textContent = 'Recent';
    card.appendChild(recent);
  }
  card.appendChild(name);

  card.addEventListener('click', () => selectHomeVersion(v));
  return card;
}

function buildHomeMoreTile() {
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'shelf-more';
  tile.title = 'All versions';
  tile.setAttribute('aria-label', 'Open versions');

  const dots = document.createElement('span');
  dots.className = 'shelf-dots';
  for (let i = 0; i < 9; i++) dots.appendChild(document.createElement('i'));

  tile.appendChild(dots);
  tile.addEventListener('click', openVersions);
  return tile;
}

function renderHomeShelf() {
  const row = document.getElementById('version-shelf');
  if (!row) return;

  const ids = homeShelfIds();
  const recents = homeRecents();
  row.innerHTML = '';

  ids.forEach(id => {
    const v = catalogById(id);
    if (v) row.appendChild(buildHomeCard(v, recents.includes(id)));
  });
  row.appendChild(buildHomeMoreTile());

  const last = _lsGet(HOME_LAST_KEY);
  const initial = (last && ids.includes(last)) ? last : ids[0];
  selectHomeVersion(catalogById(initial));
}

/* ============================================================
   VERSIONS SCREEN — rendering
   ============================================================ */

const VSTATE = { filter: 'all', query: '' };

function itemMatches(item, q) {
  if (!q) return true;
  return ((item.name || '') + ' ' + (item.tag || '') + ' ' + (item.label || '')).toLowerCase().includes(q);
}

function buildVersionCard(item) {
  const wrap = document.createElement('div');
  wrap.className = 'vcard-wrap';

  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'vcard';
  card.dataset.id = item.id;
  card.setAttribute('aria-label', 'Select ' + item.name);

  const art = document.createElement('img');
  art.className = 'vcard-art';
  art.alt = '';
  art.loading = 'lazy';
  art.addEventListener('error', () => art.remove());
  art.src = item.banner ? item.banner
    : item.group === 'custom' ? HOME_ART_FALLBACK : homeArtUrl(item.id);

  const shade = document.createElement('span');
  shade.className = 'vcard-shade';

  const name = document.createElement('span');
  name.className = 'vcard-name';
  name.textContent = item.name;

  const meta = document.createElement('span');
  meta.className = 'vcard-meta';
  meta.textContent = itemMeta(item);

  card.append(art, shade, name, meta);
  card.addEventListener('click', () => selectHomeVersion(item));
  wrap.appendChild(card);

  if (item.group === 'custom') {
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'vcard-remove';
    del.title = 'Remove instance';
    del.setAttribute('aria-label', 'Remove ' + item.name);
    del.textContent = '×';
    del.addEventListener('click', ev => removeCustomInstance(item.id, ev));
    wrap.appendChild(del);
  }

  return wrap;
}

function buildSection(title, subtitle, items, grouped) {
  const section = document.createElement('section');
  section.className = 'vsection';

  const head = document.createElement('div');
  head.className = 'vsection-head';
  const h3 = document.createElement('h3');
  h3.textContent = title;
  const p = document.createElement('p');
  p.textContent = subtitle;
  head.append(h3, p);
  section.appendChild(head);

  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'vempty';
    empty.textContent = 'Nothing here yet';
    section.appendChild(empty);
    return section;
  }

  if (!grouped) {
    const grid = document.createElement('div');
    grid.className = 'vgrid';
    items.forEach(i => grid.appendChild(buildVersionCard(i)));
    section.appendChild(grid);
    return section;
  }

  [['release', 'Release'], ['beta', 'Beta'], ['legacy', 'Alpha · Classic']].forEach(([key, label]) => {
    const list = items.filter(i => i.group === key);
    if (!list.length) return;

    const group = document.createElement('div');
    group.className = 'vgroup';
    const glabel = document.createElement('div');
    glabel.className = 'vgroup-label';
    glabel.textContent = label;

    const grid = document.createElement('div');
    grid.className = 'vgrid';
    list.forEach(i => grid.appendChild(buildVersionCard(i)));

    group.append(glabel, grid);
    section.appendChild(group);
  });

  return section;
}

function renderVersions() {
  const host = document.getElementById('versions-sections');
  if (!host) return;

  const q = VSTATE.query.trim().toLowerCase();
  host.innerHTML = '';

  let sections = 0;
  const wantsOriginal = VSTATE.filter === 'all';
  const wantsClients  = VSTATE.filter === 'all' || VSTATE.filter === 'clients';
  const wantsCustom   = VSTATE.filter === 'all' || VSTATE.filter === 'custom';

  if (wantsOriginal) {
    const items = VERSION_CATALOG.filter(i => itemMatches(i, q));
    if (items.length) {
      host.appendChild(buildSection('Original', 'Grouped by Minecraft version', items, true));
      sections++;
    }
  }

  if (wantsClients) {
    const items = CLIENT_CATALOG.filter(i => itemMatches(i, q));
    if (items.length) {
      host.appendChild(buildSection('Clients', 'Custom clients', items, false));
      sections++;
    }
  }

  if (wantsCustom) {
    const items = CUSTOM_LIST.filter(i => itemMatches(i, q));
    // On "All" the Custom section only appears once you actually have instances.
    if (items.length || VSTATE.filter === 'custom') {
      host.appendChild(buildSection('Custom', 'Your own instances, modded or vanilla', items, false));
      sections++;
    }
  }

  if (!sections) {
    const empty = document.createElement('p');
    empty.className = 'vempty';
    empty.textContent = q ? 'No results for “' + VSTATE.query.trim() + '”' : 'Nothing here yet';
    host.appendChild(empty);
  }

  syncVersionTabs();
  syncSelectedCard();
}

function syncVersionTabs() {
  document.querySelectorAll('.vtab').forEach(tab => {
    const on = tab.dataset.filter === VSTATE.filter;
    tab.classList.toggle('is-active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

function syncSelectedCard() {
  const id = window._customActive ? null : (typeof _selectedVersion === 'string' ? _selectedVersion : null);
  document.querySelectorAll('.vcard').forEach(card => {
    card.classList.toggle('is-selected', !!id && card.dataset.id === id);
  });
}

function setVersionFilter(filter) {
  VSTATE.filter = filter;
  const scroller = document.getElementById('versions-scroll');
  if (scroller) scroller.scrollTop = 0;
  renderVersions();
}

/* ============================================================
   VERSIONS SCREEN — open / close + drag
   ============================================================ */

const VERSIONS_UI = { open: false, dragging: false };

function versionsPanelEl() {
  return document.getElementById('versions-panel');
}

function setVersionsOpen(open) {
  const panel = versionsPanelEl();
  if (!panel) return;

  VERSIONS_UI.open = !!open;
  panel.classList.remove('is-dragging');
  document.body.classList.remove('versions-dragging');

  panel.style.transform = open ? 'translateY(0px)' : 'translateY(-100%)';
  panel.setAttribute('aria-hidden', open ? 'false' : 'true');

  const home = document.getElementById('home');
  if (home) home.classList.toggle('is-versions', !!open);

  const navHome = document.getElementById('nav-home');
  const navVersions = document.getElementById('nav-versions');
  if (navHome) navHome.classList.toggle('is-active', !open);
  if (navVersions) navVersions.classList.toggle('is-active', !!open);
  if (navVersions) navVersions.setAttribute('aria-current', open ? 'page' : 'false');

  // the sheet doubles as the "Versions" tab: keep the address bar honest
  // (shell.js ignores this while it is the one driving the change)
  if (typeof shellSyncRoute === 'function') shellSyncRoute(open ? 'versions' : 'home');

  if (open) renderVersions();
}

function openVersions() {
  setVersionsOpen(true);
}

function closeVersions() {
  setVersionsOpen(false);
}

/* --- drag gesture -------------------------------------------------
   Closed  -> drag DOWN anywhere on home to pull the sheet down.
   Open    -> drag UP (from the header, or with the list at the top)
              to push it back up.
   The sheet snaps fully open or fully closed on release, so you can
   never end up parked between the two screens.
------------------------------------------------------------------ */

function damp(raw, height) {
  if (raw <= 0) return Math.max(-28, raw * 0.2);      // small rubber band
  let v = raw * 0.62;                                  // resistance: < 1:1
  const cap = height * 0.55;
  if (v > cap) v = cap + (v - cap) * 0.28;             // heavier near the end
  return Math.min(v, height);
}

(function initVersionsDrag() {
  const panel = versionsPanelEl();
  if (!panel) return;

  let start = null;
  let last = null;
  let vy = 0;
  let pull = 0;
  let active = false;
  let suppressUntil = 0;

  const scroller = () => document.getElementById('versions-scroll');

  document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!e.isPrimary) return;

    const target = e.target;
    if (target.closest('input, textarea, select, .topbar, .instance-details')) return;

    if (VERSIONS_UI.open) {
      const el = scroller();
      const inList = !!(el && target.closest('.versions-scroll'));
      if (inList && el.scrollTop > 0) return;         // let the list scroll first
    }

    start = { x: e.clientX, y: e.clientY };
    last = { y: e.clientY, t: performance.now() };
    vy = 0;
    pull = 0;
    active = false;
  }, { passive: true });

  document.addEventListener('pointermove', e => {
    if (!start) return;

    const dy = e.clientY - start.y;
    const dx = e.clientX - start.x;

    if (!active) {
      if (Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy)) { start = null; return; }   // horizontal swipe, ignore
      if (!VERSIONS_UI.open && dy < 0) { start = null; return; }   // closed: only pull down
      if (VERSIONS_UI.open && dy > 0) { start = null; return; }    // open: only push up
      active = true;
      VERSIONS_UI.dragging = true;
      panel.classList.add('is-dragging');
      document.body.classList.add('versions-dragging');
    }

    const height = panel.getBoundingClientRect().height || window.innerHeight;
    const raw = VERSIONS_UI.open ? -dy : dy;
    pull = damp(raw, height);

    panel.style.transform = VERSIONS_UI.open
      ? 'translateY(' + (-pull) + 'px)'
      : 'translateY(' + (-height + pull) + 'px)';

    const now = performance.now();
    const dt = Math.max(1, now - last.t);
    const instant = (e.clientY - last.y) / dt;
    vy = vy * 0.7 + instant * 0.3;
    last = { y: e.clientY, t: now };
    suppressUntil = now + 250;
  }, { passive: true });

  function endDrag() {
    if (!start) return;
    if (!active) { start = null; return; }

    const height = panel.getBoundingClientRect().height || window.innerHeight;
    const ratio = Math.max(0, Math.min(1, pull / height));
    const toward = VERSIONS_UI.open ? -vy : vy;         // speed in the "commit" direction

    const commit = ratio > 0.25 || (toward > 0.55 && ratio > 0.08);
    const nextOpen = VERSIONS_UI.open ? !commit : commit;

    active = false;
    start = null;
    VERSIONS_UI.dragging = false;
    suppressUntil = performance.now() + 250;
    setVersionsOpen(nextOpen);
  }

  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', () => {
    start = null;
    active = false;
    if (VERSIONS_UI.dragging) setVersionsOpen(VERSIONS_UI.open);
  });

  // swallow the click that would otherwise land on whatever we dragged over
  document.addEventListener('click', e => {
    if (performance.now() < suppressUntil) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
})();

/* ============================================================
   WIRING
   ============================================================ */


document.addEventListener('click', e => {
});

document.addEventListener('click', e => {
  const tab = e.target.closest('.vtab');
  if (tab) setVersionFilter(tab.dataset.filter);
});

document.addEventListener('input', e => {
  if (e.target && e.target.id === 'versions-search') {
    VSTATE.query = e.target.value || '';
    renderVersions();
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (VERSIONS_UI.open) { closeVersions(); return; }
    return;
  }

  // left / right arrows walk the home shelf
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (/^(input|textarea|select)$/i.test(e.target.tagName)) return;
  if (VERSIONS_UI.open) return;

  const cards = Array.from(document.querySelectorAll('.version-card'));
  if (!cards.length) return;
  const current = cards.findIndex(c => c.classList.contains('selected'));
  const step = e.key === 'ArrowRight' ? 1 : -1;
  const next = cards[(current + step + cards.length) % cards.length];
  if (next) {
    const v = catalogById(next.dataset.id);
    selectHomeVersion(v);
    next.focus();
  }
});

document.addEventListener('DOMContentLoaded', () => {
  renderHomeShelf();
  renderVersions();
  // Builds are Blobs in IndexedDB; the list is metadata in localStorage. If they
  // ever disagree, the stored files win.
  refreshCustomBuilds();
});

// Coming back from a launch via the back button restores the page from the
// bfcache — rebuild the shelf so freshly played versions move to the front.
window.addEventListener('pageshow', e => {
  if (e.persisted) {
    renderHomeShelf();
    if (VERSIONS_UI.open) renderVersions();
  }
});
