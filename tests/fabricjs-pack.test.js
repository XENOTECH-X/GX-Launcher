/* What a JavaScript client needs to be one file, and what breaks when it is made one. */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { pack, plan, write, scriptSafe } = require('../tools/fabricjs/names/pack-single-html.js');

let passes = 0;
const failures = [];
function check(name, pass, detail) {
  if (pass) { passes++; console.log(`PASS ${name}${detail === undefined ? '' : `  [${detail}]`}`); }
  else { failures.push(name); console.log(`FAIL ${name}${detail === undefined ? '' : `  [${detail}]`}`); }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fabricjs-pack-'));

/* a template shaped like the workspace's: the game by URL, the packs by URL, and a boot script */
const template = path.join(dir, 'index.html');
fs.writeFileSync(template, `<!DOCTYPE html>
<html><head><title>Eaglercraft</title>
<script>window.eaglercraftXClientScriptURL = "classes.js?v=c70";</script>
<script src="classes.js?v=c70"></script>
<script>
  var opts = {
    assetsURI: [
      { url: "assets.epk?v=c44", path: "" },
      { url: "sounds.epk?v=c44", path: "" },
      { url: "music.epk?v=c48", path: "" }
    ]
  };
</script></head><body></body></html>
`);

const classes = path.join(dir, 'classes.js');
fs.writeFileSync(classes, 'var $rt_globals={};function $rt_str(s){return s}\nvar a=1,b=2;\n');

const web = path.join(dir, 'web');
fs.mkdirSync(web);
fs.writeFileSync(path.join(web, 'assets.epk'), Buffer.from([0x45, 0x50, 0x4b, 1, 2, 3]));
fs.writeFileSync(path.join(web, 'sounds.epk'), Buffer.from([0x45, 0x50, 0x4b, 9]));
fs.writeFileSync(path.join(web, 'music.epk'), Buffer.from([0x45, 0x50, 0x4b, 7]));

const out = path.join(dir, 'client.html');
execFileSync(process.execPath,
  [path.join(__dirname, '../tools/fabricjs/names/pack-single-html.js'),
    '--template', template, '--classes', classes, '--web', web, '--output', out],
  { encoding: 'utf8', stdio: 'pipe' });

const html = fs.readFileSync(out, 'utf8');

check('the game is in the file, not behind a URL', html.includes('$rt_globals'), `${html.length} bytes`);
check('and nothing still asks for classes.js by name',
  !/classes\.js/.test(html), (html.match(/classes\.js/g) || []).length);
check('the game is in the file exactly once, not as a script tag and an inlined copy of itself',
  (html.match(/\$rt_globals/g) || []).length === 1 && !/data:text\/javascript/.test(html),
  (html.match(/\$rt_globals/g) || []).length + ' copies, ' + (html.match(/data:text\/javascript/g) || []).length + ' data uris');
check('the script tag that would have fetched it is gone',
  !/<script[^>]*src\s*=\s*["']classes\.js/i.test(html));
check('and the URL the game spawns its workers from is a blob of the game itself',
  /eaglercraftXClientScriptURL = URL\.createObjectURL\(new Blob\(\[document\.getElementById\("fabricjs-game"\)\.textContent\]/.test(html));
check('the packs are data URIs', html.includes('data:application/octet-stream;base64,'),
  (html.match(/data:application\/octet-stream/g) || []).length);
check('assets.epk is inlined, because a client without textures is not a client',
  html.includes(Buffer.from([0x45, 0x50, 0x4b, 1, 2, 3]).toString('base64')));
check('music is left out unless it is asked for, and its entry goes with it',
  !/music\.epk/.test(html), /music\.epk/.test(html) ? 'music still referenced' : 'dropped');

/* A real client is 66 MB of JavaScript and a few hundred megabytes of packs. Base64 makes each
 * of those a third larger, and an engine refuses to build a string past about 512 million
 * characters: the first attempt at the real build died with "Invalid string length" after
 * forty minutes of compiling. The document is therefore planned as parts and written one part
 * at a time, and this is the part of that which can be checked without a real client. */
{
  const planned = plan({ template, classes, web, music: false });
  const total = planned.parts.reduce((n, p) => n + Buffer.byteLength(p, 'utf8'), 0);
  const largest = Math.max(...planned.parts.map(p => Buffer.byteLength(p, 'utf8')));
  check('the document is planned in parts, and no part is the document',
    planned.parts.length > 3 && largest < total, `${planned.parts.length} parts, largest ${largest} of ${total}`);

  const rewritten = path.join(dir, 'written.html');
  const bytes = write(planned, rewritten);
  const packed = pack({ template, classes, web, music: false });
  check('and what is written is exactly what the parts add up to',
    bytes === Buffer.byteLength(packed.html, 'utf8') && fs.readFileSync(rewritten, 'utf8') === packed.html,
    `${bytes} bytes`);
}

/* the packager is a text inliner, and a text inliner's one job is to not break on text */
check('a string that spells an end tag is escaped', scriptSafe('var s="</script>"') === 'var s="<\\/script>"',
  scriptSafe('a</SCRIPT>b'));

{
  const hostile = path.join(dir, 'hostile.js');
  fs.writeFileSync(hostile, 'var s = "</script><b>not markup</b>";');
  const packed = pack({ template, classes: hostile, web, music: false });
  check('and a game file containing one does not end the script it is in',
    !/<\/script><b>/.test(packed.html) && packed.html.includes('<\\/script><b>'));
}

{
  const packed = pack({ template, classes, web, music: true });
  check('music can be included when a build wants it', packed.epks.some(e => e.startsWith('music.epk')),
    packed.epks.join(', '));
}

{
  /* a missing assets.epk is a client that starts with no textures: worth saying out loud */
  const bare = path.join(dir, 'bare');
  fs.mkdirSync(bare);
  const packed = pack({ template, classes, web: bare, music: false });
  check('a pack that is not there is skipped rather than inlined wrong',
    packed.epks.length === 0 && packed.skipped.length === 3, packed.skipped.join(', '));
  check('and its entry is removed, so the client does not ask for a file that is not there',
    !/assets\.epk|sounds\.epk|music\.epk/.test(packed.html));
}

fs.rmSync(dir, { recursive: true, force: true });

console.log(failures.length ? `\nFAILURES\n${failures.map(f => '  ' + f).join('\n')}` : `\nALL PASS (${passes} checks)`);
process.exit(failures.length ? 1 : 0);
