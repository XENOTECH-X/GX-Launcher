/* ============================================================
   POTATO-LAUNCHER 2.5 SCRIPT
   ============================================================ */

// ===== STORAGE HELPERS =====
const _memStore = {};
function _lsGet(name) {
    try { return localStorage.getItem(name); } catch(e) { return _memStore[name] ?? null; }
}
function _lsSet(name, value) {
    try { localStorage.setItem(name, value); } catch(e) { _memStore[name] = value; }
}
function getCookie(name)            { return _lsGet(name); }
function setCookie(name, value, _d) { _lsSet(name, String(value)); }

// ===== TOAST =====
let _toastTimer;
function showToast(msg, isError, ms) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '') + ' show';
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => t.classList.remove('show'), ms || 3000);
}

// ===== STATUS LINE =====
function setStatus(html) {
    const el = document.getElementById('status-line');
    if (el) el.innerHTML = html;
}

// ===== LOADING OVERLAY =====
function showLoading(msg) {
    const ov = document.getElementById('loading-overlay');
    const tx = document.getElementById('loading-text');
    if (ov) ov.classList.add('active');
    if (tx) tx.textContent = msg || 'LOADING...';
    setLoadingBar(0);
}
function hideLoading() {
    const ov = document.getElementById('loading-overlay');
    if (ov) ov.classList.remove('active');
}
function setLoadingBar(pct) {
    const bar = document.getElementById('loading-bar');
    if (bar) bar.style.width = pct + '%';
}

// ===== THEME SYSTEM =====
const GX_THEMES = {
    'default':  { '--accent':'#cc0000','--accent-hi':'#ff2222','--accent-dim':'#7a0000','--accent-glow':'rgba(200,0,0,0.22)','--border':'#2a2a2a','--border2':'#8a0000','--bg':'#070707','--bg2':'#0b0b0b','--bg3':'#101010','--panel':'#0d0d0d' },
    'green':    { '--accent':'#00cc44','--accent-hi':'#00ff55','--accent-dim':'#006622','--accent-glow':'rgba(0,180,60,0.18)','--border':'#2a2a2a','--border2':'#00802b','--bg':'#070707','--bg2':'#0b0b0b','--bg3':'#101010','--panel':'#0d0d0d' },
    'blood':    { '--accent':'#cc0000','--accent-hi':'#ff4444','--accent-dim':'#800000','--accent-glow':'rgba(200,0,0,0.22)','--border2':'#4a0000','--bg':'#080000','--bg2':'#0d0000','--bg3':'#120000','--panel':'#0f0000' },
    'midnight': { '--accent':'#5566ff','--accent-hi':'#7788ff','--accent-dim':'#2233bb','--accent-glow':'rgba(80,100,255,0.18)','--border2':'#1a2050','--bg':'#070710','--bg2':'#0c0c1a','--bg3':'#111125','--panel':'#0e0e1e' },
    'ash':      { '--accent':'#999999','--accent-hi':'#cccccc','--accent-dim':'#555555','--accent-glow':'rgba(150,150,150,0.15)','--border2':'#404040' },
    'amber':    { '--accent':'#cc7700','--accent-hi':'#ffaa00','--accent-dim':'#7a4400','--accent-glow':'rgba(200,120,0,0.18)','--border2':'#3a2200','--bg':'#090600','--bg2':'#100d00','--bg3':'#181200','--panel':'#130f00' },
    'blue':       { '--accent':'#3d8bff','--accent-hi':'#6aa8ff','--accent-dim':'#1c4a99','--accent-glow':'rgba(60,130,255,0.18)','--border':'#2a2a2a','--border2':'#2563c4','--bg':'#070707','--bg2':'#0b0b0b','--bg3':'#101010','--panel':'#0d0d0d' },
    'amber-grey': { '--accent':'#e07b00','--accent-hi':'#ffa326','--accent-dim':'#8a4a00','--accent-glow':'rgba(224,123,0,0.18)','--border':'#2a2a2a','--border2':'#a85a00','--bg':'#070707','--bg2':'#0b0b0b','--bg3':'#101010','--panel':'#0d0d0d' },
    'matrix':     { '--accent':'#00cc44','--accent-hi':'#00ff55','--accent-dim':'#006622','--accent-glow':'rgba(0,180,60,0.15)','--bg':'#010a04','--bg2':'#04110a','--bg3':'#07180e','--panel':'#05130a','--border':'#12331f','--border2':'#003318','--text':'#9fd9b0','--text-dim':'#2f6b44','--text-bright':'#d6ffe3' },
    'light':      { '--accent':'#cc0000','--accent-hi':'#e01010','--accent-dim':'#e8a0a0','--accent-glow':'rgba(200,0,0,0.12)','--bg':'#f1f1f1','--bg2':'#e7e7e7','--bg3':'#dddddd','--panel':'#fafafa','--border':'#cfcfcf','--border2':'#b5b5b5','--scroll':'#b5b5b5','--line2':'#b5b5b5','--text':'#333333','--text-dim':'#7a7a7a','--text-bright':'#111111','--hover':'rgba(0,0,0,0.05)' },
};
const GX_DEFAULTS = {
    '--accent':'#cc0000','--accent-hi':'#ff2222','--accent-dim':'#7a0000',
    '--accent-glow':'rgba(180,0,0,0.18)','--bg':'#0a0a0a','--bg2':'#111111',
    '--bg3':'#181818','--panel':'#141414','--border2':'#404040',
    '--border':'#2a2a2a','--scroll':'#404040','--line2':'#404040','--text':'#cccccc','--text-dim':'#555555','--text-bright':'#eeeeee','--hover':'rgba(255,255,255,0.035)'
};

function applyTheme(name) {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(GX_DEFAULTS)) root.style.setProperty(k, v);
    const t = GX_THEMES[name] || {};
    for (const [k, v] of Object.entries(t)) root.style.setProperty(k, v);
    setCookie('launcherTheme', name, 365);
    document.querySelectorAll('.theme-swatch').forEach(s => {
        s.classList.toggle('selected', s.dataset.themeName === name);
    });
}

