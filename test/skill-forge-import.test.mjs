import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { checkUpstream, exitCode } = await import(path.join(ROOT, 'inventory', 'skills', 'skill-forge-import', 'scripts', 'upstream-check.mjs'));
const { updateSkill, prBody } = await import(path.join(ROOT, '.github', 'scripts', 'upstream-update.mjs'));

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const write = (dir, file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const commit = (dir, message) => {
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
};

const SKILL_V1 = '---\nname: one\ndescription: d\n---\n\n# One\n\nIntro line.\n\nSee CONNECTORS.md for tools.\n\nLast line.\n';

// An upstream repo served over file://, with the settings GitHub has (fetch by id, partial clone).
function makeUpstream() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skf-up-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'uploadpack.allowFilter', 'true');
  git(dir, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  write(dir, 'LICENSE', 'Apache\n');
  write(dir, 'p/skills/one/SKILL.md', SKILL_V1);
  write(dir, 'p/skills/two/SKILL.md', '---\nname: two\ndescription: d\n---\n');
  write(dir, 'p/skills/gone/SKILL.md', '---\nname: gone\ndescription: d\n---\n');
  const first = commit(dir, 'first');
  write(dir, 'README.md', 'unrelated\n');
  const unrelated = commit(dir, 'unrelated');
  write(dir, 'p/skills/one/SKILL.md', SKILL_V1.replace('Last line.', 'Last line, reworded upstream.'));
  write(dir, 'p/skills/one/references/new.md', 'new reference\n');
  fs.rmSync(path.join(dir, 'p/skills/gone'), { recursive: true });
  const latest = commit(dir, 'change one, remove gone');
  return { dir, url: `file://${dir}`, first, unrelated, latest };
}

const registryFor = (up, overrides = {}) => ({
  trustedSources: [{ source: 'github:example/plugins', license: 'Apache-2.0' }],
  skills: [
    { name: 'one', upstream: { source: 'github:example/plugins', path: 'p/skills/one', commit: up.first, license: 'Apache-2.0', modified: true } },
    { name: 'two', upstream: { source: 'github:example/plugins', path: 'p/skills/two/', commit: up.first, license: 'Apache-2.0' } },
    { name: 'gone', upstream: { source: 'github:example/plugins', path: 'p/skills/gone', commit: up.unrelated, license: 'Apache-2.0' } },
    { name: 'other', upstream: { source: 'github:stranger/repo', path: 's/other', commit: up.first, license: 'MIT' } },
    { name: 'copy', upstream: { source: 'plugin:kit@0.1.0 (installed copy)', license: 'MIT' } },
    { name: 'ours' },
    ...(overrides.skills || [])
  ]
});

test('compares each skill folder between its pinned commit and HEAD', () => {
  const up = makeUpstream();
  const asked = [];
  const report = checkUpstream(registryFor(up), { urlOf: (repo) => { asked.push(repo); return up.url; } });
  assert.deepEqual(asked, ['example/plugins'], 'one lookup per trusted source; untrusted sources are never contacted');
  const [source] = report.sources;
  assert.equal(source.latest, up.latest);
  const byName = Object.fromEntries(source.skills.map((s) => [s.skill, s]));
  assert.equal(byName.one.status, 'changed');
  assert.deepEqual(byName.one.files, [
    { change: 'M', file: 'SKILL.md' },
    { change: 'A', file: 'references/new.md' }
  ]);
  assert.equal(byName.two.status, 'current', 'a new upstream commit that leaves the folder alone is current');
  assert.equal(byName.gone.status, 'removed');
  assert.deepEqual(source.changed, ['one']);
  assert.deepEqual(source.removed, ['gone']);
  assert.deepEqual(report.unchecked.map((u) => [u.skill, u.reason]), [
    ['other', 'not in trustedSources'],
    ['copy', 'installed copy or unsupported source']
  ]);
  assert.equal(exitCode(report), 1);
});

