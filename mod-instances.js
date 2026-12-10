/* ============================================================
   MOD INSTANCES — picking mods on the site and asking GitHub
   to build the client
   ------------------------------------------------------------
   A browser cannot compile the game: that is a JDK, Fabric
   Loader as a build step and ~40 minutes of TeaVM. So the site
   does what it can do — pick mods, ask for the build, report
   the progress, hand over the result — and GitHub does the
   compiling.

   Everything here is deliberately free of DOM and fetch, so
   the rules can be tested in Node: what a mod selection turns
   into, what a dispatch body looks like, how a run's steps
   become a percentage, and when a notification should appear.

   The mods are pinned to Minecraft 26.2 + Fabric because that
   is the only combination the vendored build pipeline
   (tools/eagler-modloader) can compile. Offering Forge or
   another version here would be offering builds that cannot
   succeed.
   ============================================================ */
(function (global) {
  'use strict';

  var REPO          = 'Brahyangabi/potato-Launcher';
  var WORKFLOW_FILE = 'build-client.yml';
  var DEFAULT_REF   = 'main';
  var MC_VERSION    = '26.2';
  var LOADER        = 'fabric';
  var RESULT_FILE   = 'eaglercraft-26.2-modded.html';

  var TOKEN_KEY       = 'builderGithubToken';
  var ENDPOINT_KEY    = 'builderEndpoint';
  var SERVICE_KEY_KEY = 'builderServiceKey';
  var BUILDS_KEY      = 'potatoModBuilds';
  var NOTIFS_KEY      = 'potatoNotifications';
  var SELECTION_KEY   = 'potatoModSelection';

  /* ---------------- the catalog query ---------------- */

  /** Modrinth facet string: mods only, Fabric only, 26.2 only. */
  function facets() {
    return JSON.stringify([['project_type:mod'], ['categories:' + LOADER], ['versions:' + MC_VERSION]]);
  }

  function searchUrl(query, offset, sort) {
    var params = [
      'query=' + encodeURIComponent(query || ''),
      'facets=' + encodeURIComponent(facets()),
      'limit=20',
      'offset=' + (offset || 0),
      'index=' + encodeURIComponent(sort || 'relevance')
    ];
    return 'https://api.modrinth.com/v2/search?' + params.join('&');
  }

  /* ---------------- selection ---------------- */

  function toggle(list, slug) {
    if (!slug) return (list || []).slice();
    var out = (list || []).filter(function (s) { return s !== slug; });
    if (out.length === (list || []).length) out.push(slug);
    return out.sort();
  }

  function has(list, slug) {
    return (list || []).indexOf(slug) !== -1;
  }

  /**
   * The build service (worker/) is the preferred transport: it holds the GitHub
   * credential, so this page never does, and it can hand the finished file back
   * with CORS instead of a download-and-import dance.
   */
  function looksLikeEndpoint(value) {
    var v = String(value || '').trim();
    if (!v || /\s/.test(v)) return false;
    return /^https?:\/\/[^/]+/i.test(v);
  }

  function serviceUrl(base, path) {
    var b = String(base || '').trim().replace(/\/+$/, '');
    return b + path;
  }

  /* ---------------- the request ---------------- */

  function modsInput(list) {
    return (list || []).filter(Boolean).join(',');
  }

  function dispatchUrl(repo) {
    return 'https://api.github.com/repos/' + (repo || REPO) + '/actions/workflows/' + WORKFLOW_FILE + '/dispatches';
  }

  function dispatchBody(list, ref) {
    return { ref: ref || DEFAULT_REF, inputs: { mods: modsInput(list) } };
  }

  function headers(token) {
    return {
      'Accept': 'application/vnd.github+json',
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json'
    };
  }

  /**
   * Tokens are the user's own. Accept the two shapes GitHub issues and reject
   * obvious paste accidents before a 40-minute build is blamed on them.
   */
  function looksLikeToken(value) {
    var t = String(value || '').trim();
    if (!t) return false;
    if (/\s/.test(t)) return false;
    return /^gh[pousr]_[A-Za-z0-9]{20,}$/.test(t) || /^github_pat_[A-Za-z0-9_]{20,}$/.test(t);
  }

  /* ---------------- run state ---------------- */

  /** GitHub's step list -> a percentage that moves while the build runs. */
  function progressPercent(steps) {
    if (!Array.isArray(steps) || !steps.length) return 0;
    var done = steps.filter(function (s) { return s && s.status === 'completed'; }).length;
    return Math.max(0, Math.min(100, Math.round((done / steps.length) * 100)));
  }

  function stateOf(run) {
    if (!run) return 'unknown';
    if (run.status === 'completed') {
      if (run.conclusion === 'success') return 'success';
      if (run.conclusion === 'cancelled') return 'cancelled';
      return 'failure';
    }
    if (run.status === 'queued' || run.status === 'waiting' || run.status === 'requested' || run.status === 'pending') return 'queued';
    return 'running';
  }

  function labelOf(state, percent) {
    switch (state) {
      case 'queued':   return 'Waiting for a build machine…';
      case 'running':  return 'Building your instance — ' + (percent || 0) + '%';
      case 'success':  return 'Your instance finished building!';
      case 'failure':  return 'The build failed';
      case 'cancelled':return 'The build was cancelled';
      default:         return 'Waiting for GitHub…';
    }
  }

  /* ---------------- result ---------------- */

  function releaseTag(runNumber) {
    if (runNumber === undefined || runNumber === null) return '';
    return 'client-' + String(runNumber);
  }

  function assetUrl(repo, runNumber) {
    var tag = releaseTag(runNumber);
    if (!tag) return '';
    return 'https://github.com/' + (repo || REPO) + '/releases/download/' + tag + '/' + RESULT_FILE;
  }

  function runUrl(repo, runId) {
    if (!runId) return '';
    return 'https://github.com/' + (repo || REPO) + '/actions/runs/' + runId;
  }

  /* ---------------- names ---------------- */

  function cleanName(name) {
    return String(name || '').replace(/\s+/g, ' ').trim().slice(0, 48);
  }

  function nameProblem(name) {
    var n = cleanName(name);
    if (!n) return 'Give the instance a name.';
    if (n.length < 2) return 'That name is too short.';
    return '';
  }

  function defaultName(list) {
    if (!list || !list.length) return 'My 26.2 build';
    if (list.length === 1) return list[0] + ' build';
    return list[0] + ' + ' + (list.length - 1) + ' more';
  }

  /* ---------------- notifications ---------------- */

  /**
   * Add a notification, or update the one that belongs to the same build, so a
   * running build shows "34%" instead of piling up twenty entries.
   */
  function upsertNotification(list, entry) {
    var out = (list || []).slice();
    var i = out.findIndex(function (n) { return n.id === entry.id; });
    var merged = {
      id: entry.id,
      title: entry.title || '',
      body: entry.body || '',
      kind: entry.kind || 'info',
      ts: entry.ts || Date.now(),
      read: entry.read === true,
      buildId: entry.buildId || null,
      actionUrl: entry.actionUrl || ''
    };
    if (i === -1) out.unshift(merged);
    else out[i] = Object.assign({}, out[i], merged);
    return out.slice(0, 30);
  }

  function unreadCount(list) {
    return (list || []).filter(function (n) { return !n.read; }).length;
  }

  /**
   * The notification that a build should have right now. Returns null when the
   * state has not changed, so a poller does not rewrite storage every tick.
   */
  function notificationFor(build, previousState, percent) {
    var state = build.state;
    if (state === 'unknown') return null;
    if (state === previousState && state !== 'running') return null;

    var title, body, kind;
    if (state === 'queued') {
      title = 'Build queued';
      body = build.name + ' is waiting for a build machine.';
      kind = 'info';
    } else if (state === 'running') {
      title = 'Building ' + build.name + ' — ' + (percent || 0) + '%';
      body = 'About an hour in total. Keep this tab open.';
      kind = 'progress';
    } else if (state === 'success') {
      title = 'Your instance finished building!';
      body = build.name + ' is ready to download.';
      kind = 'success';
    } else if (state === 'failure') {
      title = 'Build failed';
      body = build.name + ' could not be compiled. Open the run for the reason.';
      kind = 'error';
    } else {
      title = 'Build cancelled';
      body = build.name + ' was cancelled.';
      kind = 'error';
    }

    return {
      id: 'build-' + build.id,
      title: title,
      body: body,
      kind: kind,
      buildId: build.id,
      actionUrl: state === 'success' ? (build.assetUrl || build.runUrl || '') : (build.runUrl || ''),
      ts: Date.now()
    };
  }

  /**
   * The download of a finished build has its own notification: it is the second
   * wait, and it is the one the user sits through with the tab open.
   */
  function downloadNotificationFor(build, percent) {
    var p = Math.max(0, Math.min(100, Math.round(percent || 0)));
    return {
      id: 'download-' + build.id,
      title: p >= 100
        ? 'Your instance finished downloading!'
        : 'Downloading ' + build.name + ' — ' + p + '%',
      body: p >= 100
        ? build.name + ' is in Custom builds.'
        : 'Saving it into this browser (about ' + Math.round((build.size || 115 * 1024 * 1024) / 1048576) + ' MB).',
      kind: p >= 100 ? 'success' : 'progress',
      buildId: build.id,
      actionUrl: ''
    };
  }

  /* ---------------- warnings shown before the build ---------------- */

  var WARNINGS = [
    'This is experimental. A modded 26.2 client is built by compiling the whole game, so the mods are inside the client — not added later.',
    'It takes about an hour. Mods that cannot work in a browser are dropped early (usually within a couple of minutes), but a mod that compiles and then misbehaves will cost you the full wait.',
    'Do not close this tab while it builds. The launcher is what asks GitHub for progress; if the tab goes away, the build still finishes, but you will only find out by opening it again.'
  ];

  global.ModInstances = {
    REPO: REPO,
    WORKFLOW_FILE: WORKFLOW_FILE,
    DEFAULT_REF: DEFAULT_REF,
    MC_VERSION: MC_VERSION,
    LOADER: LOADER,
    RESULT_FILE: RESULT_FILE,
    TOKEN_KEY: TOKEN_KEY,
    ENDPOINT_KEY: ENDPOINT_KEY,
    SERVICE_KEY_KEY: SERVICE_KEY_KEY,
    BUILDS_KEY: BUILDS_KEY,
    NOTIFS_KEY: NOTIFS_KEY,
    SELECTION_KEY: SELECTION_KEY,
    WARNINGS: WARNINGS,

    facets: facets,
    searchUrl: searchUrl,
    toggle: toggle,
    has: has,
    modsInput: modsInput,
    dispatchUrl: dispatchUrl,
    dispatchBody: dispatchBody,
    headers: headers,
    looksLikeToken: looksLikeToken,
    looksLikeEndpoint: looksLikeEndpoint,
    serviceUrl: serviceUrl,

    progressPercent: progressPercent,
    stateOf: stateOf,
    labelOf: labelOf,
    releaseTag: releaseTag,
    assetUrl: assetUrl,
    runUrl: runUrl,

    cleanName: cleanName,
    nameProblem: nameProblem,
    defaultName: defaultName,

    upsertNotification: upsertNotification,
    downloadNotificationFor: downloadNotificationFor,
    unreadCount: unreadCount,
    notificationFor: notificationFor
  };
})(typeof self !== 'undefined' ? self : this);
