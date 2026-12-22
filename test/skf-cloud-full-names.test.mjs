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

// Full names (docs/PROJECT-SKILLS.md, "Full names"): <namespace>/<short name> installs in the short name's folder;
// both spellings of one skill are one install; two skills with one short name are a clash, the first is installed and
// the other refused, recorded in state.json `clashes`, and told by the skills line, doctor and the install report.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'a'.repeat(40);
const [PIN1, PIN2] = ['1'.repeat(40), '2'.repeat(40)];
const TOKEN = `skfi_${'a'.repeat(43)}`;
const text = (label) => `---\nname: ${label.split('@')[0].split('/').at(-1)}\ndescription: d.\n---\n${label}\n`;
const hash = (value) => `sha256-${crypto.createHash('sha256').update(value).digest('base64')}`;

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

/** A catalog row by `owner`, declared as `name`; its one file says "<owner>/<short>@<version>". */
function row(owner, name, version = '0.2.0', status = 'live', commit = PIN2) {
  const short = name.split('/').at(-1);
  return { name, namespace: owner, short_name: short, version, official: false, status, source: `github:${owner}/skills`, path: `skills/${short}`, commit,
    license: 'MIT', files: { 'SKILL.md': hash(text(`${owner}/${short}@${version}`)) } };
}

/** A registry with alpha and the steward, and a catalog of `rows` with their authors' repositories. */
async function mirror(rows) {
  const root = await tempDir('skf-fn-reg-');
  const names = ['alpha', 'claude-project-steward'];
  await writeFiles(root, Object.fromEntries(names.map((name) => [`inventory/skills/${name}/SKILL.md`, text(name)])));
  await fs.mkdir(path.join(root, 'bin'));
  await fs.copyFile(CLOUD, path.join(root, 'bin/skf-cloud.mjs'));
  await fs.writeFile(path.join(root, 'registry.json'), JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1,
    skills: names.map((name) => ({ type: 'skill', name, version: '0.1.0', scope: 'custom', path: `inventory/skills/${name}`, installable: true, tags: [] })),
    managedAgents: [], managedSubagents: [], managedHooks: [], instructionVariants: []
  }));
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-fn-base-');
  await fs.symlink(root, path.join(base, REF));
  await setCatalog(base, rows);
  return base;
}
const setCatalog = (base, rows) => writeFiles(base, {
  'catalog/skills.json': JSON.stringify({ v: 1, skills: rows }),
  ...Object.fromEntries(rows.map((entry) => [`github/${entry.namespace}/skills/${entry.commit}/${entry.path}/SKILL.md`, text(`${entry.namespace}/${entry.short_name}@${entry.version}`)]))
});