test('a skill pinned at HEAD, or unchanged since its pin, is current and exits 0', () => {
  const up = makeUpstream();
  const registry = {
    trustedSources: [{ source: 'github:example/plugins' }],
    skills: [
      { name: 'two', upstream: { source: 'github:example/plugins', path: 'p/skills/two', commit: up.unrelated, license: 'MIT' } },
      { name: 'one', upstream: { source: 'github:example/plugins', path: 'p/skills/one', commit: up.latest, license: 'MIT' } }
    ]
  };
  const report = checkUpstream(registry, { urlOf: () => up.url });
  assert.deepEqual(report.sources[0].skills.map((s) => s.status), ['current', 'current']);
  assert.equal(exitCode(report), 0);
});

test('an unreachable source is reported, not counted as current', () => {
  const up = makeUpstream();
  const report = checkUpstream(registryFor(up), { headOf: () => { throw new Error('network refused'); } });
  assert.equal(report.sources[0].error, 'network refused');
  assert.ok(report.sources[0].skills.every((s) => s.status === 'error'));
  assert.equal(exitCode(report), 2);
});

test('a malformed source, commit or path is never passed to git', () => {
  const bad = [
    { name: 'a', upstream: { source: 'github:x/y --upload-pack=evil', commit: 'a'.repeat(40), path: 's', license: 'MIT' } },
    { name: 'b', upstream: { source: 'github:x/y', commit: '--evil', path: 's', license: 'MIT' } },
    { name: 'c', upstream: { source: 'github:x/y', commit: 'a'.repeat(40), path: '../../etc', license: 'MIT' } }
  ];
  const report = checkUpstream(
    { trustedSources: [{ source: 'github:x/y' }], skills: bad },
    { headOf: () => assert.fail('must not look up') }
  );
  assert.deepEqual(report.sources, []);
  assert.deepEqual(report.unchecked.map((u) => u.skill), ['a', 'b', 'c']);
});

// A skill-forge-like checkout holding a modified copy of upstream's skill "one" at `first`.
function makeConsumer(up, skillText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skf-repo-'));
  git(dir, 'init', '-q', '-b', 'dev');
  write(dir, 'inventory/skills/one/SKILL.md', skillText);
  write(dir, 'inventory/skills/one/LICENSE', 'Apache\n');
  commit(dir, 'import');
  return dir;
}

const MARKED = SKILL_V1
  .replace('---\n\n# One', '---\n<!-- Modified by Skill Forge from example/plugins@aaaaaaa (p/skills/one): the CONNECTORS.md pointer is replaced. -->\n\n# One')
  .replace('See CONNECTORS.md for tools.', 'Use the tools you have connected.');

test('an update applies upstream changes and keeps Skill Forge edits and markers', () => {
  const up = makeUpstream();
  const repo = makeConsumer(up, MARKED.replace('@aaaaaaa', `@${up.first.slice(0, 7)}`));
  const skill = { skill: 'one', path: 'p/skills/one', pinned: up.first, modified: true };
  const result = updateSkill({ repoDir: repo, url: up.url, skill, dest: 'inventory/skills/one', latest: up.latest, noticeText: 'skills: one' });

  const text = fs.readFileSync(path.join(repo, 'inventory/skills/one/SKILL.md'), 'utf8');
  assert.match(text, /Last line, reworded upstream\./, 'upstream change applied');
  assert.match(text, /Use the tools you have connected\./, 'Skill Forge edit kept');
  assert.match(text, new RegExp(`Modified by Skill Forge from example/plugins@${up.latest.slice(0, 7)} `), 'marker names the new commit');
  assert.equal(fs.readFileSync(path.join(repo, 'inventory/skills/one/references/new.md'), 'utf8'), 'new reference\n');
  assert.ok(fs.existsSync(path.join(repo, 'inventory/skills/one/LICENSE')), 'our LICENSE copy stays');
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.markers, 1);
  assert.deepEqual(result.notes, []);
  assert.match(result.patch, /\+Last line, reworded upstream\./);

  const body = prBody({ source: 'github:example/plugins', skill, latest: up.latest, files: [{ change: 'M', file: 'SKILL.md' }], version: '0.1.0 → 0.1.1', license: 'Apache-2.0', result });
  assert.match(body, new RegExp(`compare/${up.first}\\.\\.\\.${up.latest}`));
  assert.match(body, /\| M \| `SKILL.md` \|/);
  assert.match(body, /Nothing flagged/);
});

