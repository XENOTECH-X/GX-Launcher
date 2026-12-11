/* SemanticVersion, as Fabric defines it rather than as semver.org does.
 *
 * Fabric's version is semver with two differences that matter to a mod asking "am I new
 * enough": a wildcard component (`1.2.x`) parses, and a missing component is zero, so `1.2`
 * and `1.2.0` compare equal but do not stringify equal. The pieces a mod reads are the
 * components, the prerelease key and the build key; comparison is by component, then by
 * prerelease, and the build key never affects order (it is metadata, as in semver).
 *
 * Nothing here is stubbed: what a mod calls is implemented, and what is not implemented is
 * not handed out. That is the same rule the rest of this tree holds to.
 */

const WILDCARD = /^(x|X|\*)$/;

function parseComponent(text) {
  if (WILDCARD.test(text)) return null;
  if (!/^\d+$/.test(text)) throw new Error(`fabricjs: "${text}" is not a version component`);
  return Number(text);
}

class SemanticVersion {
  constructor(components, prerelease, build) {
    this.components = components;
    this.prerelease = prerelease || [];
    this.build = build || [];
    Object.freeze(this.components);
    Object.freeze(this.prerelease);
    Object.freeze(this.build);
  }

  static parse(text) {
    const raw = String(text).trim();
    if (!raw) throw new Error('fabricjs: an empty string is not a version');
    let rest = raw;
    let build = [];
    const plus = rest.indexOf('+');
    if (plus >= 0) {
      build = rest.slice(plus + 1).split('.');
      rest = rest.slice(0, plus);
    }
    let prerelease = [];
    const dash = rest.indexOf('-');
    if (dash >= 0) {
      prerelease = rest.slice(dash + 1).split('.');
      rest = rest.slice(0, dash);
    }
    const components = rest.split('.').map(parseComponent);
    while (components.length && components[components.length - 1] === null) components.pop();
    return new SemanticVersion(components, prerelease, build);
  }

  getVersionComponent(index) {
    const value = this.components[index];
    return value === undefined || value === null ? 0 : value;
  }

  getVersionComponents() {
    return this.components.map(v => (v === null ? 0 : v));
  }

  getPrereleaseKey() {
    return this.prerelease.slice();
  }

  getBuildKey() {
    return this.build.slice();
  }

  compareTo(other) {
    const a = this.getVersionComponents();
    const b = other.getVersionComponents();
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const x = a[i] === undefined ? 0 : a[i];
      const y = b[i] === undefined ? 0 : b[i];
      if (x !== y) return x < y ? -1 : 1;
    }
    /* a release outranks any prerelease of the same version, and two prereleases compare
     * component by component, numerically where both halves are numbers */
    if (!this.prerelease.length && other.prerelease.length) return 1;
    if (this.prerelease.length && !other.prerelease.length) return -1;
    const n = Math.max(this.prerelease.length, other.prerelease.length);
    for (let i = 0; i < n; i++) {
      const x = this.prerelease[i];
      const y = other.prerelease[i];
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      if (x === y) continue;
      const nx = /^\d+$/.test(x);
      const ny = /^\d+$/.test(y);
      if (nx && ny) return Number(x) < Number(y) ? -1 : 1;
      if (nx !== ny) return nx ? -1 : 1;
      return x < y ? -1 : 1;
    }
    return 0;
  }

  equals(other) {
    return other instanceof SemanticVersion && this.compareTo(other) === 0 &&
      this.prerelease.join('.') === other.prerelease.join('.');
  }

  toString() {
    let text = this.components.map(v => (v === null ? 'x' : String(v))).join('.');
    if (this.prerelease.length) text += '-' + this.prerelease.join('.');
    if (this.build.length) text += '+' + this.build.join('.');
    return text;
  }
}

module.exports = { SemanticVersion };
