// The CI path map (.github/path-gates.json; spec #195). The product-kit path-gates action classifies
// the changed paths and its coverage step checks that every tracked file is in a group; this checks
// what is particular to this repository: each skip entry is a test file the workflow can drop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAP = JSON.parse(fs.readFileSync(path.join(REPO, '.github/path-gates.json'), 'utf8'));

// Tests that read the registry or skill files, so a skill change must always run them.
const NEVER_SKIPPED = ['test/cli.test.mjs', 'test/rules.test.mjs', 'test/cloud-sessions.test.mjs', 'test/showcase.test.mjs', 'test/version-index.test.mjs', 'test/skf-cloud.test.mjs', 'test/skf-cloud-rules.test.mjs', 'test/path-gates.test.mjs'];

test('every skip entry is a tracked test file, and validation and skill-reading tests are never skipped', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const group of MAP.groups) {
    assert.ok(Array.isArray(group.skip), `${group.name} has a skip list`);
    for (const check of group.skip) {
      // The workflow's "list tests" step drops skip entries by exact path, so a glob would skip nothing.
      assert.match(check, /^test\/[^*?]+\.test\.mjs$/, `${group.name}: ${check} names one test file`);
      assert.ok(tracked.includes(check), `${group.name}: ${check} is tracked`);
    }
    for (const file of Object.keys(group.json || {})) assert.ok(tracked.includes(file), `${file} is tracked`);
    for (const kept of NEVER_SKIPPED) assert.ok(!group.skip.includes(kept), `${group.name} never skips ${kept}`);
  }
});

test('every test file with its own check runs in it, since the tests check leaves those files out', () => {
  for (const check of MAP.checks.filter((name) => name.startsWith('test/'))) {
    assert.equal(MAP.commands[check], `env -u SKF_CLOUD_URL -u SKF_CLOUD_TOKEN node --test ${check}`);
  }
});