function updateNavVisibility() {}
function toggleModMaker() {}

// ===== VERSION SELECTOR =====
let _selectedVersion = '';

function toggleVersionDropdown() {
    const dd  = document.getElementById('version-dropdown');
    const sel = document.getElementById('version-select');
    if (!dd) return;
    const isOpen = dd.classList.toggle('open');
    sel.classList.toggle('open', isOpen);
    const search = document.getElementById('version-search');
    if (search) {
        if (isOpen) {
            search.value = '';
            filterVersionDropdown(search);
            setTimeout(() => search.focus(), 0);
        }
    }
}

function filterVersionDropdown(input) {
    const dd = document.getElementById('version-dropdown');
    if (!dd) return;
    const query = input.value.trim().toLowerCase();
    let currentGroup = null;
    let groupHasMatch = false;
    const groups = [];
    dd.querySelectorAll('.version-group-label, .version-option').forEach(el => {
        if (el.classList.contains('version-group-label')) {
            if (currentGroup) groups.push([currentGroup, groupHasMatch]);
            currentGroup = el;
            groupHasMatch = false;
        } else {
            const text = el.textContent.toLowerCase();
            const match = !query || text.includes(query);
            el.style.display = match ? '' : 'none';
            if (match) groupHasMatch = true;
        }
    });
    if (currentGroup) groups.push([currentGroup, groupHasMatch]);
    groups.forEach(([label, hasMatch]) => { label.style.display = hasMatch ? '' : 'none'; });
}

document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        const dd = document.getElementById('version-dropdown');
        const sel = document.getElementById('version-select');
        if (dd && dd.classList.contains('open')) {
            dd.classList.remove('open');
            sel.classList.remove('open');
        }
    }
});

// ===== ENVIRONMENT DETECTION =====
// Cloudflare Workers deployments are served from *.workers.dev. On Cloudflare,
// 'regular' and 'popup' launch modes don't work reliably, so the badge and the
// actual launch logic both force 'blob' there. Everything else (GitHub Pages,
// custom domains, local file) behaves normally using the saved setting.
function isRunningOnCloudflare() {
    return location.hostname.endsWith('.workers.dev')
        || location.hostname.endsWith('.bitbucket.io');
}

function getEffectiveLaunchMethod() {
    if (isRunningOnCloudflare()) return 'blob';
    return getCookie('launchMethod') || 'regular';
}

function selectVersion(path, label, isWasm, sourceEl) {
    window._customActive = false;
    // Picking a catalog version must not leave an imported build staged behind it.
    window._customBuildId = null;
    window._customHtml = null;
    _selectedVersion = path;
    const lbl = document.getElementById('version-label');
    if (lbl) lbl.textContent = label;
    document.getElementById('version-dropdown')?.classList.remove('open');
    document.getElementById('version-select')?.classList.remove('open');
    const btn = document.getElementById('play-btn');
    if (btn) btn.disabled = false;
    document.querySelectorAll('.version-option').forEach(o => o.classList.remove('active-ver'));
    // Inline onclick handlers can rely on window.event; programmatic calls pass sourceEl.
    const originEl = sourceEl || (window.event && window.event.currentTarget) || null;
    if (originEl && originEl.classList) originEl.classList.add('active-ver');
    const method = getEffectiveLaunchMethod();
    const modeLabels = { regular:'REGULAR', 'about-blank':'ABOUT:BLANK', 'data-uri':'DATA URI', blob:'BLOB URL', popup:'POPUP' };
    const badge = document.getElementById('mode-badge-text');
    if (badge) badge.textContent = modeLabels[method] || method.toUpperCase();
    setStatus('VERSION: <span class="hl">' + label + '</span>');
    // Home screen hook (hero panel + shelf highlight)
    if (typeof onHomeVersionSelected === 'function') onHomeVersionSelected(path);
}

document.addEventListener('click', e => {
    if (!e.target.closest('.version-wrapper')) {
        document.getElementById('version-dropdown')?.classList.remove('open');
        document.getElementById('version-select')?.classList.remove('open');
    }
});

// ===== WISP INJECTION =====

// Checks if WISP injection is enabled in settings
function isWispEnabled() {
    return getCookie('wispEnabled') === 'true';
}

// Returns the configured WISP URL, or the default
function getWispUrl() {
    return getCookie('wispUrl') || 'wss://anura.pro/';
}

// Injects the wispcraft bundle script into a raw HTML string
// Returns the modified HTML string
async function injectWispIntoHtml(html) {
    // Lazy-load the bundle from wisp-bundle.js if not already loaded
    if (typeof getWispBundle !== 'function') {
        await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'wisp-bundle.js';
            s.onload = resolve;
            s.onerror = () => reject(new Error('Failed to load wisp-bundle.js'));
            document.head.appendChild(s);
        });
    }

    const b64 = getWispBundle();
    const wispUrl = getWispUrl();

    // Build the injected script:
    // 1. Sets wispcraft_wispurl in localStorage so wispcraft uses our configured server
    // 2. Decodes and executes the wispcraft bundle
    const injectedScript = `<script>
(function(){
  try { localStorage.setItem('wispcraft_wispurl', ${JSON.stringify(wispUrl)}); } catch(e){}
  var s=document.createElement('script');
  s.textContent=atob(${JSON.stringify(b64)});
  document.currentScript.parentNode.insertBefore(s,document.currentScript);
})();
<\/script>`;

    // Prepend into <head> if present, else prepend to <html>, else prepend to document
    if (/<head[\s>]/i.test(html)) {
        return html.replace(/(<head[^>]*>)/i, '$1\n' + injectedScript);
    } else if (/<html[\s>]/i.test(html)) {
        return html.replace(/(<html[^>]*>)/i, '$1\n<head>' + injectedScript + '</head>');
    } else {
        return injectedScript + html;
    }
}

