import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The SKF Cloud catalog (spec #190): a name the registry lacks installs from the catalog, from its author's repository
// at the pinned commit, each file checked against the catalog's hash; the registry wins a name both have; ranges pick
// a superseded version; a retired row installs nothing; an unreadable catalog keeps the old copy.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'a'.repeat(40);
const PIN1 = '1'.repeat(40);
const PIN2 = '2'.repeat(40);
const SKILL = (name) => `---\nname: ${name}\ndescription: ${name} skill.\n---\n${name}.\n`;
const hash = (text) => `sha256-${crypto.createHash('sha256').update(text).digest('base64')}`;

const tempDirs = [];
const servers = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
  for (const server of servers) {
    server.close();
    server.closeAllConnections?.();
  }
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
});
async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
}
const exists = (file) => fs.lstat(file).then(() => true, () => false);
const readState = async (homeDir) => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/skill-forge/state.json'), 'utf8'));

const v1 = { 'SKILL.md': SKILL('postiz'), 'LICENSE': 'AGPL' };
const v2 = { 'SKILL.md': `${SKILL('postiz')}v2\n`, 'LICENSE': 'AGPL' };
const row = (version, status, commit, files, extra = {}) => ({
  name: 'postiz', version, official: false, status, source: 'github:gitroomhq/postiz-agent', path: 'skills/postiz', commit,
  license: 'AGPL-3.0', author: 'gitroomhq', tags: [], summary: '', files: Object.fromEntries(Object.entries(files).map(([rel, text]) => [rel, hash(text)])), ...extra
});

