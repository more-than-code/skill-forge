// The CI path map and its classifier (.github/path-gates.json, .github/scripts/path-gates.mjs; spec #195).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { changedFiles, classify, globToRegExp, jsonWithin, testsToRun } from '../.github/scripts/path-gates.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAP = JSON.parse(fs.readFileSync(path.join(REPO, '.github/path-gates.json'), 'utf8'));

const REGISTRY = { version: '1.0.0', skills: [{ name: 'a', version: '0.1.0' }], rules: [{ name: 'gates', version: '0.1.0' }] };
const LOCK = { packages: { '': {}, 'inventory/skills/a': { integrity: 'x' }, 'rule:gates': { integrity: 'y' } } };

function fixture(changes) {
  const base = { 'registry.json': REGISTRY, 'registry-lock.json': LOCK };
  const head = { ...base, ...changes };
  return (file, side) => (side === 'base' ? base : head)[file];
}

const run = (files, changes = {}) => classify(MAP, files, fixture(changes));

test('globs: * stays in one segment, ** crosses segments', () => {
  assert.ok(globToRegExp('inventory/skills/**').test('inventory/skills/a/refs/b.md'));
  assert.ok(globToRegExp('test/skf-cloud*.test.mjs').test('test/skf-cloud-push.test.mjs'));
  assert.ok(!globToRegExp('test/*.mjs').test('test/a/b.mjs'));
  assert.ok(!globToRegExp('a.json').test('aXjson'));
});

test('a skill-only change skips the map\'s harness tests', () => {
  const skills = { ...REGISTRY, skills: [{ name: 'a', version: '0.2.0' }] };
  const lock = { packages: { ...LOCK.packages, 'inventory/skills/a': { integrity: 'z' }, 'inventory/skills/b': { integrity: 'n' } } };
  const result = run(['inventory/skills/a/SKILL.md', 'showcase/a/showcase.json', 'registry.json', 'registry-lock.json'], { 'registry.json': skills, 'registry-lock.json': lock });
  assert.deepEqual(result.skip, MAP.groups[0].skip);
  assert.deepEqual(result.groupsOf['registry.json'], ['skills']);
});

test('a file in no group runs every test', () => {
  assert.deepEqual(run(['inventory/skills/a/SKILL.md', 'bin/skf-cloud.mjs']).skip, []);
  assert.deepEqual(run(['.github/workflows/ci.yml']).skip, []);
  assert.deepEqual(run(['.github/path-gates.json']).skip, []);
  assert.deepEqual(run(['test/a.test.mjs']).skip, []);
});

test('a registry or lock change outside skill entries runs every test', () => {
  const rules = { ...REGISTRY, rules: [{ name: 'gates', version: '0.2.0' }] };
  assert.deepEqual(run(['registry.json'], { 'registry.json': rules }).skip, []);
  const version = { ...REGISTRY, version: '1.0.1' };
  assert.deepEqual(run(['registry.json'], { 'registry.json': version }).skip, []);
  const lock = { packages: { ...LOCK.packages, 'rule:gates': { integrity: 'w' } } };
  assert.deepEqual(run(['registry-lock.json'], { 'registry-lock.json': lock }).skip, []);
  assert.deepEqual(run(['registry.json'], { 'registry.json': 'not an object' }).skip, []);
});

test('an empty diff runs every test', () => {
  assert.deepEqual(run([]).skip, []);
});

test('jsonWithin: a prefix key matches, a shorter difference does not', () => {
  assert.ok(jsonWithin({ p: { 'inventory/skills/a': 1 } }, { p: { 'inventory/skills/a': 2 } }, [['p', 'inventory/skills/*']]));
  assert.ok(!jsonWithin({ p: 1 }, { p: 2 }, [['p', 'inventory/skills/*']]));
  assert.ok(jsonWithin({}, { skills: [] }, [['skills']]));
});

test('testsToRun drops only the skipped files', () => {
  assert.deepEqual(testsToRun(['test/a.test.mjs', 'test/hosts.test.mjs'], ['test/hosts.test.mjs']), ['test/a.test.mjs']);
  assert.deepEqual(testsToRun(['test/a.test.mjs'], []), ['test/a.test.mjs']);
});

test('every glob in the map matches a tracked file, and validation and skill-reading tests are never skipped', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const group of MAP.groups) {
    for (const glob of [...group.paths, ...group.skip]) {
      assert.ok(tracked.some((file) => globToRegExp(glob).test(file)), `${glob} matches a tracked file`);
    }
    for (const file of Object.keys(group.json || {})) assert.ok(tracked.includes(file), `${file} is tracked`);
    for (const kept of ['test/cli.test.mjs', 'test/rules.test.mjs', 'test/cloud-sessions.test.mjs', 'test/showcase.test.mjs', 'test/version-index.test.mjs', 'test/skf-cloud.test.mjs', 'test/skf-cloud-rules.test.mjs', 'test/path-gates.test.mjs']) {
      assert.ok(!group.skip.some((glob) => globToRegExp(glob).test(kept)), `${group.name} never skips ${kept}`);
    }
  }
});

test('a moved file is listed under its old and new path, so leaving a group still runs every test', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skf-path-gates-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'bin/x.mjs'), 'export const x = 1;\n'.repeat(20));
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  fs.mkdirSync(path.join(dir, 'inventory/skills/a'), { recursive: true });
  git('mv', 'bin/x.mjs', 'inventory/skills/a/x.mjs');
  git('commit', '-q', '-m', 'move');
  const files = changedFiles('HEAD~1', dir);
  assert.deepEqual(files.sort(), ['bin/x.mjs', 'inventory/skills/a/x.mjs']);
  assert.deepEqual(run(files).skip, []);
});
