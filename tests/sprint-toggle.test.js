#!/usr/bin/env node
/* Sprint toggle, without a browser.

   Two halves: the pure key maths, and the real module running in jsdom against
   a real iframe document standing in for the game window. The point of the
   second half is that the *physical* press must never reach the game — only the
   synthetic held / let-go pair may. */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'sprint-toggle.js'), 'utf8');

let pass = 0, fail = 0;
const failures = [];
const check = (label, cond, extra) => {
  if (cond) pass++;
  else { fail++; failures.push(label + (extra !== undefined ? ' — ' + extra : '')); }
};

const dom = new JSDOM(`<!doctype html><html><body>
  <label><input type="checkbox" id="sprint-toggle"></label>
  <button id="sprint-key-btn">CTRL</button>
</body></html>`, { runScripts: 'outside-only', url: 'https://launcher.test/' });

const w = dom.window;
const toasts = [];
w.showToast = msg => toasts.push(msg);
w.eval(source);

const S = w.SprintToggle;
const doc = w.document;

(async () => {

/* ---------- the module loads and stays out of the way ---------- */
check('the module exposes itself', !!S);
check('the default key is Ctrl', S.DEFAULT_KEY === 'ControlLeft');
check('the open wrapper is installed once', w.__potatoSprintOpen === true);

/* ---------- key maths ---------- */
const ctrl = S.keyInfo('ControlLeft');
check('Ctrl describes itself', ctrl.label === 'CTRL' && ctrl.key === 'Control' && ctrl.keyCode === 17,
  JSON.stringify(ctrl));
check('right Ctrl is its own key', S.keyInfo('ControlRight').label === 'R-CTRL');
check('Shift is 16', S.keyInfo('ShiftLeft').keyCode === 16);
check('space is 32', S.keyInfo('Space').keyCode === 32);
check('letters carry a real keyCode', S.keyInfo('KeyW').keyCode === 87 && S.keyInfo('KeyW').key === 'w');
check('digits carry a real keyCode', S.keyInfo('Digit4').keyCode === 52);
check('function keys go past F10', S.keyInfo('F12').keyCode === 123);
check('an unknown code still has a label', S.keyInfo('IntlRo').label.length > 0);
check('an empty key falls back to Ctrl', S.keyInfo('').code === 'ControlLeft');

check('a code comes off the event', S.codeOf({ code: 'KeyQ' }) === 'KeyQ');
check('an old event is read by keyCode', S.codeOf({ keyCode: 16 }) === 'ShiftLeft');
check('an unmappable keyCode gives nothing', S.codeOf({ keyCode: 3 }) === '');

/* ---------- the settings switch ---------- */
const box = doc.getElementById('sprint-toggle');
const keyBtn = doc.getElementById('sprint-key-btn');

check('the switch starts off', S.enabled() === false && box.checked === false);
box.click();
check('flipping the switch stores the setting', S.enabled() === true && w.localStorage.getItem('sprintToggle') === '1');
check('and says so', toasts.some(t => /Sprint toggle on/i.test(t)), toasts.join(' | '));
S.setEnabled(false);
check('flipping it back stores that too', S.enabled() === false && w.localStorage.getItem('sprintToggle') === '0');

/* pressing the key button waits for a key, then records it */
keyBtn.click();
check('the button asks for a key', /PRESS A KEY/i.test(keyBtn.textContent), keyBtn.textContent);
const press = code => {
  const ev = new w.KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true });
  w.dispatchEvent(ev);
  return ev;
};
press('ShiftLeft');
check('the pressed key is stored', w.localStorage.getItem('sprintKey') === 'ShiftLeft',
  w.localStorage.getItem('sprintKey'));
check('the button shows it', keyBtn.textContent === 'SHIFT', keyBtn.textContent);
check('and the listening state is gone', keyBtn.classList.contains('is-listening') === false);

