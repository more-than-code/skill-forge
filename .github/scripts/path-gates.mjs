#!/usr/bin/env node
// Picks the tests a required CI job runs from the changed paths (core rule `gates`, skill `ci-gates`,
// spec issue #195). The map is .github/path-gates.json: each group lists the paths it covers and the
// checks (here, test file globs) it may skip. A test is skipped only when every changed file is in a
// group that may skip it; a file in no group, an empty diff, or any error runs every test.
//
//   node .github/scripts/path-gates.mjs <base-ref>
//
// prints the test files to run on stdout, one per line, and the decision on stderr.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAP = '.github/path-gates.json';

export function globToRegExp(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i += 1;
      if (glob[i + 1] === '/') { i += 1; source += '(?:.*/)?'; } else source += '.*';
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else source += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

const matchesAny = (globs, file) => (globs || []).some((glob) => globToRegExp(glob).test(file));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Key paths (arrays of keys) where two JSON values differ, down to the first non-object.
export function jsonDiffPaths(before, after, prefix = []) {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (!isObject(before) || !isObject(after)) return [prefix];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].flatMap((key) => jsonDiffPaths(before[key], after[key], [...prefix, key]));
}

const keyMatches = (pattern, key) => (pattern.endsWith('*') ? key.startsWith(pattern.slice(0, -1)) : key === pattern);

// True when every difference lies under one of the allowed key paths.
export function jsonWithin(before, after, allowed) {
  return jsonDiffPaths(before, after).every((diff) =>
    allowed.some((keys) => keys.length <= diff.length && keys.every((pattern, i) => keyMatches(pattern, diff[i]))));
}

// files: changed paths; readJson(file, side) returns the parsed file at 'base' or 'head' (undefined if absent).
export function classify(map, files, readJson) {
  const groupsOf = {};
  for (const file of files) {
    groupsOf[file] = (map.groups || []).filter((group) => {
      if (matchesAny(group.paths, file)) return true;
      const allowed = group.json?.[file];
      if (!allowed) return false;
      try {
        return jsonWithin(readJson(file, 'base') ?? {}, readJson(file, 'head') ?? {}, allowed);
      } catch {
        return false;
      }
    }).map((group) => group.name);
  }
  const everyFileIn = files.length > 0 && files.every((file) => groupsOf[file].length > 0);
  const skip = everyFileIn
    ? [...new Set(map.groups.flatMap((group) => group.skip || []))].filter((check) =>
      files.every((file) => map.groups.some((group) => groupsOf[file].includes(group.name) && (group.skip || []).includes(check))))
    : [];
  return { groupsOf, skip };
}

export function testsToRun(tests, skip) {
  return tests.filter((file) => !matchesAny(skip, file));
}

function git(args, cwd = REPO) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
}

// Changed paths between base and HEAD. --no-renames lists a moved file under both its old and new
// path, so moving a file out of a group still counts the path it left.
export function changedFiles(base, cwd = REPO) {
  return git(['diff', '--name-only', '--no-renames', '--no-ext-diff', `${base}...HEAD`], cwd).split('\n').filter(Boolean);
}

function main() {
  const base = process.argv[2];
  const tests = fs.readdirSync(path.join(REPO, 'test')).filter((name) => name.endsWith('.test.mjs')).sort().map((name) => `test/${name}`);
  let skip = [];
  try {
    if (!base) throw new Error('no base ref given');
    const map = JSON.parse(fs.readFileSync(path.join(REPO, MAP), 'utf8'));
    const files = changedFiles(base);
    const readJson = (file, side) => {
      try {
        return JSON.parse(side === 'base' ? git(['show', `${base}:${file}`]) : fs.readFileSync(path.join(REPO, file), 'utf8'));
      } catch (error) {
        if (side === 'base' ? /does not exist|exists on disk/.test(String(error.stderr || error.message)) : error.code === 'ENOENT') return undefined;
        throw error;
      }
    };
    const result = classify(map, files, readJson);
    skip = result.skip;
    for (const file of files) console.error(`${file}: ${result.groupsOf[file].join(', ') || '(no group: run every test)'}`);
    if (files.length === 0) console.error('empty diff: run every test');
  } catch (error) {
    console.error(`path-gates: ${error.message}; running every test`);
    skip = [];
  }
  const run = testsToRun(tests, skip);
  console.error(skip.length ? `skipping: ${tests.filter((file) => !run.includes(file)).join(' ')}` : 'skipping: nothing');
  process.stdout.write(`${run.join('\n')}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
