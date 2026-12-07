/* ============================================================
   GX-LAUNCHER 3.0 SCRIPT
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
    'default':  { '--accent':'#e10600','--accent-hi':'#ff2b1f','--accent-dim':'#8f0400','--accent-glow':'rgba(225,6,0,0.20)','--accent-grad':'linear-gradient(135deg,#ff2b1f 0%,#e10600 45%,#a30400 100%)','--border':'#232329','--border2':'#7a100c','--bg':'#070709','--bg2':'#0b0b0e','--bg3':'#101014','--panel':'#0d0d11','--panel-2':'#121218','--glass':'rgba(13,13,17,0.78)' },
    'green':    { '--accent':'#00cc44','--accent-hi':'#00ff55','--accent-dim':'#006622','--accent-glow':'rgba(0,180,60,0.18)','--border':'#2a2a2a','--border2':'#00802b','--bg':'#070707','--bg2':'#0b0b0b','--bg3':'#101010','--panel':'#0d0d0d','--accent-grad':'linear-gradient(135deg,#00ff55 0%,#00cc44 45%,#00802b 100%)' },
    'blood':    { '--accent':'#cc0000','--accent-hi':'#ff4444','--accent-dim':'#800000','--accent-glow':'rgba(200,0,0,0.22)','--border2':'#4a0000','--bg':'#080000','--bg2':'#0d0000','--bg3':'#120000','--panel':'#0f0000','--accent-grad':'linear-gradient(135deg,#ff4444 0%,#cc0000 45%,#800000 100%)' },
    'midnight': { '--accent':'#5566ff','--accent-hi':'#7788ff','--accent-dim':'#2233bb','--accent-glow':'rgba(80,100,255,0.18)','--border2':'#1a2050','--bg':'#070710','--bg2':'#0c0c1a','--bg3':'#111125','--panel':'#0e0e1e','--accent-grad':'linear-gradient(135deg,#7788ff 0%,#5566ff 45%,#2233bb 100%)' },
    'ash':      { '--accent':'#999999','--accent-hi':'#cccccc','--accent-dim':'#555555','--accent-glow':'rgba(150,150,150,0.15)','--border2':'#404040','--accent-grad':'linear-gradient(135deg,#cccccc 0%,#999999 45%,#666666 100%)' },
    'amber':    { '--accent':'#cc7700','--accent-hi':'#ffaa00','--accent-dim':'#7a4400','--accent-glow':'rgba(200,120,0,0.18)','--border2':'#3a2200','--bg':'#090600','--bg2':'#100d00','--bg3':'#181200','--panel':'#130f00','--accent-grad':'linear-gradient(135deg,#ffaa00 0%,#cc7700 45%,#8a4d00 100%)' },
    'blue':       { '--accent':'#3d8bff','--accent-hi':'#6aa8ff','--accent-dim':'#1c4a99','--accent-glow':'rgba(60,130,255,0.18)','--border':'#2a2a2a','--border2':'#2563c4','--bg':'#070707','--bg2':'#0b0b0b','--bg3':'#101010','--panel':'#0d0d0d','--accent-grad':'linear-gradient(135deg,#6aa8ff 0%,#3d8bff 45%,#1c4a99 100%)' },
    'amber-grey': { '--accent':'#e07b00','--accent-hi':'#ffa326','--accent-dim':'#8a4a00','--accent-glow':'rgba(224,123,0,0.18)','--border':'#2a2a2a','--border2':'#a85a00','--bg':'#070707','--bg2':'#0b0b0b','--bg3':'#101010','--panel':'#0d0d0d','--accent-grad':'linear-gradient(135deg,#ffa326 0%,#e07b00 45%,#9a5600 100%)' },
    'matrix':     { '--accent':'#00cc44','--accent-hi':'#00ff55','--accent-dim':'#006622','--accent-glow':'rgba(0,180,60,0.15)','--bg':'#010a04','--bg2':'#04110a','--bg3':'#07180e','--panel':'#05130a','--panel-2':'#071a0d','--glass':'rgba(5,19,10,0.78)','--border':'#12331f','--border2':'#003318','--text':'#9fd9b0','--text-dim':'#2f6b44','--text-bright':'#d6ffe3','--accent-grad':'linear-gradient(135deg,#00ff55 0%,#00cc44 45%,#006622 100%)' },
    'light':      { '--accent':'#cc0000','--accent-hi':'#e01010','--accent-dim':'#e8a0a0','--accent-glow':'rgba(200,0,0,0.12)','--bg':'#f1f1f1','--bg2':'#e7e7e7','--bg3':'#dddddd','--panel':'#fafafa','--panel-2':'#f0f0f0','--glass':'rgba(250,250,250,0.82)','--border':'#cfcfcf','--border2':'#b5b5b5','--scroll':'#b5b5b5','--line2':'#b5b5b5','--text':'#333333','--text-dim':'#7a7a7a','--text-bright':'#111111','--hover':'rgba(0,0,0,0.05)','--accent-grad':'linear-gradient(135deg,#e01010 0%,#cc0000 45%,#a30000 100%)' },
};
const GX_DEFAULTS = {
    '--accent':'#e10600','--accent-hi':'#ff2b1f','--accent-dim':'#8f0400',
    '--accent-glow':'rgba(225,6,0,0.20)','--accent-grad':'linear-gradient(135deg,#ff2b1f 0%,#e10600 45%,#a30400 100%)',
    '--bg':'#070709','--bg2':'#0b0b0e','--bg3':'#101014','--panel':'#0d0d11','--panel-2':'#121218','--glass':'rgba(13,13,17,0.78)',
    '--border':'#232329','--border2':'#7a100c','--scroll':'#3a3a42','--line2':'#2c2c33',
    '--text':'#c9c9d1','--text-dim':'#7d7d88','--text-bright':'#f4f4f6','--hover':'rgba(255,255,255,0.045)'
};

function applyTheme(name) {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(GX_DEFAULTS)) root.style.setProperty(k, v);
    const t = GX_THEMES[name] || {};
    for (const [k, v] of Object.entries(t)) root.style.setProperty(k, v);
    try { root.dataset.theme = name; } catch(e) {}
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
    document.querySelectorAll('.version-option.kbd-active').forEach(o => o.classList.remove('kbd-active'));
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
            const text = (el.textContent + ' ' + (el.getAttribute('onclick') || '')).toLowerCase();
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

function selectVersion(path, label, isWasm) {
    window._customActive = false;
    _selectedVersion = path;
    const lbl = document.getElementById('version-label');
    if (lbl) lbl.textContent = label;
    document.getElementById('version-dropdown')?.classList.remove('open');
    document.getElementById('version-select')?.classList.remove('open');
    const btn = document.getElementById('play-btn');
    if (btn) btn.disabled = false;
    const _ipb = document.getElementById('play-inpage-btn');
    if (_ipb) _ipb.disabled = false;
    document.querySelectorAll('.version-option').forEach(o => { o.classList.remove('active-ver'); o.classList.remove('kbd-active'); });
    let _marked = false;
    try {
        const _ct = (window.event && window.event.currentTarget) || null;
        if (_ct && _ct.classList && _ct.classList.contains('version-option')) { _ct.classList.add('active-ver'); _marked = true; }
    } catch(e) {}
    if (!_marked) {
        const _needle = "'" + path + "'";
        document.querySelectorAll('.version-option').forEach(o => {
            if (!_marked && (o.getAttribute('onclick') || '').indexOf(_needle) > -1) { o.classList.add('active-ver'); _marked = true; }
        });
    }
    gxRememberVersion(path, label, isWasm);
    const method = getEffectiveLaunchMethod();
    const modeLabels = { regular:'REGULAR', 'about-blank':'ABOUT:BLANK', 'data-uri':'DATA URI', blob:'BLOB URL', popup:'POPUP' };
    const badge = document.getElementById('mode-badge-text');
    if (badge) badge.textContent = modeLabels[method] || method.toUpperCase();
    setStatus('VERSION: <span class="hl">' + label + '</span>');
}


// ===== LAST VERSION + RECENTS + QUICK LAUNCH (3.0) =====
function gxRememberVersion(path, label, isWasm) {
    try { _lsSet('gxLastVersion', JSON.stringify({ path: path, label: label, wasm: !!isWasm })); } catch(e) {}
}
function gxFindVersionOption(path) {
    const needle = "'" + path + "'";
    let found = null;
    document.querySelectorAll('.version-option').forEach(o => {
        if (!found && (o.getAttribute('onclick') || '').indexOf(needle) > -1) found = o;
    });
    return found;
}
function gxRestoreLastVersion() {
    let saved = null;
    try { saved = JSON.parse(_lsGet('gxLastVersion') || 'null'); } catch(e) {}
    if (!saved || !saved.path) return;
    if (!gxFindVersionOption(saved.path)) return; // not offered on this page (e.g. a client picked on index)
    _selectedVersion = saved.path;
    const lbl = document.getElementById('version-label');
    if (lbl) lbl.textContent = saved.label || saved.path;
    const btn = document.getElementById('play-btn');
    if (btn) btn.disabled = false;
    const _ipb = document.getElementById('play-inpage-btn');
    if (_ipb) _ipb.disabled = false;
    document.querySelectorAll('.version-option').forEach(o => o.classList.remove('active-ver'));
    const opt = gxFindVersionOption(saved.path);
    if (opt) opt.classList.add('active-ver');
    const method = getEffectiveLaunchMethod();
    const modeLabels = { regular:'REGULAR', 'about-blank':'ABOUT:BLANK', 'data-uri':'DATA URI', blob:'BLOB URL', popup:'POPUP' };
    const badge = document.getElementById('mode-badge-text');
    if (badge) badge.textContent = modeLabels[method] || method.toUpperCase();
}
function gxGetRecent() {
    try { const r = JSON.parse(_lsGet('gxRecent') || '[]'); return Array.isArray(r) ? r : []; } catch(e) { return []; }
}
function gxRecordRecent(path, label) {
    if (!path || path.indexOf('custom:') === 0) return;
    const active = document.querySelector('.version-option.active-ver');
    const wasm = !!(active && active.querySelector('.version-badge.wasm'));
    let list = gxGetRecent().filter(r => r.path !== path);
    list.unshift({ path: path, label: label || path, wasm: wasm, ts: Date.now() });
    list = list.slice(0, 6);
    try { _lsSet('gxRecent', JSON.stringify(list)); } catch(e) {}
    gxRenderRecent();
}
function gxClearRecent() {
    try { _lsSet('gxRecent', '[]'); } catch(e) {}
    gxRenderRecent();
}
function gxRenderRecent() {
    const wrap = document.getElementById('recent-wrap');
    const box = document.getElementById('recent-chips');
    if (!wrap || !box) return;
    const list = gxGetRecent();
    box.textContent = '';
    if (!list.length) { wrap.style.display = 'none'; return; }
    wrap.style.display = '';
    list.forEach(r => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'recent-chip';
        chip.title = 'Launch ' + r.label;
        const dot = document.createElement('span'); dot.className = 'rc-dot';
        const txt = document.createElement('span'); txt.textContent = r.label;
        chip.appendChild(dot); chip.appendChild(txt);
        chip.addEventListener('click', () => quickLaunch(r.path, r.label, r.wasm));
        box.appendChild(chip);
    });
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'recent-chip';
    clear.title = 'Clear recent launches';
    const cx = document.createElement('span'); cx.className = 'rc-clear'; cx.textContent = '× CLEAR';
    clear.appendChild(cx);
    clear.addEventListener('click', gxClearRecent);
    box.appendChild(clear);
}
// One-click launch from hero cards / recent chips: select, then launch.
function quickLaunch(path, label, isWasm) {
    selectVersion(path, label, isWasm);
    playGame();
}

// Keyboard: Ctrl/Cmd+K focuses version search; arrows + Enter drive the open dropdown.
function gxMoveVersionSelection(dir) {
    const opts = Array.prototype.slice.call(document.querySelectorAll('.version-option'))
        .filter(o => o.style.display !== 'none');
    if (!opts.length) return;
    let i = -1;
    opts.forEach((o, idx) => { if (o.classList.contains('kbd-active')) i = idx; });
    i = (i < 0) ? (dir > 0 ? 0 : opts.length - 1) : Math.min(opts.length - 1, Math.max(0, i + dir));
    opts.forEach(o => o.classList.remove('kbd-active'));
    const el = opts[i];
    el.classList.add('kbd-active');
    try { el.scrollIntoView({ block: 'nearest' }); } catch(e) {}
}
document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        const dd = document.getElementById('version-dropdown');
        const search = document.getElementById('version-search');
        if (dd && search) {
            e.preventDefault();
            if (!dd.classList.contains('open')) toggleVersionDropdown();
            setTimeout(() => { search.focus(); search.select(); }, 0);
        } else {
            const alt = document.getElementById('dl-search');
            if (alt) { e.preventDefault(); alt.focus(); alt.select(); }
        }
        return;
    }
    const dd = document.getElementById('version-dropdown');
    if (!dd || !dd.classList.contains('open')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        gxMoveVersionSelection(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter') {
        const act = dd.querySelector('.version-option.kbd-active');
        if (act) { e.preventDefault(); act.click(); }
    }
});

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

// ===== ASSET SOURCE (round-robin across GitHub mirrors) =====
// Each entry is a raw.githack base for a repo/fork hosting an identical copy of game/.
// Tried in order; if one fails (rate limit, down, etc.) the next is used automatically.
const GX_SOURCES = [
    'https://raw.githack.com/XENOTECH-X/GX-Launcher/main',
    'https://raw.githack.com/GX-Launcher/GX-Launcher.github.io/main'
    // add more fork URLs here as you create them, e.g.:
    // 'https://raw.githack.com/SOME-OTHER-ACCOUNT/GX-Launcher/main',
];

// Remote-only builds: single-file clients hosted in the
// MilkdromedaStudios/all-of-eaglercraft archive. The launcher folder
// (game/<folder>/) holds just a favicon.png logo; the game file itself
// is fetched from the archive at launch time, like the GX_SOURCES mirrors.
const GX_EXTERNAL = {
    'Aerospace Client 26.3': 'Aerospace Client 26.3.html',
    'ForestX Client': 'ForestX Client.html',
    'Wurst Client': 'Wurst Client.html',
    'Nit Client': 'Nit Client.html',
    'Nova Client': 'Nova Client.html',
    'Mega Client': 'Mega Client.html',
    'Kerosene Client': 'Kerosene Client.html',
    'Camo Client': 'Camo Client.html',
    'Lambda Client': 'Lambda Client.html',
    'Zeta Client': 'Zeta Client.html',
    'Solar Client': 'Solar Client.html',
    'Justin Client': 'Justin Client.html',
    'Pi Client': 'Pi Client.html',
    'UwU Client': 'UwU Client.html',
    '3TERN4L Client': '3TERN4L Client V2.1.html',
    'Prism Client': 'Prism Client.html',
    'Reborn Client': 'Reborn Client.html',
    'Starlike Client': 'Starlike Client.html',
    'Archimedes Client': 'Archimedes Client.html',
    'CoderCraft': 'CoderCraft.html',
    'DeathClient': 'DeathClient 1.4.1 1.8 WASM.html',
    'EntropyX': 'EntropyX 1.8 WASM.html',
    'AutoClient': 'AutoClient.html',
    'Shadow Client 4.0': 'Shadow Client 4.0.html',
    'SkyFactory': 'Eaglercraft Skyfactory.html',
    'Eaglercraft Ultimate': 'Eaglercraft Ultimate.html',
    'Eaglercraft Explore': 'Eaglercraft WASM JSPI Explore.html',
    'Eaglercraft Lite': 'Eaglercraft WASM JSPI Lite.html',
    'Eaglercraft Magic': 'Eaglercraft WASM JSPI Magic.html',
    'Eaglercraft Tech': 'Eaglercraft WASM JSPI Tech.html',
    'Eagler Modpack 1.12.2': 'Eagler Modpack 1.12.2 New.html',
    'Immersive Engineering': 'Immersive Engineering 1.12 New.html',
    'JEI Biomes O Plenty': 'JEI Biomes O Plenty 1.8.8.html',
    'EaglerCreate': 'EaglerCreate fast WASM.html',
    'Eagler Modpack': 'Eaglercraft Vanilla.html',
    'Weird Chest Thing': 'Eaglercraft Weird Chest Thing.html',
    '26.3-archive': 'Eaglercraft 26.3.html',
    '26.2-official': 'Eaglercraft 26.2 Official 2026-11.html',
    '26.2-modded': 'Eaglercraft 26.2 Modded.html',
    'evilcraft-1.21.11': 'EVILcraft 1.21.11.html',
    'tungsahur-1.21.11': 'TungSahur1.21.11.html',
    'nx-mobile-1.21.11': 'NX Eaglercraft Mobile 1.21.11 WASM.html',
    'eaglercraftz-1.20u3-wasm': 'EaglercraftZ 1.20u3 WASM.html',
    'eaglercraftz-1.20u4-beta': 'EaglercraftZ 1.20 u4 Beta Intl.html',
    '1.17-wasm': 'Eaglercraft 1.17.html',
    '1.14-aether': 'Eaglercraft 1.14 Aether.html',
    '1.11.2': 'Eaglercraft 1.11.2.html',
    '1.8.8-official': 'EaglercraftX 1.8 Official 2026-11.html',
    '1.12.2-official-wasm': 'EaglercraftX 1.12 WASM Official 2026-11.html',
    '1.7.10-wasm': 'EaglercraftX 1.7.10 WASM.html',
    '1.5.2-legacy': 'Eaglercraft 1.5.2 Legacy.html',
    '1.12.2-custom-beta': 'Eaglercraft Custom 1.12.2 Beta.html',
    'winston-horror': 'Eaglercraft IR Winston Horror.html',
};
function gxExternalUrls(folder) {
    const f = GX_EXTERNAL[folder];
    if (!f) return [];
    const enc = f.split('/').map(encodeURIComponent).join('/');
    return [
        'https://raw.githack.com/MilkdromedaStudios/all-of-eaglercraft/main/' + enc,
        'https://raw.githubusercontent.com/MilkdromedaStudios/all-of-eaglercraft/main/' + enc
    ];
}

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
    } catch (e) { /* fall through to remote sources */ }

    const extUrls = gxExternalUrls(folder);
    for (const url of extUrls) {
        try {
            const res = await fetch(url, { method: 'HEAD' });
            if (res.ok) return url;
        } catch (e) { /* try next source */ }
    }

    for (const base of GX_SOURCES) {
        const url = gxBuildUrl(base, folder);
        try {
            const res = await fetch(url, { method: 'HEAD' });
            if (res.ok) return url;
        } catch (e) { /* try next source */ }
    }
    // Everything failed — return the first candidate anyway so the user gets
    // a real error instead of nothing happening.
    return extUrls[0] || gxBuildUrl(GX_SOURCES[0], folder);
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