keyBtn.click();
press('Escape');
check('Escape cancels instead of being stored', w.localStorage.getItem('sprintKey') === 'ShiftLeft');
check('the label survives a cancel', keyBtn.textContent === 'SHIFT');

S.setKey('ControlLeft');
check('the key can be set directly', S.currentKey() === 'ControlLeft' && keyBtn.textContent === 'CTRL');
S.setKey('ControlLeft');
check('the button follows a direct set', keyBtn.textContent === 'CTRL', keyBtn.textContent);

/* ---------- a document standing in for the game ---------- */
const frame = doc.createElement('iframe');
doc.body.appendChild(frame);
const game = frame.contentDocument;
check('the frame has a document to drive', !!game && !!game.documentElement);

const seen = [];
const watch = ev => {
  seen.push({ type: ev.type, synthetic: ev.potatoSynthetic === true, code: ev.code, keyCode: ev.keyCode, key: ev.key });
};
game.addEventListener('keydown', watch);
game.addEventListener('keyup', watch);

const realKey = (type, code, extra) => {
  const ev = new w.KeyboardEvent(type, Object.assign({ code, bubbles: true, cancelable: true }, extra || {}));
  game.dispatchEvent(ev);
  return ev;
};

/* off: the game gets everything, untouched */
realKey('keydown', 'ControlLeft');
realKey('keyup', 'ControlLeft');
check('with the toggle off nothing is intercepted',
  seen.length === 2 && seen.every(e => e.synthetic === false) && S.isHeld() === false,
  JSON.stringify(seen));

/* on */
seen.length = 0;
S.setEnabled(true);
check('the game document is attached', S.attachDocument(game) === true);
check('attaching twice is a no-op', S.attachDocument(game) === false);

const first = realKey('keydown', 'ControlLeft');
check('the physical press is swallowed', first.defaultPrevented === true);
check('the game is told the key went down', 
  seen.length === 1 && seen[0].type === 'keydown' && seen[0].synthetic === true, JSON.stringify(seen));
check('the synthetic event carries the real keyCode', seen[0].keyCode === 17 && seen[0].code === 'ControlLeft',
  JSON.stringify(seen[0]));
check('and the key name', seen[0].key === 'Control');
check('the hold is remembered', S.isHeld() === true && S.heldDocument() === game);

/* a key repeat must not toggle again */
seen.length = 0;
realKey('keydown', 'ControlLeft', { repeat: true });
check('holding the key down does not re-toggle', seen.length === 0 && S.isHeld() === true);

/* letting go of the physical key must not end the hold */
seen.length = 0;
const up = realKey('keyup', 'ControlLeft');
check('the physical release is swallowed', up.defaultPrevented === true);
check('nothing reaches the game on release', seen.length === 0, JSON.stringify(seen));
check('the hold survives the release', S.isHeld() === true);

/* second tap lets go */
seen.length = 0;
realKey('keydown', 'ControlLeft');
check('the second tap sends exactly one keyup',
  seen.length === 1 && seen[0].type === 'keyup' && seen[0].synthetic === true, JSON.stringify(seen));
check('and the hold is over', S.isHeld() === false);

/* a different key is ignored while Ctrl is the setting */
seen.length = 0;
realKey('keydown', 'KeyW');
check('other keys reach the game normally', seen.length === 1 && seen[0].synthetic === false);

/* changing the key mid-flight uses the new one */
S.setKey('ShiftLeft');
seen.length = 0;
realKey('keydown', 'ShiftLeft');
check('the chosen key is the one that toggles',
  seen.length === 1 && seen[0].keyCode === 16 && seen[0].code === 'ShiftLeft', JSON.stringify(seen));
S.release();

realKey('keyup', 'ShiftLeft');
check('after a release the key is inert', S.isHeld() === false);

