import { execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { SEMVER_PATTERN, parseSemver } from './skill-helpers.js';

/**
 * The skill version index (registry-versions.json, spec skill-forge #145): for every skill in
 * registry.json, each superseded version that reached the base branch, with the last first-parent
 * commit there whose registry-lock.json carries it and that commit's package integrity. Installers
 * fetch an older version's files at that commit when a consumer's range misses the current one.
 *
 * The index is a function of git history, so it is built from the base branch's first-parent
 * history up to its merge-base with HEAD: squash merges orphan branch commits, and a base that
 * moves on does not make a branch's index wrong.
 */

export const VERSION_INDEX_NAME = 'registry-versions.json';
export const SKILL_PACKAGE_PREFIX = 'inventory/skills/';
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
}

function tryGit(root, args) {
  try {
    return git(root, args);
  } catch {
    return null;
  }
}

export function compareVersions(a, b) {
  const x = parseSemver(a);
  const y = parseSemver(b);
  return (x.major - y.major) || (x.minor - y.minor) || (x.patch - y.patch);
}

/**
 * Where the registry's history stands: { kind: 'none' } outside a git checkout of the registry,
 * { kind: 'shallow' | 'nobase', fix } when the history cannot be read, else
 * { kind: 'ok', base, mergeBase }. `base` is a ref name such as origin/dev.
 */
export function historyState(root, requestedBase = null) {
  const top = tryGit(root, ['rev-parse', '--show-toplevel']);
  if (!top || fs.realpathSync(top) !== fs.realpathSync(root)) return { kind: 'none' };
  if (tryGit(root, ['rev-parse', '--is-shallow-repository']) === 'true') {
    return { kind: 'shallow', fix: 'git fetch --unshallow origin dev' };
  }
  const candidates = requestedBase ? [requestedBase] : ['origin/dev', 'origin/main'];
  const base = candidates.find((ref) => tryGit(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]));
  if (!base) {
    return { kind: 'nobase', fix: requestedBase ? `git fetch origin ${requestedBase.replace(/^origin\//, '')}` : 'git fetch origin dev' };
  }
  const mergeBase = tryGit(root, ['merge-base', base, 'HEAD']);
  if (!mergeBase) return { kind: 'nobase', fix: `merge ${base} into this branch` };
  return { kind: 'ok', base, mergeBase };
}

/** A reader of registry-lock.json at any commit, cached per commit; null when the commit has none. */
export function lockReader(root) {
  const cache = new Map();
  return (commit) => {
    if (!cache.has(commit)) {
      const text = tryGit(root, ['show', `${commit}:registry-lock.json`]);
      let lock = null;
      try {
        lock = text ? JSON.parse(text) : null;
      } catch {
        lock = null;
      }
      cache.set(commit, lock);
    }
    return cache.get(commit);
  };
}

/** The skill packages of one lock: name → { version, integrity }. */
export function skillPackages(lock) {
  const out = new Map();
  for (const [key, entry] of Object.entries(lock?.packages || {})) {
    if (!key.startsWith(SKILL_PACKAGE_PREFIX)) continue;
    const name = key.slice(SKILL_PACKAGE_PREFIX.length);
    if (!name || name.includes('/') || entry?.name !== name) continue;
    if (typeof entry.version !== 'string' || !SEMVER_PATTERN.test(entry.version) || typeof entry.integrity !== 'string') continue;
    out.set(name, { version: entry.version, integrity: entry.integrity });
  }
  return out;
}

function currentVersions(registry) {
  const current = new Map();
  for (const skill of registry.skills || []) {
    if (!skill?.name) continue;
    current.set(skill.name, new Set([...(current.get(skill.name) || []), skill.version]));
  }
  return current;
}

