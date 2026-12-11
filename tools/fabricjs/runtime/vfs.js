'use strict';
/**
 * A config directory, in a page.
 *
 * The first thing a mod does after registering its receivers is ask the loader where it may write
 * its config, and every jar that has settings does it in the *second* line of its initialiser:
 * `FabricLoader.getConfigDir().resolve("appleskin.json")`, then a builder, then `load()`, which
 * ends in `save()` when the file is not there.
 *
 * In a browser there is no such directory, and there does not need to be one: the file is only
 * ever read back by the same mod, in the same page, and a page that wants a config to persist has
 * `localStorage` for that. What the mod needs is an object that answers the calls it makes, so
 * that the initialiser finishes. That is what this is — a Path and a File and a BufferedWriter
 * over a Map, so `save()` writes somewhere and `exists()` answers no.
 *
 * Nothing here is invented behaviour on the *game's* side: `java.nio.file` is not compiled into
 * the client at all, so there is no client answer to prefer. These are the JDK members a mod's
 * config code touches, written once, and `Path`/`File`/`BufferedWriter` carriers are the same
 * idea as `runtimeList`: an object that answers the names the calls come in under.
 *
 * A path is a string ('/config/appleskin.json'); the carriers are `{ $vfsPath }` and
 * `{ $vfsFile }`, tagged so a report can say what it handed the mod.
 */

/** '/a/./b/' -> '/a/b'; relative segments are joined under the config root */
function normalize(raw) {
  const absolute = String(raw).startsWith('/');
  const parts = [];
  for (const piece of String(raw).split('/')) {
    if (!piece || piece === '.') continue;
    if (piece === '..') { parts.pop(); continue; }
    parts.push(piece);
  }
  const body = parts.join('/');
  return (absolute ? '/' : '') + body || '/';
}

function pathOf(value) {
  if (value == null) return null;
  if (typeof value === 'string') return normalize(value);
  if (value.$vfsPath !== undefined) return value.$vfsPath;
  if (value.$vfsFile !== undefined) return value.$vfsFile;
  return null;
}

/** where a mod's config goes when it asks for one: the root of the virtual tree */
const CONFIG_DIR = '/config';

const path = raw => ({ $vfsPath: normalize(raw) });
const file = raw => ({ $vfsFile: normalize(raw) });
const join = (base, other) => {
  const from = pathOf(base);
  const to = String(other);
  if (to.startsWith('/')) return path(to);
  return path(`${from || CONFIG_DIR}/${to}`);
};

/**
 * The virtual tree: one Map for the life of the page. A directory is recorded so `exists()` and
 * `createDirectories()` agree with each other; a file holds the text its writer was given.
 */
class Tree {
  constructor() { this.entries = new Map(); }
  isDir(p) { const e = this.entries.get(p); return !!e && e.kind === 'dir'; }
  exists(p) { return this.entries.has(p); }
  mkdirs(p) {
    const at = normalize(p);
    const parts = at.split('/').filter(Boolean);
    let walk = '';
    for (const piece of parts) {
      walk = `${walk}/${piece}`;
      if (!this.entries.has(walk)) this.entries.set(walk, { kind: 'dir' });
    }
    return at;
  }
  write(p, text) { this.entries.set(normalize(p), { kind: 'file', text: String(text) }); }
  read(p) { const e = this.entries.get(normalize(p)); return e && e.kind === 'file' ? e.text : null; }
  /** what a report shows: the paths, in the order they were made */
  list() { return [...this.entries.keys()].sort(); }
}

const tree = new Tree();

/** a BufferedWriter over the tree: `write` appends, `close` puts the text in place */
function bufferedWriter(target) {
  return { $vfsWriter: true, $vfsPath: normalize(target), $text: '' };
}

/**
 * Every member here is a JDK member (or the loader call that hands out the directory), so the
 * binder asks these before the client: there is nothing in a compiled game to prefer for
 * `Files.newBufferedWriter`. Keys are the binder's spelling: dotted owner, name, descriptor.
 */