/* switching the setting off lets go of anything held */
S.setKey('ControlLeft');
S.setEnabled(true);
seen.length = 0;
realKey('keydown', 'ControlLeft');
check('held again', S.isHeld() === true);
seen.length = 0;
S.setEnabled(false);
check('turning the toggle off releases the key',
  seen.length === 1 && seen[0].type === 'keyup' && S.isHeld() === false, JSON.stringify(seen));
seen.length = 0;
realKey('keyup', 'ControlLeft');
check('and the game gets that release through', seen.length === 1 && seen[0].synthetic === false);

/* ---------- where the events land ---------- */
S.setEnabled(true);
const canvas = game.createElement('canvas');
game.body.appendChild(canvas);
S.release();

let landed = null;
canvas.addEventListener('keydown', e => { if (e.potatoSynthetic) landed = e; });
realKey('keydown', 'ControlLeft');
check('the synthetic key press lands on the canvas', landed && landed.target === canvas,
  landed && landed.target && landed.target.tagName);
check('and it still bubbles up to the document', seen.some(e => e.synthetic && e.type === 'keydown'));
S.release();

/* a client that drops held keys on blur gets the hold back on focus */
game.defaultView.dispatchEvent(new w.Event('focus'));
check('nothing is re-sent while nothing is held', S.isHeld() === false);
realKey('keydown', 'ControlLeft');
check('held again for the focus test', S.isHeld() === true);
seen.length = 0;
game.defaultView.dispatchEvent(new w.Event('focus'));
check('focusing the game re-asserts a held key',
  seen.length === 1 && seen[0].type === 'keydown' && seen[0].synthetic === true, JSON.stringify(seen));
S.release();

/* ---------- finding the game ---------- */
S.setEnabled(true);
const outer = S.documentsIn(w);
check('the launcher document is reachable', outer.indexOf(doc) !== -1);
check('and frames inside it are found', outer.indexOf(game) !== -1, outer.length);

const nested = doc.createElement('iframe');
game.body.appendChild(nested);
const innerDoc = nested.contentDocument;
check('frames inside frames are found too', S.documentsIn(w).indexOf(innerDoc) !== -1);
S.attachDocument(innerDoc);
check('a nested frame can be driven',
  (() => {
    let hits = 0;
    innerDoc.addEventListener('keydown', e => { if (e.potatoSynthetic) hits++; });
    const ev = new w.KeyboardEvent('keydown', { code: 'ControlLeft', bubbles: true, cancelable: true });
    innerDoc.dispatchEvent(ev);
    S.release();
    return hits === 1;
  })());

/* ---------- watched windows ---------- */
S._reset();
S.setEnabled(true);
const fakeGameDoc = frame.contentDocument; // same document, freshly attached after reset
const fakeWin = { closed: false, document: fakeGameDoc };
S.watchWindow(fakeWin);
check('a window can be followed', S.documentsIn(fakeWin).indexOf(fakeGameDoc) !== -1);
const id = S.watchWindow(fakeWin);
check('following twice is harmless', typeof id === 'number');

const opened = { closed: false, document: fakeGameDoc };
const opener = { open: () => opened };
check('the open wrapper installs on any window', S.wrapOpen(opener) === true);
check('and does not wrap twice', S.wrapOpen(opener) === false);
check('the wrapper returns what the browser returned', opener.open('https://x') === opened);

S.release();
S.stopAll();

/* ---------- a window we cannot reach ---------- */
const blind = {
    closed: false,
    get document() { throw new Error('SecurityError: cross-origin'); }
};
check('an unreachable window yields no documents', S.documentsIn(blind).length === 0);
S.watchWindow(blind);
await new Promise(r => setTimeout(r, 1500));
check('and the launcher says why nothing happens',
    toasts.some(t => /cannot reach/.test(t)), toasts.join(' | '));
S.stopAll();

console.log('\n' + pass + ' checks passed, ' + fail + ' failed');
if (fail) {
  console.log('\nFAILURES:');
  failures.forEach(f => console.log('  ✗ ' + f));
  process.exit(1);
}
console.log('SPRINT TOGGLE OK');

})();
