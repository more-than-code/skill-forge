// The SKF Cloud catalog for `skf sync` (spec #190): third-party skills are rows in SKF Cloud, installed from their
// author's GitHub repository at the row's pinned commit, each file checked against the row's SHA-256. Skill
// Forge's own (official) skills are signed rows whose text SKF Cloud serves (skill-forge-cloud issue #163): one is used
// when the catalog has a newer version in range than this checkout, or this checkout lacks the skill.

import crypto from 'crypto';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { parseSemver, satisfiesRange } from './skill-helpers.js';

export const DEFAULT_CATALOG_URL = 'https://ingest.skillforgecloud.com';
const DEFAULT_RAW = 'https://raw.githubusercontent.com';
const TIMEOUT_MS = 15000;
const MAX_CATALOG_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 256 * 1024;
const GITHUB_SOURCE = /^github:([A-Za-z0-9_.-]{1,39})\/([A-Za-z0-9_.-]{1,100})$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
// A full name, <namespace>/<short name> (docs/PROJECT-SKILLS.md, "Full names"); the same pattern as bin/skf-cloud.mjs.
const FULL_NAME = /^(?=[a-z0-9-]{1,39}[./])[a-z0-9]+(?:-[a-z0-9]+)*(?:\.github)?\/[a-z0-9][a-z0-9-]{0,63}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const HASH = /^sha256-[A-Za-z0-9+/]{43}=$/;
const MAX_TEXT_BYTES = 16 * 1024 * 1024;
const STATUSES = new Set(['live', 'superseded', 'retired']);

/** The namespace of Skill Forge's own skills. */
export const OFFICIAL_NAMESPACE = 'skill-forge';

/**
 * The keys official skills are signed with: raw Ed25519 public keys in hex, the same list as bin/skf-cloud.mjs. While
 * it is empty, official skills come from this checkout only. SKF_OFFICIAL_KEYS adds keys (tests, a trial).
 */
export const OFFICIAL_KEYS = ['07c6c4cd3000884cf2dfd517dd613b8f3cbccacde23aa8a3ef719cd18db0e3e7'];

const givenKeys = (env) => (env.SKF_OFFICIAL_KEYS || '').split(/[\s,]+/).filter(Boolean);
/** A public key's 32 bytes, from hex or from base64 (how SKF Cloud logs it); null for anything else. */
const rawKey = (text) => (/^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : /^[A-Za-z0-9+/]{43}=?$/.test(text) ? Buffer.from(text, 'base64') : null);
/** What to say of SKF_OFFICIAL_KEYS entries that are not keys, or null: a trial must not read the registry unnoticed. */
export function officialKeysProblem(env = process.env) {
  const bad = givenKeys(env).filter((text) => !rawKey(text)).length;
  return bad > 0 ? `SKF_OFFICIAL_KEYS: ignored ${bad} value(s) that are not an Ed25519 public key (32 bytes, in hex or base64)` : null;
}

/** The keys as { id, key }; empty when official skills are read from this checkout only (SKF_OFFICIAL_SKILLS=repo). */
export function officialKeys(env = process.env) {
  if (env.SKF_OFFICIAL_SKILLS === 'repo' || env.SKF_CATALOG === '0') return [];
  return [...OFFICIAL_KEYS, ...givenKeys(env)].map(rawKey).filter(Boolean).map((raw) => {
    // The fixed DER header of an Ed25519 public key, then the key.
    const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]);
    return { id: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16), key: crypto.createPublicKey({ key: der, format: 'der', type: 'spki' }) };
  });
}

/** Whether one of `keys` signed the row's name, version, status and file hashes. */
function isSigned(row, keys) {
  const signer = keys.find((entry) => entry.id === row.key_id);
  if (!signer || typeof row.signature !== 'string') return false;
  const files = Object.entries(row.files).sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const message = ['skf-skill-v1', row.full, row.version, row.status, ...files.map(([rel, hash]) => `${hash} ${rel}`)].map((line) => `${line}\n`).join('');
  return crypto.verify(null, Buffer.from(message), signer.key, Buffer.from(row.signature, 'base64'));
}

/**
 * The third-party skills listed before full names (2026-12-22): their short names keep meaning them for good, so the
 * registry may never add an official skill with one of these names. The list is closed: later imports are declared by
 * their full name.
 */
