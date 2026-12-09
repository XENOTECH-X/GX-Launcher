/* Every route still boots and tab switching stays in-page. */
const { JSDOM, VirtualConsole } = require('jsdom');
const wait = ms => new Promise(r => setTimeout(r, ms));
let ok = true;
const check = (l, c, e) => { if (!c) ok = false; console.log((c ? 'PASS ' : 'FAIL ') + l + (e !== undefined ? '  [' + e + ']' : '')); };

const ROUTES = ['home', 'versions', 'browse', 'wardrobe'];
const PANEL = { versions: 'versions-panel' };

(async () => {
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Could not load|Not implemented|css/i.test(e.message)) errs.push(e.message); });

  const dom = await JSDOM.fromURL('http://localhost:8000/index.html#/home', {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.HTMLCanvasElement.prototype.getContext = () => null;
      w.TextEncoder = TextEncoder;
      w.TextDecoder = TextDecoder;
      w.__marker = 'same-window';
      w.fetch = () => Promise.resolve(new Response('{"hits":[],"total_hits":0}', { status: 200, headers: { 'content-type': 'application/json' } }));
    }
  });
  await wait(3000);
  const d = dom.window.document;

  for (const name of ROUTES) {
    const link = d.getElementById('nav-' + name);
    check('there is a ' + name + ' tab', !!link);
    if (!link) continue;
    link.click();
    await wait(350);
    const host = d.getElementById(PANEL[name] || 'view-' + name);
    check(name + ' shows its own panel', !!host && host.getAttribute('aria-hidden') !== 'true',
      host ? String(host.getAttribute('aria-hidden')) : 'missing');
    const active = d.querySelector('.topnav-item.is-active');
    check(name + ' is the active tab', !!active && active.dataset.route === name, active ? active.dataset.route : 'none');
    check(name + ' hash follows', dom.window.location.hash === '#/' + name, dom.window.location.hash);
    check(name + ' has exactly one active tab', d.querySelectorAll('.topnav-item.is-active').length === 1);
  }

  check('switching tabs does not reload the page', dom.window.__marker === 'same-window');
  check('no page errors on any tab', errs.length === 0, errs.slice(0, 2).join(' | '));

  /* the packs screen still opens from a config button */
  const cfg = d.getElementById('pk-config-home');
  if (cfg) {
    cfg.click();
    await wait(600);
    check('the config button opens the textures screen', d.getElementById('pk-screen').classList.contains('is-open'));
    d.getElementById('pk-screen-close').click();
    check('and closes again', !d.getElementById('pk-screen').classList.contains('is-open'));
  }

  dom.window.close();
  console.log(ok ? '\nREGRESSION OK' : '\nFAILURES ABOVE');
  process.exit(ok ? 0 : 1);
})();
