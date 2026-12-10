#!/usr/bin/env node
/* The In-game settings screen, driven through the real page in jsdom:
   find the tab, open it, flip the switch, rebind the key, and search for it.

   Needs a static server on :8000:
       python3 -m http.server 8000
   then:
       node tests/sprint-ui.test.js
*/
const { JSDOM, VirtualConsole } = require('jsdom');

const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const failures = [];
const check = (label, cond, extra) => {
  if (cond) pass++;
  else { fail++; failures.push(label + (extra !== undefined ? ' — ' + extra : '')); }
};

(async () => {
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => {
    if (!/Could not load|Not implemented|css/i.test(e.message)) errs.push(e.message);
  });

  const dom = await JSDOM.fromURL('http://localhost:8000/index.html#/settings/ingame', {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(w) {
      w.HTMLCanvasElement.prototype.getContext = () => null;
      w.fetch = () => Promise.resolve(new Response('{}', {
        status: 404, headers: { 'content-type': 'application/json' }
      }));
    }
  });

  const w = dom.window;
  const d = w.document;
  await new Promise(r => {
    if (d.readyState === 'complete') return r();
    w.addEventListener('load', r);
  });
  await wait(300);

  /* ---------- the tab exists and is reachable ---------- */
  const tab = d.querySelector('.snav-item[data-tab="ingame"]');
  check('there is an In-game tab', !!tab);
  check('it sits in the Game group, after Network',
    tab && tab.previousElementSibling && tab.previousElementSibling.dataset.tab === 'network',
    tab && tab.previousElementSibling && tab.previousElementSibling.dataset.tab);
  check('it says In-game', tab && tab.textContent.trim() === 'In-game', tab && tab.textContent.trim());

  const panel = d.querySelector('.spanel[data-panel="ingame"]');
  check('and it has a panel', !!panel);

  // deep link #/settings/ingame already opened it
  check('the deep link opens it', panel.classList.contains('is-active'),
    d.querySelector('.spanel.is-active') && d.querySelector('.spanel.is-active').dataset.panel);
  check('the heading changes', d.getElementById('settings-title').textContent === 'In-game',
    d.getElementById('settings-title').textContent);

  /* ---------- what is in it ---------- */
  const box = d.getElementById('sprint-toggle');
  const keyBtn = d.getElementById('sprint-key-btn');
  check('the switch is there', !!box && box.type === 'checkbox');
  check('the key button is there', !!keyBtn);
  check('it starts on the launcher default', keyBtn.textContent === 'CTRL', keyBtn.textContent);
  check('it is announced properly', /Sprint key: CTRL/.test(keyBtn.getAttribute('aria-label') || ''),
    keyBtn.getAttribute('aria-label'));

  const rows = [...panel.querySelectorAll('.srow')];
  check('there are two rows', rows.length === 2, rows.length);
  check('the first is the toggle', /Sprint toggle/.test(rows[0].textContent));
  check('the second is the key', /Sprint key/.test(rows[1].textContent));
  check('the key row says Ctrl is the default', /Ctrl/.test(rows[1].textContent));
  check('the toggle explains what it does',
    /stays held|hold/i.test(rows[0].textContent) && /again/i.test(rows[0].textContent),
    rows[0].querySelector('.srow-desc').textContent.slice(0, 90));

  const reset = [...panel.querySelectorAll('button')].find(b => /Reset/.test(b.textContent));
  check('there is a reset button', !!reset);
  check('it resets to the launcher default',
    /SprintToggle\.setKey\(SprintToggle\.DEFAULT_KEY\)/.test(reset.getAttribute('onclick') || ''),
    reset && reset.getAttribute('onclick'));

  /* ---------- flipping it ---------- */
  check('nothing is stored before touching it', w.localStorage.getItem('sprintToggle') === null);
  box.click();
  check('the switch turns it on', w.localStorage.getItem('sprintToggle') === '1',
    w.localStorage.getItem('sprintToggle'));
  check('and the module agrees', w.SprintToggle.enabled() === true);
  box.click();
  check('and off again', w.localStorage.getItem('sprintToggle') === '0');
  box.click();                                  // leave it on for the next part

  /* ---------- choosing the key ---------- */
  keyBtn.click();
  check('clicking asks for a key', /PRESS A KEY/i.test(keyBtn.textContent), keyBtn.textContent);
  check('and marks itself', keyBtn.classList.contains('is-listening'));

  const press = (code, key) => w.dispatchEvent(
    new w.KeyboardEvent('keydown', { code, key: key || code, bubbles: true, cancelable: true })
  );

  press('ShiftLeft', 'Shift');
  check('the key is recorded', w.localStorage.getItem('sprintKey') === 'ShiftLeft',
    w.localStorage.getItem('sprintKey'));
  check('the button shows SHIFT', keyBtn.textContent === 'SHIFT', keyBtn.textContent);
  check('the listening state cleared', keyBtn.classList.contains('is-listening') === false);

  // a click on the button should not also leave a stray listener behind
  press('KeyQ');
  check('a later press does not rebind', w.localStorage.getItem('sprintKey') === 'ShiftLeft',
    w.localStorage.getItem('sprintKey'));

  /* the setting survives a reload of the page state */
  const reloaded = w.SprintToggle.currentKey();
  check('the module reads back what was saved', reloaded === 'ShiftLeft', reloaded);

  /* ---------- search finds it ---------- */
  const search = d.getElementById('settings-search');
  search.value = 'sprint';
  search.dispatchEvent(new w.Event('input', { bubbles: true }));
  const visible = [...panel.querySelectorAll('.srow')].filter(r => !r.classList.contains('is-hidden'));
  check('searching "sprint" keeps both rows', visible.length === 2, visible.length);

  search.value = 'zzzz';
  search.dispatchEvent(new w.Event('input', { bubbles: true }));
  const none = [...panel.querySelectorAll('.srow')].filter(r => !r.classList.contains('is-hidden'));
  check('searching nonsense hides them', none.length === 0, none.length);
  check('and says nothing matched', d.getElementById('settings-empty').classList.contains('is-visible'));

  /* ---------- the tab strip still works ---------- */
  search.value = '';
  search.dispatchEvent(new w.Event('input', { bubbles: true }));
  d.querySelector('.snav-item[data-tab="launcher"]').click();
  check('another tab still activates', d.querySelector('.spanel[data-panel="launcher"]').classList.contains('is-active'));
  d.querySelector('.snav-item[data-tab="ingame"]').click();
  check('and coming back works', d.querySelector('.spanel[data-panel="ingame"]').classList.contains('is-active'));
  check('the hash follows the tab', /#\/settings\/ingame$/.test(w.location.hash), w.location.hash);

  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log('\n' + pass + ' checks passed, ' + fail + ' failed');
  if (fail) {
    console.log('\nFAILURES:');
    failures.forEach(f => console.log('  ✗ ' + f));
    process.exit(1);
  }
  console.log('SPRINT UI OK');
  w.close();
})();