/** A registry mirror at <base>/<REF> with alpha, a catalog at <base>/catalog/skills.json and the author's repo under <base>/github. */
async function mirror(catalog) {
  const root = await tempDir('skf-cat-reg-');
  await writeFiles(root, { 'inventory/skills/alpha/SKILL.md': SKILL('alpha') });
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1,
    skills: [{ type: 'skill', name: 'alpha', version: '0.1.0', scope: 'custom', path: 'inventory/skills/alpha', installable: true, tags: [] }],
    managedAgents: [], managedSubagents: [], managedHooks: [], instructionVariants: []
  }, null, 2)}\n`);
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-cat-base-');
  await fs.symlink(root, path.join(base, REF));
  await writeFiles(base, {
    'catalog/skills.json': JSON.stringify({ v: 1, skills: catalog }),
    ...Object.fromEntries(Object.entries(v1).map(([rel, text]) => [`github/gitroomhq/postiz-agent/${PIN1}/skills/postiz/${rel}`, text])),
    ...Object.fromEntries(Object.entries(v2).map(([rel, text]) => [`github/gitroomhq/postiz-agent/${PIN2}/skills/postiz/${rel}`, text]))
  });
  return base;
}

function envFor(homeDir, base, extra = {}) {
  const env = { ...process.env, HOME: homeDir, SKF_BASE: base, SKF_REF: REF, SKF_SKILLS: '', SKF_DEFAULT_SKILLS: '0',
    SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined, SKF_CATALOG: undefined, SKF_CATALOG_URL: undefined, SKF_CATALOG_RAW: undefined,
    HTTPS_PROXY: undefined, https_proxy: undefined, ...extra };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
  return env;
}
async function install(homeDir, base, extra = {}) {
  const reposDir = extra.SKF_REPOS_DIR ?? await tempDir('skf-cat-norepos-');
  return (await run('node', [CLOUD, 'install'], { env: envFor(homeDir, base, { SKF_REPOS_DIR: reposDir, ...extra }) })).stdout;
}

test('a name the registry lacks installs from the catalog at the pinned commit, and state.json records it', async () => {
  const base = await mirror([row('0.1.0', 'superseded', PIN1, v1), row('0.2.0', 'live', PIN2, v2)]);
  const homeDir = await tempDir('skf-cat-home-');
  const out = await install(homeDir, base, { SKF_SKILLS: 'postiz,alpha' });
  assert.match(out, /skill postiz: 0\.2\.0 from the SKF Cloud catalog \(github:gitroomhq\/postiz-agent at 222222222222, AGPL-3\.0\)/);
  assert.equal(await fs.readFile(path.join(homeDir, '.claude/skills/postiz/SKILL.md'), 'utf8'), v2['SKILL.md']);
  assert.equal(await fs.readFile(path.join(homeDir, '.claude/skills/postiz/LICENSE'), 'utf8'), 'AGPL');
  assert.equal(await fs.readFile(path.join(homeDir, '.claude/skills/alpha/SKILL.md'), 'utf8'), SKILL('alpha'));
  const state = await readState(homeDir);
  assert.equal(state.versions['skill:postiz'], '0.2.0');
  assert.deepEqual(state.catalog, { postiz: { version: '0.2.0', source: 'github:gitroomhq/postiz-agent', commit: PIN2 } });
  assert.deepEqual(state.failed, []);
});

test('a repository range picks the highest catalog version inside it, superseded ones included', async () => {
  const base = await mirror([row('0.1.0', 'superseded', PIN1, v1), row('0.2.0', 'live', PIN2, v2)]);
  const homeDir = await tempDir('skf-cat-home-');
  const reposDir = await tempDir('skf-cat-repos-');
  await writeFiles(reposDir, {
    'site/.git/HEAD': 'ref: refs/heads/main\n',
    'site/skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: { postiz: '~0.1.0' } } })
  });
  await install(homeDir, base, { SKF_REPOS_DIR: reposDir });
  assert.equal(await fs.readFile(path.join(homeDir, '.claude/skills/postiz/SKILL.md'), 'utf8'), v1['SKILL.md']);
  const state = await readState(homeDir);
  assert.deepEqual(state.skillSources.postiz, ['site']);
  assert.equal(state.catalog.postiz.commit, PIN1);

  // A range no catalog version fits is a range skip that names what the catalog has.
  const other = await tempDir('skf-cat-home-');
  await writeFiles(reposDir, { 'site/skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: { postiz: '^1.0.0' } } }) });
  await install(other, base, { SKF_REPOS_DIR: reposDir });
  const skipped = (await readState(other)).skipped.postiz;
  assert.equal(skipped.reason, 'range');
  assert.match(skipped.detail, /the SKF Cloud catalog has 0\.1\.0, 0\.2\.0/);
  assert.equal(await exists(path.join(other, '.claude/skills/postiz')), false);
});

test('the registry wins a name both have; a retired row and a bad hash install nothing; SKF_CATALOG=0 turns it off', async () => {
  const alphaRow = { ...row('9.0.0', 'live', PIN1, v1), name: 'alpha' };
  const base = await mirror([alphaRow, row('0.1.0', 'retired', PIN1, v1, { replaced_by: 'social-posts' })]);
  const homeDir = await tempDir('skf-cat-home-');
  const out = await install(homeDir, base, { SKF_SKILLS: 'alpha,postiz' });
  assert.equal(await fs.readFile(path.join(homeDir, '.claude/skills/alpha/SKILL.md'), 'utf8'), SKILL('alpha'));
  assert.equal(await exists(path.join(homeDir, '.claude/skills/postiz')), false);
  assert.match(out, /postiz.*retired in the SKF Cloud catalog; replaced by social-posts/);

  const tampered = await mirror([{ ...row('0.2.0', 'live', PIN2, v2), files: { 'SKILL.md': hash('something else'), LICENSE: hash('AGPL') } }]);
  const third = await tempDir('skf-cat-home-');
  const out3 = await install(third, tampered, { SKF_SKILLS: 'postiz' });
  assert.match(out3, /FAILED skills\/postiz\/SKILL\.md: hash mismatch/);
  assert.equal(await exists(path.join(third, '.claude/skills/postiz/SKILL.md')), false);

  const off = await tempDir('skf-cat-home-');
  const out4 = await install(off, await mirror([row('0.2.0', 'live', PIN2, v2)]), { SKF_SKILLS: 'postiz', SKF_CATALOG: '0' });
  assert.match(out4, /FAILED skill postiz: unknown or not installable/);
});

test('an unreadable catalog keeps the copy already installed', async () => {
  const base = await mirror([row('0.2.0', 'live', PIN2, v2)]);
  const homeDir = await tempDir('skf-cat-home-');
  await install(homeDir, base, { SKF_SKILLS: 'postiz' });
  const server = http.createServer((req, res) => res.writeHead(503).end());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const out = await install(homeDir, base, { SKF_SKILLS: 'postiz', SKF_CATALOG_URL: `http://127.0.0.1:${server.address().port}` });
  assert.match(out, /FAILED reading the SKF Cloud catalog: HTTP 503/);
  assert.equal(await fs.readFile(path.join(homeDir, '.claude/skills/postiz/SKILL.md'), 'utf8'), v2['SKILL.md'], 'the old copy stays');
});
