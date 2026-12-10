/* Zoom — press V to zoom in, press V again to zoom out.
 *
 * Why this file is shaped the way it is:
 *
 * 1. This client registers no "key" event. Its client events are exactly
 *    bootstrap / load / frame / update / sendchatmessage (+ the server ones),
 *    so ModAPI.addEventListener("key", ...) would register a listener that is
 *    never called. A key can only be seen two ways:
 *
 *      a) hook KeyBinding#setKeyBindState  — the game calls it for every key
 *         press, so it sees V even though V is not bound to anything
 *      b) bind an existing keybinding to V and poll its pressed flag
 *
 *    (a) is used first and is side-effect free. (b) exists only as a fallback
 *    and does have a side effect (it steals the smooth-camera keybind), so it
 *    is armed only when (a) is unavailable.
 *
 * 2. Zoom itself is just GameSettings#fovSetting. The probe proved that field
 *    is real on this client: `$fovSetting on the object: YES`.
 *
 * Nothing here runs on a timer, and nothing calls into ModAPI.onUpdate() —
 * that is what made the probe crash the game on world load.
 */

(function () {
    /* LWJGL2 (what the compiled game passes around) says V = 47.
       DOM key events say V = 86. Accept both rather than guess, and log
       whichever actually arrives so the answer stops being a guess. */
    var V = [47, 86];

    var ZOOM_FOV = 25;      /* vanilla default fovSetting is 70 */
    var zoomed = false;
    var savedFov = null;
    var settings = null;
    var polled = null;      /* { binding: KeyBinding } when using fallback (b) */
    var held = {};          /* edge detection: keyCode -> is down */
    var seenCodes = {};     /* diagnostics: distinct codes observed */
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

    /* ---- (a) hook KeyBinding#setKeyBindState ----------------------------- */

    /* the client's own key format: every package component down to its first
       letter, then _Class _method */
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

        /* the method name may differ from MCP's; take anything keybinding-shaped */
        var keys = Object.keys(hooks);
        for (var k = 0; k < keys.length; k++) {
            if (/KeyBinding/.test(keys[k]) && /(setKeyBindState|isKeyDown|onTick)/.test(keys[k])) {
                return keys[k];
            }
        }
        return null;
    }

    function noteCode(code, down) {
        /* first twelve distinct codes go to the console, so if V turns out to
           be neither 47 nor 86 the log says what it really was */
        if (down && !seenCodes[code] && seenCount < 12) {
            seenCodes[code] = true;
            seenCount++;
            log("key code " + code + " pressed");
        }
    }

    function hookKeys() {
        var key = null;
        try { key = findKeyHook(); } catch (e) { log("hook lookup threw: " + e.message); }
        if (!key) {
            log("no keybinding hook found — falling back to polling");
            return false;
        }

        var original = ModAPI.hooks.methods[key];
        try {
            ModAPI.hooks.methods[key] = function () {
                try {
                    var code = arguments[0];
                    var down = arguments[1];
                    if (typeof code === "number" && typeof down === "boolean") {
                        var isV = V.indexOf(code) !== -1;
                        if (isV) {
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
            log("hooked " + key + " — V is live");
            return true;
        } catch (e) {
            log("hooking " + key + " failed: " + e.message);
            return false;
        }
    }

    /* ---- (b) poll a keybinding bound to V -------------------------------- */

    function armPolling() {
        var kb = null;
        try { kb = settings.keyBindSmoothCamera; } catch (e) { }
        if (!kb) {
            log("no keyBindSmoothCamera to borrow — V is not reachable, use the command");
            return false;
        }
        try {
            if (typeof kb.keyCode !== "number") {
                log("keybinding fields are not readable — V is not reachable");
                return false;
            }
            kb.keyCode = 47;
            polled = { binding: kb, was: false };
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
            if (!hookKeys()) armPolling();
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

    /* chat fallback, so there is always one working way in */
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