export const IMPORT_SHORT_NAMES = new Set([
  'accessibility-review', 'analyze', 'brand-review', 'build-dashboard', 'campaign-plan', 'competitive-brief',
  'content-creation', 'data-visualization', 'design-critique', 'design-handoff', 'design-system', 'email-sequence',
  'explore-data', 'frontend-design', 'hyperframes', 'hyperframes-cli', 'hyperframes-registry', 'performance-report',
  'postiz', 'research-synthesis', 'seo-audit', 'sql-queries', 'statistical-analysis', 'ux-copy', 'validate-data'
]);

/** The short name in a declared name: the folder the skill is installed in. */
export const shortOf = (name) => name.slice(name.lastIndexOf('/') + 1);

const isDeclaredName = (name) => typeof name === 'string' && (NAME.test(name) || FULL_NAME.test(name));

/** A row's full name: its name when that is one, else its namespace (from an older answer, its GitHub owner) and name. */
function fullNameOf(row) {
  if (row.name.includes('/')) return row.name;
  const given = typeof row.namespace === 'string' && FULL_NAME.test(`${row.namespace}/${row.name}`);
  return `${given ? row.namespace : GITHUB_SOURCE.exec(row.source)[1].toLowerCase()}/${row.name}`;
}

/** A relative path with no empty, '.' or '..' part, no backslash or control character and no leading slash. */
function isSafeRelative(rel) {
  return typeof rel === 'string' && rel.length > 0 && rel.length <= 512 && !rel.startsWith('/') && !/[\\\u0000-\u001f\u007f]/.test(rel)
    && rel.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function compareSemver(a, b) {
  const [x, y] = [parseSemver(a), parseSemver(b)];
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
}

/** Where the catalog is read and its files fetched; null when SKF_CATALOG=0. */
export function catalogConfig(env = process.env) {
  if (env.SKF_CATALOG === '0') return null;
  return {
    url: (env.SKF_CATALOG_URL || DEFAULT_CATALOG_URL).replace(/\/+$/, ''),
    raw: (env.SKF_CATALOG_RAW || DEFAULT_RAW).replace(/\/+$/, ''),
    cacheDir: path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'skill-forge', 'catalog')
  };
}