test('a conflict with a Skill Forge edit, a missing NOTICE entry and a frontmatter version are flagged', () => {
  const up = makeUpstream();
  const ours = MARKED.replace('Last line.', 'Last line, our wording.').replace('description: d\n', 'description: d\nversion: 1.0.0\n');
  const repo = makeConsumer(up, ours);
  const skill = { skill: 'one', path: 'p/skills/one', pinned: up.first, modified: true };
  const result = updateSkill({ repoDir: repo, url: up.url, skill, dest: 'inventory/skills/one', latest: up.latest, noticeText: '' });
  assert.deepEqual(result.conflicts, ['inventory/skills/one/SKILL.md']);
  const notes = result.notes.join('\n');
  assert.match(notes, /conflict markers/);
  assert.match(notes, /NOTICE has no entry naming `one`/);
  assert.match(notes, /frontmatter now has a `version` line/);
});

function section9Snippets() {
  const text = fs.readFileSync(path.join(ROOT, 'inventory', 'skills', 'skill-forge-import', 'SKILL.md'), 'utf8');
  const section = text.slice(text.indexOf('## 9.'));
  return [...section.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1].replace(/^ {3}/gm, ''));
}

// Section 9 step 1's near-match search (DD 14d6): a misnamed skill finds the catalog skill whose name or
// description carries the words, and only from the frontmatter, not the body.
test('session install near-match search lists skills whose name or description carries the words', () => {
  const snippet = section9Snippets().find((s) => s.includes('sparse-checkout set --no-cone'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'skf-reg-'));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'uploadpack.allowFilter', 'true');
  write(repo, 'inventory/skills/local-to-cloud-migration/SKILL.md', '---\nname: local-to-cloud-migration\ndescription: Move work off a laptop.\n---\n\nBody.\n');
  write(repo, 'inventory/skills/other/SKILL.md', '---\nname: other\ndescription: Something else.\n---\n\nThe body says cloud.\n');
  commit(repo, 'skills');
  const script = snippet.replace('https://github.com/more-than-code/skill-forge', `file://${repo}`);
  assert.notEqual(script, snippet);
  const out = execFileSync('bash', ['-c', script], { encoding: 'utf8' });
  assert.deepEqual(out.trim().split('\n'), ['local-to-cloud-migration']);
});

// Section 9's install snippet, run against a local stand-in for the registry repo (spec issue #105): it copies the
// skill and writes the session-install marker the usage hook reads.
test('session install snippet copies the skill and writes the marker with the registry version', () => {
  const snippet = section9Snippets().find((s) => s.includes('name=<skill>'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'skf-reg-'));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'uploadpack.allowFilter', 'true');
  write(repo, 'registry.json', JSON.stringify({ skills: [{ name: 'other', version: '9.9.9' }, { name: 'probe', version: '0.4.2' }] }));
  write(repo, 'inventory/skills/probe/SKILL.md', SKILL_V1);
  const sha = commit(repo, 'probe');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skf-home-'));
  fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
  const script = snippet.replace('name=<skill>', 'name=probe').replace('https://github.com/more-than-code/skill-forge', `file://${repo}`);
  assert.notEqual(script, snippet);
  const out = execFileSync('bash', ['-c', script], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.match(out, /installed probe @/);
  const dest = path.join(home, '.claude', 'skills', 'probe');
  assert.equal(fs.readFileSync(path.join(dest, 'SKILL.md'), 'utf8'), SKILL_V1);
  const marker = JSON.parse(fs.readFileSync(path.join(dest, '.skf-session-install'), 'utf8'));
  assert.deepEqual({ version: marker.version, ref: marker.ref }, { version: '0.4.2', ref: sha });
  assert.ok(!Number.isNaN(Date.parse(marker.at)));
  assert.ok(fs.statSync(path.join(dest, '.skf-session-install')).size <= 1024);
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});
