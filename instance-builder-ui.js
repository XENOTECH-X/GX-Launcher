/* ============================================================
   INSTANCE BUILDER — the DOM half
   ------------------------------------------------------------
   The Mods tab picks mods, this asks GitHub for the build, keeps
   asking how far along it is, and puts a notification on the
   bell. The rules live in mod-instances.js and are tested in
   Node; everything here is wiring.

   Two things it is careful about:
   - a build takes ~an hour, so the request is remembered in
     localStorage and polling resumes after a reload;
   - a 115 MB result cannot be fetched from GitHub from a page
     (the asset redirect has no CORS headers), so the download
     is offered as a link, and the launcher imports it. The
     fetch attempt is still made first, because if the browser
     allows it the instance can be added with one click.
   ============================================================ */
(function (global) {
  'use strict';

  var M = global.ModInstances;
  if (!M) return;

  var POLL_MS = 20000;
  var STALE_MS = 6 * 60 * 60 * 1000;   // a build older than this is not ours to chase

  var builds = load(M.BUILDS_KEY, []);
  var notifs = load(M.NOTIFS_KEY, []);
  var selection = load(M.SELECTION_KEY, []);
  var timers = {};
  var finishedModalBuild = null;

  function load(key, fallback) {
    try {
      var raw = JSON.parse(localStorage.getItem(key) || 'null');
      return Array.isArray(raw) ? raw : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function toast(message, bad, ms) {
    if (typeof showToast === 'function') showToast(message, bad, ms);
    else console.warn(message);
  }
  function token() { try { return localStorage.getItem(M.TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(v) { try { localStorage.setItem(M.TOKEN_KEY, v); } catch (e) { /* private mode */ } }

  /* ================= selection ================= */

  function selected() { return selection.slice(); }

  function toggleMod(slug) {
    selection = M.toggle(selection, slug);
    save(M.SELECTION_KEY, selection);
    renderSelectionState();
    // Repaint only the buttons, so the grid does not jump while picking.
    document.querySelectorAll('.bf-card').forEach(function (card) {
      var s = card.dataset.slug;
      if (!s) return;
      var btn = card.querySelector('.bf-select');
      if (!btn) return;
      var on = M.has(selection, s);
      btn.classList.toggle('is-selected', on);
      btn.textContent = on ? 'Selected' : 'Select';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      card.classList.toggle('is-picked', on);
    });
  }

  function renderSelectionState() {
    var btn = $('make-instance-btn');
    var count = $('bf-selected-count');
    var n = selection.length;
    if (btn) {
      btn.disabled = n === 0;
      btn.textContent = n ? 'Make a modded Instance (' + n + ')' : 'Make a modded Instance';
    }
    if (count) {
      count.hidden = n === 0;
      count.textContent = n + ' selected';
    }
  }

  /* ================= the build modal ================= */

  function openBuildModal() {
    if (!selection.length) {
      toast('Select at least one mod first.', true);
      return;
    }
    var modal = $('build-modal');
    if (!modal) return;

    var nameInput = $('build-name');
    if (nameInput) nameInput.value = M.defaultName(selection);

    var listEl = $('build-mods');
    if (listEl) {
      listEl.innerHTML = '';
      selection.forEach(function (slug) {
        var chip = el('span', 'bm-chip', slug);
        listEl.appendChild(chip);
      });
    }

    var warnBox = $('build-warnings');
    if (warnBox) {
      warnBox.innerHTML = '';
      M.WARNINGS.forEach(function (text) {
        warnBox.appendChild(el('li', '', text));
      });
    }

    renderConnect();

    var badge = $('build-count-badge');
    if (badge) badge.textContent = selection.length + (selection.length === 1 ? ' mod' : ' mods');

    var bannerPreview = $('build-banner-preview');
    if (bannerPreview) { bannerPreview.hidden = true; bannerPreview.removeAttribute('src'); }
    var bannerInput = $('build-banner');
    if (bannerInput) bannerInput.value = '';

    var problem = $('build-name-problem');
    if (problem) problem.textContent = '';

    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    if (nameInput) setTimeout(function () { nameInput.focus(); }, 30);
  }

  function closeBuildModal() {
    var modal = $('build-modal');
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function renderConnect() {
    var ep = endpoint();
    var t = token();
    var line = $('build-token-connected');
    var what = $('build-connect-what');
    if (!line) return;
    line.hidden = !(ep || t);
    if (what) {
      what.textContent = ep
        ? 'Build service: ' + String(ep).replace(/^https?:\/\//, '').replace(/\/+$/, '')
        : 'GitHub token saved';
    }
    var svc = $('build-service');
    if (svc && !svc.value) svc.placeholder = ep || 'https://potato-build-service.you.workers.dev';
  }

  var bannerData = '';

  function onBannerPicked(input) {
    bannerData = '';
    var file = input.files && input.files[0];
    var preview = $('build-banner-preview');
    if (!file) { if (preview) preview.hidden = true; return; }
    if (!/^image\//.test(file.type)) { toast('Banner has to be an image.', true); return; }

    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        // Shrink before storing: a 4 MB photo would sit in localStorage next to
        // the instance list, and it only has to paint a small card.
        var w = 480;
        var h = Math.round((img.height / img.width) * w) || 270;
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext && canvas.getContext('2d');
        if (!ctx) { bannerData = String(reader.result); }
        else {
          ctx.drawImage(img, 0, 0, w, h);
          try { bannerData = canvas.toDataURL('image/jpeg', 0.82); }
          catch (e) { bannerData = String(reader.result); }
        }
        if (preview) { preview.src = bannerData; preview.hidden = false; }
      };
      img.onerror = function () { toast('That image could not be read.', true); };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  /* ================= asking GitHub ================= */

  function proceedBuild() {
    var nameInput = $('build-name');
    var name = M.cleanName(nameInput ? nameInput.value : '');
    var problem = M.nameProblem(name);
    var problemEl = $('build-name-problem');
    if (problem) {
      if (problemEl) problemEl.textContent = problem;
      if (nameInput) nameInput.focus();
      return;
    }

    // A service URL typed here wins over a saved token: it is the safer transport.
    var svcInput = $('build-service');
    var typedEndpoint = svcInput ? svcInput.value.trim() : '';
    if (typedEndpoint) {
      if (!M.looksLikeEndpoint(typedEndpoint)) {
        if (problemEl) problemEl.textContent = 'That does not look like a URL.';
        return;
      }
      setEndpoint(typedEndpoint);
      svcInput.value = '';
    }
    var keyInput = $('build-service-key');
    if (keyInput && keyInput.value.trim()) {
      setServiceKey(keyInput.value.trim());
      keyInput.value = '';
    }

    var ep = endpoint();
    var t = token();
    var typed = $('build-token');
    if (!ep && !t && typed && typed.value.trim()) {
      var candidate = typed.value.trim();
      if (!M.looksLikeToken(candidate)) {
        if (problemEl) problemEl.textContent = 'That does not look like a GitHub token.';
        return;
      }
      t = candidate;
      setToken(t);
      typed.value = '';
    }
    if (!ep && !token()) {
      if (problemEl) problemEl.textContent = 'Add your build service URL, or a GitHub token.';
      return;
    }
    renderConnect();

    var btn = $('build-proceed');
    if (btn) { btn.disabled = true; btn.textContent = 'Asking GitHub…'; }

    var build = {
      id: 'b' + Date.now().toString(36),
      name: name,
      mods: selection.slice(),
      banner: bannerData || '',
      createdAt: Date.now(),
      state: 'queued',
      percent: 0,
      runId: null,
      runUrl: '',
      assetUrl: ''
    };

    var asked = ep
      ? startOnService(ep, selection.slice())
      : startOnGitHub(token(), selection.slice());

    asked.then(function (started) {
      if (started && started.runId) build.runId = started.runId;
      if (started && started.runUrl) build.runUrl = started.runUrl;
      builds.unshift(build);
      save(M.BUILDS_KEY, builds);
      closeBuildModal();
      toast('Build requested: ' + name + '. About an hour — keep this tab open.');
      pushNotification(build, 'queued', 0);
      selection = [];
      save(M.SELECTION_KEY, selection);
      renderSelectionState();
      poll(build.id, true);
    }).catch(function (err) {
      if (problemEl) problemEl.textContent = err && err.message ? err.message : String(err);
      toast('Could not start the build: ' + (err && err.message ? err.message : err), true, 9000);
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = 'Proceed'; }
    });
  }

  /* ================= transports =================
     Two ways to ask for a build, same shape of answer:
       worker/  the build service holds the GitHub credential, and can hand
                the finished file back with CORS
       direct   this page talks to GitHub with the user's own token
     Everything downstream only sees {state, percent, runNumber, runUrl, assetUrl}.
     ============================================= */

  function endpoint() {
    try { return (localStorage.getItem(M.ENDPOINT_KEY) || '').trim(); } catch (e) { return ''; }
  }
  function setEndpoint(v) {
    try {
      if (v) localStorage.setItem(M.ENDPOINT_KEY, String(v).trim());
      else localStorage.removeItem(M.ENDPOINT_KEY);
    } catch (e) { /* private mode */ }
  }
  function serviceKey() {
    try { return localStorage.getItem(M.SERVICE_KEY_KEY) || ''; } catch (e) { return ''; }
  }
  function setServiceKey(v) {
    try {
      if (v) localStorage.setItem(M.SERVICE_KEY_KEY, String(v).trim());
      else localStorage.removeItem(M.SERVICE_KEY_KEY);
    } catch (e) { /* private mode */ }
  }
  function hasCredential() { return !!endpoint() || !!token(); }

  function svc(base, path, init) {
    var headers = Object.assign({ accept: 'application/json' }, (init && init.headers) || {});
    var k = serviceKey();
    if (k) headers['x-launcher-key'] = k;
    return fetch(M.serviceUrl(base, path), Object.assign({}, init, { headers: headers }))
      .then(function (res) {
        return res.json().catch(function () { return {}; })
          .then(function (body) {
            if (!res.ok) throw new Error(body.error || ('The build service said ' + res.status));
            return body;
          });
      });
  }

  function api(path) {
    var t = token();
    if (!t) return Promise.reject(new Error('No GitHub token saved.'));
    return fetch('https://api.github.com' + path, { headers: M.headers(t) }).then(function (res) {
      if (!res.ok) throw new Error('GitHub said ' + res.status);
      return res.json();
    });
  }

  /* ---------------- asking for a build ---------------- */

  function startOnService(ep, mods) {
    return svc(ep, '/build', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mods: mods, ref: M.DEFAULT_REF })
    }).then(function (r) {
      return { runId: r.runId || null, runUrl: r.runUrl || '' };
    });
  }

  function startOnGitHub(t, mods) {
    return fetch(M.dispatchUrl(M.REPO), {
      method: 'POST',
      headers: M.headers(t),
      body: JSON.stringify(M.dispatchBody(mods, M.DEFAULT_REF))
    }).then(function (res) {
      if (res.status === 204 || res.ok) return { runId: null, runUrl: '' };
      if (res.status === 401) throw new Error('The token was rejected (401). It may have expired.');
      if (res.status === 403) throw new Error('The token is not allowed to start workflows (403). It needs Actions: read and write.');
      if (res.status === 404) throw new Error('Workflow not found (404). The build workflow has to be on the main branch.');
      return res.text().then(function (body) {
        throw new Error('GitHub said ' + res.status + '. ' + String(body || '').slice(0, 160));
      });
    });
  }

  /* ---------------- progress ---------------- */

  function poll(id, immediate) {
    if (timers[id]) return;
    var run = function () { tick(id).catch(function () { /* network blips are not failures */ }); };
    if (immediate) run();
    timers[id] = setInterval(run, POLL_MS);
  }

  function stopPolling(id) {
    if (timers[id]) { clearInterval(timers[id]); delete timers[id]; }
  }

  function findBuild(id) {
    return builds.find(function (b) { return b.id === id; }) || null;
  }

  function statusFromService(ep, build) {
    var idCall = build.runId
      ? Promise.resolve(build.runId)
      : svc(ep, '/latest').then(function (r) {
          if (!r || !r.runId) throw new Error('not yet');
          return r.runId;
        });

    return idCall.then(function (runId) {
      build.runId = runId;
      return svc(ep, '/status/' + runId).then(function (st) {
        return {
          runId: runId,
          runUrl: st.runUrl,
          state: st.state,
          percent: st.percent || 0,
          runNumber: st.runNumber,
          assetUrl: (st.state === 'success' && st.downloadUrl)
            ? M.serviceUrl(ep, st.downloadUrl)
            : ''
        };
      });
    });
  }

  function statusFromGitHub(build) {
    var findRun;
    if (build.runId) {
      findRun = api('/repos/' + M.REPO + '/actions/runs/' + build.runId);
    } else {
      findRun = api('/repos/' + M.REPO + '/actions/workflows/' + M.WORKFLOW_FILE + '/runs?event=workflow_dispatch&per_page=5')
        .then(function (data) {
          var runs = (data && data.workflow_runs) || [];
          var mine = runs.find(function (r) {
            return new Date(r.created_at).getTime() >= build.createdAt - 60 * 1000;
          });
          if (!mine) throw new Error('not yet');
          return mine;
        });
    }

    return findRun.then(function (run) {
      build.runId = run.id;
      var state = M.stateOf(run);
      var out = {
        runId: run.id,
        runUrl: M.runUrl(M.REPO, run.id),
        state: state,
        percent: 0,
        runNumber: run.run_number,
        assetUrl: ''
      };
      if (state === 'queued') return out;
      if (state === 'running') {
        return api('/repos/' + M.REPO + '/actions/runs/' + run.id + '/jobs').then(function (data) {
          var steps = [];
          ((data && data.jobs) || []).forEach(function (j) { steps = steps.concat(j.steps || []); });
          out.percent = M.progressPercent(steps);
          return out;
        });
      }
      out.percent = 100;
      if (state !== 'success') return out;
      // Publishing is what makes the file reachable; if it was refused there is
      // no link to offer, so say so instead of handing over a 404.
      var tag = M.releaseTag(run.run_number);
      return api('/repos/' + M.REPO + '/releases/tags/' + tag)
        .then(function () { out.assetUrl = M.assetUrl(M.REPO, run.run_number); out.tag = tag; return out; })
        .catch(function () { out.releaseMissing = true; return out; });
    });
  }

  function tick(id) {
    var build = findBuild(id);
    if (!build) { stopPolling(id); return Promise.resolve(); }
    if (Date.now() - build.createdAt > STALE_MS) { stopPolling(id); return Promise.resolve(); }

    var ep = endpoint();
    var work = ep ? statusFromService(ep, build) : statusFromGitHub(build);

    return work.then(function (st) {
      if (!st) return null;
      applyStatus(build, st);
      return null;
    }).catch(function (err) {
      var message = String((err && err.message) || err);
      // A 404 while hunting for the run just means it has not registered yet.
      if (message === 'not yet' || /404/.test(message)) return null;
      throw err;
    });
  }

  function applyStatus(build, st) {
    build.runId = st.runId || build.runId;
    build.runUrl = st.runUrl || build.runUrl;
    build.state = st.state;
    build.percent = st.percent || 0;
    if (st.runNumber) build.runNumber = st.runNumber;
    if (st.assetUrl) build.assetUrl = st.assetUrl;
    if (st.releaseMissing) build.releaseMissing = true;

    save(M.BUILDS_KEY, builds);
    pushNotification(build, build.state, build.percent);

    if (build.state === 'queued' || build.state === 'running') return;

    stopPolling(build.id);
    build.finishedAt = Date.now();
    save(M.BUILDS_KEY, builds);

    if (build.state === 'success') {
      pushNotification(build, 'success', 100);
      showBuiltModal(build);
    } else {
      toast(build.name + ': ' + M.labelOf(build.state, 100), true, 9000);
    }
  }

  /* ================= finished ================= */

  function showBuiltModal(build) {
    finishedModalBuild = build;
    var modal = $('built-modal');
    if (!modal) { toast('Your instance finished building: ' + build.name); return; }

    var nameEl = $('built-name');
    if (nameEl) nameEl.textContent = build.name;

    var banner = $('built-banner');
    if (banner) {
      if (build.banner) { banner.src = build.banner; banner.hidden = false; }
      else { banner.hidden = true; banner.removeAttribute('src'); }
    }

    var modsEl = $('built-mods');
    if (modsEl) modsEl.textContent = (build.mods || []).join(', ');

    var link = $('built-download');
    if (link) {
      link.href = build.assetUrl || build.runUrl || '#';
      link.textContent = build.assetUrl ? 'Download' : 'Open the run';
      if (build.assetUrl) link.setAttribute('download', M.RESULT_FILE);
      else link.removeAttribute('download');
    }

    var note = $('built-note');
    if (note) {
      note.textContent = build.assetUrl
        ? 'Download it, then add it with “Upload your own HTML…” — or press Add to Custom builds and let the launcher fetch it for you.'
        : 'There is no release to download this time, so the file is on the run page under Artifacts. Download it there, then use “Upload your own HTML…”.';
    }

    var addBtn = $('built-add');
    if (addBtn) addBtn.disabled = !build.assetUrl;

    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeBuiltModal() {
    var modal = $('built-modal');
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
  }

  /**
   * Try to fetch the finished build straight into Custom builds. GitHub serves
   * release assets from a redirect without CORS headers, so this usually fails;
   * when it does, the user gets the file through the link and imports it, with
   * the name and banner already remembered.
   */
  function importFinishedBuild() {
    var build = finishedModalBuild;
    if (!build) return;
    if (typeof addCustomBuild !== 'function') { toast('Custom builds are not available here.', true); return; }

    window._pendingBuildMeta = { name: build.name, banner: build.banner || '' };
    closeBuiltModal();

    if (!build.assetUrl) {
      toast('Open the run and download the artifact, then import it.', true, 8000);
      return;
    }

    toast('Fetching ' + build.name + '…');
    pushDownload(build, 0);
    fetch(build.assetUrl)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var total = Number(res.headers.get('content-length')) || 0;
        if (!res.body || !res.body.getReader || !total) return res.blob();

        // A 115 MB build takes a while: read it in chunks so the notification can
        // show real progress instead of a spinner that looks stuck.
        var reader = res.body.getReader();
        var chunks = [];
        var got = 0;
        var pump = function () {
          return reader.read().then(function (step) {
            if (step.done) return new Blob(chunks, { type: 'text/html' });
            chunks.push(step.value);
            got += step.value.length;
            pushDownload(build, Math.min(99, Math.round((got / total) * 100)));
            return pump();
          });
        };
        return pump();
      })
      .then(function (blob) {
        if (!/html/i.test(blob.type || '') && blob.size < 1000) throw new Error('not the build');
        var file = new File([blob], M.RESULT_FILE, { type: 'text/html' });
        return addCustomBuild(file, build.name);
      })
      .then(function () {
        window._pendingBuildMeta = null;
        pushDownload(build, 100);
        toast('Added to Custom builds: ' + build.name);
      })
      .catch(function () {
        // Expected: the browser cannot read GitHub's release redirect. Fall back
        // to a download, which the browser handles as a normal navigation.
        var link = $('built-download');
        if (link) link.click();
        toast('Downloaded ' + build.name + ' — pick the file in "Upload your own HTML…" to add it.', true, 10000);
      });
  }

  /* ================= notifications ================= */

  function pushNotification(build, state, percent) {
    var entry = M.notificationFor({ id: build.id, name: build.name, state: state, assetUrl: build.assetUrl, runUrl: build.runUrl }, null, percent);
    if (!entry) return;
    var before = JSON.stringify(notifs);
    notifs = M.upsertNotification(notifs, entry);
    if (JSON.stringify(notifs) === before) return;
    save(M.NOTIFS_KEY, notifs);
    renderBell();
    if (notificationsOpen()) renderNotifications();
  }

  function pushDownload(build, percent) {
    var before = JSON.stringify(notifs);
    notifs = M.upsertNotification(notifs, M.downloadNotificationFor(build, percent));
    if (JSON.stringify(notifs) === before) return;
    save(M.NOTIFS_KEY, notifs);
    renderBell();
    if (notificationsOpen()) renderNotifications();
  }

  function renderBell() {
    var dot = $('notif-dot');
    var unread = M.unreadCount(notifs);
    if (dot) dot.hidden = unread === 0;
    var bell = $('bell-btn');
    if (bell) bell.setAttribute('aria-label', unread ? 'Notifications (' + unread + ' unread)' : 'Notifications');
  }

  function notificationsOpen() {
    var panel = $('notif-panel');
    return !!(panel && panel.classList.contains('is-open'));
  }

  function renderNotifications() {
    var list = $('notif-list');
    var empty = $('notif-empty');
    var clear = $('notif-clear');
    if (!list) return;

    list.innerHTML = '';
    if (!notifs.length) {
      if (empty) empty.hidden = false;
      if (clear) clear.disabled = true;
      return;
    }
    if (empty) empty.hidden = true;
    if (clear) clear.disabled = false;

    notifs.forEach(function (n) {
      var row = el('div', 'notif-row' + (n.read ? '' : ' is-unread'));
      var title = el('div', 'notif-title', n.title);
      row.appendChild(title);
      if (n.body) row.appendChild(el('div', 'notif-body', n.body));

      if (n.actionUrl && n.kind === 'success') {
        var a = el('a', 'notif-action', 'Download');
        a.href = n.actionUrl;
        a.rel = 'noopener';
        row.appendChild(a);
      }
      list.appendChild(row);
    });
  }

  function toggleNotifications(ev) {
    if (ev) ev.stopPropagation();
    var panel = $('notif-panel');
    if (!panel) return;
    var open = panel.classList.toggle('is-open');
    panel.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) {
      notifs = notifs.map(function (n) { return Object.assign({}, n, { read: true }); });
      save(M.NOTIFS_KEY, notifs);
      renderBell();
      renderNotifications();
    }
  }

  function closeNotifications() {
    var panel = $('notif-panel');
    if (!panel) return;
    panel.classList.remove('is-open');
    panel.setAttribute('aria-hidden', 'true');
  }

  function clearNotifications(ev) {
    if (ev) ev.stopPropagation();
    notifs = [];
    save(M.NOTIFS_KEY, notifs);
    renderBell();
    renderNotifications();
  }

  /* ================= boot ================= */

  function resume() {
    builds.forEach(function (b) {
      if (b.state === 'success' || b.state === 'failure' || b.state === 'cancelled') return;
      if (!b.runId && Date.now() - b.createdAt > STALE_MS) return;
      if (!token()) return;
      poll(b.id, true);
    });
  }

  function init() {
    renderSelectionState();
    renderBell();
    renderNotifications();
    resume();

    document.addEventListener('click', function (e) {
      if (!e.target.closest('#notif-panel') && !e.target.closest('#bell-btn')) closeNotifications();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      closeNotifications();
      closeBuildModal();
      closeBuiltModal();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  global.InstanceBuilder = {
    selected: selected,
    renderSelectionState: renderSelectionState,
    toggleMod: toggleMod,
    openBuildModal: openBuildModal,
    closeBuildModal: closeBuildModal,
    proceedBuild: proceedBuild,
    onBannerPicked: onBannerPicked,
    importFinishedBuild: importFinishedBuild,
    closeBuiltModal: closeBuiltModal,
    toggleNotifications: toggleNotifications,
    clearNotifications: clearNotifications,
    builds: function () { return builds.slice(); },
    tickNow: function (id) { return tick(id); },
    endpoint: endpoint,
    setEndpoint: setEndpoint,
    renderConnect: renderConnect,
    notifications: function () { return notifs.slice(); }
  };
})(typeof self !== 'undefined' ? self : this);
