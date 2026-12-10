/* Probe — prints what your client actually exposes.
 *
 * Why this exists: the client is a compiled Teavm program, so class and field
 * names live in a compressed metadata block, not as text in index.html.
 * Grepping the file for "fovSetting" tells you nothing. This asks the running
 * client instead, and answers the only question that matters for modding:
 *
 *   which $-fields does ModAPI.player / .settings / .world really have?
 *
 * Install as mods/Probe/mod.js, join a world, and read the console (or chat).
 * Everything is wrapped: the probe cannot throw into the client's tick.
 */

(function () {
    var reported = false;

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

    function report() {
        if (reported) return;
        reported = true;

        say("========== mod2efi probe ==========");
        try { say("client: " + (ModAPI.meta ? "ModAPI present" : "no ModAPI")); } catch (e) { }

        /* proxies the client documents */
        ["player", "settings", "world", "network", "resolution"].forEach(function (m) {
            try { ModAPI.require(m); } catch (e) { }
        });
        /* the client fills these proxies in its own onUpdate, which runs before
           it dispatches "update" — calling it again here would recurse */

        fields("ModAPI.player", ModAPI.player);
        fields("ModAPI.settings", ModAPI.settings);
        fields("ModAPI.world", ModAPI.world);

        say("--- the names specific mods need (zoom / fullbright / coords / hunger) ---");
        ["fovSetting", "gammaSetting", "mouseSensitivity"].forEach(function (n) {
            probeField("settings." + n, ModAPI.settings, n);
        });
        ["posX", "posY", "posZ", "rotationYaw", "rotationPitch", "health", "foodStats"].forEach(function (n) {
            probeField("player." + n, ModAPI.player, n);
        });

        say("--- what reflect can reach ---");
        [
            "net.minecraft.client.settings.GameSettings",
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

        var fps = "?";
        try { fps = ModAPI.getFPS(); } catch (e) { }
        say("ModAPI.getFPS() = " + fps);
        say("========== end probe ==========");
        chat("\u00a7e[probe]\u00a7r done \u2014 read the console (F12) for the field list");
    }

    /* frame fires every tick and before the player exists; wait for a player */
    ModAPI.addEventListener("update", function () {
        try {
            var p = ModAPI.player && ModAPI.player.getRef && ModAPI.player.getRef();
            if (p) report();
        } catch (e) { }
    });

    /* and once after load, even if no world is joined: here onUpdate has to be
       asked directly, because no tick has filled the proxies yet */
    setTimeout(function () {
        try {
            if (!ModAPI.player && typeof ModAPI.onUpdate === "function") ModAPI.onUpdate();
        } catch (e) { }
        try { report(); } catch (e) { }
    }, 20000);
})();
