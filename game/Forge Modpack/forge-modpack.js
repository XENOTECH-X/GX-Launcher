/* Potato's Forge modpack loader.
 *
 * How a Forge-modded Eaglercraft build takes its mod list (from the EaglerModpack
 * 1.12.2 README, and the same contract Chromium Client uses with #mods=):
 *
 *     window.eaglercraftXOpts.mods = ["melonlib", "create", "jei", "waila"]
 *
 * The build sets its own eaglercraftXOpts inline, so the list has to be pushed in
 * *before* it boots. This injects a script directly after the build's <head>
 * that traps the assignment of window.eaglercraftXOpts and adds `mods` to
 * whatever object the build assigns. Nothing in the build is modified otherwise,
 * so a build that ignores `mods` still runs — it just runs with its defaults.
 *
 * The injection is a pure string transform so it can be tested without a browser.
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

    /* JSON with no way to break out of the injected <script> */
    function literal(value) {
        return JSON.stringify(value)
            .replace(/</g, '\\u003c')
            .replace(/>/g, '\\u003e')
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029');
    }

    function injectionScript(mods) {
        var list = literal(mods);
        /* no '</script>' may appear in the injected source, or the tag would end
           early; the string is built without one */
        return '<script>/* potato: force the Forge modpack mod list */' +
            '(function(){' +
            'var m=' + list + ';' +
            'if(!m.length)return;' +
            'var merge=function(o){if(o&&typeof o==="object")o.mods=m.slice();return o;};' +
            'var current=null,blocked=false;' +
            'try{Object.defineProperty(window,"eaglercraftXOpts",{configurable:true,enumerable:true,' +
            'get:function(){return current;},' +
            'set:function(v){current=merge(v);}});}catch(e){blocked=true;}' +
            'window.__potatoMods=m;' +
            'if(blocked){' +
            'addEventListener("DOMContentLoaded",function(){try{merge(window.eaglercraftXOpts);}catch(e){}});' +
            'addEventListener("load",function(){try{merge(window.eaglercraftXOpts);}catch(e){}});}' +
            '})();<\/script>';
    }

    /**
     * Put the mod list into a build's HTML, right after <head> opens, so the
     * trap is installed before any of the build's own scripts run.
     */
    function injectMods(html, mods) {
        var list = normalise(mods);
        var text = String(html == null ? '' : html);
        if (!list.length) return text;
        var script = injectionScript(list);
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

    /* the same selection can arrive in a link, as #mods=a,b */
    function modsFromHash(hash) {
        var h = String(hash || '').replace(/^#/, '');
        var m = /(?:^|&)mods=([^&]*)/.exec(h);
        if (!m) return [];
        try { return normalise(decodeURIComponent(m[1])); } catch (e) { return normalise(m[1]); }
    }

    return { injectMods: injectMods, normalise: normalise, modsFromHash: modsFromHash };
});
