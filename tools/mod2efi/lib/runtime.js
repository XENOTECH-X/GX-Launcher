/* The JavaScript runtime the emitted mod runs on.

   The translated bodies are stack machines: they push, pop, call, and move
   fields around. This file supplies the world they run in:

     - CALL / GET / SET / NEWINST  resolve the mod's own classes first, then a
       small Java standard library written in JS, then ModAPI.reflect.
     - Overlay  a canvas over the game canvas, so HUD drawing has somewhere to
       go. Forge's draw calls are routed into it by name (DRAW below).
     - a Forge event shim, so a body that expected getType()/getPhase()/player
       sees something sensible when it is driven from an EFI event.

   Everything here is emitted into mod.js; nothing is required at runtime. */

const BRIDGE = String.raw`/* --- runtime bridge -------------------------------------------------------
   The translated bodies reach the game through CALL / GET / SET / NEWINST.
   Resolution order: the mod's own translated methods (OWN), the Java standard
   library below, then ModAPI.reflect by readable class name and short member
   name. WIRING is the override table: pin a call here if it resolves to the
   wrong thing, or if the bridge cannot see it at all. */
var SELF = {};           // stands in for the Java object a handler was a method of
var STATICS = {};        // static fields of the mod's own classes
var WARNED = {};
var CLASSES = {};
var OWN = {};            // "class#method" -> [{ arity, isStatic, fn }]
var CLINIT = [];         // static initialisers, run once at bootstrap
var WIRING = {};         // the override table

function warn(what) { if (!WARNED[what]) { WARNED[what] = 1; console.warn("[mod] " + what); } }
/* A body that throws is reported once and then quietly skipped. Retrying it
   every frame both floods the console and stalls the frame loop, and a stalled
   frame loop is what makes this client report a stuck world load. */
/* The client calls frame listeners from inside Minecraft.runTick with no
   try/catch of its own, so anything thrown out of one stops the tick — the game
   stops advancing and the loading screen never finishes. Bodies are guarded
   individually; this guards what is left. */
function frameFailed(err, where) {
    if (!WARNED["frame:" + where]) {
        WARNED["frame:" + where] = 1;
        console.warn("[mod] frame listener (" + where + ") failed and was skipped: "
            + (err && err.message ? err.message : err));
    }
}

/* How long the overlay may spend inside one frame's listener. The client runs
   these before its own tick, so an overlay that takes too long is felt as a
   frozen game rather than a slow HUD. */
var FRAME_BUDGET_MS = 8;
function nowMs() {
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
}
function Overdue(start) {
    if (nowMs() - start < FRAME_BUDGET_MS) return false;
    if (!WARNED["overdue"]) {
        WARNED["overdue"] = 1;
        console.warn("[mod] the overlay took longer than " + FRAME_BUDGET_MS
            + "ms in one client frame — the rest of that frame was skipped");
    }
    return true;
}

function failed(where, err) {
    if (!WARNED["fail:" + where]) {
        WARNED["fail:" + where] = 1;
        console.warn("[mod] " + where + " threw and will be skipped: " + (err && err.message ? err.message : err));
    }
}
function U(v) { return (v && typeof v === "object" && "__init" in v) ? v.__init : v; }

/* --- the Java standard library the bytecode expects ---------------------- */
var JAVA = {};
function def(name, ctor, methods, statics) {
    JAVA[name] = { ctor: ctor, methods: methods || {}, statics: statics || {} };
}
def("java.lang.StringBuilder", function () { this.b = ""; }, {
    append: function (x) { this.b += String(U(x)); return this; },
    toString: function () { return this.b; },
    length: function () { return this.b.length; },
    charAt: function (i) { return this.b.charAt(i); },
    reverse: function () { this.b = this.b.split("").reverse().join(""); return this; },
    setLength: function (n) { this.b = this.b.slice(0, n); }
});
def("java.lang.StringBuffer", JAVA["java.lang.StringBuilder"].ctor, JAVA["java.lang.StringBuilder"].methods);
def("java.util.ArrayList", function () { this.a = []; }, {
    add: function (x) { this.a.push(U(x)); return true; },
    get: function (i) { return this.a[i]; },
    set: function (i, v) { this.a[i] = U(v); return v; },
    size: function () { return this.a.length; },
    isEmpty: function () { return !this.a.length; },
    remove: function (i) { return this.a.splice(i, 1)[0]; },
    clear: function () { this.a.length = 0; },
    contains: function (x) { return this.a.indexOf(U(x)) !== -1; }
});
def("java.util.HashMap", function () { this.m = {}; }, {
    put: function (k, v) { var had = this.m[String(U(k))]; this.m[String(U(k))] = U(v); return had; },
    get: function (k) { var v = this.m[String(U(k))]; return v === undefined ? null : v; },
    remove: function (k) { var v = this.m[String(U(k))]; delete this.m[String(U(k))]; return v; },
    containsKey: function (k) { return String(U(k)) in this.m; },
    size: function () { return Object.keys(this.m).length; },
    clear: function () { this.m = {}; },
    keySet: function () { return Object.keys(this.m); },
    values: function () { return Object.keys(this.m).map(function (k) { return this.m[k]; }.bind(this)); }
});
def("java.util.Random", function () { }, {
    nextInt: function (n) { return n === undefined ? (Math.random() * 0x7fffffff) | 0 : (Math.random() * n) | 0; },
    nextFloat: function () { return Math.random(); },
    nextDouble: function () { return Math.random(); },
    nextBoolean: function () { return Math.random() < 0.5; }
});
/* java.lang.Math, java.lang.Float and friends are pure functions */
def("java.lang.Math", null, {}, {
    abs: Math.abs, max: Math.max, min: Math.min, floor: Math.floor, ceil: Math.ceil,
    round: function (x) { return Math.round(x); }, sqrt: Math.sqrt, pow: Math.pow,
    sin: Math.sin, cos: Math.cos, tan: Math.tan, atan2: Math.atan2, log: Math.log,
    exp: Math.exp, signum: function (x) { return x > 0 ? 1 : (x < 0 ? -1 : 0); },
    random: Math.random, toRadians: function (d) { return d * Math.PI / 180; }
});
def("java.lang.Float", null, {
    floatValue: function () { return Number(this.v); }, doubleValue: function () { return Number(this.v); },
    intValue: function () { return Math.trunc(this.v); }, equals: function (o) { return U(o) && U(o).v === this.v; }
}, { valueOf: function (x) { return { v: Number(x) }; }, parseFloat: parseFloat, isNaN: isNaN });
def("java.lang.Integer", null, {
    intValue: function () { return this.v | 0; }, floatValue: function () { return this.v; },
    doubleValue: function () { return this.v; }
}, { valueOf: function (x) { return { v: x | 0 }; }, parseInt: parseInt, toString: function (x) { return String(x); } });
def("java.lang.Boolean", null, { booleanValue: function () { return this.v; } },
    { valueOf: function (x) { return { v: !!x }; }, toString: function (x) { return String(x); } });
def("java.lang.String", null, {
    length: function () { return String(this.v).length; },
    equals: function (o) { return String(U(o) && U(o).v !== undefined ? U(o).v : U(o)) === String(this.v); },
    equalsIgnoreCase: function (o) { return String(U(o) && U(o).v !== undefined ? U(o).v : U(o)).toLowerCase() === String(this.v).toLowerCase(); },
    charAt: function (i) { return String(this.v).charAt(i); },
    substring: function (a, b) { return String(this.v).substring(a, b); },
    isEmpty: function () { return !String(this.v).length; },
    indexOf: function (s) { return String(this.v).indexOf(String(U(s))); },
    contains: function (s) { return String(this.v).indexOf(String(U(s))) !== -1; },
    toLowerCase: function () { return String(this.v).toLowerCase(); },
    toUpperCase: function () { return String(this.v).toUpperCase(); },
    split: function (s) { return { a: String(this.v).split(String(U(s))) }; },
    trim: function () { return String(this.v).trim(); },
    toString: function () { return String(this.v); }
}, { valueOf: function (x) { return { v: String(U(x)) }; }, format: function () { return ""; } });
def("java.lang.System", null, {}, {
    currentTimeMillis: function () { return Date.now(); },
    nanoTime: function () { return Date.now() * 1e6; },
    arraycopy: function (src, a, dst, b, n) {
        for (var i = 0; i < n; i++) dst[b + i] = src[a + i];
    }
});
def("java.text.DecimalFormat", function (p) { this.p = p || "0"; }, {
    format: function (x) {
        x = Number(x);
        var dec = (String(this.p).split(".")[1] || "").length;
        return dec ? x.toFixed(dec) : String(Math.round(x));
    }
});
def("java.util.Objects", null, {}, {
    requireNonNull: function (x) { return U(x); },
    equals: function (a, b) { return U(a) === U(b); },
    hashCode: function (x) { return 0; }
});

/* --- the overlay ----------------------------------------------------------
   A canvas over the game, sized to it. Forge draws with GL that Eaglercraft
   does not expose, so the draw calls in DRAW below are routed here instead:
   a HUD that drew sprites and text ends up drawing sprites and text. */
var Overlay = (function () {
    var cv = null, ctx = null, cur = null, type = "FOOD", hostEl = null;

    function host() {
        if (typeof document === "undefined") return null;
        return document.getElementById("game") || document.querySelector("canvas") || document.body;
    }
    function ensure() {
        if (ctx && cv && cv.parentNode) return true;
        hostEl = host();
        if (!hostEl || typeof document.createElement !== "function") return false;
        cv = document.createElement("canvas");
        cv.id = "mod-overlay";
        cv.style.position = "absolute";
        cv.style.left = (hostEl.offsetLeft || 0) + "px";
        cv.style.top = (hostEl.offsetTop || 0) + "px";
        cv.style.pointerEvents = "none";
        cv.style.zIndex = "2";
        (hostEl.parentNode || document.body).appendChild(cv);
        ctx = cv.getContext("2d");
        return !!ctx;
    }
    function size() {
        var w = (hostEl && (hostEl.offsetWidth || hostEl.width)) || 854;
        var h = (hostEl && (hostEl.offsetHeight || hostEl.height)) || 480;
        if (cv && cv.width !== w) { cv.width = w; }
        if (cv && cv.height !== h) { cv.height = h; }
        return { w: w, h: h };
    }
    var rgba = function (v) {
        if (v === null || v === undefined) return "rgba(255,150,40,0.55)";
        if (typeof v === "string") return v;
        var n = v >>> 0;
        var a = ((n >>> 24) & 255) / 255;
        if (a === 0) a = 1;
        return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
    };
    return {
        begin: function () {
            if (!ensure()) return;
            hostEl = host();
            var s = size();
            ctx.clearRect(0, 0, s.w, s.h);
            cur = null;
        },
        end: function () { },
        type: function () { return type; },
        setType: function (t) { type = t; },
        w: function () { ensure(); return size().w; },
        h: function () { ensure(); return size().h; },
        color: function (r, g, b, a) {
            var al = (a === undefined ? 1 : Math.max(0, Math.min(1, a)));
            cur = { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255), a: Math.max(al, 0.35) };
        },
        reset: function () { cur = null; },
        fill: function (x, y, w, h, colour) {
            if (!ensure()) return;
            if (!(w > 0) || !(h > 0)) return;
            ctx.fillStyle = colour !== undefined ? rgba(colour)
                : (cur ? "rgba(" + cur.r + "," + cur.g + "," + cur.b + "," + cur.a + ")" : "rgba(255,150,40,0.55)");
            ctx.fillRect(x, y, w, h);
        },
        text: function (x, y, str, colour) {
            if (!ensure()) return String(str === undefined ? "" : str).length * 6;
            str = String(str === undefined ? "" : str);
            ctx.font = "12px monospace";
            ctx.fillStyle = colour !== undefined ? rgba(colour)
                : (cur ? "rgba(" + cur.r + "," + cur.g + "," + cur.b + ",1)" : "#ffffff");
            ctx.fillText(str, x, y + 10);
            return ctx.measureText(str).width;
        },
        textCentered: function (x, y, str, colour) {
            if (!ensure()) return;
            ctx.font = "12px monospace";
            var w = ctx.measureText(String(str)).width;
            this.text(x - w / 2, y, str, colour);
        },
        width: function (str) {
            if (!ensure()) return String(str).length * 6;
            ctx.font = "12px monospace";
            return ctx.measureText(String(str)).width;
        }
    };
})();

/* --- compiled Minecraft names -------------------------------------------
   1.12.2 mods are compiled against srg names: func_73729_b, not
   drawTexturedModalRect. Every resolved name is mapped through here first, so
   a jar built against obfuscated names still finds its way to the overlay and
   to readable reflect members. */
var ALIAS = {
    /* drawing */
    "func_73729_b": "drawTexturedModalRect", "func_175174_a": "drawTexturedModalRect",
    "func_175063_a": "drawStringWithShadow", "func_78256_a": "getStringWidth",
    "func_73734_a": "drawRect", "func_152344_a": "addScheduledTask",
    "func_179094_E": "glPushMatrix", "func_179121_F": "glPopMatrix",
    "func_175185_a": "drawTexturedModalRect", "func_73732_a": "drawCenteredString",
    "func_73731_b": "drawString", "func_78276_b": "drawString",
    "func_73733_a": "drawGradientRect", "func_78329_b": "drawGradientRect",
    /* GL state */
    "func_179131_c": "color", "func_179124_c": "color", "func_179147_l": "enableBlend",
    "func_179084_k": "disableBlend", "func_179112_b": "tryBlendFuncSeparate",
    "func_179090_x": "disableTexture2D", "func_179091_c": "enableTexture2D",
    "func_179097_i": "disableDepth", "func_179098_w": "enableTexture2D",
    /* textures */
    "func_110434_K": "getTextureManager", "func_110577_a": "bindTexture",
    /* the client and the player */
    "func_71410_x": "getMinecraft", "func_175178_u": "getItem",
    "func_71024_bL": "getFoodStats", "func_184614_ca": "getHeldItemMainhand",
    "func_184592_cb": "getHeldItemOffhand", "func_110124_au": "getUniqueID",
    "func_70093_af": "isSneaking", "func_70644_a": "isPotionActive",
    /* food */
    "func_75115_e": "getSaturationLevel", "func_75116_a": "getFoodLevel",
    "func_75119_b": "setSaturationLevel", "func_75120_b": "setFoodSaturationLevel",
    /* screens and items */
    "func_78326_a": "getScaledWidth", "func_78328_b": "getScaledHeight",
    "func_190926_b": "isEmpty", "func_77973_b": "getItem",
    "func_150905_g": "getHealAmount", "func_150906_h": "getSaturationModifier",
    "func_76220_a": "getIconIndex", "func_77952_i": "getMetadata",
    "func_76143_f": "ceil",
    /* events */
    "func_110670_b": "getPhase", "func_110670_a": "getPhase"
};
function READABLE(name) {
    return Object.prototype.hasOwnProperty.call(ALIAS, name) ? ALIAS[name] : name;
}

/* which raw GL / Gui call in the bytecode means which overlay operation */
var DRAW = {
    "drawTexturedModalRect": function (g, x, y, u, v, w, h) { Overlay.fill(x, y, w, h); },
    "drawTexturedRect": function (g, x, y, w, h) { Overlay.fill(x, y, w, h); },
    "drawRect": function (g, x1, y1, x2, y2, colour) { Overlay.fill(x1, y1, x2 - x1, y2 - y1, colour); },
    "drawGradientRect": function (g, x1, y1, x2, y2, c1) { Overlay.fill(x1, y1, x2 - x1, y2 - y1, c1); },
    "drawString": function (f, str, x, y, colour) { return Overlay.text(x, y, str, colour); },
    "getStringWidth": function (f, str) { return Overlay.width(str); },
    /* one game thread: a task scheduled for "later" is now */
    "addScheduledTask": function (mc, task) { if (typeof task === "function") task(); return null; },
    "drawStringWithShadow": function (f, str, x, y, colour) { return Overlay.text(x, y, str, colour); },
    "drawCenteredString": function (f, str, x, y, colour) { Overlay.textCentered(x, y, str, colour); return Overlay.width(str); },
    "color": function (g, r, gg, b, a) { Overlay.color(r, gg, b, a); },
    "glColor4f": function (g, r, gg, b, a) { Overlay.color(r, gg, b, a); },
    "glColor3f": function (g, r, gg, b) { Overlay.color(r, gg, b, 1); },
    "glPushAttrib": function () { }, "glPopAttrib": function () { },
    "glPushMatrix": function () { }, "glPopMatrix": function () { },
    "enableBlend": function () { }, "disableBlend": function () { },
    "enableTexture2D": function () { }, "disableTexture2D": function () { },
    "enableAlpha": function () { }, "disableAlpha": function () { },
    "bindTexture": function () { }, "glDisable": function () { }, "glEnable": function () { },
    "glBlendFunc": function () { }, "tryBlendFuncSeparate": function () { }
};

/* Things the client host provides but no Java class owns. Returning the safe
   answer beats returning undefined: a guard such as if (Keyboard.isKeyDown(k))
   treats undefined as false anyway, but a call that must return a number would
   turn the caller's arithmetic into NaN. */
var HOST = {
    "org.lwjgl.input.Keyboard": {
        isKeyDown: function () { return false; },
        getKeyName: function () { return ""; },
        getEventKey: function () { return 0; },
        getKeyIndex: function () { return -1; }
    },
    "org.lwjgl.input.Mouse": {
        isButtonDown: function () { return false; },
        getX: function () { return 0; }, getY: function () { return 0; },
        getDX: function () { return 0; }, getDY: function () { return 0; },
        getDWheel: function () { return 0; }
    }
};

/* GL state setters. The overlay canvas does not share GL state, so they have
   nothing to do here; running them as no-ops keeps a body that brackets its
   drawing with push/pop working even for the ones not worth naming */
var GL_STATE_CLASSES = { GlStateManager: 1, RenderHelper: 1, RenderSystem: 1, OpenGlHelper: 1 };

/* --- resolution ---------------------------------------------------------- */
/* A field declared as an interface (Map, List, Set) holds the concrete shim,
   but the bytecode names the interface, so the interface needs to resolve to
   the same methods. Without this, holder.get(k) on a HashMap returns undefined
   because java.util.Map is not a class this runtime knows. */
function aliasJava(name, target) {
    var t = JAVA[target];
    def(name, t.ctor, t.methods, t.statics);
}
aliasJava("java.util.Map", "java.util.HashMap");
aliasJava("java.util.Set", "java.util.HashMap");
aliasJava("java.util.List", "java.util.ArrayList");
aliasJava("java.util.Collection", "java.util.ArrayList");
aliasJava("java.util.AbstractMap", "java.util.HashMap");
aliasJava("java.util.AbstractList", "java.util.ArrayList");
function JAVA_CLASS(name) {
    var j = JAVA[name];
    if (!j) return null;
    var wrap = function (fns) {
        var o = {};
        Object.keys(fns).forEach(function (k) { o[k] = { methodNameShort: k, method: fns[k] }; });
        return o;
    };
    var out = { staticMethods: wrap(j.statics), methods: wrap(j.methods), constructors: j.ctor ? [j.ctor] : [] };
    JAVA[name + "#shape"] = out;
    return out;
}
function CLASS(jvm) {
    if (jvm in CLASSES) return CLASSES[jvm];
    var c = JAVA_CLASS(jvm);
    if (!c) {
        try { c = ModAPI.reflect.getClassById(jvm); } catch (e) { c = null; }
        if (!c) { try { c = ModAPI.reflect.getClassByName(jvm.split(".").pop()); } catch (e) { c = null; } }
    }
    CLASSES[jvm] = c;
    return c;
}
function POOL(c) {
    var out = [];
    if (!c) return out;
    ["methods", "staticMethods", "instanceMethods", "constructors"].forEach(function (bag) {
        var b = c[bag];
        if (!b) return;
        if (Array.isArray(b)) { b.forEach(function (x) { out.push(x); }); return; }
        Object.keys(b).forEach(function (k) { if (b[k]) out.push(b[k]); });
    });
    return out;
}
function METHOD(c, name, argc) {
    var exact = null, loose = null;
    POOL(c).forEach(function (m) {
        var short = m && (m.methodNameShort || m.name || m.methodName);
        if (short !== name) return;
        var fn = m.method || m.fn || (typeof m === "function" ? m : null);
        if (!fn) return;
        if (fn.length === argc) { exact = exact || fn; } else if (!loose) { loose = fn; }
    });
    return exact || loose;
}
function OWN_PICK(list, argc) {
    if (!list) return null;
    var loose = null;
    for (var i = 0; i < list.length; i++) {
        if (list[i].arity === argc) return list[i];
        if (!loose) loose = list[i];
    }
    return loose;
}
function CALL(id, args, isStatic) {
    var hash = id.indexOf("#");
    var owner = id.slice(0, hash), name = id.slice(hash + 1);
    if (WIRING[id]) return WIRING[id].apply(null, args.map(U));

    var recv = isStatic ? null : U(args[0]);
    var rest = (isStatic ? args : args.slice(1)).map(U);

    /* the mod's own methods, linked straight to their translated bodies */
    var mine = OWN_PICK(OWN[id], rest.length);
    if (mine) {
        return mine.isStatic
            ? mine.fn.apply(null, rest)
            : mine.fn.apply(null, [recv].concat(rest));
    }

    /* a draw call: Eaglercraft has no GL, the overlay does.
       The name is mapped first, so a jar compiled against srg names
       (func_73729_b) draws just like one compiled against readable ones.
       own properties only — Object.prototype.toString lives on every object
       literal, and a method named toString would otherwise hit it */
    var readable = READABLE(name);
    if (Object.prototype.hasOwnProperty.call(DRAW, readable)) {
        return DRAW[readable].apply(null, [recv].concat(rest));
    }

    /* a method the object carries itself — an event shim, a message, a list.
       own properties only, so Object.prototype.toString and friends cannot
       shadow a Java method of the same name */
    if (recv && Object.prototype.hasOwnProperty.call(recv, name)
        && typeof recv[name] === "function") return recv[name].apply(recv, rest);

    var host = HOST[owner.replace(/\//g, ".")];
    if (host && typeof host[readable] === "function") return host[readable].apply(null, rest);

    /* a GL state call nobody mapped: it has nothing to do on a canvas, and this
       client has no such class either — both reasons to stay quiet */
    var simpleOwner = owner.slice(Math.max(owner.lastIndexOf("."), owner.lastIndexOf("$"), owner.lastIndexOf("/")) + 1);
    if (GL_STATE_CLASSES[simpleOwner]) return undefined;

    var c = CLASS(owner);
    if (!c) {
        /* the useful half of the message: the client has no such class, so no
           amount of wiring in this file can supply it */
        warn("unresolved: " + id + " — this client exposes no class " + owner);
        return undefined;
    }
    var fn = METHOD(c, name, rest.length);
    if (!fn && readable !== name) fn = METHOD(c, readable, rest.length);
    if (fn) {
        /* calling an instance method on a field that was never set: Java would
           throw, but throwing here loses the rest of the body. Report once and
           let the body continue with undefined, the way a null guard would. */
        if (!isStatic && recv == null) {
            warn("null receiver: " + id + " (a field it was read from is unset)");
            return undefined;
        }
        return fn.apply(recv, rest);
    }

    warn("unresolved: " + id + " — " + owner + " has no method " + readable + " taking " + rest.length + " argument(s)");
    return undefined;
}
function NEWMARK(owner) { return { __new: owner }; }
/* Java arrays are fixed-size and pre-filled; holes would read as undefined */
/* new int[3][4][5] — the sizes arrive on the stack, outermost first.
   (No backticks in this file: it is a template literal.) */
function MULTINEWARRAY(sizes) {
    function build(d) {
        var n = sizes[d] | 0;
        if (n <= 0) return [];
        var a = new Array(n);
        for (var i = 0; i < n; i++) a[i] = (d + 1 < sizes.length) ? build(d + 1) : 0;
        return a;
    }
    return build(0);
}

function NEWARRAY(n, fill) {
    n = n | 0;
    if (!(n > 0)) return [];
    var a = new Array(n);
    for (var i = 0; i < n; i++) a[i] = fill === undefined ? 0 : fill;
    return a;
}
function NEWINST(owner, args) {
    var mine = OWN_PICK(OWN[owner + "#<init>"], args.length);
    if (mine) { var obj = {}; mine.fn.apply(null, [obj].concat(args.map(U))); return obj; }
    var c = CLASS(owner), want = args.length, pick = null;
    var list = (c && c.constructors) || [];
    (Array.isArray(list) ? list : Object.keys(list).map(function (k) { return list[k]; }))
        .forEach(function (k) {
            var fn = k && (k.method || k.fn || (typeof k === "function" ? k : null));
            if (fn && (fn.length === want || fn.length === 0) && !pick) pick = fn;
        });
    if (pick) {
        /* the constructor has to run with the instance as this, or its fields
           land on the global object and the object comes back empty */
        var proto = pick.prototype && pick.prototype !== Object.prototype ? pick.prototype : null;
        var inst = proto ? Object.create(proto) : {};
        var made = pick.apply(inst, args.map(U));
        return (made && typeof made === "object") ? made : inst;
    }
    warn("new " + owner + "/" + want);
    return { __unresolved: owner };
}
function INSTANCEOF(v, owner) {
    v = U(v);
    if (v == null) return false;
    if (v.__unresolved) return false;
    if (typeof ModAPI !== "undefined" && ModAPI.reflect && ModAPI.reflect.isInstanceOf) {
        var c = CLASS(owner);
        if (c) {
            try { return !!ModAPI.reflect.isInstanceOf(v, c); } catch (e) { }
        }
    }
    return true;
}
function GET(o, f) {
    o = U(o);
    if (o == null) return undefined;
    if ("$" + f in o) return o["$" + f];
    if (f in o) return o[f];
    return undefined;
}
function SET(o, f, v) { o = U(o); if (o != null) o["$" + f] = v; }
/* Forge enums (ElementType, Phase, Side) compare by identity; without them the
   guards that read event.getType() == ElementType.FOOD would never match */
var ENUM_OWNERS = { ElementType: 1, Phase: 1, Side: 1, RenderType: 1, Type: 1 };
/* statics that are really game state, not mod state: without a number the HUD
   arithmetic comes out NaN and nothing is drawn */
var STATIC_DEFAULTS = {
    "net.minecraftforge.client.GuiIngameForge.right_height": 39,
    "net.minecraftforge.client.GuiIngameForge.left_height": 39
};
function ST(id) {
    if (id in STATICS) return STATICS[id];
    if (Object.prototype.hasOwnProperty.call(STATIC_DEFAULTS, id)) return STATIC_DEFAULTS[id];
    var dot = id.lastIndexOf(".");
    if (dot < 0) return undefined;
    var owner = id.slice(id.lastIndexOf(".", dot - 1) + 1, dot);
    /* an inner class: RenderGameOverlayEvent$ElementType.FOOD — the enum is
       ElementType, whatever class it is nested in */
    var dollar = owner.lastIndexOf("$");
    if (dollar >= 0) owner = owner.slice(dollar + 1);
    var name = id.slice(dot + 1);
    if (ENUM_OWNERS[owner] && /^[A-Z][A-Z_0-9]*$/.test(name)) return name;
    return undefined;
}
function SETSTATIC(id, v) { STATICS[id] = v; }

/* the player, from whichever hook the client offers */
function hostPlayer() {
    try {
        if (typeof ModAPI !== "undefined" && ModAPI.player) return ModAPI.player;
        if (typeof ModAPI !== "undefined" && ModAPI.mcinstance && ModAPI.mcinstance.$thePlayer) return ModAPI.mcinstance.$thePlayer;
    } catch (e) { }
    return null;
}

/* a Forge event, as far as a body can tell */
function ForgeEvent(ev, type) {
    ev = ev || {};
    var stub = {
        $type: type || "FOOD",
        type: type || "FOOD",
        phase: "END",
        isCanceled: function () { return false; },
        getType: function () { return type || "FOOD"; },
        getPhase: function () { return "END"; },
        isCancelable: function () { return true; },
        getResolution: function () {
            return {
                func_78326_a: function () { return Overlay.w(); },
                func_78328_b: function () { return Overlay.h(); },
                getScaledWidth: function () { return Overlay.w(); },
                getScaledHeight: function () { return Overlay.h(); }
            };
        },
        getLeft: function () { return { a: [] }; },
        getRight: function () { return { a: [] }; },
        /* present whether or not a player exists: a body that reads
           event.getEntity() and gets undefined throws, and the whole body is
           skipped — better to hand it null and let its own null guard run */
        getEntity: function () { return hostPlayer(); },
        getPlayer: function () { return hostPlayer(); },
        getEntityPlayerSP: function () { return hostPlayer(); },
        /* tooltip events */
        getStack: function () { return null; },
        getItemStack: function () { return null; },
        getX: function () { return 0; },
        getY: function () { return 0; },
        getWidth: function () { return 0; },
        getHeight: function () { return 0; },
        getLines: function () { return []; },
        getPartialTicks: function () { return 1; },
        isCancelable_: function () { return true; }
    };
    if (typeof ModAPI !== "undefined" && ModAPI.player) {
        stub.player = ModAPI.player;
        stub.entity = ModAPI.player;
        stub.getEntity = function () { return ModAPI.player; };
    }
    Object.keys(ev).forEach(function (k) { if (!(k in stub)) stub[k] = ev[k]; });
    return stub;
}
`;

/** The runtime block, with this mod's tables filled in. */
function runtime(a) {
  const wiring = (a.translation && a.translation.wiring) || [];
  const out = [];
  out.push(BRIDGE.replace(/\n$/, ''));
  out.push('');
  out.push('/* --- this mod\'s wiring table --- */');
  if (wiring.length) {
    out.push('WIRING = {');
    wiring.forEach((w, i) => {
      out.push('    ' + JSON.stringify(w.id) + ': null' + (i === wiring.length - 1 ? '' : ',')
        + '   // ' + w.desc + (w.count > 1 ? '  x' + w.count : ''));
    });
    out.push('};');
  } else {
    out.push('WIRING = {};');
  }
  out.push('');
  return out.join('\n');
}

module.exports = { runtime, BRIDGE };
