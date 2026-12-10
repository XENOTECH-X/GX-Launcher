/* ============================================================
   SHELL.JS — the launcher's tabs, without the page reloads
   ------------------------------------------------------------
   Home, Versions, Browse, Wardrobe and Settings all live inside
   index.html as `.view` panels. This file swaps them from the URL
   hash, so pressing a top-bar tab never reloads the page.

     #/home   #/versions   #/browse   #/wardrobe   #/settings[/tab]

   The bare hashes the settings screen used to write (#appearance,
   #network, ...) still resolve to the matching settings tab, so old
   links keep working.
   ============================================================ */
(function () {
    'use strict';

    /* route -> which panel to show, which page classes #home needs, title */
    var ROUTES = {
        home:     { view: 'home',     classes: [],                                 title: 'potato-Launcher' },
        versions: { view: 'home',     classes: [],                                 title: 'Versions · potato-Launcher' },
        browse:   { view: 'browse',   classes: ['settings-page', 'browse-page'],   title: 'Browse · potato-Launcher' },
        wardrobe: { view: 'wardrobe', classes: ['settings-page', 'wardrobe-page'], title: 'Wardrobe · potato-Launcher' },
        settings: { view: 'settings', classes: ['settings-page'],                  title: 'Settings · potato-Launcher' }
    };

    /* the page-level classes settings.css / browse.css / wardrobe.css scope off */
    var PAGE_CLASSES = ['settings-page', 'browse-page', 'wardrobe-page'];
    var SETTINGS_TABS = { launcher: 1, appearance: 1, network: 1, ingame: 1, about: 1 };

    var current = { route: 'home', tab: null };
    var applying = false;
    var lastSettingsTab = 'launcher';

    /* ---------- url <-> route ---------- */

    function parse(hash) {
        var raw = String(hash == null ? location.hash : hash).replace(/^#\/?/, '').replace(/^!/, '');
        var bits = raw.split('/');
        var name = (bits[0] || '').trim();
        var tab = (bits[1] || '').trim() || null;

        if (ROUTES[name]) {
            if (name === 'settings' && !SETTINGS_TABS[tab]) tab = null;
            return { route: name, tab: tab };
        }
        /* old settings deep links: index.html#appearance */
        if (SETTINGS_TABS[name]) return { route: 'settings', tab: name };
        return { route: 'home', tab: null };
    }

    function href(route, tab) {
        return '#/' + route + (tab ? '/' + tab : '');
    }

    function setUrl(url, mode) {
        try {
            if (mode === 'push' && history.pushState) history.pushState(null, '', url);
            else if (history.replaceState) history.replaceState(null, '', url);
            else location.hash = url;
        } catch (e) {
            try { location.hash = url; } catch (e2) { /* ignore */ }
        }
    }

    /* ---------- apply a route ---------- */

    function apply(route, tab) {
        var conf = ROUTES[route] || ROUTES.home;
        var home = document.getElementById('home');
        if (!home) return;

        applying = true;
        try {
            PAGE_CLASSES.forEach(function (cls) { home.classList.remove(cls); });
            conf.classes.forEach(function (cls) { home.classList.add(cls); });

            document.querySelectorAll('.view').forEach(function (view) {
                view.hidden = view.getAttribute('data-view') !== conf.view;
            });

            /* the versions sheet is an overlay on top of the home screen */
            if (typeof setVersionsOpen === 'function') setVersionsOpen(route === 'versions');

            document.querySelectorAll('.topnav-item').forEach(function (item) {
                var on = item.getAttribute('data-route') === route;
                item.classList.toggle('is-active', on);
                if (on) item.setAttribute('aria-current', 'page');
                else item.removeAttribute('aria-current');
            });

            if (document.title !== conf.title) document.title = conf.title;

            if (conf.view === 'settings') {
                /* coming back to Settings should land on the tab you left */
                if (tab) lastSettingsTab = tab;
                if (typeof openSettingsTab === 'function') openSettingsTab(tab || lastSettingsTab);
            }

            current = { route: route, tab: tab || null };
        } finally {
            applying = false;
        }
    }

    /* ---------- public navigation ---------- */

    /* navigate and leave a history entry */
    function shellGo(route, tab) {
        if (!ROUTES[route]) route = 'home';
        var url = href(route, tab);
        if (location.hash !== url) setUrl(url, 'push');
        apply(route, tab);
    }

    /* the parts that move the versions sheet on their own (drag gesture,
       open/close buttons) tell us what they did — no history entry, and
       only while we are on a route the sheet belongs to */
    function shellSyncRoute(route) {
        if (applying) return;
        if (current.route !== 'versions' && current.route !== 'home') {
            /* the sheet was opened from another tab: go home and show it */
            if (route === 'versions') shellGo('versions');
            return;
        }
        var url = href(route);
        if (location.hash !== url) setUrl(url, 'replace');
        current = { route: route, tab: null };
    }

    /* keep the hash and the screen in step from now on */
    function shellStart() {
        var first = parse();
        /* tidy old / partial hashes, but leave a plain visit hash-free */
        if (location.hash) {
            var canonical = href(first.route, first.tab);
            if (location.hash !== canonical) setUrl(canonical, 'replace');
        }
        apply(first.route, first.tab);
    }

    window.addEventListener('hashchange', function () {
        var next = parse();
        if (next.route === current.route && next.tab === current.tab) return;
        apply(next.route, next.tab);
    });

    window.addEventListener('popstate', function () {
        var next = parse();
        if (next.route === current.route && next.tab === current.tab) return;
        apply(next.route, next.tab);
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', shellStart);
    } else {
        shellStart();
    }

    window.shellGo = shellGo;
    window.shellSyncRoute = shellSyncRoute;
    window.shellApplyRoute = apply;
    window.shellCurrentRoute = function () { return current.route; };
})();
