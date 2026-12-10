/* Zoom — press V to zoom in, press V again to zoom out.
 *
 * Where the key comes from. The client registers no "key" event, and the
 * keybinding hook is NOT the path: on the live client a V press produced no
 * call into nmcs_KeyBinding_setKeyBindState at all. The keyboard arrives where
 * a browser delivers it — as a DOM event. Two mods that already work on this
 * client prove it:
 *
 *     Jetpack:   window.addEventListener("keydown", e => e.key.toLowerCase() === "h")
 *     JumpBoost: document.addEventListener("keydown", e => e.code == "Space"
 *                                              && ModAPI.mcinstance.$currentScreen === null)
 *
 * So this mod listens on document, and copies JumpBoost's guard so that typing
 * a "v" in chat or renaming an item does not zoom the world.
 *
 * The hook and the keybinding-poll paths are kept as fallbacks for a build
 * where the DOM is not reachable from mod scope — order is DOM, hook, poll.
 * Only one is ever armed: two live paths would toggle twice per press.
 *
 * Zoom itself is GameSettings#fovSetting, which the probe proved exists on this
 * client: `$fovSetting on the object: YES`. The renderer reads it every frame,
 * so no settings reload is needed.
 *
 * Nothing here runs on a timer, and nothing calls ModAPI.onUpdate() — driving
 * the client tick from a timer is what crashed world load before.
 */

