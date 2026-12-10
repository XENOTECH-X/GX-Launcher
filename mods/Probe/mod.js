/* Probe — prints what your client actually exposes.
 *
 * Why this exists: the client is a compiled Teavm program, so class and field
 * names live in a compressed metadata block, not as text in index.html.
 * Grepping the file for "fovSetting" tells you nothing. This asks the running
 * client instead, and answers the only question that matters for modding:
 *
 *   which $-fields does ModAPI.player / .settings / .world really have?
 *
 * Two reports, because they need different things:
 *   - settings, classes and FPS exist as soon as the client is up
 *   - player fields only exist once a world is loaded
 *
 * IMPORTANT: this mod is passive. It never calls ModAPI.onUpdate() and never
 * runs anything on a timer. An earlier version called onUpdate() from a
 * setTimeout as a fallback, which drove the client tick from outside the game
 * loop and killed singleplayer world load. Do not add that back.
 */

(function () {
    var settingsDone = false;
    var playerDone = false;

    function say(line) {
        try { console.log("[probe] " + line); } catch (e) { }
    }

    function chat(line) {
        try { ModAPI.displayToChat({ msg: line }); } catch (e) { }
    }

    /* the raw $-prefixed keys of a proxy or object, sorted */
    function fields(what, obj) {
        try {
            if (!obj) { say(what + ": <not available>"); return []; }
            var ref = (typeof obj.getRef === "function") ? obj.getRef() : obj;
            if (!ref) { say(what + ": <no underlying object>"); return []; }
            var keys = Object.keys(ref).filter(function (k) { return k.charAt(0) === "$"; }).sort();
            say(what + ": " + keys.length + " fields");
            keys.forEach(function (k, i) {
                var v = ref[k];
                var kind = v === null ? "null" : typeof v;
                if (i < 60) say("   " + k + " : " + kind);
            });
            if (keys.length > 60) say("   … and " + (keys.length - 60) + " more");
            return keys;
        } catch (e) {
            say(what + ": threw " + e.message);
            return [];
        }
    }

    /* The names specific mods need. The proxy value and the raw $-field can
       disagree — the proxy reads target["$" + name], so if the field was never
       compiled under that name the proxy quietly answers undefined. Both are
       printed so a wrong guess is visible instead of mysterious. */
    function probeField(label, obj, name) {
        try {
            var ref = obj && (typeof obj.getRef === "function") ? obj.getRef() : obj;
            var has = !!ref && Object.prototype.hasOwnProperty.call(ref, "$" + name);
            var shown = "<no " + name + " on the proxy>";
            try { var v = obj ? obj[name] : undefined; shown = (v === undefined ? "undefined" : String(v)); } catch (e) { shown = "threw " + e.message; }
            say(label + " = " + shown + "    ($" + name + " on the object: " + (has ? "YES" : "no") + ")");
        } catch (e) {
            say(label + " threw " + e.message);
        }
    }

    /* returns true once it has actually reported: callers retry until then */
    function reportSettings() {
        if (settingsDone) return true;

        /* at load the proxy can exist but still be empty; wait for a tick then */
        var ready = false;
        try {
            var ref = ModAPI.settings && (typeof ModAPI.settings.getRef === "function"
                ? ModAPI.settings.getRef() : ModAPI.settings);
            ready = !!ref && Object.keys(ref).some(function (k) { return k.charAt(0) === "$"; });
        } catch (e) { ready = false; }
        if (!ready) return false;

        settingsDone = true;

        say("========== mod2efi probe: settings ==========");

        /* the proxies the client documents; require() only records a name */
        ["player", "settings", "world", "network", "resolution"].forEach(function (m) {
            try { ModAPI.require(m); } catch (e) { }
        });

        fields("ModAPI.settings", ModAPI.settings);

        say("--- the names specific mods need (zoom / fullbright / coords / hunger) ---");
        ["fovSetting", "gammaSetting", "mouseSensitivity", "renderDistance", "hideGUI"].forEach(function (n) {
            probeField("settings." + n, ModAPI.settings, n);
        });

        say("--- what reflect can reach ---");
        [
            "net.minecraft.client.settings.GameSettings",
            "net.minecraft.client.settings.KeyBinding",
            "net.minecraft.entity.player.EntityPlayerSP",
            "net.minecraft.util.FoodStats",
            "net.minecraft.client.Minecraft",
            "net.minecraft.item.ItemStack"
        ].forEach(function (id) {
            var c = null;
            try { c = ModAPI.reflect.getClassById(id); } catch (e) { }
            say("class " + id + " : " + (c ? "FOUND" : "missing")
                + (c && c.methods ? " (" + Object.keys(c.methods).length + " methods)" : ""));
        });

        /* A zoom mod needs a key, and the client has no "key" event. Keys
           arrive as DOM events (Jetpack/JumpBoost), so does this sandbox get a
           document at all — and is the "a GUI is open" flag reachable? */
        say("--- how a key can arrive ---");
        var hasDoc = false;
        try {
            hasDoc = typeof document !== "undefined" && !!document
                && typeof document.addEventListener === "function";
        } catch (e) { hasDoc = false; }
        say("document in mod scope: " + (hasDoc ? "YES" : "NO"));
        try {
            var mc = ModAPI.mcinstance;
            say("ModAPI.mcinstance: " + (mc ? "present" : "missing"));
            if (mc) {
                var hasScreen = Object.prototype.hasOwnProperty.call(mc, "$currentScreen");
                say("mcinstance.$currentScreen: " + (hasScreen
                    ? "YES (= " + String(mc.$currentScreen) + ")"
                    : "no"));
                var tp = mc.$thePlayer;
                say("mcinstance.$thePlayer: " + (tp === undefined ? "undefined" : typeof tp));
            }
        } catch (e) {
            say("mcinstance probe threw " + e.message);
        }

        /* and the method-hook route, which the live client did not deliver
           keys through — listed so a different build can be checked cheaply */
        say("--- key hooks (what a V-key zoom can hook) ---");
        try {
            var hooks = ModAPI.hooks && ModAPI.hooks.methods;
            if (!hooks) {
                say("ModAPI.hooks.methods: <not available>");
            } else {
                var all = Object.keys(hooks);
                say("ModAPI.hooks.methods: " + all.length + " entries");
                var hits = all.filter(function (k) {
                    return /KeyBinding|Keyboard|Mouse|Minecraft_runTick|GuiIngame/.test(k);
                }).sort();
                say("key-ish hooks: " + hits.length);
                hits.slice(0, 40).forEach(function (k) {
                    say("   " + k + " : " + (typeof hooks[k] === "function" ? "function" : typeof hooks[k]));
                });
                if (hits.length > 40) say("   … and " + (hits.length - 40) + " more");
            }
        } catch (e) {
            say("hook listing threw " + e.message);
        }

        var fps = "?";
        try { fps = ModAPI.getFPS(); } catch (e) { }
        say("ModAPI.getFPS() = " + fps);
        say("========== end settings ==========");
        return true;
    }

    function reportPlayer() {
        if (playerDone) return;
        var ref = null;
        try { ref = ModAPI.player && ModAPI.player.getRef && ModAPI.player.getRef(); } catch (e) { }
        if (!ref) return;
        playerDone = true;

        say("========== mod2efi probe: player ==========");
        fields("ModAPI.player", ModAPI.player);
        fields("ModAPI.world", ModAPI.world);

        ["posX", "posY", "posZ", "rotationYaw", "rotationPitch", "health",
            "foodStats", "experienceLevel", "dimension", "isSneaking"].forEach(function (n) {
                probeField("player." + n, ModAPI.player, n);
            });

        say("--- foodStats, for AppleSkin ---");
        try {
            var fs = ModAPI.player.foodStats;
            if (fs) {
                var fsRef = (typeof fs.getRef === "function") ? fs.getRef() : fs;
                var fsKeys = Object.keys(fsRef || {}).filter(function (k) { return k.charAt(0) === "$"; }).sort();
                say("player.foodStats: " + fsKeys.length + " fields [" + fsKeys.join(", ") + "]");
                ["foodLevel", "foodSaturationLevel", "foodExhaustionLevel"].forEach(function (n) {
                    probeField("foodStats." + n, fs, n);
                });
            } else {
                say("player.foodStats: <not available>");
            }
        } catch (e) {
            say("foodStats probe threw " + e.message);
        }

        say("========== end player ==========");
        chat("\u00a7e[probe]\u00a7r done \u2014 read the console (F12) for the field list");
    }

    /* settings are readable without a tick; no client function is called */
    ModAPI.addEventListener("load", function () {
        try {
            if (!reportSettings()) say("settings not filled at load — will report on the first tick");
        } catch (e) { say("settings report threw " + e.message); }
    });

    /* player fields wait for a live player — the client fills these proxies in
       its own onUpdate, which already ran before it dispatches "update" */
    ModAPI.addEventListener("update", function () {
        try {
            if (!settingsDone) reportSettings();
            reportPlayer();
        } catch (e) { }
    });
})();
