// The SKF Cloud catalog for `skf sync` (spec #190): third-party skills are rows in SKF Cloud, installed from their
// author's GitHub repository at the row's pinned commit, each file checked against the row's SHA-256. Official skills
// never come from here: the registry wins every name it has.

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
const SEMVER = /^\d+\.\d+\.\d+$/;
const HASH = /^sha256-[A-Za-z0-9+/]{43}=$/;
const STATUSES = new Set(['live', 'superseded', 'retired']);

/** A relative path with no empty, '.' or '..' part, no backslash and no leading slash. */
function isSafeRelative(rel) {
  return typeof rel === 'string' && rel.length > 0 && rel.length <= 512 && !rel.startsWith('/') && !rel.includes('\\')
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

/** The catalog's third-party rows, each checked, so a bad row is dropped rather than trusted. Throws when unreadable. */
export async function readCatalog(config) {
  let body;
  try {
    body = JSON.parse((await fetchLimited(`${config.url}/catalog/v1/skills`, MAX_CATALOG_BYTES)).toString('utf8'));
  } catch (error) {
    throw new Error(`could not read the SKF Cloud catalog at ${config.url} (${error.name === 'TimeoutError' ? 'timed out' : error.message}); set SKF_CATALOG=0 to sync without it`);
  }
  if (body?.v !== 1 || !Array.isArray(body.skills)) throw new Error(`${config.url}/catalog/v1/skills is not a catalog`);
  return body.skills.filter((row) => row && !row.official && NAME.test(row.name ?? '') && SEMVER.test(row.version ?? '')
    && STATUSES.has(row.status) && GITHUB_SOURCE.test(row.source ?? '') && /^[0-9a-f]{40}$/.test(row.commit ?? '')
    && isSafeRelative(row.path) && row.files && typeof row.files === 'object' && !Array.isArray(row.files)
    && Object.keys(row.files).length > 0 && Object.entries(row.files).every(([rel, hash]) => isSafeRelative(rel) && HASH.test(hash)));
}

/**
 * The row for name under ranges: the highest live or superseded version inside every range (the live one when there
 * are no ranges). { row } or { problem } (a sentence), or null when the catalog does not have the name.
 */
export function pickCatalogRow(rows, name, ranges = []) {
  const mine = rows.filter((row) => row.name === name);
  if (mine.length === 0) return null;
  // Retiring stops every version: a skill whose newest version is retired installs nothing, whatever the range.
  const newest = [...mine].sort((a, b) => compareSemver(b.version, a.version))[0];
  if (newest.status === 'retired') {
    return { problem: `is retired in the SKF Cloud catalog${NAME.test(newest.replaced_by ?? '') ? `; it was replaced by ${newest.replaced_by}` : ''}` };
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

/**
 * The row's files on disk, in a cache keyed by source and commit: fetched from <raw>/<owner>/<repo>/<commit>/<path>
 * and checked against the row's hashes. A cached copy is reused only while every hash still matches.
 */
export async function fetchCatalogSkill(config, row) {
  const [, owner, repo] = GITHUB_SOURCE.exec(row.source);
  const dir = path.join(config.cacheDir, owner, repo, row.commit, ...row.path.split('/'));
  if (await matches(dir, row.files)) return dir;
  const temp = `${dir}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    for (const [rel, expected] of Object.entries(row.files)) {
      const escaped = `${row.path}/${rel}`.split('/').map(encodeURIComponent).join('/');
      const bytes = await fetchLimited(`${config.raw}/${owner}/${repo}/${row.commit}/${escaped}`, MAX_FILE_BYTES);
      if (sha256(bytes) !== expected) throw new Error(`${row.name}: ${rel} does not match the catalog's hash (${row.source} at ${row.commit.slice(0, 12)})`);
      await fs.outputFile(path.join(temp, ...rel.split('/')), bytes);
    }
    await fs.remove(dir);
    await fs.move(temp, dir);
  } finally {
    await fs.remove(temp);
  }
  return dir;
}
