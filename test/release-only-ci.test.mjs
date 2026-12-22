import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The opt-in rule release-only-ci (spec #206): its adoption checks tell a repo that follows the policy from one that
// runs CI on pull requests into dev. The checks are evaluated as docs/RULES.md says: a test holds when every
// condition holds, a condition when a file matches one of its globs and, with `contains`, that file's text matches
// (case ignored). This test runs the registry's own patterns on two small repos.

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const registry = JSON.parse(fs.readFileSync(path.join(REPO, 'registry.json'), 'utf8'));
const rule = registry.rules.find((entry) => entry.name === 'release-only-ci');

const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
const holds = (files, conditions) => conditions.every((condition) => {
  const matching = Object.keys(files).filter((file) => condition.files.some((pattern) => glob(pattern).test(file)));
  if (matching.length === 0) return false;
  return condition.contains === undefined || matching.some((file) => new RegExp(condition.contains, 'i').test(files[file]));
});
const states = (files) => Object.fromEntries(rule.adoption
  .filter((check) => holds(files, check.applies))
  .map((check) => [check.name, holds(files, check.adopted) ? 'adopted' : 'missing']));

const ADOPTED = {
  '.github/workflows/ci.yml': 'on:\n  pull_request:\n    branches: [main]\n  push:\n    branches: [main]\n  workflow_dispatch:\n',
  'AGENTS.md': '# Repo\n\n## Merging into dev\n\n  GITHUB_OUTPUT="$O" INPUT_BASE=origin/dev node "$P"\n'
};
const DEV_PRS = {
  '.github/workflows/ci.yml': 'on:\n  push:\n    branches: [dev]\n  pull_request:\n    branches: [dev, main]\n',
  'AGENTS.md': '# Repo\n\n- Gates: npm test.\n'
};

test('release-only-ci is an opt-in rule with a file of at most 15 lines, listed in optInRules too', () => {
  assert.ok(rule?.file, 'rule entry with a file');
  assert.ok(fs.readFileSync(path.join(REPO, rule.file), 'utf8').trimEnd().split('\n').length <= 15);
  assert.ok(registry.optInRules.some((entry) => entry.name === 'release-only-ci' && entry.file === rule.file));
});

test('a repo that follows the policy is adopted on every check', () => {
  assert.deepEqual(states(ADOPTED), { 'merge-section': 'adopted', 'release-triggers': 'adopted', 'path-selected-gates': 'adopted' });
});

test('a repo that runs CI on pull requests into dev is missing every check', () => {
  assert.deepEqual(states(DEV_PRS), { 'merge-section': 'missing', 'release-triggers': 'missing', 'path-selected-gates': 'missing' });
});

test('pull requests into main alone, with no manual trigger, are not adopted', () => {
  const files = { ...ADOPTED, '.github/workflows/ci.yml': 'on:\n  pull_request:\n    branches: [main]\n' };
  assert.equal(states(files)['release-triggers'], 'missing');
});

test('a repo with no workflow on pull requests is not checked', () => {
  assert.deepEqual(states({ 'AGENTS.md': '# Repo\n' }), {});
});

test('the kit\'s run command counts as path-selected gates; other text about the map does not', () => {
  const state = (text) => states({ ...ADOPTED, 'AGENTS.md': `## Merging into dev\n\n${text}\n` })['path-selected-gates'];
  assert.equal(state('  node "$gates" run'), 'adopted');
  assert.equal(state('node actions/path-gates/index.mjs run'), 'adopted');
  assert.equal(state('The path-gates map says what to run. node cli.js run'), 'missing');
});