/** Builds the index from the first-parent history of `mergeBase` (historyState). */
export function buildVersionIndex(root, registry, state, readLock = lockReader(root)) {
  const current = currentVersions(registry);
  const commits = git(root, ['log', '--first-parent', '--format=%H', state.mergeBase, '--', 'registry-lock.json']).split('\n').filter(Boolean);
  const found = new Map();
  // Newest first, so the first commit seen carrying a version is the last one on the base.
  for (const commit of commits) {
    for (const [name, pkg] of skillPackages(readLock(commit))) {
      const versions = current.get(name);
      if (!versions || versions.has(pkg.version)) continue;
      const list = found.get(name) || new Map();
      if (!list.has(pkg.version)) list.set(pkg.version, { version: pkg.version, commit, integrity: pkg.integrity });
      found.set(name, list);
    }
  }
  const skills = {};
  for (const name of [...found.keys()].sort()) {
    skills[name] = [...found.get(name).values()].sort((a, b) => compareVersions(a.version, b.version));
  }
  return { schemaVersion: 1, base: state.base.replace(/^origin\//, ''), skills };
}

/** Errors in an index file: shape, order, each entry's commit and integrity, and completeness. */
export function checkVersionIndex(root, registry, index, state, readLock = lockReader(root)) {
  const errors = [];
  const where = VERSION_INDEX_NAME;
  if (!index || typeof index !== 'object' || index.schemaVersion !== 1 || !index.skills || typeof index.skills !== 'object' || Array.isArray(index.skills)) {
    return [`${where} is malformed (want schemaVersion 1 and a skills object); run \`skill-forge lock\``];
  }
  const current = currentVersions(registry);
  const names = Object.keys(index.skills);
  if (names.join('\n') !== [...names].sort().join('\n')) errors.push(`${where}: skill names are not sorted; run \`skill-forge lock\``);
  const ancestors = new Map();
  const isAncestor = (commit) => {
    if (!ancestors.has(commit)) ancestors.set(commit, tryGit(root, ['merge-base', '--is-ancestor', commit, 'HEAD']) !== null);
    return ancestors.get(commit);
  };
  for (const name of names) {
    const entries = index.skills[name];
    if (!current.has(name)) {
      errors.push(`${where}: ${name} is not in registry.json`);
      continue;
    }
    if (!Array.isArray(entries)) {
      errors.push(`${where}: ${name} must be a list`);
      continue;
    }
    let previous = null;
    for (const entry of entries) {
      const label = `${where}: ${name}@${entry?.version}`;
      if (!entry || typeof entry.version !== 'string' || !SEMVER_PATTERN.test(entry.version)
        || typeof entry.commit !== 'string' || !COMMIT_PATTERN.test(entry.commit) || typeof entry.integrity !== 'string') {
        errors.push(`${label} is malformed (want version, a 40-character commit and integrity)`);
        continue;
      }
      if (previous && compareVersions(previous, entry.version) >= 0) errors.push(`${label} is out of order or repeated`);
      previous = entry.version;
      if (current.get(name).has(entry.version)) errors.push(`${label} is the current version; only superseded versions are indexed`);
      if (!isAncestor(entry.commit)) {
        errors.push(`${label}: commit ${entry.commit.slice(0, 12)} is not in this branch's history`);
        continue;
      }
      const pkg = skillPackages(readLock(entry.commit)).get(name);
      if (!pkg || pkg.version !== entry.version) errors.push(`${label}: registry-lock.json at ${entry.commit.slice(0, 12)} does not carry that version`);
      else if (pkg.integrity !== entry.integrity) errors.push(`${label}: integrity differs from registry-lock.json at ${entry.commit.slice(0, 12)}`);
    }
  }
  const expected = buildVersionIndex(root, registry, state, readLock);
  for (const [name, entries] of Object.entries(expected.skills)) {
    const have = new Set((Array.isArray(index.skills[name]) ? index.skills[name] : []).map((entry) => entry?.version));
    for (const entry of entries) {
      if (!have.has(entry.version)) errors.push(`${where} is missing ${name}@${entry.version} (published on ${expected.base}); run \`skill-forge lock\``);
    }
  }
  return errors;
}

/**
 * Published versions are immutable: a skill whose version equals the base's but whose files
 * differ was edited without a bump. `lock` is the lock this tree builds.
 */
export function changedWithoutBump(lock, state, readLock) {
  const base = skillPackages(readLock(state.mergeBase));
  const errors = [];
  for (const [name, pkg] of skillPackages(lock)) {
    const published = base.get(name);
    if (published && published.version === pkg.version && published.integrity !== pkg.integrity) {
      errors.push(`${name}@${pkg.version} is published on ${state.base.replace(/^origin\//, '')} and its files changed; bump its version (skf skill bump ${name})`);
    }
  }
  return errors;
}

export function versionIndexPath(root) {
  return path.join(root, VERSION_INDEX_NAME);
}

/**
 * `skf sync` on a range miss (spec #145, section 8): the highest indexed version of `skill` that satisfies every range,
 * materialised from the registry clone's history into its git directory and checked against that commit's lock.
 * Returns { skill } (a copy of the registry entry with version, commit and sourceDir) or { available } (every version
 * the registry has, for the error) when none fits. Throws when the commit cannot be read.
 */
export function resolveOlderSkill(root, skill, ranges, satisfies) {
  let index = null;
  try {
    index = JSON.parse(fs.readFileSync(versionIndexPath(root), 'utf8'));
  } catch {
    index = null;
  }
  const entries = Array.isArray(index?.skills?.[skill.name]) ? index.skills[skill.name] : [];
  const usable = entries.filter((entry) => SEMVER_PATTERN.test(entry?.version ?? '') && COMMIT_PATTERN.test(entry.commit ?? '') && typeof entry.integrity === 'string');
  const fit = usable.filter((entry) => ranges.every((range) => satisfies(entry.version, range)))
    .sort((a, b) => compareVersions(b.version, a.version))[0];
  if (!fit) {
    return { available: [...new Set([...usable.map((entry) => entry.version), skill.version])].sort(compareVersions) };
  }
  if (tryGit(root, ['cat-file', '-e', `${fit.commit}^{commit}`]) === null) {
    throw new Error(`${skill.name}@${fit.version} is at registry commit ${fit.commit.slice(0, 12)}, which this clone lacks; run \`git -C "${root}" fetch --unshallow origin\``);
  }
  const pkg = lockReader(root)(fit.commit)?.packages?.[`${SKILL_PACKAGE_PREFIX}${skill.name}`];
  if (!pkg || pkg.version !== fit.version || pkg.integrity !== fit.integrity) {
    throw new Error(`${skill.name}@${fit.version}: registry-lock.json at ${fit.commit.slice(0, 12)} does not match ${VERSION_INDEX_NAME}`);
  }
  const gitDir = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']));
  const dir = path.join(gitDir, 'skf-versions', `${skill.name}@${fit.version}`);
  const hash = (bytes) => `sha256-${crypto.createHash('sha256').update(bytes).digest('base64')}`;
  const tree = Object.entries(pkg.files || {}).map(([file, sum]) => `${file}\0${sum}`).join('\n');
  if (hash(tree) !== fit.integrity) throw new Error(`${skill.name}@${fit.version}: the file list at ${fit.commit.slice(0, 12)} does not make its integrity`);
  // A copy materialised earlier is reused when it holds exactly the locked files.
  const have = fs.existsSync(dir) ? listFiles(dir) : null;
  if (have && have.length === Object.keys(pkg.files || {}).length
    && have.every((file) => pkg.files[file] === hash(fs.readFileSync(path.join(dir, file))))) {
    return { skill: { ...skill, version: fit.version, commit: fit.commit, sourceDir: dir } };
  }
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [file, sum] of Object.entries(pkg.files || {})) {
    const rel = path.normalize(file);
    if (path.isAbsolute(rel) || rel.split(path.sep).includes('..')) throw new Error(`${skill.name}@${fit.version}: unsafe path ${file} in the lock`);
    const bytes = execFileSync('git', ['-C', root, 'show', `${fit.commit}:${SKILL_PACKAGE_PREFIX}${skill.name}/${file.split(path.sep).join('/')}`], { maxBuffer: 64 * 1024 * 1024 });
    if (hash(bytes) !== sum) throw new Error(`${skill.name}@${fit.version}: ${file} at ${fit.commit.slice(0, 12)} does not match its hash`);
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), bytes);
  }
  return { skill: { ...skill, version: fit.version, commit: fit.commit, sourceDir: dir } };
}

/** Files under `dir`, as lock keys (POSIX-style relative paths). */
function listFiles(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(dir, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}