// ===== SERVER INJECTION =====
const GX_SERVERS = [
    { name: "mc.arch.lol",                    addr: "mc.arch.lol" },
    { name: "Zentic",                          addr: "wss://zentic.cc" },
    { name: "Zyth",                            addr: "wss://mc.zyth.me" },
    { name: "AsianF4rmer",                     addr: "wss://asianf4rmer.minecraft.pe" },
    { name: "shhnowisnottheti.me",             addr: "wss://sus.shhnowisnottheti.me" },
    { name: "Aeon Network",                    addr: "wss://aeon-network.net/1.8" },
    { name: "Adderall",                        addr: "wss://adderall.ir" },
    { name: "Lamp Lifesteal",                  addr: "wss://mc.lamplifesteal.xyz" },
    { name: "VanillaMC",                       addr: "wss://vanillamc.org" },
    { name: "Voidsent",                        addr: "wss://mc.voidsent.net" },
    { name: "Dumbshit Survival X",             addr: "wss://mc.dssx.uk" },
    { name: "Mytheria MC",                     addr: "wss://play.mytheriamc.net" },
    { name: "CMC",                             addr: "wss://cmc.tf" },
];

function injectServersIntoHtml(html) {
    const injection = `<script>
(function(){
  var toAdd = ${JSON.stringify(GX_SERVERS)};
  function doInject() {
    var existing = (window.eaglercraftXOpts && window.eaglercraftXOpts.servers) || [];
    var existingAddrs = existing.map(function(s){ return s.addr; });
    toAdd.forEach(function(s){
      if (existingAddrs.indexOf(s.addr) === -1) existing.push(s);
    });
    if (window.eaglercraftXOpts) window.eaglercraftXOpts.servers = existing;
  }
  if (window.eaglercraftXOpts) {
    doInject();
  } else {
    var poll = setInterval(function(){
      if (window.eaglercraftXOpts) { clearInterval(poll); doInject(); }
    }, 50);
  }
})();
<\/script>`;

    if (/<head[\s>]/i.test(html)) {
        return html.replace(/(<head[^>]*>)/i, '$1\n' + injection);
    } else if (/<html[\s>]/i.test(html)) {
        return html.replace(/(<html[^>]*>)/i, '$1\n<head>' + injection + '</head>');
    } else {
        return injection + html;
    }
}

// Writes the launcher profile into the game document itself, before the
// client boots. Same-origin launches already see the keys directly, but this
// keeps the hand-off working when a build is loaded from a mirror.
function injectProfileIntoHtml(html, versionId) {
    if (typeof EaglerProfileBridge === 'undefined') return html;
    const b64 = EaglerProfileBridge.preparedProfile ? EaglerProfileBridge.preparedProfile() : null;
    if (!b64) return html;
    const keys = EaglerProfileBridge.profileKeys ? EaglerProfileBridge.profileKeys(versionId) : [];
    if (!keys.length) return html;
    const injection = `<script>
(function(){
  try {
    var v = ${JSON.stringify(b64)}, s = window.localStorage;
    ${JSON.stringify(keys)}.forEach(function (k) {
      if (s && s.getItem(k) !== v) s.setItem(k, v);
    });
  } catch (e) {}
})();
<\/script>`;

    if (/<head[\s>]/i.test(html)) {
        return html.replace(/(<head[^>]*>)/i, '$1\n' + injection);
    } else if (/<html[\s>]/i.test(html)) {
        return html.replace(/(<html[^>]*>)/i, '$1\n<head>' + injection + '</head>');
    } else {
        return injection + html;
    }
}

// ===== ASSET SOURCE (round-robin across GitHub mirrors) =====
// Each entry is a raw.githack base for a repo/fork hosting an identical copy of game/.
// Tried in order; if one fails (rate limit, down, etc.) the next is used automatically.
const GX_SOURCES = [
    'https://raw.githack.com/XENOTECH-X/GX-Launcher/main',
    'https://raw.githack.com/GX-Launcher/GX-Launcher.github.io/main'
    // add more fork URLs here as you create them, e.g.:
    // 'https://raw.githack.com/SOME-OTHER-ACCOUNT/GX-Launcher/main',
];

function gxBuildUrl(base, folder) {
    return base + '/game/' + folder.split('/').map(encodeURIComponent).join('/') + '/index.html';
}

// Tries the local same-origin path first (works when game/ actually exists
// alongside this page, e.g. on GitHub Pages). Falls back to GX_SOURCES
// mirrors only if that fails (e.g. on Cloudflare/Bitbucket where the big
// game files were intentionally excluded from the deploy).
async function resolveGameUrl(folder) {
    const localUrl = new URL('game/' + folder.split('/').map(encodeURIComponent).join('/') + '/index.html', location.href).href;
    try {
        const res = await fetch(localUrl, { method: 'HEAD' });
        if (res.ok) return localUrl;
    } catch (e) { /* fall through to mirrors */ }

    for (const base of GX_SOURCES) {
        const url = gxBuildUrl(base, folder);
        try {
            const res = await fetch(url, { method: 'HEAD' });
            if (res.ok) return url;
        } catch (e) { /* try next source */ }
    }
    // Nothing answered. Null, not a hopeful URL: opening a mirror that 404s
    // hands the user a browser error page and no idea what went wrong.
    return null;
}

// ===== MOD COMPATIBILITY WARNING =====
// Mods (EF_MODS, installed from mods.html) only load in these two builds.
const MOD_COMPATIBLE_VERSIONS = ['efi-1.12.2', 'efi-1.8.8'];

// Number of currently enabled mods in the EF_MODS store. 0 on any failure.
async function countEnabledMods() {
    try {
        const db = await new Promise((res, rej) => {
            const r = indexedDB.open('EF_MODS');
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
        });
        try {
            if (!db.objectStoreNames.contains('filesystem')) return 0;
            const blob = await new Promise((res, rej) => {
                const r = db.transaction(['filesystem'], 'readonly').objectStore('filesystem').get('mods.txt');
                r.onsuccess = () => res(r.result);
                r.onerror = () => rej(r.error);
            });
            if (!blob) return 0;
            return (await blob.text()).split('|').filter(Boolean).length;
        } finally { db.close(); }
    } catch (e) { return 0; }
}

