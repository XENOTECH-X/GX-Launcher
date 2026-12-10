/* Potato's Forge modpack loader.
 *
 * How a Forge-modded Eaglercraft build takes its mod list, from EaglerModpack's
 * own README (the same contract Chromium Client uses with #mods=):
 *
 *     window.eaglercraftXOpts.mods = ["melonlib", "create", "jei", "waila"]
 *
 * and, importantly:
 *
 *     "if the array does not exist (which it doesn't by default) the game will
 *      automatically loads every mod"
 *
 * So there are THREE states, not two, and they are not interchangeable:
 *
 *     all    - no `mods` key at all  -> the build loads every mod it ships
 *     none   - `mods: []`            -> the build loads none
 *     subset - `mods: [ids...]`      -> exactly those
 *
 * Collapsing "none" into "all" is a real bug: unchecking every box would load
 * everything. The selection is applied by trapping the build's assignment of
 * window.eaglercraftXOpts, so it is on the object before the build reads it.
 *
 * The transform is pure, so it can be tested without a browser.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.ForgeModpack = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    function normalise(mods) {
        if (typeof mods === 'string') mods = mods.split(',');
        if (!Array.isArray(mods)) return [];
        var seen = {};
        var out = [];
        mods.forEach(function (m) {
            var id = String(m == null ? '' : m).trim();
            if (!id || seen[id]) return;
            seen[id] = true;
            out.push(id);
        });
        return out;
    }

    /**
     * { mode: 'all' | 'none' | 'subset', mods: [...] } — anything missing is
     * inferred: a non-empty list means subset, no list means all.
     */
    function selection(value) {
        if (value == null) return { mode: 'all', mods: [] };
        if (Array.isArray(value) || typeof value === 'string') {
            var list = normalise(value);
            return { mode: list.length ? 'subset' : 'all', mods: list };
        }
        var mode = String(value.mode || '').toLowerCase();
        var mods = normalise(value.mods);
        if (mode === 'none') return { mode: 'none', mods: [] };
        if (mode === 'subset') return { mode: mods.length ? 'subset' : 'none', mods: mods };
        return { mode: 'all', mods: mods };
    }

    /* JSON with no way to break out of the injected <script> */
    function literal(value) {
        return JSON.stringify(value)
            .replace(/</g, '\\u003c')
            .replace(/>/g, '\\u003e')
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029');
    }

    function injectionScript(sel) {
        /* no '</script>' may appear in the injected source, or the tag would end
           early; this string is built without one */
        return '<script>/* potato: force the Forge modpack mod selection */' +
            '(function(){' +
            'var MODE=' + literal(sel.mode) + ',LIST=' + literal(sel.mods) + ';' +
            'var apply=function(o){' +
            'if(!o||typeof o!=="object")return o;' +
            'try{' +
            'if(MODE==="all"){delete o.mods;}' +
            'else if(MODE==="none"){o.mods=[];}' +
            'else{o.mods=LIST.slice();}' +
            '}catch(e){}' +
            'return o;' +
            '};' +
            'var current=null,trapped=false;' +
            'try{Object.defineProperty(window,"eaglercraftXOpts",{configurable:true,enumerable:true,' +
            'get:function(){return current;},' +
            'set:function(v){current=apply(v);}});trapped=true;}catch(e){}' +
            'window.__potatoSelection={mode:MODE,mods:LIST.slice()};' +
            'if(!trapped){' +
            'addEventListener("DOMContentLoaded",function(){try{apply(window.eaglercraftXOpts);}catch(e){}});}' +
            'addEventListener("load",function(){try{apply(window.eaglercraftXOpts);}catch(e){}});' +
            '})();<\/script>';
    }

    /**
     * Put the selection into a build's HTML, right after <head> opens, so the
     * trap exists before any of the build's own scripts run.
     */
    function inject(html, value) {
        var sel = selection(value);
        var text = String(html == null ? '' : html);
        /* "all" is the build's own default; touching the file would only risk
           changing it */
        if (sel.mode === 'all' && !sel.mods.length) return text;
        var script = injectionScript(sel);
        var m = /<head[^>]*>/i.exec(text);
        if (m) {
            var at = m.index + m[0].length;
            return text.slice(0, at) + script + text.slice(at);
        }
        /* no <head>: before the first script is the only safe place */
        var s = /<script/i.exec(text);
        if (s) return text.slice(0, s.index) + script + text.slice(s.index);
        return script + text;
    }

    /* kept for callers that only have a list */
    function injectMods(html, mods) {
        return inject(html, selection(mods));
    }

    /* the same selection can arrive in a link, as #mods=a,b or #mods=none */
    function modsFromHash(hash) {
        var h = String(hash || '').replace(/^#/, '');
        var m = /(?:^|&)mods=([^&]*)/.exec(h);
        if (!m) return { mode: 'all', mods: [] };
        var raw;
        try { raw = decodeURIComponent(m[1]); } catch (e) { raw = m[1]; }
        if (String(raw).trim().toLowerCase() === 'none') return { mode: 'none', mods: [] };
        if (String(raw).trim().toLowerCase() === 'all') return { mode: 'all', mods: [] };
        return selection(raw);
    }

    return {
        inject: inject,
        injectMods: injectMods,
        normalise: normalise,
        selection: selection,
        modsFromHash: modsFromHash
    };
});
