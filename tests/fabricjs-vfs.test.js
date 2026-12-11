/* A config directory, in a page: the four calls that stand between a mod's initialiser and its
 * second line, and what a mod does with the answer.
 *
 * The sequence below is not invented — it is `squeek/appleskin/ModConfig` read from the jar's own
 * bytecode: `FabricLoader.getConfigDir()`, `.resolve("appleskin.json")`, `Files.exists(...)`, and
 * on a first run `save()`, which is `getParent()`, `Files.createDirectories`, `newBufferedWriter`,
 * `write`, `close`. A refusal anywhere in that chain is what stopped AppleSkin before it had
 * registered anything, so each step is checked as the binder resolves it.
 */
const { resolveSite } = require('../tools/fabricjs/runtime/bind');
const { FILES, tree, normalize } = require('../tools/fabricjs/runtime/vfs');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

const names = { classes: {}, instanceMethods: {}, staticMethods: {}, instanceFields: {}, staticFields: {} };
const call = (owner, name, desc, self, args, kind = 'virtual') => {
  const resolved = resolveSite({ id: 1, kind, owner: owner.replace(/\./g, '/'), name, desc }, { names });
  if (!resolved.call) return { reason: resolved.reason, from: resolved.from };
  return { value: resolved.call(self, args || []), from: resolved.from, reason: resolved.reason };
};

/* ---------------- the initialiser's four lines ---------------- */

{
  const dir = call('net.fabricmc.loader.api.FabricLoader', 'getConfigDir', '()Ljava/nio/file/Path;', null, [],
    'static');
  check('FabricLoader#getConfigDir is answered', dir.value !== undefined, dir.reason);
  check('and it is a path the runtime can carry', dir.value && typeof dir.value.$vfsPath === 'string',
    dir.value && dir.value.$vfsPath);
  check('the directory is the config root', dir.value && dir.value.$vfsPath === '/config', dir.value && dir.value.$vfsPath);

  const file = call('java.nio.file.Path', 'resolve', '(Ljava/lang/String;)Ljava/nio/file/Path;',
    dir.value, ['appleskin.json']);
  check('Path#resolve names the file', file.value && file.value.$vfsPath === '/config/appleskin.json',
    file.value && file.value.$vfsPath);

  const exists = call('java.nio.file.Files', 'exists',
    '(Ljava/nio/file/Path;[Ljava/nio/file/LinkOption;)Z', null, [file.value, []]);
  check('Files#exists answers false on a fresh page', exists.value === false, String(exists.value));

  /* save(): the parent, the directory, the writer, the text, the close */
  const parent = call('java.nio.file.Path', 'getParent', '()Ljava/nio/file/Path;', file.value, []);
  check('Path#getParent is the config directory', parent.value && parent.value.$vfsPath === '/config',
    parent.value && parent.value.$vfsPath);

  const made = call('java.nio.file.Files', 'createDirectories',
    '(Ljava/nio/file/Path;[Ljava/nio/file/attribute/FileAttribute;)Ljava/nio/file/Path;', null, [parent.value, []]);
  check('Files#createDirectories returns the directory', made.value && made.value.$vfsPath === '/config',
    made.value && made.value.$vfsPath);

  const writer = call('java.nio.file.Files', 'newBufferedWriter',
    '(Ljava/nio/file/Path;[Ljava/nio/file/OpenOption;)Ljava/io/BufferedWriter;', null, [file.value, []]);
  check('Files#newBufferedWriter gives a writer', writer.value && writer.value.$vfsWriter === true, writer.reason);

  const wrote = call('java.io.BufferedWriter', 'write', '(Ljava/lang/String;)V', writer.value, ['{"saturation":true}']);
  check('BufferedWriter#write is answered', !wrote.reason || wrote.value === undefined, wrote.reason);
  call('java.io.BufferedWriter', 'close', '()V', writer.value, []);

  const after = call('java.nio.file.Files', 'exists',
    '(Ljava/nio/file/Path;[Ljava/nio/file/LinkOption;)Z', null, [file.value, []]);
  check('after the close the file exists', after.value === true, String(after.value));

  const text = call('java.nio.file.Files', 'readString', '(Ljava/nio/file/Path;)Ljava/lang/String;', null, [file.value]);
  check('and it holds what the writer was given', text.value === '{"saturation":true}', JSON.stringify(text.value));
  check('the tree records it', tree.list().includes('/config/appleskin.json'), tree.list().join(' '));
}

/* ---------------- the File the same code holds ---------------- */

{
  const asFile = call('java.nio.file.Path', 'toFile', '()Ljava/io/File;', { $vfsPath: '/config/appleskin.json' }, []);
  check('Path#toFile gives the same path', asFile.value && asFile.value.$vfsFile === '/config/appleskin.json',
    asFile.value && asFile.value.$vfsFile);
  const exists = call('java.io.File', 'exists', '()Z', asFile.value, []);
  check('the File agrees with the tree', exists.value === true, String(exists.value));
  const parentFile = call('java.io.File', 'getParentFile', '()Ljava/io/File;', asFile.value, []);
  check('File#getParentFile is the directory', parentFile.value && parentFile.value.$vfsFile === '/config',
    parentFile.value && parentFile.value.$vfsFile);
}

/* ---------------- paths are paths ---------------- */

{
  check('. and .. collapse', normalize('/config/./a/../b') === '/config/b', normalize('/config/./a/../b'));
  check('an absolute resolve replaces the base',
    FILES['java.nio.file.Path.resolve(Ljava/lang/String;)Ljava/nio/file/Path;']({ $vfsPath: '/config' }, ['/tmp/x']).$vfsPath === '/tmp/x');
  check('the root has no parent', FILES['java.nio.file.Path.getParent()Ljava/nio/file/Path;']({ $vfsPath: '/' }) === null);
}

/* ---------------- and what it does not answer is still refused ---------------- */

{
  const walk = call('java.nio.file.Files', 'walk', '(Ljava/nio/file/Path;[Ljava/nio/file/FileVisitOption;)Ljava/util/stream/Stream;',
    null, [{ $vfsPath: '/config' }, []]);
  check('a Files call the tree does not implement is refused, not undefined',
    typeof walk.value === 'undefined' && typeof walk.reason === 'string', walk.reason);
  check('every entry is spelled the way the binder looks it up',
    Object.keys(FILES).every(key => /^[a-z][\w$]*(\.[\w$]+)*\.[\w$<>$]+\(.*\).+$/.test(key)),
    Object.keys(FILES).find(key => !/^[a-z][\w$]*(\.[\w$]+)*\.[\w$<>$]+\(.*\).+$/.test(key)));
}

if (!ok) process.exitCode = 1;
console.log(ok ? '\nALL PASS' : '\nFAILURES');