async function warnIfModsWontWork() {
    if (MOD_COMPATIBLE_VERSIONS.includes(String(_selectedVersion).toLowerCase())) return;
    const n = await countEnabledMods();
    if (!n) return;
    const lbl = document.getElementById('version-label');
    const name = (lbl && lbl.textContent.trim()) || _selectedVersion;
    showToast('Warning: your ' + n + ' installed mod' + (n === 1 ? '' : 's') + " won't work on " + name + '. Mods only work on EFI 1.12.2 and EFI 1.8.8.', true, 8000);
}

// ===== LAUNCH LOGIC =====
async function playGame() {
    if (window._customActive && (window._customHtml || window._customBuildId)) { return playCustom(); }
    if (!_selectedVersion) { showToast('Select a version first.', true); return; }
    if (typeof recordRecentVersion === 'function') recordRecentVersion(_selectedVersion);
    await warnIfModsWontWork();

    // HARD OVERRIDE: on Cloudflare Workers (*.workers.dev), always use blob.
    // No cookie, no settings page involvement — this check happens first,
    // every time, regardless of anything else.
    const method = getEffectiveLaunchMethod();

    setStatus('CHECKING SOURCE...');
    const launchVersion = _selectedVersion;
    const absUrl = await resolveGameUrl(launchVersion);
    if (!absUrl) {
        const item = (typeof catalogById === 'function') ? catalogById(launchVersion) : null;
        const name = (item && (item.name || item.label)) || launchVersion;
        setStatus('VERSION UNAVAILABLE');
        showToast(name + ' is not available right now — its files are missing from this build of the launcher. '
            + 'Pick another version, or re-import the client.', true, 9000);
        return;
    }

    // A build served from a mirror is a different origin, and different origins
    // do not share packs, skins or settings with this page. Say so instead of
    // letting an install look broken.
    try {
        const target = new URL(absUrl, location.href);
        if (target.origin !== location.origin) {
            showToast('This build is loaded from ' + target.host + ', which cannot see your resource packs — '
                + 'use a build that ships with the launcher.', true, 9000);
        }
    } catch (e) { /* ignore */ }
    const popupFeatures = 'width=1280,height=720,toolbar=0,menubar=0,location=0,status=0';
    const wispOn = isWispEnabled();

    // Hand the launcher's username + skin to the client before it boots.
    // Every build has its own localStorage namespace for the profile, so the
    // bridge is told which build is about to open. Never let this block or
    // fail a launch.
    if (typeof EaglerProfileBridge !== 'undefined') {
        try {
            const res = await Promise.race([
                EaglerProfileBridge.syncForLaunch(launchVersion),
                new Promise(r => setTimeout(() => r('timeout'), 1500))
            ]);
            if (res === 'written') setStatus('PROFILE SENT');
        } catch (e) { /* ignore */ }
    }

    // Put every pack this build should start with back into its options blob.
    // The client trims that list whenever a pack fails to load and saves the
    // trimmed version, so re-applying it here is what makes a pack "stay on".
    if (typeof EaglerPacks !== 'undefined' && EaglerPacks.ensureForLaunch) {
        try {
            const res = await Promise.race([
                EaglerPacks.ensureForLaunch(launchVersion),
                new Promise(r => setTimeout(() => r(null), 1200))
            ]);
            if (res && res.applied && res.applied.length) setStatus('PACKS RE-APPLIED');
        } catch (e) { /* never block a launch over this */ }
    }

    // Regular mode: always open the real URL directly.
    // WISP injection requires fetching/rewriting HTML and is not compatible with regular mode.
    if (method === 'regular') {
        if (wispOn) {
            showToast('WISP injection is not supported in Regular mode — use Blob or About:Blank instead.', true);
        }
        window.open(absUrl, '_blank');
        setStatus('LAUNCHED');
        return;
    }


    if (wispOn && method === 'popup') {
        setStatus('WISP: INJECTING...');
        _fetchWithProgress(absUrl).then(html => injectWispIntoHtml(html)).then(html => injectServersIntoHtml(html)).then(html => injectProfileIntoHtml(html, launchVersion)).then(html => {
            const blob = new Blob([html], { type: 'text/html' });
            const blobUrl = URL.createObjectURL(blob);
            const w = window.open(blobUrl, '_blank', popupFeatures);
            if (!w) showToast('Popup blocked — allow popups for this site.', true);
            setStatus('LAUNCHED WITH <span class="hl">WISP + POPUP</span>');
        }).catch(err => {
            showToast('WISP failed (' + err.message + ') — launching without WISP.', true);
            setStatus('WISP ERROR — LAUNCHING WITHOUT WISP');
            const w = window.open(absUrl, '_blank', popupFeatures);
            if (!w) showToast('Popup blocked — allow popups for this site.', true);
        });
        return;
    }





    if (method === 'popup') {
        const w = window.open(absUrl, '_blank', popupFeatures);
        if (!w) showToast('Popup blocked — allow popups for this site.', true);

    } else if (method === 'about-blank') {
        _fetchWithProgress(absUrl).then(html => {
            return wispOn ? injectWispIntoHtml(html) : html;
        }).then(html => {
            return injectProfileIntoHtml(injectServersIntoHtml(html), launchVersion);
        }).then(html => {
            const win = window.open('', '_blank');
            if (!win) { showToast('Popup blocked.', true); return; }
            win.document.open();
            win.document.write(html);
            win.document.close();
            setStatus(wispOn
                ? 'LAUNCHED AS <span class="hl">ABOUT:BLANK + WISP</span>'
                : 'LAUNCHED AS <span class="hl">ABOUT:BLANK</span>');
        }).catch(err => {
            if (wispOn) {
                showToast('WISP failed (' + err.message + ') — launching without WISP.', true);
                setStatus('WISP ERROR — LAUNCHING WITHOUT WISP');
                _fetchWithProgress(absUrl).then(html => injectServersIntoHtml(html)).then(html => injectProfileIntoHtml(html, launchVersion)).then(html => {
                    const win = window.open('', '_blank');
                    if (!win) { showToast('Popup blocked.', true); return; }
                    win.document.open();
                    win.document.write(html);
                    win.document.close();
                    setStatus('LAUNCHED AS <span class="hl">ABOUT:BLANK</span>');
                }).catch(err2 => {
                    showToast('Fetch failed: ' + err2.message, true);
                    setStatus('FETCH ERROR');
                });
            } else {
                showToast('Fetch failed: ' + err.message, true);
                setStatus('FETCH ERROR');
            }
        });

    } else if (method === 'blob') {
        _fetchWithProgress(absUrl).then(html => {
            return wispOn ? injectWispIntoHtml(html) : html;
        }).then(html => {
            return injectProfileIntoHtml(injectServersIntoHtml(html), launchVersion);
        }).then(html => {
            const blob    = new Blob([html], { type: 'text/html' });
            const blobUrl = URL.createObjectURL(blob);
            window.open(blobUrl, '_blank');
            setStatus(wispOn
                ? 'LAUNCHED AS <span class="hl">BLOB + WISP</span>'
                : 'LAUNCHED AS <span class="hl">BLOB URL</span>');
        }).catch(err => {
            if (wispOn) {
                showToast('WISP failed (' + err.message + ') — launching without WISP.', true);
                setStatus('WISP ERROR — LAUNCHING WITHOUT WISP');
                _fetchWithProgress(absUrl).then(html => injectServersIntoHtml(html)).then(html => injectProfileIntoHtml(html, launchVersion)).then(html => {
                    const blob = new Blob([html], { type: 'text/html' });
                    const blobUrl = URL.createObjectURL(blob);
                    window.open(blobUrl, '_blank');
                    setStatus('LAUNCHED AS <span class="hl">BLOB URL</span>');
                }).catch(err2 => {
                    showToast('Fetch failed: ' + err2.message, true);
                    setStatus('FETCH ERROR');
                });
            } else {
                showToast('Fetch failed: ' + err.message, true);
                setStatus('FETCH ERROR');
            }
        });

    } else if (method === 'data-uri') {
        try {
            const folder  = _selectedVersion.split('/').map(encodeURIComponent).join('/');
            const cdnBase = 'https://raw.githack.com/XENOTECH-X/GX-Launcher/main/' + folder + '/';
            const gameUrl = cdnBase + 'index.html';

            const loaderHtml = `<!DOCTYPE html>
<html><head>
<meta charset="UTF-8">
<base href="${cdnBase}">
<style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:100%;height:100%;background:#000;overflow:hidden;font-family:monospace;color:#fff}
#s{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:#0a0a0a}
#bar-wrap{width:320px;height:6px;background:#222;border-radius:3px;overflow:hidden}
#bar{height:100%;width:0%;background:#cc0000;border-radius:3px;transition:width 0.1s}
#msg{font-size:13px;color:#aaa;letter-spacing:0.1em}
</style>
</head><body>
<div id="s">
  <div id="msg">FETCHING GAME...</div>
  <div id="bar-wrap"><div id="bar"></div></div>
</div>
<script>
(async()=>{
  const url='${gameUrl}';
  const bar=document.getElementById('bar');
  const msg=document.getElementById('msg');
  try{
    const res=await fetch(url);
    if(!res.ok)throw new Error('HTTP '+res.status);
    const len=+res.headers.get('content-length')||0;
    const reader=res.body.getReader();
    const chunks=[];let got=0;
    while(true){
      const{done,value}=await reader.read();
      if(done)break;
      chunks.push(value);got+=value.length;
      if(len)bar.style.width=(5+Math.round(got/len*90))+'%';
    }
    bar.style.width='100%';
    msg.textContent='LAUNCHING...';
    const merged=new Uint8Array(got);let pos=0;
    for(const c of chunks){merged.set(c,pos);pos+=c.length;}
    const html=new TextDecoder().decode(merged);
    const baseTag='<base href="${cdnBase}">';
    let patched;
    if(/<head[\s>]/i.test(html)){patched=html.replace(/(<head[^>]*>)/i,'$1\n'+baseTag);}
    else if(/<html[\s>]/i.test(html)){patched=html.replace(/(<html[^>]*>)/i,'$1\n<head>'+baseTag+'</head>');}
    else{patched=baseTag+html;}
    document.open();
    document.write(patched);
    document.close();
  }catch(e){
    msg.textContent='ERROR: '+e.message;
    bar.style.background='#aa0000';
  }
})();
</script>
</body></html>`;

            const b64     = btoa(unescape(encodeURIComponent(loaderHtml)));
            const dataUri = 'data:text/html;base64,' + b64;
            navigator.clipboard.writeText(dataUri).then(() => {
                _showDataUriSplash(true);
            }).catch(() => {
                _showDataUriSplash(false);
            });
            setStatus('DATA URI COPIED — PASTE IN ADDRESS BAR');
        } catch (e) {
            showToast('Failed to generate URI: ' + e.message, true);
            setStatus('URI ERROR');
        }
    }
}