// ===== IN-PAGE PLAYER (popup-blocked fallback + explicit Play in page) =====
// Some browsers/contexts (embedded previews, strict popup settings) block
// window.open. gxLaunchUrl tries a real pop-up first and falls back to
// playing in a full-page overlay iframe inside the launcher itself.
function gxCurrentLabel() {
    const el = document.getElementById('version-label');
    const t = el ? el.textContent.trim() : '';
    return t || _selectedVersion || 'GX-Launcher';
}
function gxCloseInPage() {
    document.getElementById('gx-player-overlay')?.remove();
}
function gxOpenInPage(url, title) {
    gxCloseInPage();
    const ov = document.createElement('div');
    ov.className = 'gx-player-overlay';
    ov.id = 'gx-player-overlay';
    const bar = document.createElement('div');
    bar.className = 'gx-player-bar';
    const t = document.createElement('span');
    t.className = 'gx-player-title';
    t.textContent = title || 'GX-Launcher';
    const btns = document.createElement('div');
    btns.className = 'gx-player-btns';
    const mk = (label, fn) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'gx-player-btn'; b.textContent = label;
        b.addEventListener('click', fn);
        return b;
    };
    btns.appendChild(mk('Open in new tab', () => { try { window.open(url, '_blank'); } catch(e) {} }));
    btns.appendChild(mk('Fullscreen', () => { try { ov.requestFullscreen?.().catch(() => {}); } catch(e) {} }));
    btns.appendChild(mk('Close', gxCloseInPage));
    bar.appendChild(t); bar.appendChild(btns);
    const fr = document.createElement('iframe');
    fr.className = 'gx-player-frame';
    fr.title = title || 'Game';
    fr.setAttribute('allow', 'fullscreen; autoplay; clipboard-write; gamepad');
    fr.src = url;
    ov.appendChild(bar); ov.appendChild(fr);
    document.body.appendChild(ov);
    setTimeout(() => { try { fr.contentWindow?.focus(); } catch(e) {} }, 60);
}
function gxLaunchUrl(url, title, features) {
    let w = null;
    try { w = features ? window.open(url, '_blank', features) : window.open(url, '_blank'); } catch(e) {}
    if (!w) {
        gxOpenInPage(url, title);
        showToast('Pop-up was blocked — playing in page instead.');
    }
    return w;
}
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.getElementById('gx-player-overlay')) gxCloseInPage();
});

