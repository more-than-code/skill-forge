import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Project skills (spec issue #124, platform issue #46, docs/PROJECT-SKILLS.md): install, refresh and top-up read the
// environment's project's skill names from SKF Cloud with the ingest token, install them from the registry, keep the
// last list in state.json `project`, and keep it when the read fails.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'a'.repeat(40);
const TOKEN = `skfi_${'t'.repeat(43)}`;
const SKILL = (name) => `---\nname: ${name}\ndescription: ${name} skill.\n---\n${name}.\n`;

const tempDirs = [];
const servers = [];
const sockets = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
  for (const socket of sockets) socket.destroy();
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

/** A locked fixture registry with alpha, beta, the steward and a workstation-only skill, mirrored at <base>/<REF>. */
async function registryMirror() {
  const root = await tempDir('skf-ps-reg-');
  await writeFiles(root, Object.fromEntries(['alpha', 'beta', 'claude-project-steward', 'podman'].map((name) => [`inventory/skills/${name}/SKILL.md`, SKILL(name)])));
  // A refresh keeps main's script for doctor, as the registry serves it.
  await fs.mkdir(path.join(root, 'bin'));
  await fs.copyFile(CLOUD, path.join(root, 'bin/skf-cloud.mjs'));
  const skill = (name, tags = []) => ({ type: 'skill', name, version: '0.1.0', scope: 'custom', path: `inventory/skills/${name}`, installable: true, tags });
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1,
    skills: [skill('alpha'), skill('beta'), skill('claude-project-steward'), skill('podman', ['workstation-only'])],
    managedAgents: [], managedSubagents: [], managedHooks: [], instructionVariants: []
  }, null, 2)}\n`);
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-ps-base-');
  await fs.symlink(root, path.join(base, REF));
  return { root, base };
}

/** A stand-in SKF Cloud: `answer(request)` gives { status, body, etag } for the Project-skills read; installs are recorded. */
async function fakeCloud(answer) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, auth: req.headers.authorization, ifNoneMatch: req.headers['if-none-match'] ?? null, body: JSON.parse(body || 'null') };
      requests.push(entry);
      if (req.url !== '/ingest/v1/project-skills') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"status":"applied"}');
      }
      const out = answer(entry);
      if (out === 'hang') return;
      res.writeHead(out.status, { 'content-type': 'application/json', ...(out.etag ? { etag: out.etag } : {}) });
      res.end(out.status === 304 ? undefined : typeof out.body === 'string' ? out.body : JSON.stringify(out.body ?? { error: 'nope' }));
    });
  });
  server.on('connection', (socket) => sockets.push(socket));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, requests, reads: () => requests.filter((entry) => entry.url === '/ingest/v1/project-skills'), installs: () => requests.filter((entry) => entry.url === '/ingest/v1/installs') };
}
const list = (names, project = { id: 'p1', name: 'Skill Forge' }) => ({ v: 1, project, skills: names.map((name) => ({ name })) });

function envFor(homeDir, mirror, extra = {}) {
  const env = { ...process.env, HOME: homeDir, SKF_BASE: mirror.base, SKF_REF: REF, SKF_SKILLS: '', SKF_DEFAULT_SKILLS: '0', SKF_CLOUD_TOKEN: TOKEN,
    SKF_PROJECT_SKILLS: undefined, SKF_CLOUD: undefined, SKF_DEADLINE_MS: undefined, HTTPS_PROXY: undefined, https_proxy: undefined, NO_PROXY: undefined, no_proxy: undefined, ...extra };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
  return env;
}
async function setup(mirror, homeDir, extra = {}) {
  const reposDir = extra.SKF_REPOS_DIR ?? await tempDir('skf-ps-norepos-');
  return (await run('node', [CLOUD, 'install'], { env: envFor(homeDir, mirror, { SKF_REPOS_DIR: reposDir, ...extra }) })).stdout;
}
const doctor = async (homeDir, mirror, extra = {}) => JSON.parse((await run('node', [CLOUD, 'doctor', '--json', '--offline', '--repos-dir', path.join(homeDir, 'none')], { env: envFor(homeDir, mirror, extra) })).stdout);
const ids = (report) => report.findings.map((entry) => entry.id).filter((id) => id.startsWith('D-project'));

test('install installs the Project skills SKF Cloud lists, caches the list, and reports them with origin project', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  const cloud = await fakeCloud(() => ({ status: 200, etag: '"e1"', body: list(['alpha', 'nope', 'podman', '../x']) }));
  const out = await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  assert.match(out, /Project skills of Skill Forge: alpha, nope, podman\n/);
  assert.match(out, /1 unsafe name\(s\) ignored/);
  assert.equal(await fs.readFile(path.join(homeDir, '.claude/skills/alpha/SKILL.md'), 'utf8'), SKILL('alpha'));
  assert.equal(await exists(path.join(homeDir, '.claude/skills/podman')), false, 'a workstation-only name never installs');
  assert.equal(cloud.reads()[0].auth, `Bearer ${TOKEN}`);
  assert.equal(cloud.reads()[0].ifNoneMatch, null);

  const state = await readState(homeDir);
  assert.deepEqual(state.skills, [], 'Project skills are not environment names, so an older script never reads them as SKF_SKILLS');
  assert.equal(state.skillSources.alpha, 'project');
  assert.deepEqual(state.skipped.nope, { reason: 'not-in-registry', repos: [], detail: 'not in the registry', version: null });
  assert.equal(state.skipped.podman.reason, 'workstation-only');
  assert.deepEqual({ ...state.project, fetchedAt: typeof state.project.fetchedAt }, { skills: ['alpha', 'nope', 'podman'], rules: [], ruleStates: {}, rulesChosen: false, excluded: [], etag: '"e1"', fetchedAt: 'string', id: 'p1', name: 'Skill Forge', error: null });

  const report = cloud.installs().at(-1).body;
  assert.deepEqual(report.skills.map(({ name, origin, state: st }) => [name, origin, st]).sort(),
    [['alpha', 'project', 'current'], ['nope', 'project', 'missing'], ['podman', 'project', 'missing']]);

  const dr = await doctor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url });
  assert.deepEqual(ids(dr), ['D-project-skill-unknown']);
  assert.match(dr.findings.find((entry) => entry.id === 'D-project-skill-unknown').evidence, /Project skill nope is not in the registry/);
  assert.deepEqual({ ...dr.project, fetchedAt: undefined }, { id: 'p1', name: 'Skill Forge', skills: ['alpha', 'nope', 'podman'], rules: [], excluded: [], fetchedAt: undefined, error: null });
  assert.equal(dr.version, 1);
});

test('a shorter list removes the skill, unless a repo declares it or the copy was edited; 304 keeps the cache', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  let names = ['alpha', 'beta'];
  const cloud = await fakeCloud((request) => (request.ifNoneMatch === `"${names.join()}"` ? { status: 304 } : { status: 200, etag: `"${names.join()}"`, body: { ...list(names), org_rules: [], settings: null } }));
  const reposDir = await tempDir('skf-ps-repos-');
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir });
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir });
  assert.equal(cloud.reads()[1].ifNoneMatch, '"alpha,beta"');
  assert.deepEqual((await readState(homeDir)).project.skills, ['alpha', 'beta'], '304 keeps the cached list');

  // alpha leaves the list but a repo declares it; beta leaves the list and goes.
  await writeFiles(reposDir, { 'one/.git/HEAD': 'x\n', 'one/skill-forge.json': JSON.stringify({ skills: { dependencies: { alpha: '^0.1.0' } } }) });
  names = [];
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir });
  let state = await readState(homeDir);
  assert.deepEqual(state.skillSources.alpha, ['one']);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), true);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/beta')), false, 'no longer listed: removed');

  // An edited copy is kept when its name leaves the list.
  names = ['beta'];
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir });
  await fs.appendFile(path.join(homeDir, '.claude/skills/beta/SKILL.md'), 'my note\n');
  names = [];
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir });
  assert.match(await fs.readFile(path.join(homeDir, '.claude/skills/beta/SKILL.md'), 'utf8'), /my note/);
  state = await readState(homeDir);
  assert.equal(state.skillSources.beta, undefined);
});

test('a failed read keeps the cached list and removes nothing; doctor notes it as stale', async () => {
  const mirror = await registryMirror();
  for (const [why, answer, expected] of [
    ['5xx', { status: 503 }, /HTTP 503/],
    ['401', { status: 401 }, /refused the token \(401\)/],
    ['429', { status: 429 }, /HTTP 429/],
    ['malformed', { status: 200, body: '<html>proxy</html>' }, /not a Project skills list/],
    ['wrong shape', { status: 200, body: { v: 2, skills: [] } }, /not a Project skills list/]
  ]) {
    const homeDir = await tempDir('skf-ps-home-');
    let fail = false;
    const cloud = await fakeCloud(() => (fail ? answer : { status: 200, etag: '"e"', body: list(['alpha']) }));
    await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
    fail = true;
    await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
    assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), true, why);
    const state = await readState(homeDir);
    assert.deepEqual(state.project.skills, ['alpha'], why);
    assert.match(state.project.error, expected, why);
    const dr = await doctor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url });
    assert.deepEqual(ids(dr), ['D-project-skills-stale'], why);
  }
});

test('a 404 (an older SKF Cloud) means no Project skills and no error; an unplaced environment is a note', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  let answer = { status: 404 };
  const cloud = await fakeCloud(() => answer);
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  assert.deepEqual({ ...(await readState(homeDir)).project, fetchedAt: null }, { skills: [], rules: [], ruleStates: {}, rulesChosen: false, excluded: [], etag: null, fetchedAt: null, id: null, name: null, error: null });
  answer = { status: 200, body: list([], null) };
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  assert.deepEqual(ids(await doctor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url })), ['D-project-unplaced']);
});

test('no SKF Cloud, or SKF_PROJECT_SKILLS=0: no request, no project in state, and listed skills go', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  const cloud = await fakeCloud(() => ({ status: 200, body: list(['alpha']) }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), true);
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_PROJECT_SKILLS: '0' });
  assert.equal(cloud.reads().length, 1, 'opted out: no read');
  assert.equal((await readState(homeDir)).project, undefined);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha')), false);
  await setup(mirror, homeDir, { SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined });
  assert.equal(cloud.requests.length, 3, 'without SKF Cloud nothing is sent at all (two reads before, one install report)');
  assert.deepEqual(ids(await doctor(homeDir, mirror, { SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined })), []);
});

test('at most 50 names are read, and a silent server gives up after about 3 seconds', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  const many = Array.from({ length: 60 }, (_, i) => `s${i}`);
  const cloud = await fakeCloud(() => ({ status: 200, body: list(many) }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  assert.equal((await readState(homeDir)).project.skills.length, 50);

  const silent = await fakeCloud(() => 'hang');
  const started = Date.now();
  await setup(mirror, homeDir, { SKF_CLOUD_URL: silent.url });
  const took = Date.now() - started;
  assert.ok(took < 8000, `took ${took} ms`);
  const state = await readState(homeDir);
  assert.equal(state.project.skills.length, 50, 'the cache stays');
  assert.match(state.project.error, /timed out/);
});

/** A git repository whose main is REF, so a refresh is current and reads only the Project skills. */
async function currentMain() {
  const git = await tempDir('skf-ps-git-');
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  await run('git', ['init', '-q', '-b', 'main', git]);
  await run('git', ['-C', git, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'main'], { env: gitEnv });
  return { git, head: (await run('git', ['-C', git, 'rev-parse', 'HEAD'])).stdout.trim() };
}

test('a refresh at the same ref applies a changed list, names Project skills under project:, and stays quiet otherwise', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  let names = ['alpha'];
  const cloud = await fakeCloud(() => ({ status: 200, body: list(names) }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_SKILLS: 'claude-project-steward' });
  const main = await currentMain();
  await fs.symlink(mirror.root, path.join(mirror.base, main.head));
  const statePath = path.join(homeDir, '.claude/skill-forge/state.json');
  await fs.writeFile(statePath, JSON.stringify({ ...(await readState(homeDir)), ref: main.head }));
  const refresh = async () => JSON.parse((await run('node', [CLOUD, 'install', '--refresh', '--hook'],
    { env: envFor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url, SKF_REGISTRY_GIT: main.git, SKF_REPOS_DIR: path.join(homeDir, 'none'), SKF_BASE: mirror.base }) })).stdout);

  let out = await refresh();
  assert.equal(out.hookSpecificOutput.reloadSkills, undefined, 'same list: nothing to reload');
  assert.match(out.hookSpecificOutput.additionalContext, /\nSkills in use: project: alpha 0\.1\.0; environment: claude-project-steward 0\.1\.0\n/);
  assert.equal((await readState(homeDir)).refresh.result, 'current');

  names = ['beta'];
  out = await refresh();
  assert.equal(out.hookSpecificOutput.reloadSkills, true);
  assert.match(out.hookSpecificOutput.additionalContext, /project: beta 0\.1\.0/);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha')), false);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/beta/SKILL.md')), true);
  const state = await readState(homeDir);
  assert.deepEqual(state.project.skills, ['beta']);
  assert.equal(state.skillSources.beta, 'project');
  assert.equal(cloud.installs().at(-1).body.trigger, 'refresh');
  assert.deepEqual(cloud.installs().at(-1).body.skills.find((entry) => entry.name === 'beta').origin, 'project');

  // SKF Cloud unreachable: the thread keeps beta, and the refresh still finishes well inside its limit.
  const silent = await fakeCloud(() => 'hang');
  const started = Date.now();
  out = JSON.parse((await run('node', [CLOUD, 'install', '--refresh', '--hook'],
    { env: envFor(homeDir, mirror, { SKF_CLOUD_URL: silent.url, SKF_REGISTRY_GIT: main.git, SKF_REPOS_DIR: path.join(homeDir, 'none'), SKF_BASE: mirror.base }) })).stdout);
  assert.ok(Date.now() - started < 10000);
  assert.match(out.hookSpecificOutput.additionalContext, /project: beta 0\.1\.0/);
  assert.match((await readState(homeDir)).project.error, /timed out/);
});

test('install --top-up adds a newly listed Project skill and removes nothing', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  let names = ['alpha'];
  const cloud = await fakeCloud(() => ({ status: 200, body: list(names) }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  names = ['beta'];
  const topUp = () => run('node', [CLOUD, 'install', '--top-up', '--repos-dir', path.join(homeDir, 'none')], { env: envFor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url }) });
  assert.deepEqual(cloud.installs().map((entry) => entry.body.trigger), ['setup']);
  const { stdout } = await topUp();
  assert.match(stdout, /added: beta/);
  // The install record follows a skill added in a running thread (spec #165), once.
  assert.deepEqual(cloud.installs().map((entry) => entry.body.trigger), ['setup', 'topup']);
  assert.deepEqual(cloud.installs()[1].body.skills.map(({ name, origin, state: st }) => [name, origin, st]).sort(), [['alpha', 'project', 'current'], ['beta', 'project', 'current']]);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), true, 'top-up removes nothing');
  assert.equal(await exists(path.join(homeDir, '.claude/skills/beta/SKILL.md')), true);
  const state = await readState(homeDir);
  assert.equal(state.skillSources.beta, 'project');
  assert.deepEqual(state.project.skills, ['beta']);
  assert.match((await topUp()).stdout, /nothing to add/);
  assert.equal(cloud.installs().length, 2, 'a top-up that adds nothing sends no report');
});

test('an older state.json without project reads as none; skillSources "project" is a value an older script drops', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  await setup(mirror, homeDir, { SKF_SKILLS: 'alpha' });
  const state = await readState(homeDir);
  assert.equal(state.project, undefined);
  // An older readState keeps 'env' and non-empty lists of repo names only, so a 'project' source falls away there.
  const cloud = await fakeCloud(() => ({ status: 200, body: list(['beta']) }));
  await setup(mirror, homeDir, { SKF_SKILLS: 'alpha', SKF_CLOUD_URL: cloud.url });
  const next = await readState(homeDir);
  assert.equal(typeof next.skillSources.beta, 'string');
  assert.ok(!Array.isArray(next.skillSources.beta) && next.skillSources.beta !== 'env');
  assert.deepEqual(next.skills, ['alpha']);
});

// --- Project exclusions (spec #178): a name the project removed is left out whatever declares it, except the steward.

const withExcluded = (names, excluded) => ({ ...list(names), excluded: excluded.map((name) => ({ name })) });

test('an excluded name is left out whatever declares it (repo, SKF_SKILLS, Project list), removed from disk, and reported', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  const reposDir = await tempDir('skf-ps-repos-');
  await writeFiles(reposDir, { 'one/.git/HEAD': 'x\n', 'one/skill-forge.json': JSON.stringify({ skills: { dependencies: { alpha: '^0.1.0' } } }) });
  let excluded = [];
  const cloud = await fakeCloud((request) => (request.ifNoneMatch === `"${excluded.join()}"` ? { status: 304 } : { status: 200, etag: `"${excluded.join()}"`, body: { ...withExcluded(['beta'], excluded), org_rules: [], settings: null } }));
  const extra = { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir, SKF_SKILLS: 'podman-x', SKF_DEFAULT_SKILLS: undefined };
  await setup(mirror, homeDir, extra);
  for (const name of ['alpha', 'beta', 'claude-project-steward']) assert.equal(await exists(path.join(homeDir, `.claude/skills/${name}/SKILL.md`)), true, name);

  excluded = ['alpha', 'beta', 'claude-project-steward', 'unused'];
  const out = await setup(mirror, homeDir, extra);
  assert.match(out, /removed for this project: alpha, beta, claude-project-steward, unused/);
  assert.match(out, /kept claude-project-steward: it is never removed/);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha')), false, 'repo-declared, removed');
  assert.equal(await exists(path.join(homeDir, '.claude/skills/beta')), false, 'Project-listed, removed');
  assert.equal(await exists(path.join(homeDir, '.claude/skills/claude-project-steward/SKILL.md')), true, 'the steward is never excluded');
  const state = await readState(homeDir);
  assert.deepEqual(state.project.excluded, ['alpha', 'beta', 'claude-project-steward', 'unused']);
  assert.deepEqual(state.skipped.alpha, { reason: 'project-excluded', repos: ['one'], detail: 'removed for this project', version: null });
  assert.equal(state.skipped.beta.reason, 'project-excluded');
  assert.equal(state.skipped.unused, undefined, 'a name nothing declares is not a skip');
  assert.equal(state.skillSources.alpha, undefined);
  assert.equal(state.skillSources['claude-project-steward'], 'env');

  const report = cloud.installs().at(-1).body.skills;
  assert.deepEqual(report.filter((entry) => entry.state === 'excluded').map(({ name, origin }) => [name, origin]).sort(), [['alpha', 'repo'], ['beta', 'project']]);

  const dr = await doctor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url });
  assert.deepEqual(ids(dr), ['D-project-skill-excluded'], 'one note, for the repo-declared name');
  assert.match(dr.findings.find((entry) => entry.id === 'D-project-skill-excluded').evidence, /skill alpha declared by one is removed for this project/);
  assert.deepEqual(dr.project.excluded, ['alpha', 'beta', 'claude-project-steward', 'unused']);
  assert.equal(dr.version, 1);

  // The cache now has `excluded`, so the ETag is sent; undoing the removal installs the skill again.
  await setup(mirror, homeDir, extra);
  assert.equal(cloud.reads().at(-1).ifNoneMatch, '"alpha,beta,claude-project-steward,unused"');
  excluded = [];
  await setup(mirror, homeDir, extra);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), true);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/beta/SKILL.md')), true);
  assert.equal((await readState(homeDir)).skipped.alpha, undefined);
});

test('an environment name (SKF_SKILLS) can be excluded too, and stays in state.skills for when the removal is undone', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  const cloud = await fakeCloud(() => ({ status: 200, body: withExcluded([], ['alpha']) }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_SKILLS: 'alpha' });
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha')), false);
  const state = await readState(homeDir);
  assert.deepEqual(state.skills, ['alpha']);
  assert.equal(state.skipped.alpha.reason, 'project-excluded');
  assert.deepEqual(cloud.installs().at(-1).body.skills.find((entry) => entry.name === 'alpha'), { name: 'alpha', origin: 'home', state: 'excluded' });
  assert.deepEqual(ids(await doctor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url })), [], 'no repo declares it, so no doctor note');
});

test('an older cache without excluded never sends its ETag; an answer without excluded means none', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  const cloud = await fakeCloud(() => ({ status: 200, etag: '"e"', body: { ...list(['alpha']), org_rules: [], settings: null } }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  const statePath = path.join(homeDir, '.claude/skill-forge/state.json');
  const state = await readState(homeDir);
  delete state.project.excluded;
  await fs.writeFile(statePath, JSON.stringify(state));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  assert.equal(cloud.reads().at(-1).ifNoneMatch, null);
  assert.deepEqual((await readState(homeDir)).project.excluded, []);
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url });
  assert.equal(cloud.reads().at(-1).ifNoneMatch, '"e"');
});

test('a refresh removes a newly excluded repo skill and names it under "Removed for this project"; top-up does not add it', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  const reposDir = await tempDir('skf-ps-repos-');
  await writeFiles(reposDir, { 'one/.git/HEAD': 'x\n', 'one/skill-forge.json': JSON.stringify({ skills: { dependencies: { alpha: '^0.1.0', beta: '^0.1.0' } } }) });
  let excluded = [];
  const cloud = await fakeCloud(() => ({ status: 200, body: withExcluded([], excluded) }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir });
  const main = await currentMain();
  await fs.symlink(mirror.root, path.join(mirror.base, main.head));
  const statePath = path.join(homeDir, '.claude/skill-forge/state.json');
  await fs.writeFile(statePath, JSON.stringify({ ...(await readState(homeDir)), ref: main.head }));
  const env = envFor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url, SKF_REGISTRY_GIT: main.git, SKF_REPOS_DIR: reposDir, SKF_BASE: mirror.base });
  const refresh = async () => JSON.parse((await run('node', [CLOUD, 'install', '--refresh', '--hook'], { env })).stdout);

  excluded = ['alpha'];
  let out = await refresh();
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha')), false, 'a refresh removes a repo skill the project excluded');
  assert.equal(await exists(path.join(homeDir, '.claude/skills/beta/SKILL.md')), true);
  assert.match(out.hookSpecificOutput.additionalContext, /\nRemoved for this project: alpha \(declared by one\)\n/);
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /Declared but not installed/);

  // Top-up leaves an excluded name out, and adds it once the removal is undone.
  const topUp = () => run('node', [CLOUD, 'install', '--top-up', '--repos-dir', reposDir], { env });
  assert.match((await topUp()).stdout, /nothing to add/);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha')), false);
  excluded = [];
  assert.match((await topUp()).stdout, /added: alpha/);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), true);
  assert.equal((await readState(homeDir)).skipped.alpha, undefined);

  // Excluded again with an edited copy: the copy is kept, and the line says so.
  await fs.appendFile(path.join(homeDir, '.claude/skills/alpha/SKILL.md'), 'my note\n');
  excluded = ['alpha'];
  out = await refresh();
  assert.match(await fs.readFile(path.join(homeDir, '.claude/skills/alpha/SKILL.md'), 'utf8'), /my note/);
  assert.match(out.hookSpecificOutput.additionalContext, /Removed for this project: alpha \(declared by one; edited copy kept\)/);
});

test('a failed read keeps a cached exclusion and removes nothing more; with no cache it excludes nothing', async () => {
  const mirror = await registryMirror();
  for (const [why, answer, expected] of [['5xx', { status: 500 }, /HTTP 500/], ['timeout', 'hang', /timed out/]]) {
    const homeDir = await tempDir('skf-ps-home-');
    const reposDir = await tempDir('skf-ps-repos-');
    await writeFiles(reposDir, { 'one/.git/HEAD': 'x\n', 'one/skill-forge.json': JSON.stringify({ skills: { dependencies: { alpha: '^0.1.0', beta: '^0.1.0' } } }) });
    let fail = false;
    const cloud = await fakeCloud(() => (fail ? answer : { status: 200, etag: '"x"', body: withExcluded([], ['alpha']) }));
    await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir });
    fail = true;
    await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir });
    const state = await readState(homeDir);
    assert.deepEqual(state.project.excluded, ['alpha'], why);
    assert.match(state.project.error, expected, why);
    assert.equal(state.skipped.alpha?.reason, 'project-excluded', why);
    assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha')), false, `${why}: still excluded`);
    assert.equal(await exists(path.join(homeDir, '.claude/skills/beta/SKILL.md')), true, `${why}: nothing more removed`);
  }
  // No cache: a failed first read excludes nothing.
  const homeDir = await tempDir('skf-ps-home-');
  const reposDir = await tempDir('skf-ps-repos-');
  await writeFiles(reposDir, { 'one/.git/HEAD': 'x\n', 'one/skill-forge.json': JSON.stringify({ skills: { dependencies: { alpha: '^0.1.0' } } }) });
  const down = await fakeCloud(() => ({ status: 500 }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: down.url, SKF_REPOS_DIR: reposDir });
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), true);
  const state = await readState(homeDir);
  assert.equal(state.project.excluded, null, 'no cache: none, and no ETag reused later');
  assert.equal(state.skipped.alpha, undefined);
});

test('unsafe excluded names are ignored, excluded null means none, and a non-array excluded keeps the cache', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  const reposDir = await tempDir('skf-ps-repos-');
  await writeFiles(reposDir, { 'one/.git/HEAD': 'x\n', 'one/skill-forge.json': JSON.stringify({ skills: { dependencies: { alpha: '^0.1.0' } } }) });
  let body = { ...list([]), excluded: [{ name: '../x' }, { name: 'a/b/c' }, { name: 'alpha' }, { name: 7 }] };
  const cloud = await fakeCloud(() => ({ status: 200, body }));
  const extra = { SKF_CLOUD_URL: cloud.url, SKF_REPOS_DIR: reposDir };
  const out = await setup(mirror, homeDir, extra);
  assert.match(out, /Project exclusions: 3 unsafe name\(s\) ignored/);
  assert.deepEqual((await readState(homeDir)).project.excluded, ['alpha']);

  body = { ...list([]), excluded: 'alpha' };
  await setup(mirror, homeDir, extra);
  let state = await readState(homeDir);
  assert.match(state.project.error, /not a Project skills list/);
  assert.deepEqual(state.project.excluded, ['alpha'], 'the cache is kept');
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha')), false);

  body = { ...list([]), excluded: null };
  await setup(mirror, homeDir, extra);
  state = await readState(homeDir);
  assert.equal(state.project.error, null, 'a Go nil slice (null) is a valid answer');
  assert.deepEqual(state.project.excluded, []);
  assert.equal(await exists(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), true);
});

test('top-up drops a stale project-excluded skip even when it adds nothing', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  let excluded = ['alpha'];
  const cloud = await fakeCloud(() => ({ status: 200, body: withExcluded([], excluded) }));
  await setup(mirror, homeDir, { SKF_CLOUD_URL: cloud.url, SKF_SKILLS: 'alpha' });
  assert.equal((await readState(homeDir)).skipped.alpha.reason, 'project-excluded');
  excluded = [];
  await run('node', [CLOUD, 'install', '--top-up', '--repos-dir', path.join(homeDir, 'none')], { env: envFor(homeDir, mirror, { SKF_CLOUD_URL: cloud.url }) });
  assert.equal((await readState(homeDir)).skipped.alpha, undefined);
});

const hasOpenssl = await run('openssl', ['version']).then(() => true, () => false);

test('the read goes through HTTPS_PROXY like the usage push', { skip: !hasOpenssl && 'openssl is not installed here' }, async () => {
  const dir = await tempDir('skf-ps-tls-');
  const key = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', certFile, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1']);
  const reads = [];
  const api = https.createServer({ key: await fs.readFile(key), cert: await fs.readFile(certFile) }, (req, res) => {
    reads.push(req.url);
    res.writeHead(200, { 'content-type': 'application/json', etag: '"p"' });
    res.end(req.url === '/ingest/v1/project-skills' ? JSON.stringify(list(['alpha'])) : '{}');
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
  servers.push(api);
  const connects = [];
  const proxy = http.createServer((req, res) => res.writeHead(405).end());
  proxy.on('connect', (req, client, head) => {
    connects.push(req.url);
    const [host, port] = req.url.split(':');
    const upstream = net.connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    sockets.push(client, upstream);
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  servers.push(proxy);
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ps-home-');
  await setup(mirror, homeDir, { SKF_CLOUD_URL: `https://127.0.0.1:${api.address().port}`, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, NODE_EXTRA_CA_CERTS: certFile });
  assert.ok(connects.length >= 1);
  assert.equal(reads[0], '/ingest/v1/project-skills');
  const state = await readState(homeDir);
  assert.deepEqual([state.project.skills, state.project.etag, state.skillSources.alpha], [['alpha'], '"p"', 'project']);
});