function _showDataUriSplash(copied) {
    document.getElementById('_gx_uri_splash')?.remove();
    const overlay = document.createElement('div');
    overlay.id = '_gx_uri_splash';
    overlay.style.cssText = [
        'position:fixed','inset:0','z-index:99999',
        'background:rgba(0,0,0,0.92)',
        'display:flex','flex-direction:column',
        'align-items:center','justify-content:center','gap:18px',
        'font-family:var(--mono,monospace)',
        'animation:_gxFadeIn 0.2s ease'
    ].join(';');
    overlay.innerHTML = `
        <style>
            @keyframes _gxFadeIn { from{opacity:0;transform:scale(0.97)} to{opacity:1;transform:scale(1)} }
            #_gx_uri_splash .splash-box {
                border:1px solid var(--accent,#cc0000);
                background:var(--panel,#141414);
                padding:32px 40px;
                text-align:center;
                max-width:420px;
                box-shadow:0 0 40px var(--accent-glow,rgba(180,0,0,0.2));
            }
            #_gx_uri_splash .splash-icon { font-size:36px; margin-bottom:12px; }
            #_gx_uri_splash .splash-title {
                font-size:13px; letter-spacing:0.18em; text-transform:uppercase;
                color:var(--accent,#cc0000); margin-bottom:10px;
            }
            #_gx_uri_splash .splash-body {
                font-size:11px; color:var(--text-dim,#888); line-height:1.7; margin-bottom:20px;
            }
            #_gx_uri_splash .splash-body strong { color:var(--text-bright,#fff); }
            #_gx_uri_splash .splash-warn {
                font-size:10px; color:#ffaa00; margin-bottom:16px;
            }
            #_gx_uri_splash .splash-close {
                background:var(--accent-dim,#7a0000); border:none;
                color:#fff; font-family:var(--mono,monospace);
                font-size:11px; padding:8px 24px; cursor:pointer;
                letter-spacing:0.1em; text-transform:uppercase;
                transition:background 0.13s;
            }
            #_gx_uri_splash .splash-close:hover { background:var(--accent,#cc0000); }
        </style>
        <div class="splash-box">
            <div class="splash-icon">📋</div>
            <div class="splash-title">${copied ? 'URI Copied!' : 'URI Ready'}</div>
            <div class="splash-body">
                ${copied
                    ? 'The <strong>data: URI</strong> has been copied to your clipboard.'
                    : 'Could not auto-copy — please copy the URI from the address bar manually.'}
                <br><br>
                Open a <strong>new tab</strong>, click the address bar,<br>
                <strong>paste</strong> and press <strong>Enter</strong>.
            </div>
            ${!copied ? '<div class="splash-warn">⚠ Clipboard access was blocked by your browser.</div>' : ''}
            <button class="splash-close" onclick="document.getElementById('_gx_uri_splash').remove()">Got it</button>
        </div>
    `;
    document.body.appendChild(overlay);
    setTimeout(() => overlay?.remove(), 15000);
}