// ===== LAUNCH LOGIC =====
async function playGame(inPage) {
    if (window._customActive && window._customHtml) { return playCustom(inPage); }
    if (!_selectedVersion) { showToast('Select a version first.', true); return; }
    try { const _lbl = document.getElementById('version-label'); gxRecordRecent(_selectedVersion, (_lbl && _lbl.textContent.trim()) || _selectedVersion); } catch(e) {}
    await warnIfModsWontWork();

    // HARD OVERRIDE: on Cloudflare Workers (*.workers.dev), always use blob.
    // No cookie, no settings page involvement — this check happens first,
    // every time, regardless of anything else.
    const method = getEffectiveLaunchMethod();

    setStatus('CHECKING SOURCE...');
    const absUrl = await resolveGameUrl(_selectedVersion);
    const popupFeatures = 'width=1280,height=720,toolbar=0,menubar=0,location=0,status=0';
    const wispOn = isWispEnabled();

    // Explicit "Play in page": never opens a pop-up window.
    if (inPage) {
        const label = gxCurrentLabel();
        if (method === 'regular' || method === 'popup') {
            gxOpenInPage(absUrl, label);
            setStatus('PLAYING IN PAGE: <span class="hl">' + label + '</span>');
        } else {
            setStatus('PREPARING IN-PAGE GAME...');
            try {
                let html = await _fetchWithProgress(absUrl);
                if (wispOn) { try { html = await injectWispIntoHtml(html); } catch(e) { showToast('WISP failed (' + e.message + ') — launching without WISP.', true); } }
                try { html = await injectServersIntoHtml(html); } catch(e) {}
                gxOpenInPage(URL.createObjectURL(new Blob([html], { type: 'text/html' })), label);
                setStatus('PLAYING IN PAGE: <span class="hl">' + label + '</span>');
            } catch(e) {
                gxOpenInPage(absUrl, label);
                setStatus('PLAYING IN PAGE: <span class="hl">' + label + '</span>');
            }
        }
        return;
    }

    // Regular mode: always open the real URL directly.
    // WISP injection requires fetching/rewriting HTML and is not compatible with regular mode.
    if (method === 'regular') {
        if (wispOn) {
            showToast('WISP injection is not supported in Regular mode — use Blob or About:Blank instead.', true);
        }
        gxLaunchUrl(absUrl, gxCurrentLabel());
        setStatus('LAUNCHED');
        return;
    }


    if (wispOn && method === 'popup') {
        setStatus('WISP: INJECTING...');
        _fetchWithProgress(absUrl).then(html => injectWispIntoHtml(html)).then(html => injectServersIntoHtml(html)).then(html => {
            const blob = new Blob([html], { type: 'text/html' });
            const blobUrl = URL.createObjectURL(blob);
            gxLaunchUrl(blobUrl, gxCurrentLabel(), popupFeatures);
            setStatus('LAUNCHED WITH <span class="hl">WISP + POPUP</span>');
        }).catch(err => {
            showToast('WISP failed (' + err.message + ') — launching without WISP.', true);
            setStatus('WISP ERROR — LAUNCHING WITHOUT WISP');
            gxLaunchUrl(absUrl, gxCurrentLabel(), popupFeatures);
        });
        return;
    }





    if (method === 'popup') {
        gxLaunchUrl(absUrl, gxCurrentLabel(), popupFeatures);

    } else if (method === 'about-blank') {
        _fetchWithProgress(absUrl).then(html => {
            return wispOn ? injectWispIntoHtml(html) : html;
        }).then(html => {
            return injectServersIntoHtml(html);
        }).then(html => {
            const win = window.open('', '_blank');
            if (!win) { gxOpenInPage(URL.createObjectURL(new Blob([html], { type: 'text/html' })), gxCurrentLabel()); showToast('Pop-up was blocked — playing in page instead.'); return; }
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
                _fetchWithProgress(absUrl).then(html => injectServersIntoHtml(html)).then(html => {
                    const win = window.open('', '_blank');
                    if (!win) { gxOpenInPage(URL.createObjectURL(new Blob([html], { type: 'text/html' })), gxCurrentLabel()); showToast('Pop-up was blocked — playing in page instead.'); return; }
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
            return injectServersIntoHtml(html);
        }).then(html => {
            const blob    = new Blob([html], { type: 'text/html' });
            const blobUrl = URL.createObjectURL(blob);
            gxLaunchUrl(blobUrl, gxCurrentLabel());
            setStatus(wispOn
                ? 'LAUNCHED AS <span class="hl">BLOB + WISP</span>'
                : 'LAUNCHED AS <span class="hl">BLOB URL</span>');
        }).catch(err => {
            if (wispOn) {
                showToast('WISP failed (' + err.message + ') — launching without WISP.', true);
                setStatus('WISP ERROR — LAUNCHING WITHOUT WISP');
                _fetchWithProgress(absUrl).then(html => injectServersIntoHtml(html)).then(html => {
                    const blob = new Blob([html], { type: 'text/html' });
                    const blobUrl = URL.createObjectURL(blob);
                    gxLaunchUrl(blobUrl, gxCurrentLabel());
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
            const cdnBase = 'https://raw.githack.com/xXJ0NXx/GX-Launcher/main/' + folder + '/';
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
function redirectToNews()         { window.location.href = 'news.html'; }
function redirectToClients()      { window.location.href = 'clients.html'; }
function redirectToServers()      { window.location.href = 'servers.html'; }
function redirectToMods()         { window.location.href = 'mods.html'; }
function redirectToSkins()        { window.location.href = 'skins.html'; }
function redirectToMain()         { window.location.href = 'index.html'; }
function redirectToDownloads()    { window.location.href = 'downloads.html'; }
function redirectToSettings()     { window.location.href = 'settings.html'; }
function redirectToChat()         { window.location.href = 'chat.html'; }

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

// ===== CHAT SIGN-IN STATE (sidebar name + status) =====
const GX_CHAT_API = 'https://gx-chat.jonstearns00-3.workers.dev';
function gxApplyAuth(name, remember) {
    document.querySelectorAll('.profile-name, #profile-name').forEach(el => el.textContent = name || 'Not Signed In');
    document.querySelectorAll('.profile-name').forEach(el => el.title = name ? 'Click to change your display name' : 'Sign in to add a Display Name');
    document.querySelectorAll('.profile-status').forEach(el => {
        const dot = el.querySelector('.status-dot');
        el.textContent = '';
        if (dot) el.appendChild(dot);
        el.appendChild(document.createTextNode(name ? 'ONLINE' : 'OFFLINE'));
        el.classList.toggle('offline', !name);
    });
    if (name && remember) setCookie('username', name, 365);
}
function gxCheckAuth() {
    const token = _lsGet('gxChatToken');
    if (!token) { gxApplyAuth(null); return; }
    gxApplyAuth(getCookie('username') || 'Signed In');
    fetch(GX_CHAT_API + '/api/me', { headers: { Authorization: 'Bearer ' + token } })
        .then(r => r.ok ? r.json() : Promise.reject(r.status))
        .then(j => gxApplyAuth(j.disp || j.username, true))
        .catch(st => {
            if (st === 401) {
                try { localStorage.removeItem('gxChatToken'); } catch (e) { delete _memStore['gxChatToken']; }
                gxApplyAuth(null);
            }
        });
}

// Account Settings lives in its own popup window (account.html)
function openAccountSettings() {
    const w = Math.min(960, screen.availWidth - 40), h = Math.min(760, screen.availHeight - 40);
    const l = Math.max(0, Math.round((screen.availWidth - w) / 2)), t = Math.max(0, Math.round((screen.availHeight - h) / 2));
    const pop = window.open('account.html', 'gxAccount', 'popup=yes,width=' + w + ',height=' + h + ',left=' + l + ',top=' + t);
    if (!pop) { window.location.href = 'account.html'; return; }
    pop.focus();
}
// keep every open launcher window in sync with the chat sign-in
window.addEventListener('storage', e => { if (e.key === 'gxChatToken' || e.key === 'username') gxCheckAuth(); });

// click the sidebar name to type a new display name
function gxEditName(el) {
    if (el.querySelector('input')) return;
    const token = _lsGet('gxChatToken');
    if (!token) { showToast('Sign in to add a Display Name'); return; }
    const cur = el.textContent;
    const inp = document.createElement('input');
    inp.className = 'profile-edit'; inp.maxLength = 32; inp.value = cur; inp.spellcheck = false;
    el.textContent = ''; el.appendChild(inp); inp.focus(); inp.select();
    let done = false;
    const finish = (save) => {
        if (done) return; done = true;
        const v = inp.value.trim();
        el.textContent = cur;
        if (!save || v === cur) return;
        fetch(GX_CHAT_API + '/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ dname: v }) })
            .then(r => r.json().then(j => { if (!r.ok) { const e = new Error(j.error || 'failed'); e.status = r.status; throw e; } return j; }))
            .then(j => {
                gxApplyAuth(j.dname || j.username, true);
                showToast('Display name saved');
                document.dispatchEvent(new CustomEvent('gx-profile', { detail: j }));
            })
            .catch(e => {
                if (e.status === 401) {
                    try { localStorage.removeItem('gxChatToken'); } catch (x) { delete _memStore['gxChatToken']; }
                    gxApplyAuth(null);
                } else showToast(e instanceof TypeError ? "Can't reach the chat server" : e.message.charAt(0).toUpperCase() + e.message.slice(1), true);
            });
    };
    inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
}

// ===== DOM READY =====
document.addEventListener('DOMContentLoaded', () => {

    // Sidebar name + online/offline status follow the chat sign-in
    gxCheckAuth();
    document.addEventListener('click', e => {
        const el = e.target.closest && e.target.closest('.profile-name');
        if (el) gxEditName(el);
    });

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

    // 3.0: restore last picked version (if offered on this page) + recent chips
    try { gxRestoreLastVersion(); } catch(e) {}
    try { gxRenderRecent(); } catch(e) {}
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
    try {
        window._customHtml = await f.text();
    } catch (e) {
        showToast('Could not read file: ' + e.message, true);
        return;
    }
    window._customName = f.name;
    window._customActive = true;
    const lbl = document.getElementById('version-label');
    if (lbl) lbl.textContent = 'Custom: ' + f.name;
    document.querySelectorAll('.version-option').forEach(o => o.classList.remove('active-ver'));
    const btn = document.getElementById('play-btn');
    if (btn) btn.disabled = false;
    const _ipb = document.getElementById('play-inpage-btn');
    if (_ipb) _ipb.disabled = false;
    const safe = f.name.replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
    setStatus('CUSTOM GAME: <span class="hl">' + safe + '</span>');
}

async function playCustom(inPage) {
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
    if (inPage) {
        gxOpenInPage(URL.createObjectURL(new Blob([html], { type: 'text/html' })), 'Custom: ' + name);
    } else if (method === 'about-blank') {
        const win = window.open('', '_blank');
        if (!win) { gxOpenInPage(URL.createObjectURL(new Blob([html], { type: 'text/html' })), 'Custom: ' + name); showToast('Pop-up was blocked — playing in page instead.'); return; }
        win.document.open();
        win.document.write(html);
        win.document.close();
    } else {
        const blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
        if (method === 'popup') gxLaunchUrl(blobUrl, 'Custom: ' + name, 'width=1280,height=720,toolbar=0,menubar=0,location=0,status=0');
        else gxLaunchUrl(blobUrl, 'Custom: ' + name);
    }
    const safe = name.replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
    setStatus('LAUNCHED <span class="hl">CUSTOM: ' + safe + '</span>');
}