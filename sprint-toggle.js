/* ============================================================
   SPRINT-TOGGLE.JS — "sprint is a toggle"
   ------------------------------------------------------------
   Press the sprint key once and the game is told the key is
   being held; press it again and it is told the key was let go.
   With sprint held, walking forward runs — exactly like holding
   Ctrl down, except you only touch it once.

   How it reaches the game: the launcher opens the client in a
   new window (Regular / About:Blank / Popup), which is
   same-origin, so we can attach key listeners to that document
   and dispatch a KeyboardEvent into it. The game only ever sees
   keydown / keyup — the same thing a keyboard would send.

   The physical key press is swallowed (capture phase,
   stopImmediatePropagation) so the game never receives the real
   keyup that would otherwise end the hold. Our own synthetic
   events are flagged, so the listener ignores them.

   Settings live in localStorage, read at event time: changing
   them mid-game takes effect immediately.
   ============================================================ */

(function () {
    'use strict';

    var STORE_ON  = 'sprintToggle';
    var STORE_KEY = 'sprintKey';
    var DEFAULT_KEY = 'ControlLeft';

    /* ---------- keys ---------- */

    /* code -> [label, key, keyCode]. keyCode is what the older
       TeaVM clients read; code is what modern ones read. */
    var NAMED = {
        ControlLeft:  ['CTRL',   'Control',   17],
        ControlRight: ['R-CTRL', 'Control',   17],
        ShiftLeft:    ['SHIFT',  'Shift',     16],
        ShiftRight:   ['R-SHIFT','Shift',     16],
        AltLeft:      ['ALT',    'Alt',       18],
        AltRight:     ['R-ALT',  'Alt',       18],
        MetaLeft:     ['META',   'Meta',      91],
        MetaRight:    ['R-META', 'Meta',      92],
        Space:        ['SPACE',  ' ',         32],
        Tab:          ['TAB',    'Tab',        9],
        CapsLock:     ['CAPS',   'CapsLock',  20],
        Enter:        ['ENTER',  'Enter',     13],
        Backspace:    ['BKSP',   'Backspace',  8],
        Backquote:    ['`',      '`',        192],
        Minus:        ['-',      '-',        189],
        Equal:        ['=',      '=',        187],
        BracketLeft:  ['[',      '[',        219],
        BracketRight: [']',      ']',        221],
        Backslash:    ['\\',     '\\',       220],
        Semicolon:    [';',      ';',        186],
        Quote:        ["'",      "'",        222],
        Comma:        [',',      ',',        188],
        Period:       ['.',      '.',        190],
        Slash:        ['/',      '/',        191],
        ArrowUp:      ['UP',     'ArrowUp',   38],
        ArrowDown:    ['DOWN',   'ArrowDown', 40],
        ArrowLeft:    ['LEFT',   'ArrowLeft', 37],
        ArrowRight:   ['RIGHT',  'ArrowRight',39]
    };

    /** Everything we need to describe and re-send one physical key. */
    function keyInfo(code) {
        var c = String(code || DEFAULT_KEY);
        if (NAMED[c]) {
            return { code: c, label: NAMED[c][0], key: NAMED[c][1], keyCode: NAMED[c][2] };
        }
        var m;
        if ((m = /^Key([A-Z])$/.exec(c))) {
            return { code: c, label: m[1], key: m[1].toLowerCase(), keyCode: 65 + m[1].charCodeAt(0) - 65 };
        }
        if ((m = /^Digit([0-9])$/.exec(c))) {
            return { code: c, label: m[1], key: m[1], keyCode: 48 + Number(m[1]) };
        }
        if ((m = /^Numpad([0-9])$/.exec(c))) {
            return { code: c, label: 'N' + m[1], key: m[1], keyCode: 96 + Number(m[1]) };
        }
        if ((m = /^F([1-9]|1[0-2])$/.exec(c))) {
            return { code: c, label: m[1], key: 'F' + m[1], keyCode: 111 + Number(m[1]) };
        }
        var label = c.replace(/^Key|^Digit/, '').toUpperCase();
        return { code: c, label: label.slice(0, 7) || '?', key: c, keyCode: 0 };
    }

    /** The code a real event carries, with an old-browser fallback. */
    function codeOf(ev) {
        if (!ev) return '';
        if (ev.code) return ev.code;
        var kc = ev.keyCode;
        for (var code in NAMED) if (NAMED[code][2] === kc) return code;
        if (kc >= 65 && kc <= 90) return 'Key' + String.fromCharCode(kc);
        if (kc >= 48 && kc <= 57) return 'Digit' + String.fromCharCode(kc);
        return '';
    }

    /* ---------- storage ---------- */

    function read(key, fallback) {
        try {
            var v = localStorage.getItem(key);
            return v === null || v === '' ? fallback : v;
        } catch (e) { return fallback; }
    }

    function write(key, value) {
        try {
            if (value === null || value === undefined) localStorage.removeItem(key);
            else localStorage.setItem(key, String(value));
        } catch (e) { /* private mode: the setting just will not stick */ }
    }

    function enabled() { return read(STORE_ON, '0') === '1'; }
    function currentKey() { return read(STORE_KEY, DEFAULT_KEY); }

    /* ---------- hold state ---------- */

    var held = false;
    var heldDoc = null;
    var seen = typeof WeakSet === 'function' ? new WeakSet() : null;
    var timers = [];

    function markSeen(doc) {
        if (!seen) return true;
        if (seen.has(doc)) return false;
        seen.add(doc);
        return true;
    }

    function define(obj, name, value) {
        try {
            Object.defineProperty(obj, name, { configurable: true, get: function () { return value; } });
        } catch (e) {
            try { obj[name] = value; } catch (e2) { /* frozen event, nothing to do */ }
        }
    }

    function makeEvent(doc, win, type, info) {
        var ev = null;
        try {
            ev = new win.KeyboardEvent(type, {
                key: info.key,
                code: info.code,
                bubbles: true,
                cancelable: true,
                composed: true,
                view: win,
                repeat: false
            });
        } catch (e) { ev = null; }

        if (!ev) {
            ev = doc.createEvent('Event');
            ev.initEvent(type, true, true);
        }

        // Read-only on real events, and ignored by the constructor: shadow them.
        define(ev, 'key', info.key);
        define(ev, 'code', info.code);
        define(ev, 'keyCode', info.keyCode);
        define(ev, 'which', info.keyCode);
        define(ev, 'charCode', 0);
        define(ev, 'repeat', false);
        define(ev, 'potatoSynthetic', true);
        return ev;
    }

    function isOurs(ev) {
        return !!(ev && (ev.potatoSynthetic === true || ev.__potatoSprint === true));
    }

    function matches(ev) {
        var info = keyInfo(currentKey());
        if (ev.code) return ev.code === info.code;
        return info.keyCode !== 0 && ev.keyCode === info.keyCode;
    }

    /**
     * Where to dispatch. The canvas is the best target: it sits deepest, so the
     * event bubbles through body, document and window, reaching a listener
     * wherever the client happens to have attached one.
     */
    function targetFor(doc) {
        if (!doc) return null;
        try {
            var canvas = doc.querySelector('canvas');
            if (canvas) return canvas;
            if (doc.body) return doc.body;
        } catch (e) { /* detached document */ }
        return doc;
    }

    function send(doc, type, info) {
        var target = targetFor(doc);
        if (!target || !target.dispatchEvent) return false;
        try {
            target.dispatchEvent(makeEvent(doc, doc.defaultView || window, type, info));
            return true;
        } catch (e) {
            return false;
        }
    }

    function announce() {
        try {
            window.dispatchEvent(new CustomEvent('potato:sprint', { detail: { held: held } }));
        } catch (e) { /* older browsers */ }
    }

    /** The whole feature, in one function. */
    function toggle(doc) {
        var info = keyInfo(currentKey());
        var target = doc || heldDoc;

        if (held) {
            send(heldDoc || target, 'keyup', info);
            held = false;
            heldDoc = null;
        } else {
            if (!target) return false;          // no game window: nothing to hold
            if (!send(target, 'keydown', info)) return false;
            held = true;
            heldDoc = target;
        }
        announce();
        return held;
    }

    /** Let go, if something is being held. Used when the game goes away. */
    function release() {
        if (!held) return false;
        send(heldDoc, 'keyup', keyInfo(currentKey()));
        held = false;
        heldDoc = null;
        announce();
        return true;
    }

    /* ---------- listeners inside the game ---------- */

    function onKeyDown(ev) {
        if (isOurs(ev) || !enabled() || !matches(ev)) return;
        // Never let the game see the tap itself: only our held/let-go pair.
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (ev.repeat) return;
        toggle(ev.currentTarget || ev.target);
    }

    function onKeyUp(ev) {
        if (isOurs(ev) || !enabled() || !matches(ev)) return;
        // The physical release must not end a hold we are keeping alive.
        ev.preventDefault();
        ev.stopImmediatePropagation();
    }

    function attachDocument(doc) {
        if (!doc || !doc.addEventListener) return false;
        if (!markSeen(doc)) return false;
        doc.addEventListener('keydown', onKeyDown, true);
        doc.addEventListener('keyup', onKeyUp, true);

        // Clients drop held keys when they lose focus, so re-assert the hold
        // when the game comes back rather than silently losing the sprint.
        var win = doc.defaultView;
        if (win && !win.__potatoSprintFocus) {
            try {
                win.__potatoSprintFocus = true;
                win.addEventListener('focus', function () {
                    if (held && heldDoc === doc && enabled()) {
                        send(doc, 'keydown', keyInfo(currentKey()));
                    }
                });
            } catch (e) { /* window went away */ }
        }
        return true;
    }

    /** A window's document plus any same-origin frames inside it. */
    function documentsIn(win, depth, out) {
        depth = depth || 0;
        out = out || [];
        if (!win || depth > 3) return out;

        var doc = null;
        try { doc = win.document; } catch (e) { return out; }   // cross-origin
        if (!doc || !doc.documentElement) return out;
        if (out.indexOf(doc) === -1) out.push(doc);

        var frames = [];
        try { frames = doc.querySelectorAll('iframe, frame'); } catch (e) { frames = []; }
        for (var i = 0; i < frames.length; i++) {
            var frameWin = null;
            try { frameWin = frames[i].contentWindow; } catch (e) { frameWin = null; }
            if (frameWin) documentsIn(frameWin, depth + 1, out);
        }
        return out;
    }

    /** Attach to everything reachable; returns how many were new. */
    function sweep(win) {
        var docs = documentsIn(win);
        var added = 0;
        for (var i = 0; i < docs.length; i++) if (attachDocument(docs[i])) added++;
        return added;
    }

    var WATCH_MS = 400;

    /**
     * Follow a game window: attach as soon as its document exists, again if it
     * navigates (about:blank is written into after it opens), and let go of any
     * hold when it closes.
     */
    function watchWindow(win) {
        if (!win) return null;
        sweep(win);
        var blindChecks = 0;
        var warned = false;

        var id = setInterval(function () {
            var closed = false;
            try { closed = !!win.closed; } catch (e) { closed = true; }
            if (closed) {
                clearInterval(id);
                if (held && heldDoc && documentsIn(win).indexOf(heldDoc) !== -1) release();
                return;
            }
            sweep(win);

            // A cross-origin document (blob: in some browsers) cannot be driven.
            // Say so once rather than leaving the user tapping a key that does nothing.
            if (documentsIn(win).length === 0) {
                if (++blindChecks === 3 && !warned) {
                    warned = true;
                    if (typeof window.showToast === 'function') {
                        window.showToast('Sprint toggle cannot reach that game window — launch it in Regular or About:Blank mode.', true);
                    }
                }
            } else {
                blindChecks = 0;
            }
        }, WATCH_MS);
        timers.push(id);
        return id;
    }

    function stopAll() {
        for (var i = 0; i < timers.length; i++) clearInterval(timers[i]);
        timers = [];
    }

    /** Remember every window the launcher opens, without changing how it opens. */
    function wrapOpen(win) {
        if (!win || win.__potatoSprintOpen || typeof win.open !== 'function') return false;
        var nativeOpen = win.open;
        win.__potatoSprintOpen = true;
        win.open = function () {
            var opened = nativeOpen.apply(win, arguments);
            if (opened) watchWindow(opened);
            return opened;
        };
        return true;
    }

    /* ---------- settings screen ---------- */

    var capturing = false;

    function paintKey() {
        var btn = document.getElementById('sprint-key-btn');
        if (!btn) return;
        var info = keyInfo(currentKey());
        btn.classList.remove('is-listening');
        btn.setAttribute('aria-label', 'Sprint key: ' + info.label + '. Click, then press a key.');
        btn.textContent = info.label;
    }

    function startCapture() {
        if (capturing) return;
        capturing = true;
        var btn = document.getElementById('sprint-key-btn');
        if (btn) {
            btn.classList.add('is-listening');
            btn.textContent = 'PRESS A KEY';
        }
        window.addEventListener('keydown', onCapture, true);
    }

    function stopCapture() {
        capturing = false;
        window.removeEventListener('keydown', onCapture, true);
        paintKey();
    }

    function onCapture(ev) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (ev.code === 'Escape' || ev.key === 'Escape') { stopCapture(); return; }
        var code = codeOf(ev);
        stopCapture();
        if (code) setKey(code);
    }

    function setKey(code) {
        var info = keyInfo(code);
        release();                       // do not leave the old key held down
        write(STORE_KEY, info.code);
        paintKey();
        if (typeof window.showToast === 'function') {
            window.showToast('Sprint key: ' + info.label);
        }
        return info;
    }

    function setEnabled(on) {
        write(STORE_ON, on ? '1' : '0');
        if (!on) release();
        var box = document.getElementById('sprint-toggle');
        if (box) box.checked = !!on;
        if (typeof window.showToast === 'function') {
            window.showToast(on
                ? 'Sprint toggle on — tap ' + keyInfo(currentKey()).label + ' to hold sprint.'
                : 'Sprint toggle off');
        }
        return !!on;
    }

    function initSettings() {
        var box = document.getElementById('sprint-toggle');
        if (box) {
            box.checked = enabled();
            box.addEventListener('change', function () { setEnabled(box.checked); });
        }
        var btn = document.getElementById('sprint-key-btn');
        if (btn) {
            paintKey();
            btn.addEventListener('click', startCapture);
        }
    }

    /* ---------- boot ---------- */

    function init() {
        wrapOpen(window);
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initSettings);
        } else {
            initSettings();
        }
    }

    window.SprintToggle = {
        DEFAULT_KEY: DEFAULT_KEY,
        keyInfo: keyInfo,
        codeOf: codeOf,
        enabled: enabled,
        setEnabled: setEnabled,
        currentKey: currentKey,
        setKey: setKey,
        isHeld: function () { return held; },
        heldDocument: function () { return heldDoc; },
        toggle: toggle,
        release: release,
        attachDocument: attachDocument,
        documentsIn: documentsIn,
        sweep: sweep,
        watchWindow: watchWindow,
        stopAll: stopAll,
        wrapOpen: wrapOpen,
        makeEvent: makeEvent,
        paintKey: paintKey,
        init: init,
        _reset: function () { release(); held = false; heldDoc = null; stopAll(); }
    };

    init();
})();