/** One environment: a home, repositories by name with their dependencies, and an SKF Cloud with a Project list. */
async function world(base, repos = {}, project = null) {
  const homeDir = await tempDir('skf-fn-home-');
  const reposDir = await tempDir('skf-fn-repos-');
  const git = await tempDir('skf-fn-git-');
  const cloud = { project, bodies: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (body) cloud.bodies.push({ url: req.url, body: JSON.parse(body) });
      // An SKF Cloud without organization skills (test/skf-cloud-org-skills.test.mjs has one with them).
      if (req.url.startsWith('/skills/')) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(req.url === '/ingest/v1/project-skills'
        ? JSON.stringify({ v: 1, project: { id: 'p1', name: 'Demo' }, skills: (cloud.project?.skills ?? []).map((name) => ({ name })), excluded: (cloud.project?.excluded ?? []).map((name) => ({ name })) })
        : '{"status":"applied","accepted":1,"duplicates":0,"rejected":[]}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const w = {
    homeDir, reposDir, cloud,
    async setRepos(next) {
      for (const [name, dependencies] of Object.entries(next)) {
        await writeFiles(reposDir, { [`${name}/.git/HEAD`]: 'ref: refs/heads/main\n', [`${name}/.git/config`]: `[remote "origin"]\n\turl = https://github.com/demo/${name}.git\n`,
          [`${name}/skill-forge.json`]: JSON.stringify({ schemaVersion: 2, skills: { dependencies } }) });
      }
    },
    async skf(args, extra = {}) {
      const env = { ...process.env, HOME: homeDir, SKF_BASE: base, SKF_REF: REF, SKF_SKILLS: '', SKF_DEFAULT_SKILLS: '0', SKF_REPOS_DIR: reposDir, SKF_REGISTRY_GIT: git, SKF_MAIN_SHA: REF,
        SKF_CLOUD_URL: `http://127.0.0.1:${server.address().port}`, SKF_CLOUD_TOKEN: TOKEN, SKF_CATALOG: undefined, SKF_CATALOG_URL: undefined, SKF_CATALOG_RAW: undefined,
        HTTPS_PROXY: undefined, https_proxy: undefined, ...extra };
      for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
      return (await run('node', [CLOUD, ...args], { env })).stdout;
    },
    install: (extra) => w.skf(['install'], extra),
    refresh: async (extra) => JSON.parse((await w.skf(['install', '--refresh', '--hook'], extra)) || '{}').hookSpecificOutput?.additionalContext ?? '',
    doctor: async (extra) => JSON.parse(await w.skf(['doctor', '--json', '--offline', '--repos-dir', reposDir], extra)),
    state: async () => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/skill-forge/state.json'), 'utf8')),
    skills: async () => {
      const dir = path.join(homeDir, '.claude/skills');
      const found = {};
      for (const name of (await fs.readdir(dir).catch(() => [])).sort()) found[name] = (await fs.readFile(path.join(dir, name, 'SKILL.md'), 'utf8')).trim().split('\n').at(-1);
      return found;
    },
    report: () => cloud.bodies.filter(({ url }) => url === '/ingest/v1/installs').at(-1).body
  };
  await w.setRepos(repos);
  return w;
}

test('a full name installs in the short folder from the environment, the Project and a repo, and is recorded and reported by it', async () => {
  const base = await mirror([row('acme', 'acme/posts'), row('acme', 'acme/social'), row('acme', 'acme/video', '0.1.0', 'superseded', PIN1), row('acme', 'acme/video')]);
  const w = await world(base, { site: { 'acme/video': '~0.1.0' } }, { skills: ['acme/social'] });
  await w.install({ SKF_SKILLS: 'acme/posts skill-forge/alpha' });
  assert.deepEqual(await w.skills(), { alpha: 'alpha', posts: 'acme/posts@0.2.0', social: 'acme/social@0.2.0', video: 'acme/video@0.1.0' });
  const state = await w.state();
  assert.deepEqual(state.fullNames, { posts: 'acme/posts', social: 'acme/social', video: 'acme/video' }, 'an official skill keeps its short name');
  assert.deepEqual([state.skillSources.posts, state.skillSources.social, state.skillSources.video], ['env', 'project', ['site']]);
  assert.equal(state.clashes, undefined);
  assert.deepEqual(w.report().skills.map(({ name, state: is }) => [name, is]).sort(), [['acme/posts', 'current'], ['acme/social', 'current'], ['acme/video', 'current'], ['alpha', 'current']]);
  assert.equal(w.report().clashes, undefined);

  const before = await fs.readFile(path.join(w.homeDir, '.claude/skill-forge/state.json'), 'utf8');
  await w.refresh({ SKF_SKILLS: 'acme/posts skill-forge/alpha' });
  assert.deepEqual(await w.skills(), { alpha: 'alpha', posts: 'acme/posts@0.2.0', social: 'acme/social@0.2.0', video: 'acme/video@0.1.0' });
  assert.deepEqual((await w.state()).fullNames, JSON.parse(before).fullNames);
  assert.deepEqual((await w.doctor()).findings.filter(({ id }) => /skill-(name-clash|not-installed|missing|range|unknown)/.test(id)), []);
});

test('both spellings are one skill under both ranges; a short name never means a skill declared only by its full name', async () => {
  const base = await mirror([row('acme', 'posts', '0.1.0', 'superseded', PIN1), row('acme', 'posts'), row('acme', 'acme/video')]);
  const w = await world(base, { api: { posts: '~0.1.0', alpha: '^0.1.0' }, site: { 'acme/posts': '^0.1.0', 'skill-forge/alpha': '^0.1.0', video: '^0.2.0' } });
  await w.install();
  assert.deepEqual(await w.skills(), { alpha: 'alpha', posts: 'acme/posts@0.1.0' });
  const state = await w.state();
  assert.equal(state.clashes, undefined);
  assert.equal(state.fullNames, undefined, 'posts is declared by its short name');
  assert.deepEqual(state.skillSources.posts, ['api', 'site']);
  assert.equal(state.skipped.video.reason, 'not-in-registry');
});

test('two skills with one short name: environment, then Project, then repos by name; the same on every run, and told everywhere', async () => {
  const base = await mirror([row('acme', 'acme/posts'), row('zeta', 'zeta/posts'), row('zeta', 'zeta/alpha')]);
  const w = await world(base, { web: { 'zeta/posts': '^0.2.0' }, app: { 'acme/posts': '^0.2.0', 'zeta/alpha': '^0.2.0' } });
  const clash = { 'zeta/posts': { installed: 'acme/posts', installedBy: ['app'], refusedBy: ['web'], names: ['zeta/posts'] } };
  for (let count = 0; count < 2; count += 1) {
    await w.install();
    assert.deepEqual(await w.skills(), { alpha: 'zeta/alpha@0.2.0', posts: 'acme/posts@0.2.0' });
    assert.deepEqual((await w.state()).clashes, clash);
  }
  assert.deepEqual(w.report().clashes, [{ installed: 'acme/posts', installed_by: ['demo/app'], refused: 'zeta/posts', refused_by: ['demo/web'] }]);

  const said = await w.refresh();
  assert.match(said, /Not installed, same short name as another skill: zeta\/posts \(declared by web\); acme\/posts \(app\) is installed/);
  assert.match(said, /share a short name/);
  assert.deepEqual((await w.state()).clashes, clash, 'a refresh keeps the same choice');
  const report = await w.doctor();
  assert.equal(report.version, 1);
  const found = report.findings.filter(({ id }) => id === 'D-skill-name-clash');
  assert.equal(found.length, 1);
  assert.match(found[0].evidence, /skill zeta\/posts declared by web is not installed: acme\/posts, declared by app/);

  // The Project comes before repositories, the environment before the Project.
  w.cloud.project = { skills: ['zeta/posts'] };
  await w.install();
  assert.equal((await w.skills()).posts, 'zeta/posts@0.2.0');
  assert.deepEqual((await w.state()).clashes['acme/posts'].refusedBy, ['app']);
  await w.install({ SKF_SKILLS: 'acme/posts alpha' });
  assert.deepEqual(await w.skills(), { alpha: 'alpha', posts: 'acme/posts@0.2.0' });
  assert.deepEqual(Object.keys((await w.state()).clashes).sort(), ['zeta/alpha', 'zeta/posts']);

  // Removing one for the project settles that clash without touching a repository.
  w.cloud.project = { skills: [], excluded: ['acme/posts'] };
  await w.install();
  assert.equal((await w.skills()).posts, 'zeta/posts@0.2.0');
  assert.equal((await w.state()).clashes, undefined);
  assert.equal(w.report().clashes, undefined);
});

test('top-up installs a new full name, and refuses one whose folder another skill has', async () => {
  const base = await mirror([row('acme', 'acme/posts'), row('zeta', 'zeta/posts'), row('acme', 'acme/video')]);
  const w = await world(base, { app: { 'acme/posts': '^0.2.0' } });
  await w.install();
  await w.setRepos({ app: { 'acme/posts': '^0.2.0', 'acme/video': '^0.2.0' }, aaa: { 'zeta/posts': '^0.2.0' } });
  await w.skf(['install', '--top-up']);
  assert.deepEqual(await w.skills(), { posts: 'acme/posts@0.2.0', video: 'acme/video@0.2.0' }, 'a running thread keeps the skill it has');
  const state = await w.state();
  assert.deepEqual(state.fullNames, { posts: 'acme/posts', video: 'acme/video' });
  assert.equal(state.clashes['zeta/posts'].installed, 'acme/posts');
});

test('with the catalog down, a skill declared by its full name keeps its copy and its name', async () => {
  const base = await mirror([row('acme', 'acme/posts')]);
  const w = await world(base, { app: { 'acme/posts': '^0.2.0' } });
  await w.install();
  const down = http.createServer((req, res) => res.writeHead(503).end());
  await new Promise((resolve) => down.listen(0, '127.0.0.1', resolve));
  servers.push(down);
  const SKF_CATALOG_URL = `http://127.0.0.1:${down.address().port}`;
  for (const again of [() => w.install({ SKF_CATALOG_URL }), () => w.refresh({ SKF_CATALOG_URL })]) {
    await again();
    assert.deepEqual(await w.skills(), { posts: 'acme/posts@0.2.0' });
    assert.deepEqual((await w.state()).fullNames, { posts: 'acme/posts' });
  }
});

test('a state.json from before full names reads as before, and moving to a full name replaces nothing but the record', async () => {
  const base = await mirror([row('acme', 'posts')]);
  const w = await world(base, { app: { posts: '^0.2.0' } });
  await w.install();
  const file = path.join(w.homeDir, '.claude/skill-forge/state.json');
  const old = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal('fullNames' in old || 'clashes' in old, false, 'nothing new is written when no full name is used');
  assert.deepEqual(old.catalog.posts, { version: '0.2.0', source: 'github:acme/skills', commit: PIN2 });
  await w.setRepos({ app: { 'acme/posts': '^0.2.0' } });
  assert.deepEqual((await w.doctor()).findings.filter(({ id }) => id.startsWith('D-skill')).map(({ id }) => id).filter((id) => /missing|not-installed|clash/.test(id)), []);
  assert.doesNotMatch(await w.refresh(), /Not installed/);
  assert.deepEqual(await w.skills(), { posts: 'acme/posts@0.2.0' });
});

test('usage counts a load by the folder the skill is installed in, under its declared name', async () => {
  const base = await mirror([row('acme', 'acme/posts'), row('acme', 'video')]);
  const w = await world(base, { app: { 'acme/posts': '^0.2.0', video: '^0.2.0' } });
  await w.install();
  const transcript = path.join(w.homeDir, '.claude/projects/-home-user/0b8e3f6a-1111-2222-3333-444455556666.jsonl');
  const at = new Date(Date.now() - 60000).toISOString();
  const load = (id, skill) => ({ type: 'assistant', uuid: id, timestamp: at, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', id: `t-${id}`, name: 'Skill', input: { skill } }] } });
  await writeFiles(path.dirname(transcript), { [path.basename(transcript)]: `${[load('m1', 'posts'), load('m2', 'video')].map((line) => JSON.stringify(line)).join('\n')}\n` });
  await w.skf(['usage', '--push', '--transcript', transcript], { CLAUDE_CODE_ENTRYPOINT: 'remote_projects' });
  const loads = w.cloud.bodies.find(({ url }) => url === '/ingest/v1/usage').body.skill_loads;
  assert.deepEqual(loads.map(({ skill, version, source }) => [skill, version, source]), [['acme/posts', '0.2.0', 'declared'], ['video', '0.2.0', 'declared']]);
});

test('ensure installs a full name in the short folder and refuses the second of two', async () => {
  const base = await mirror([row('acme', 'acme/posts'), row('zeta', 'zeta/posts')]);
  const w = await world(base);
  const repo = path.join(await tempDir('skf-fn-ensure-'), 'app');
  await fs.mkdir(repo);
  await run('git', ['init', '-q'], { cwd: repo });
  await writeFiles(repo, { 'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: { 'acme/posts': '^0.2.0', 'zeta/posts': '^0.2.0' } } }) });
  const ensure = async () => {
    const env = { ...process.env, HOME: w.homeDir, SKF_BASE: base, SKF_DEFAULT_SKILLS: '0' };
    for (const key of ['SKF_CLOUD_URL', 'SKF_CLOUD_TOKEN', 'SKF_CATALOG', 'SKF_CATALOG_URL', 'SKF_CATALOG_RAW']) delete env[key];
    return run('node', [CLOUD, 'ensure', '--ref', REF], { cwd: repo, env }).catch((error) => error);
  };
  assert.match((await ensure()).stdout, /not installed: zeta\/posts has the same short name as acme\/posts/);
  assert.match(await fs.readFile(path.join(repo, '.claude/skills/posts/SKILL.md'), 'utf8'), /acme\/posts@0\.2\.0/);
  await ensure();
  assert.match(await fs.readFile(path.join(repo, '.claude/skills/posts/SKILL.md'), 'utf8'), /acme\/posts@0\.2\.0/);
});

test('an environment name that nothing has is reported, and leaves the folder to the next skill with that short name', async () => {
  const base = await mirror([row('acme', 'acme/posts')]);
  const w = await world(base, { app: { alpha: '^0.1.0', 'acme/posts': '^0.2.0' } });
  const SKF_SKILLS = 'nosuch/alpha nosuch/posts nosuch/other';
  await w.install();
  for (const again of [() => w.install({ SKF_SKILLS }), () => w.refresh({ SKF_SKILLS }), () => w.install({ SKF_SKILLS })]) {
    await again();
    assert.deepEqual(await w.skills(), { alpha: 'alpha', posts: 'acme/posts@0.2.0' });
    const state = await w.state();
    assert.equal(state.clashes, undefined);
    assert.deepEqual([state.skillSources.alpha, state.skillSources.posts, state.skillSources.other], [['app'], ['app'], 'env']);
    assert.deepEqual(state.fullNames, { posts: 'acme/posts', other: 'nosuch/other' });
    assert.deepEqual(state.failed.filter((entry) => entry.startsWith('skill nosuch/')).sort(),
      ['alpha', 'other', 'posts'].map((name) => `skill nosuch/${name} (unknown or not installable)`));
  }
});

test('with the catalog down, a recorded clash with a skill declared by its short name stays recorded', async () => {
  const base = await mirror([row('acme', 'acme/posts'), row('zeta', 'posts')]);
  const w = await world(base, { app: { 'acme/posts': '^0.2.0' }, web: { posts: '^0.2.0' } });
  await w.install();
  const { clashes, skillSources } = await w.state();
  assert.deepEqual(clashes, { 'zeta/posts': { installed: 'acme/posts', installedBy: ['app'], refusedBy: ['web'], names: ['posts'] } });
  const down = http.createServer((req, res) => res.writeHead(503).end());
  await new Promise((resolve) => down.listen(0, '127.0.0.1', resolve));
  servers.push(down);
  const SKF_CATALOG_URL = `http://127.0.0.1:${down.address().port}`;
  for (const again of [() => w.refresh({ SKF_CATALOG_URL }), () => w.install({ SKF_CATALOG_URL }), () => w.refresh()]) {
    await again();
    assert.deepEqual(await w.skills(), { posts: 'acme/posts@0.2.0' });
    const state = await w.state();
    assert.deepEqual([state.clashes, state.skillSources], [clashes, skillSources]);
  }
});

test('a namespace GitHub would not give is a bad name, so no install report carries one', async () => {
  const base = await mirror([]);
  const long = 'a'.repeat(39);
  const bad = ['ac_me/alpha', 'acme-/alpha', 'ac--me/alpha', '-acme/alpha', `${long}a/alpha`, 'acme.gitlab/alpha', 'Acme/alpha'];
  const w = await world(base, { app: { alpha: '^0.1.0' }, web: Object.fromEntries(bad.map((name) => [name, '^0.1.0'])) });
  const said = await w.install();
  for (const name of bad) assert.ok(said.includes(`skipped web dependency ${JSON.stringify(name)}: bad name or range`), `${name}: ${said}`);
  assert.deepEqual(await w.skills(), { alpha: 'alpha' });
  assert.equal((await w.state()).clashes, undefined);
  assert.equal(w.report().clashes, undefined);

  await w.setRepos({ web: { [`${long}.github/alpha`]: '^0.1.0' } });
  await w.install();
  assert.equal(w.report().clashes[0].refused, `${long}.github/alpha`, 'the longest name SKF Cloud takes');
  const patterns = await Promise.all(['bin/skf-cloud.mjs', 'lib/catalog.js'].map(async (file) => /^const FULL_NAME = (.+);$/m.exec(await fs.readFile(path.join(REPO, file), 'utf8'))[1]));
  assert.equal(patterns[0], patterns[1], 'the installer and skf sync read the same names');
});