async function fetchLimited(url, maxBytes) {
  const response = await fetch(url, { headers: { 'user-agent': 'skf-cli' }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status !== 200) throw new Error(`HTTP ${response.status} from ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) throw new Error(`${url} is larger than ${maxBytes} bytes`);
  return bytes;
}

async function readRows(config) {
  let body;
  try {
    body = JSON.parse((await fetchLimited(`${config.url}/catalog/v1/skills`, MAX_CATALOG_BYTES)).toString('utf8'));
  } catch (error) {
    throw new Error(`could not read the SKF Cloud catalog at ${config.url} (${error.name === 'TimeoutError' ? 'timed out' : error.message}); set SKF_CATALOG=0 to sync without it`);
  }
  if (body?.v !== 1 || !Array.isArray(body.skills)) throw new Error(`${config.url}/catalog/v1/skills is not a catalog`);
  return body.skills;
}

const hasSafeFiles = (row) => row.files && typeof row.files === 'object' && !Array.isArray(row.files) && Object.keys(row.files).length > 0
  && Object.entries(row.files).every(([rel, hash]) => isSafeRelative(rel) && HASH.test(hash));

/** The official skills' rows that one of `keys` signed, as { name (short), full, version, status, ... }. Throws when unreadable. */
export async function readOfficialCatalog(config, keys) {
  return (await readRows(config)).filter((row) => row?.official === true && row.namespace === OFFICIAL_NAMESPACE && NAME.test(row.short_name ?? '')
    && SEMVER.test(row.version ?? '') && STATUSES.has(row.status) && hasSafeFiles(row))
    .map((row) => ({ ...row, name: row.short_name, full: `${OFFICIAL_NAMESPACE}/${row.short_name}` }))
    .filter((row) => isSigned(row, keys));
}

/** The catalog's third-party rows, each checked, so a bad row is dropped rather than trusted. Throws when unreadable. */
export async function readCatalog(config) {
  return (await readRows(config)).filter((row) => row && !row.official && isDeclaredName(row.name) && SEMVER.test(row.version ?? '')
    && STATUSES.has(row.status) && GITHUB_SOURCE.test(row.source ?? '') && /^[0-9a-f]{40}$/.test(row.commit ?? '')
    && isSafeRelative(row.path) && hasSafeFiles(row))
    .map((row) => ({ ...row, full: fullNameOf(row) }));
}

/** The full names a short name that is not in the catalog itself could mean: skills declared only by their full name. */
export function fullNamesFor(rows, short) {
  return [...new Set(rows.filter((row) => row.status === 'live' && row.name.includes('/') && shortOf(row.name) === short).map((row) => row.name))].sort();
}

/**
 * The row for name (the name a skill is declared by, or its full name) under ranges: the highest live or superseded version inside every range (the live one when there
 * are no ranges). { row } or { problem } (a sentence, with `retired` when that is why), or null when the catalog does not have the name.
 */
export function pickCatalogRow(rows, name, ranges = []) {
  const mine = rows.filter((row) => (name.includes('/') ? row.full : row.name) === name);
  if (mine.length === 0) return null;
  // Retiring stops every version: a skill whose newest version is retired installs nothing, whatever the range.
  const newest = [...mine].sort((a, b) => compareSemver(b.version, a.version))[0];
  if (newest.status === 'retired') {
    return { retired: true, problem: `is retired in the SKF Cloud catalog${isDeclaredName(newest.replaced_by) ? `; it was replaced by ${newest.replaced_by}` : ''}` };
  }
  const usable = mine.filter((row) => row.status === 'live' || (ranges.length > 0 && row.status === 'superseded'));
  const fit = usable.filter((row) => ranges.every((range) => satisfiesRange(row.version, range)))
    .sort((a, b) => compareSemver(b.version, a.version))[0];
  if (fit) return { row: fit };
  const versions = usable.map((row) => row.version).sort(compareSemver);
  return { problem: `has no SKF Cloud catalog version in range ${ranges.join(', ')}; the catalog has ${versions.join(', ') || 'none'}` };
}

const sha256 = (bytes) => `sha256-${crypto.createHash('sha256').update(bytes).digest('base64')}`;

async function matches(dir, files) {
  const present = await listRelative(dir).catch(() => null);
  if (!present || present.length !== Object.keys(files).length) return false;
  for (const rel of present) {
    if (files[rel] !== sha256(await fs.readFile(path.join(dir, rel)))) return false;
  }
  return true;
}

async function listRelative(dir, prefix = '') {
  const out = [];
  for (const entry of await fs.readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await listRelative(dir, rel));
    else out.push(rel);
  }
  return out;
}

/** Writes `files` (path to bytes) as `dir`, all or nothing. */
async function writeCache(dir, read) {
  const temp = `${dir}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    await read((rel, bytes) => fs.outputFile(path.join(temp, ...rel.split('/')), bytes));
    await fs.remove(dir);
    await fs.move(temp, dir);
  } finally {
    await fs.remove(temp);
  }
  return dir;
}

/**
 * The row's files on disk, in a cache keyed by source and commit: fetched from <raw>/<owner>/<repo>/<commit>/<path>
 * and checked against the row's hashes. A cached copy is reused only while every hash still matches.
 */
export async function fetchCatalogSkill(config, row) {
  const [, owner, repo] = GITHUB_SOURCE.exec(row.source);
  const dir = path.join(config.cacheDir, owner, repo, row.commit, ...row.path.split('/'));
  if (await matches(dir, row.files)) return dir;
  return writeCache(dir, async (write) => {
    for (const [rel, expected] of Object.entries(row.files)) {
      const escaped = `${row.path}/${rel}`.split('/').map(encodeURIComponent).join('/');
      const bytes = await fetchLimited(`${config.raw}/${owner}/${repo}/${row.commit}/${escaped}`, MAX_FILE_BYTES);
      if (sha256(bytes) !== expected) throw new Error(`${row.name}: ${rel} does not match the catalog's hash (${row.source} at ${row.commit.slice(0, 12)})`);
      await write(rel, bytes);
    }
  });
}

/** Where fetchOfficialSkill keeps an official version. */
export const officialCacheDir = (config, name, version) => path.join(config.cacheDir, 'official', name, version);

/** An official row's files on disk, from SKF Cloud's one answer for the version, in the same cache with the same checks. */
export async function fetchOfficialSkill(config, row) {
  const dir = officialCacheDir(config, row.name, row.version);
  if (await matches(dir, row.files)) return dir;
  const body = JSON.parse((await fetchLimited(`${config.url}/catalog/v1/skills/${row.full}/${row.version}`, MAX_TEXT_BYTES)).toString('utf8'));
  return writeCache(dir, async (write) => {
    for (const [rel, expected] of Object.entries(row.files)) {
      const bytes = Buffer.from(String(body?.files?.[rel]?.content ?? ''), 'base64');
      if (sha256(bytes) !== expected) throw new Error(`${row.full} ${row.version}: ${rel} does not match the catalog's hash`);
      await write(rel, bytes);
    }
  });
}