const FILES = {
  /* ---- the loader hands out a directory ---- */
  'net.fabricmc.loader.api.FabricLoader.getConfigDir()Ljava/nio/file/Path;': () => path(CONFIG_DIR),
  'net.fabricmc.loader.api.FabricLoader.getGameDir()Ljava/nio/file/Path;': () => path('/'),

  /* ---- Path: what a mod does with it ---- */
  'java.nio.file.Path.resolve(Ljava/lang/String;)Ljava/nio/file/Path;': (self, args) => join(self, args[0]),
  'java.nio.file.Path.resolve(Ljava/nio/file/Path;)Ljava/nio/file/Path;': (self, args) => join(self, pathOf(args[0]) || ''),
  'java.nio.file.Path.getParent()Ljava/nio/file/Path;': self => {
    const at = pathOf(self);
    if (!at || at === '/') return null;
    const cut = at.replace(/\/[^/]*$/, '');
    return path(cut || '/');
  },
  'java.nio.file.Path.getFileName()Ljava/nio/file/Path;': self => {
    const at = pathOf(self) || '';
    return path(at.replace(/^.*\//, ''));
  },
  'java.nio.file.Path.toFile()Ljava/io/File;': self => file(pathOf(self)),
  'java.nio.file.Path.toPath()Ljava/nio/file/Path;': self => path(pathOf(self)),
  'java.nio.file.Path.toString()Ljava/lang/String;': self => pathOf(self),
  'java.nio.file.Path.toAbsolutePath()Ljava/nio/file/Path;': self => path(pathOf(self)),
  'java.nio.file.Path.normalize()Ljava/nio/file/Path;': self => path(pathOf(self)),
  'java.nio.file.Path.equals(Ljava/lang/Object;)Z': (self, args) => pathOf(self) === pathOf(args[0]),

  /* ---- Files: the three calls a config write makes ---- */
  'java.nio.file.Files.exists(Ljava/nio/file/Path;[Ljava/nio/file/LinkOption;)Z': (self, args) => tree.exists(pathOf(args[0])),
  'java.nio.file.Files.exists(Ljava/nio/file/Path;)Z': (self, args) => tree.exists(pathOf(args[0])),
  'java.nio.file.Files.notExists(Ljava/nio/file/Path;[Ljava/nio/file/LinkOption;)Z': (self, args) => !tree.exists(pathOf(args[0])),
  'java.nio.file.Files.createDirectories(Ljava/nio/file/Path;[Ljava/nio/file/attribute/FileAttribute;)Ljava/nio/file/Path;': (self, args) => {
    tree.mkdirs(pathOf(args[0]));
    return path(pathOf(args[0]));
  },
  'java.nio.file.Files.createDirectories(Ljava/nio/file/Path;)Ljava/nio/file/Path;': (self, args) => {
    tree.mkdirs(pathOf(args[0]));
    return path(pathOf(args[0]));
  },
  'java.nio.file.Files.createFile(Ljava/nio/file/Path;[Ljava/nio/file/attribute/FileAttribute;)Ljava/nio/file/Path;': (self, args) => {
    if (!tree.exists(pathOf(args[0]))) tree.write(pathOf(args[0]), '');
    return path(pathOf(args[0]));
  },
  'java.nio.file.Files.deleteIfExists(Ljava/nio/file/Path;)Z': (self, args) => tree.entries.delete(pathOf(args[0])),
  'java.nio.file.Files.delete(Ljava/nio/file/Path;)V': (self, args) => { tree.entries.delete(pathOf(args[0])); },
  'java.nio.file.Files.isDirectory(Ljava/nio/file/Path;[Ljava/nio/file/LinkOption;)Z': (self, args) => tree.isDir(pathOf(args[0])),
  'java.nio.file.Files.newBufferedWriter(Ljava/nio/file/Path;[Ljava/nio/file/OpenOption;)Ljava/io/BufferedWriter;': (self, args) => bufferedWriter(pathOf(args[0])),
  'java.nio.file.Files.newBufferedWriter(Ljava/nio/file/Path;[Ljava/nio/file/OpenOption;[Ljava/nio/file/attribute/FileAttribute;)Ljava/io/BufferedWriter;': (self, args) => bufferedWriter(pathOf(args[0])),
  'java.nio.file.Files.readString(Ljava/nio/file/Path;)Ljava/lang/String;': (self, args) => tree.read(pathOf(args[0])) || '',
  'java.nio.file.Files.writeString(Ljava/nio/file/Path;Ljava/lang/CharSequence;[Ljava/nio/file/OpenOption;)Ljava/nio/file/Path;': (self, args) => {
    tree.write(pathOf(args[0]), String(args[1]));
    return path(pathOf(args[0]));
  },

  /* ---- BufferedWriter: the write and the close ---- */
  'java.io.BufferedWriter.write(Ljava/lang/String;)V': (self, args) => { self.$text += String(args[0]); },
  'java.io.BufferedWriter.write(Ljava/lang/String;II)V': (self, args) => { self.$text += String(args[0]).slice(args[1] | 0, (args[1] | 0) + (args[2] | 0)); },
  'java.io.BufferedWriter.write(I)V': (self, args) => { self.$text += String.fromCharCode(args[0] | 0); },
  'java.io.BufferedWriter.write([C)V': (self, args) => { self.$text += (args[0] || []).map(c => String.fromCharCode(c)).join(''); },
  'java.io.BufferedWriter.newLine()V': self => { self.$text += '\n'; },
  'java.io.BufferedWriter.flush()V': () => undefined,
  'java.io.BufferedWriter.close()V': self => { if (self && self.$vfsPath) tree.write(self.$vfsPath, self.$text || ''); },
  /* a Writer's `append` comes back through the surface, but a mod that built one here gets this */
  'java.io.BufferedWriter.append(Ljava/lang/CharSequence;)Ljava/io/Writer;': (self, args) => {
    self.$text += String(args[0] == null ? 'null' : args[0]);
    return self;
  },

  /* ---- File: the same object a mod asked for ---- */
  'java.io.File.exists()Z': self => tree.exists(pathOf(self)),
  'java.io.File.isDirectory()Z': self => tree.isDir(pathOf(self)),
  'java.io.File.getPath()Ljava/lang/String;': self => pathOf(self),
  'java.io.File.getAbsolutePath()Ljava/lang/String;': self => pathOf(self),
  'java.io.File.getName()Ljava/lang/String;': self => (pathOf(self) || '').replace(/^.*\//, ''),
  'java.io.File.getParent()Ljava/lang/String;': self => {
    const at = pathOf(self) || '';
    const cut = at.replace(/\/[^/]*$/, '');
    return cut || null;
  },
  'java.io.File.getParentFile()Ljava/io/File;': self => {
    const at = pathOf(self) || '';
    const cut = at.replace(/\/[^/]*$/, '');
    return cut ? file(cut) : null;
  },
  'java.io.File.toString()Ljava/lang/String;': self => pathOf(self),
  'java.io.File.toPath()Ljava/nio/file/Path;': self => path(pathOf(self)),
  'java.io.File.mkdirs()Z': self => { tree.mkdirs(pathOf(self)); return true; },
  'java.io.File.mkdir()Z': self => { tree.mkdirs(pathOf(self)); return true; },
  'java.io.File.delete()Z': self => tree.entries.delete(pathOf(self)),
  'java.io.File.length()J': self => BigInt((tree.read(pathOf(self)) || '').length)
};

module.exports = { FILES, tree, path, file, normalize, pathOf, CONFIG_DIR };
