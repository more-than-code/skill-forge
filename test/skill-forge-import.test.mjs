import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'inventory', 'skills',
  'skill-forge-import', 'scripts', 'upstream-check.mjs');
const { checkUpstream } = await import(SCRIPT);

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const registry = {
  skills: [
    { name: 'one', upstream: { source: 'github:example/plugins', path: 'p/skills/one', commit: A, license: 'Apache-2.0' } },
    { name: 'two', upstream: { source: 'github:example/plugins', path: 'p/skills/two', commit: B, license: 'Apache-2.0', modified: true } },
    { name: 'three', upstream: { source: 'github:other/repo', path: 's/three', commit: A, license: 'MIT' } },
    { name: 'copy', upstream: { source: 'plugin:kit@0.1.0 (installed copy)', license: 'MIT' } },
    { name: 'ours' }
  ]
};

test('lists skills whose pinned commit is behind the source HEAD, one lookup per source', () => {
  const asked = [];
  const report = checkUpstream(registry, (repo) => {
    asked.push(repo);
    return A;
  });
  assert.deepEqual(asked, ['example/plugins', 'other/repo']);
  assert.deepEqual(report.sources.map((s) => [s.source, s.behind]), [
    ['github:example/plugins', ['two']],
    ['github:other/repo', []]
  ]);
  assert.equal(report.sources[0].skills.find((s) => s.skill === 'two').modified, true);
  assert.deepEqual(report.unchecked, [{ skill: 'copy', source: 'plugin:kit@0.1.0 (installed copy)' }]);
});

test('an unreachable source is reported, not counted as current', () => {
  const report = checkUpstream(registry, (repo) => {
    if (repo === 'other/repo') throw new Error('network refused');
    return A;
  });
  const other = report.sources.find((s) => s.source === 'github:other/repo');
  assert.equal(other.error, 'network refused');
  assert.deepEqual(other.behind, []);
  assert.equal(other.latest, undefined);
});

test('a source that is not a plain github:<owner>/<repo> is never passed to git', () => {
  const report = checkUpstream(
    { skills: [{ name: 'bad', upstream: { source: 'github:x/y --upload-pack=evil', commit: A, license: 'MIT' } }] },
    () => assert.fail('must not look up')
  );
  assert.deepEqual(report.sources, []);
  assert.equal(report.unchecked[0].skill, 'bad');
});