(function () {
    /* The key, in one place: a future Forge-compatible settings layer rebinds
       this and nothing else has to move. */
    var KEY = {
        code: "KeyV",       /* DOM KeyboardEvent.code */
        key: "v",           /* DOM KeyboardEvent.key, lowercased */
        keyCode: 86,        /* DOM KeyboardEvent.keyCode */
        lwjgl: 47           /* LWJGL2 KEY_V, for the hook fallback */
    };

    var ZOOM_FOV = 25;      /* vanilla default fovSetting is 70 */
    var zoomed = false;
    var savedFov = null;
    var settings = null;
    var path = "none";      /* dom | hook | poll | none */
    var polled = null;      /* { binding } when using the poll fallback */
    var held = {};          /* edge detection for the hook fallback */
    var seenCodes = {};
    var seenCount = 0;

    function log(msg) {
        try { console.log("[zoom] " + msg); } catch (e) { }
    }

    function say(msg) {
        try { ModAPI.displayToChat({ msg: msg }); } catch (e) { }
    }

    function num(v) {
        return typeof v === "number" && !isNaN(v) ? v : null;
    }

    /* ---- the zoom itself ------------------------------------------------- */

    function currentFov() {
        try { return num(settings.fovSetting); } catch (e) { return null; }
    }

    function apply(on) {
        if (!settings) return;
        try {
            if (on) {
                var fov = currentFov();
                if (fov === null) {
                    log("fovSetting is not a number, refusing to write");
                    return;
                }
                savedFov = fov;
                settings.fovSetting = ZOOM_FOV;
                zoomed = true;
                say("\u00a7b[zoom]\u00a7r " + fov + " \u2192 " + ZOOM_FOV);
                log("zoomed: fovSetting " + fov + " -> " + ZOOM_FOV);
            } else if (savedFov !== null) {
                settings.fovSetting = savedFov;
                log("unzoomed: fovSetting restored to " + savedFov);
                say("\u00a7b[zoom]\u00a7r " + savedFov);
                savedFov = null;
                zoomed = false;
            }
        } catch (e) {
            log("could not write fovSetting: " + e.message);
        }
    }

    function toggle(why) {
        log("toggle via " + why);
        apply(!zoomed);
    }

    /* ---- is a GUI or the chat open? -------------------------------------- */

    /* JumpBoost reads ModAPI.mcinstance.$currentScreen directly; the value is a
       GuiScreen when chat, inventory or a menu is up, null in the world. */
    function screenOpen() {
        try {
            var mc = ModAPI.mcinstance;
            if (!mc) return false;
            var scr = (mc.$currentScreen !== undefined) ? mc.$currentScreen : mc.currentScreen;
            return !!scr;
        } catch (e) {
            return false;
        }
    }

    function typingInDom() {
        try {
            var t = document.activeElement;
            if (!t) return false;
            var tag = String(t.tagName || "").toUpperCase();
            return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable === true;
        } catch (e) {
            return false;
        }
    }

    /* ---- path 1: the DOM, which is where the keyboard really is ---------- */

    function matches(event) {
        if (!event) return false;
        if (event.code === KEY.code) return true;
        if (typeof event.key === "string" && event.key.toLowerCase() === KEY.key) return true;
        if (event.keyCode === KEY.keyCode) return true;
        return false;
    }

    function armDom() {
        if (typeof document === "undefined" || !document || typeof document.addEventListener !== "function") {
            log("no document in mod scope — trying the hook instead");
            return false;
        }
        try {
            /* capture phase: run before anything that calls stopPropagation
               (mods/Recipe does), so a V press is never swallowed by another mod */
            document.addEventListener("keydown", function (event) {
                try {
                    if (!matches(event)) return;
                    if (event.repeat) return;                 /* OS autorepeat */
                    if (screenOpen()) {                        /* chat / inventory */
                        log("V ignored: a screen is open");
                        return;
                    }
                    if (typingInDom()) {                       /* Music / Recipe inputs */
                        log("V ignored: typing in a field");
                        return;
                    }
                    toggle("v (dom)");
                } catch (e) {
                    log("dom handler failed: " + e.message);
                }
            }, true);
            path = "dom";
            log("listening on document keydown for V — " + (typeof ModAPI.mcinstance === "object"
                ? "chat-guarded" : "no mcinstance, so chat is not guarded"));
            return true;
        } catch (e) {
            log("document listener failed: " + e.message);
            return false;
        }
    }

    /* ---- path 2: hook KeyBinding#setKeyBindState ------------------------- */

    /* the client's own key format: every package component cut to its first
       letter, then _Class _method — net.minecraft.client.settings.KeyBinding
       becomes nmcs_KeyBinding (verified against NoParticles / FasterMinecarts) */
    function methodKey(classId, methodName) {
        try {
            if (typeof ModAPI.util.getMethodFromPackage === "function") {
                return ModAPI.util.getMethodFromPackage(classId, methodName);
            }
        } catch (e) { }
        var parts = classId.split(".");
        var out = "";
        for (var i = 0; i < parts.length; i++) {
            out += (i === parts.length - 1) ? ("_" + parts[i]) : parts[i].charAt(0).toLowerCase();
        }
        return out + "_" + methodName;
    }

    function findKeyHook() {
        var hooks = ModAPI && ModAPI.hooks && ModAPI.hooks.methods;
        if (!hooks) return null;

        var candidates = [
            methodKey("net.minecraft.client.settings.KeyBinding", "setKeyBindState"),
            methodKey("net.minecraft.client.settings.KeyBinding", "onTick")
        ];
        for (var i = 0; i < candidates.length; i++) {
            if (typeof hooks[candidates[i]] === "function") return candidates[i];
        }
        var keys = Object.keys(hooks);
        for (var k = 0; k < keys.length; k++) {
            if (/KeyBinding/.test(keys[k]) && /(setKeyBindState|isKeyDown|onTick)/.test(keys[k])) {
                return keys[k];
            }
        }
        return null;
    }

    function noteCode(code, down) {
        if (down && !seenCodes[code] && seenCount < 12) {
            seenCodes[code] = true;
            seenCount++;
            log("key code " + code + " pressed");
        }
    }

    function armHook() {
        var key = null;
        try { key = findKeyHook(); } catch (e) { log("hook lookup threw: " + e.message); }
        if (!key) {
            log("no keybinding hook found");
            return false;
        }

        var original = ModAPI.hooks.methods[key];
        try {
            ModAPI.hooks.methods[key] = function () {
                try {
                    var code = arguments[0];
                    var down = arguments[1];
                    if (typeof code === "number" && typeof down === "boolean") {
                        if (code === KEY.lwjgl) {
                            if (down && !held[code]) toggle("V(" + code + ")");
                            else if (!down) held[code] = false;
                            if (down) held[code] = true;
                        } else {
                            noteCode(code, down);
                        }
                    }
                } catch (e) {
                    log("hook body failed: " + e.message);
                }
                return original.apply(this, arguments);
            };
            path = "hook";
            log("hooked " + key + " — V is live");
            return true;
        } catch (e) {
            log("hooking " + key + " failed: " + e.message);
            return false;
        }
    }

    /* ---- path 3: poll a keybinding bound to V ---------------------------- */

    function armPolling() {
        var kb = null;
        try { kb = settings.keyBindSmoothCamera; } catch (e) { }
        if (!kb) {
            log("no keyBindSmoothCamera to borrow — V is not reachable, /zoom still works");
            return false;
        }
        try {
            if (typeof kb.keyCode !== "number") {
                log("keybinding fields are not readable");
                return false;
            }
            kb.keyCode = KEY.lwjgl;
            polled = { binding: kb, was: false };
            path = "poll";
            log("borrowed keyBindSmoothCamera, rebound to V (smooth camera is sacrificed)");
            return true;
        } catch (e) {
            log("rebinding failed: " + e.message);
            return false;
        }
    }

    /* ---- wiring ---------------------------------------------------------- */

    try {
        ModAPI.require("settings");
    } catch (e) { }

    ModAPI.addEventListener("load", function () {
        try {
            settings = ModAPI.settings;
            if (!settings) {
                log("ModAPI.settings is null at load — nothing to zoom");
                return;
            }
            log("fovSetting at load: " + currentFov());

            /* exactly one path. DOM first; it is where the keys actually are. */
            if (!armDom()) if (!armHook()) armPolling();
            log("key path: " + path);
        } catch (e) {
            log("setup failed: " + e.message);
        }
    });

    ModAPI.addEventListener("update", function () {
        try {
            if (!settings) settings = ModAPI.settings;
            if (!settings) return;

            if (polled) {
                var down = !!polled.binding.pressed;
                if (down && !polled.was) toggle("V(polled)");
                polled.was = down;
            }

            /* if something else changed the fov while zoomed, let it win */
            if (zoomed && savedFov !== null) {
                var fov = currentFov();
                if (fov !== null && fov !== ZOOM_FOV) {
                    log("fov changed externally to " + fov + ", dropping zoom");
                    zoomed = false;
                    savedFov = null;
                }
            }
        } catch (e) { }
    });

    /* a path that cannot be broken by anything above */
    try {
        ModAPI.addEventListener("sendchatmessage", function (ev) {
            try {
                var text = (ev && (ev.message || ev.msg || ev.text)) || "";
                if (String(text).trim().toLowerCase() !== "/zoom") return;
                if (typeof ev.cancel === "function") ev.cancel();
                else if (typeof ev.preventDefault === "function") ev.preventDefault();
                toggle("/zoom");
            } catch (e) { }
        });
    } catch (e) { }
})();