function _fetchWithProgress(url) {
    showLoading('FETCHING...');
    setLoadingBar(5);
    return fetch(url).then(res => {
        if (!res.ok) { hideLoading(); throw new Error('HTTP ' + res.status); }
        const total = parseInt(res.headers.get('content-length') || '0');
        const reader = res.body.getReader();
        let received = 0;
        const chunks = [];

        function pump() {
            return reader.read().then(({ done, value }) => {
                if (done) return;
                chunks.push(value);
                received += value.length;
                if (total) setLoadingBar(5 + Math.round(received / total * 80));
                return pump();
            });
        }

        return pump().then(() => {
            setLoadingBar(88);
            const merged = new Uint8Array(received);
            let pos = 0;
            for (const c of chunks) { merged.set(c, pos); pos += c.length; }
            hideLoading();
            setLoadingBar(100);
            return new TextDecoder().decode(merged);
        });
    }).catch(err => { hideLoading(); throw err; });
}

// ===== NAVIGATION HELPERS =====
// Home / Versions / Browse / Wardrobe / Settings are tabs of this one page
// (see shell.js) — switch between them instead of loading another document.
function goRoute(route) {
    if (typeof closeAccountOverlays === 'function') closeAccountOverlays();
    if (typeof shellGo === 'function') { shellGo(route); return; }
    const pages = { home: 'index.html', browse: 'mods.html', wardrobe: 'skins.html', settings: 'settings.html' };
    if (pages[route]) window.location.href = pages[route];
}
function redirectToServers()      { window.location.href = 'servers.html'; }
function redirectToMods()         { goRoute('browse'); }
function redirectToSkins()        { goRoute('wardrobe'); }
function redirectToMain()         { goRoute('home'); }
function redirectToSettings()     { goRoute('settings'); }

function openBlankPage(link) { window.open(link); }

function createAbout(url) {
    const win = window.open();
    win.document.body.style.margin = '0';
    win.document.body.style.height = '100vh';
    const iframe = win.document.createElement('iframe');
    iframe.style.border = 'none';
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.margin = '0';
    iframe.src = url;
    win.document.body.appendChild(iframe);
}

// ===== SETTINGS PAGE ACTIONS =====
function saveUsername() {
    const val = (document.getElementById('username-input')?.value || '').trim();
    if (!val) { showToast('Enter a username first.', true); return; }
    setCookie('username', val, 365);
    document.querySelectorAll('.profile-name, #profile-name').forEach(el => el.textContent = val);
    showToast('Username saved: ' + val);
}

function applyUiScale(scale) {
    document.documentElement.style.setProperty('--ui-scale', scale);
    document.querySelectorAll('[data-scale]').forEach(btn => {
        btn.classList.toggle('selected', parseFloat(btn.dataset.scale) === scale);
    });
}

function saveUiScale(scale) {
    applyUiScale(scale);
    setCookie('uiScale', scale, 365);
    showToast('UI scale: ' + Math.round(scale * 100) + '%');
}

function loadUiScale() {
    const saved = parseFloat(getCookie('uiScale'));
    const scale = (!isNaN(saved)) ? saved : 1;
    applyUiScale(scale);
}

function applyThemeFromSwatch(name, el) {
    applyTheme(name);
    showToast('Theme: ' + name);
}

function selectLaunchMode(mode, el) {
    setCookie('launchMethod', mode, 365);
    document.querySelectorAll('.mode-card').forEach(c => c.classList.remove('selected'));
    if (el) el.classList.add('selected');
    const labels = { regular:'REGULAR', 'about-blank':'ABOUT:BLANK', 'data-uri':'DATA URI', blob:'BLOB URL', popup:'POPUP' };
    const badge = document.getElementById('mode-badge-text');
    if (badge) badge.textContent = labels[mode] || mode.toUpperCase();
    showToast('Launch mode: ' + (labels[mode] || mode));
}

// Toggle WISP on/off from settings
function toggleWisp(enabled) {
    setCookie('wispEnabled', enabled ? 'true' : 'false', 365);
    const toggle = document.getElementById('wisp-toggle');
    const status = document.getElementById('wisp-status-text');
    const urlRow = document.getElementById('wisp-url-row');
    if (toggle) toggle.checked = enabled;
    if (status) {
        status.textContent = enabled ? 'ENABLED' : 'DISABLED';
        status.className = 'wisp-status-badge ' + (enabled ? 'on' : 'off');
    }
    if (urlRow) urlRow.style.opacity = enabled ? '1' : '0.45';
    showToast('WISP injection ' + (enabled ? 'enabled' : 'disabled'));
}

// Save WISP URL from settings input
function saveWispUrl() {
    const input = document.getElementById('wisp-url-input');
    if (!input) return;
    const val = input.value.trim();
    if (!val) {
        showToast('Enter a WISP server URL.', true);
        return;
    }
    try {
        const u = new URL(val);
        if (!u.protocol.startsWith('ws')) throw new Error('Must start with ws:// or wss://');
    } catch(e) {
        showToast('Invalid URL: ' + e.message, true);
        return;
    }
    setCookie('wispUrl', val, 365);
    showToast('WISP server saved.');
}

function resetWispUrl() {
    const def = 'wss://anura.pro/';
    setCookie('wispUrl', def, 365);
    const input = document.getElementById('wisp-url-input');
    if (input) input.value = def;
    showToast('Reset to default WISP server.');
}

// ===== UI STYLE (Standard / Minecraft) =====
// Standard = rounded, Rajdhani/Share Tech Mono.
// Minecraft = square everything + the Minecraft pixel font.
function currentStyle() {
    return getCookie('launcherStyle') === 'minecraft' ? 'minecraft' : 'standard';
}

function applyStyle(name) {
    const style = (name === 'minecraft') ? 'minecraft' : 'standard';
    document.documentElement.setAttribute('data-style', style);
    document.querySelectorAll('[data-style-name]').forEach(el => {
        el.classList.toggle('selected', el.dataset.styleName === style);
        el.setAttribute('aria-pressed', el.dataset.styleName === style ? 'true' : 'false');
    });
    return style;
}

function loadStyle() {
    applyStyle(currentStyle());
}

function saveStyle(name, el) {
    const style = applyStyle(name);
    setCookie('launcherStyle', style, 365);
    showToast('Style: ' + (style === 'minecraft' ? 'Minecraft' : 'Standard'));
    if (el) el.blur();
}

// ===== DOM READY =====
document.addEventListener('DOMContentLoaded', () => {

    // Build the game profile in the background so a launch can hand it over
    // without waiting on the skin to decode.
    if (typeof EaglerProfileBridge !== 'undefined' && EaglerProfileBridge.prepare) {
        try { EaglerProfileBridge.prepare(); } catch (e) { /* never block the page */ }
    }

    // Apply saved username
    const username = getCookie('username');
    if (username) {
        document.querySelectorAll('.profile-name, #profile-name').forEach(el => el.textContent = username);
        const input = document.getElementById('username-input');
        if (input) input.value = username;
    }

    // Apply saved UI style (Standard / Minecraft)
    loadStyle();

    // Apply saved theme
    const savedTheme = getCookie('launcherTheme') || 'default';
    applyTheme(savedTheme);

    // Restore launch mode selection on settings page
    const savedMode = getCookie('launchMethod') || 'regular';
    document.querySelectorAll('.mode-card').forEach(c => {
        c.classList.toggle('selected', c.dataset.mode === savedMode);
    });
    const badge = document.getElementById('mode-badge-text');
    const modeLabels = { regular:'REGULAR', 'about-blank':'ABOUT:BLANK', 'data-uri':'DATA URI', blob:'BLOB URL', popup:'POPUP' };
    const effectiveMode = getEffectiveLaunchMethod();
    if (badge) badge.textContent = modeLabels[effectiveMode] || effectiveMode.toUpperCase();

    // On Cloudflare, Regular and Popup modes don't work reliably — disable
    // their cards on the settings page so users can't select something that
    // silently gets overridden at launch time.
    if (isRunningOnCloudflare()) {
        document.querySelectorAll('.mode-card[data-mode="regular"], .mode-card[data-mode="popup"]').forEach(c => {
            c.classList.add('disabled');
            c.style.opacity = '0.4';
            c.style.pointerEvents = 'none';
            c.title = 'Not available when running on Cloudflare — use Blob URL or About:Blank instead.';
        });
    }

    // Restore WISP settings on settings page
    const wispEnabled = isWispEnabled();
    const toggle = document.getElementById('wisp-toggle');
    const status = document.getElementById('wisp-status-text');
    const urlRow = document.getElementById('wisp-url-row');
    const urlInput = document.getElementById('wisp-url-input');
    if (toggle) toggle.checked = wispEnabled;
    if (status) {
        status.textContent = wispEnabled ? 'ENABLED' : 'DISABLED';
        status.className = 'wisp-status-badge ' + (wispEnabled ? 'on' : 'off');
    }
    if (urlRow) urlRow.style.opacity = wispEnabled ? '1' : '0.45';
    if (urlInput) urlInput.value = getWispUrl();

    // Restore UI scale
    loadUiScale();
});

// ===== CUSTOM HTML UPLOAD =====
// Lets you run your own game from a single .html file instead of a built-in version.
function pickCustomHtml() {
    document.getElementById('version-dropdown')?.classList.remove('open');
    document.getElementById('version-select')?.classList.remove('open');
    document.getElementById('custom-html-input')?.click();
}

async function onCustomHtml(input) {
    const f = input.files && input.files[0];
    input.value = '';
    if (!f) return;
    if (!/\.html?$/i.test(f.name)) { showToast('Pick an .html file.', true); return; }

    // A build from the client builder is one HTML file and it is huge (the 26.2
    // + Appleskin build is 120,390,428 bytes). Reading that as text costs twice
    // its size in memory and localStorage cannot hold it, so anything above the
    // text limit is stored as a Blob instead of being decoded.
    const big = typeof CustomBuilds !== 'undefined' && !CustomBuilds.isTextSafe(f.size);
    if (big) {
        if (typeof addCustomBuild === 'function') {
            setStatus('IMPORTING <span class="hl">' + CustomBuilds.formatSize(f.size) + '</span>...');
            await addCustomBuild(f);
            setStatus('READY');
            return;
        }
    }

    let text;
    try {
        text = await f.text();
    } catch (e) {
        showToast('Could not read file: ' + e.message, true);
        return;
    }

    // Home screen: uploads become reusable instances in the "Custom" section.
    if (typeof addCustomInstance === 'function') {
        addCustomInstance(f.name, text);
        return;
    }

    window._customHtml = text;
    window._customName = f.name;
    window._customActive = true;
    const lbl = document.getElementById('version-label');
    if (lbl) lbl.textContent = 'Custom: ' + f.name;
    document.querySelectorAll('.version-option').forEach(o => o.classList.remove('active-ver'));
    const btn = document.getElementById('play-btn');
    if (btn) btn.disabled = false;
    const safe = f.name.replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
    setStatus('CUSTOM GAME: <span class="hl">' + safe + '</span>');
    if (typeof onHomeCustomSelected === 'function') onHomeCustomSelected(f.name);
}

// ===== IMPORTED BUILDS (service-worker served) =====
// A blob: URL is an opaque origin in Chrome — no localStorage — which a game that
// keeps settings and worlds there will notice. So an imported build is served by
// the service worker at <site>/custom-build/<id>/, a normal same-origin page.
const CUSTOM_BUILD_SW = 'custom-build-sw.js';
let _customSwReady = null;

function customBuildSwSupported() {
    return 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
}

function ensureCustomBuildServiceWorker() {
    if (!customBuildSwSupported()) {
        return Promise.reject(new Error('Service workers need https or localhost.'));
    }
    if (_customSwReady) return _customSwReady;
    _customSwReady = navigator.serviceWorker.register(CUSTOM_BUILD_SW)
        .then(() => navigator.serviceWorker.ready)
        .then(() => true)
        .catch(err => { _customSwReady = null; throw err; });
    return _customSwReady;
}

function customBuildUrl(id) {
    return new URL(CustomBuilds.routeFor(id), location.href).href;
}

async function playImportedBuild() {
    const id = window._customBuildId;
    const name = window._customName || id;
    setStatus('PREPARING IMPORTED BUILD...');

    if (isWispEnabled()) {
        showToast('WISP injection needs the page source, so it is skipped for imported builds.', true, 6000);
    }

    try {
        await ensureCustomBuildServiceWorker();
        const url = customBuildUrl(id);
        const w = window.open(url, '_blank');
        if (!w) { showToast('Popup blocked — allow popups for this site.', true); return; }
        setStatus('LAUNCHED <span class="hl">' + String(name).replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch])) + '</span>');
        return;
    } catch (e) {
        // Still launch, but do not pretend the storage-backed path worked.
        try {
            const rec = await CustomBuilds.get(id);
            if (!rec || !rec.blob) throw new Error('the stored copy is gone');
            const url = URL.createObjectURL(rec.blob);
            const w = window.open(url, '_blank');
            if (!w) { showToast('Popup blocked — allow popups for this site.', true); return; }
            showToast('Served from a blob URL: the game will not be able to save settings or worlds. ' + (e && e.message ? e.message : ''), true, 9000);
        } catch (e2) {
            showToast('Could not open this build: ' + (e2 && e2.message ? e2.message : e2), true, 8000);
        }
    }
}

// One click, for checking the import path without hunting for a file: fetches the
// self-test page from the repository and imports it like any other build.
async function importTestBuild() {
    setStatus('FETCHING TEST BUILD...');
    try {
        const res = await fetch('tests/fixtures/tiny-build.html', { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const blob = await res.blob();
        const file = new File([blob], 'tiny-build.html', { type: 'text/html' });
        if (typeof addCustomBuild === 'function') {
            await addCustomBuild(file);
            setStatus('READY');
            return;
        }
        showToast('Custom builds are not available on this page.', true);
    } catch (e) {
        showToast('Could not fetch the test build: ' + (e && e.message ? e.message : e), true);
    }
}

async function playCustom() {
    if (window._customBuildId && !window._customHtml) {
        return playImportedBuild();
    }
    const method = getEffectiveLaunchMethod();
    const wispOn = isWispEnabled();
    const name = window._customName || 'custom.html';
    let html = window._customHtml;
    setStatus('PREPARING CUSTOM GAME...');

    if (wispOn) {
        try { html = await injectWispIntoHtml(html); }
        catch (err) { showToast('WISP failed (' + err.message + ') — launching without WISP.', true); html = window._customHtml; }
    }
    try { html = await injectServersIntoHtml(html); } catch (e) { /* launch as-is */ }

    // An uploaded file has no URL of its own, so every mode except about:blank runs it from a blob URL.
    if (method === 'about-blank') {
        const win = window.open('', '_blank');
        if (!win) { showToast('Popup blocked.', true); return; }
        win.document.open();
        win.document.write(html);
        win.document.close();
    } else {
        const blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
        const w = method === 'popup'
            ? window.open(blobUrl, '_blank', 'width=1280,height=720,toolbar=0,menubar=0,location=0,status=0')
            : window.open(blobUrl, '_blank');
        if (!w) { showToast('Popup blocked — allow popups for this site.', true); return; }
    }
    const safe = name.replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
    setStatus('LAUNCHED <span class="hl">CUSTOM: ' + safe + '</span>');
}