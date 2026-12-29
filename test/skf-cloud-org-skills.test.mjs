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

// An organization's own skills (docs/PROJECT-SKILLS.md, "Organization skills"; skill-forge-cloud issue #130): read from
// SKF Cloud with the environment's token, against a fake SKF Cloud that answers as the real one does.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'a'.repeat(40);
const TOKEN = `skfi_${'a'.repeat(43)}`;
const LIST = '/skills/v1/org';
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

/** One version of an organization skill: two files, one with a name that is not plain. */
function skill(name, version = '0.1.0', status = 'live') {
  return { name, version, status, text: { 'SKILL.md': text(`${name}@${version}`), 'references/a 100%.md': `${name} ${version}\n` } };
}

let mirrored;
/** A registry with alpha and the steward, and a catalog with acme/video. */
const mirror = () => (mirrored ??= (async () => {
  const root = await tempDir('skf-org-reg-');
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
  const base = await tempDir('skf-org-base-');
  await fs.symlink(root, path.join(base, REF));
  const video = text('acme/video@0.2.0');
  await writeFiles(base, {
    'catalog/skills.json': JSON.stringify({ v: 1, skills: [{ name: 'acme/video', namespace: 'acme', short_name: 'video', version: '0.2.0', official: false, status: 'live', source: 'github:acme/skills',
      path: 'skills/video', commit: '1'.repeat(40), license: 'MIT', files: { 'SKILL.md': hash(video) } }] }),
    [`github/acme/skills/${'1'.repeat(40)}/skills/video/SKILL.md`]: video
  });
  return base;
})());

/**
 * One environment and its SKF Cloud. `cloud.org` is what the token's organization has ({ names, skills }); `cloud.answer`
 * replaces the answer of the organization routes: a status, or a function of the url. `cloud.asked` is every such url.
 */
async function world(repos = {}, project = []) {
  const base = await mirror();
  const homeDir = await tempDir('skf-org-home-');
  const reposDir = await tempDir('skf-org-repos-');
  const git = await tempDir('skf-org-git-');
  const cloud = { project, org: { names: ['tiny'], skills: [] }, answer: null, asked: [], reports: [], all: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const send = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      cloud.all.push(`${req.method} ${req.url}`);
      if (req.url === '/ingest/v1/installs') cloud.reports.push(JSON.parse(body));
      if (req.url === '/ingest/v1/project-skills') return send(200, { v: 1, project: { id: 'p1', name: 'Demo' }, skills: cloud.project.map((name) => ({ name })), excluded: [] });
      if (!req.url.startsWith(LIST)) return send(200, { status: 'applied', accepted: 1, duplicates: 0, rejected: [] });
      cloud.asked.push(req.url);
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: 'unauthorized' });
      const status = typeof cloud.answer === 'function' ? cloud.answer(req.url) : cloud.answer;
      if (status) return send(status, { error: status === 403 ? 'missing_scope' : 'x' });
      if (req.url === LIST) {
        return send(200, { v: 1, names: cloud.org.names, skills: cloud.org.skills.map(({ text: files, ...row }) => ({ ...row, short_name: row.name.split('/')[1],
          files: Object.fromEntries(Object.entries(files).map(([rel, content]) => [rel, hash(content)])) })) });
      }
      const [short, version] = req.url.slice(LIST.length + 1).split('/');
      const found = cloud.org.skills.find((row) => row.name.split('/')[1] === short && row.version === version && row.status !== 'retired');
      if (!found) return send(404, { error: 'not_found' });
      return send(200, { v: 1, name: found.name, version, files: Object.fromEntries(Object.entries(found.text).map(([rel, content]) => [rel, { integrity: hash(content), content: Buffer.from(cloud.damage ? `${content}x` : content).toString('base64') }])) });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const w = {
    homeDir, cloud,
    async setRepos(next) {
      for (const [name, dependencies] of Object.entries(next)) {
        await writeFiles(reposDir, { [`${name}/.git/HEAD`]: 'ref: refs/heads/main\n', [`${name}/.git/config`]: `[remote "origin"]\n\turl = https://github.com/demo/${name}.git\n`,
          [`${name}/skill-forge.json`]: JSON.stringify({ schemaVersion: 2, skills: { dependencies } }) });
      }
    },
    async skf(args, extra = {}, script = CLOUD) {
      const env = { ...process.env, HOME: homeDir, SKF_BASE: base, SKF_REF: REF, SKF_SKILLS: '', SKF_DEFAULT_SKILLS: '0', SKF_REPOS_DIR: reposDir, SKF_REGISTRY_GIT: git, SKF_MAIN_SHA: REF,
        SKF_CLOUD_URL: `http://127.0.0.1:${server.address().port}`, SKF_CLOUD_TOKEN: TOKEN, SKF_CATALOG: undefined, SKF_CATALOG_URL: undefined, SKF_CATALOG_RAW: undefined,
        HTTPS_PROXY: undefined, https_proxy: undefined, ...extra };
      for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
      cloud.asked = [];
      cloud.all = [];
      return (await run('node', [script, ...args], { env })).stdout;
    },
    install: (extra) => w.skf(['install'], extra),
    refresh: async (extra) => JSON.parse((await w.skf(['install', '--refresh', '--hook'], extra)) || '{}').hookSpecificOutput?.additionalContext ?? '',
    findings: async (extra) => JSON.parse(await w.skf(['doctor', '--json', '--offline', '--repos-dir', reposDir], extra)).findings
      .filter(({ id }) => /^D-(org|skill-(range|missing|unknown)|project-skill)/.test(id)),
    state: async () => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/skill-forge/state.json'), 'utf8')),
    skills: async () => {
      const dir = path.join(homeDir, '.claude/skills');
      const found = {};
      for (const name of (await fs.readdir(dir).catch(() => [])).sort()) found[name] = (await fs.readFile(path.join(dir, name, 'SKILL.md'), 'utf8')).trim().split('\n').at(-1);
      return found;
    }
  };
  await w.setRepos(repos);
  return w;
}
const ids = (findings) => findings.map(({ id }) => id).sort();

test('a setup without full names asks SKF Cloud nothing new and records nothing new', async () => {
  const w = await world({ app: { alpha: '^0.1.0' } }, ['claude-project-steward']);
  w.cloud.org.skills = [skill('tiny/house')];
  await w.install();
  assert.deepEqual(w.cloud.all, ['GET /ingest/v1/project-skills', 'POST /ingest/v1/installs']);
  await w.refresh();
  assert.deepEqual(w.cloud.all, ['GET /ingest/v1/pack', 'GET /ingest/v1/project-skills', 'POST /ingest/v1/installs']);
  const state = await w.state();
  assert.deepEqual(['orgSkills', 'orgNames', 'orgSkillsError'].filter((field) => field in state), []);
});

test('the environment, the Project and a repo each install one, recorded and reported by full name; a range picks a superseded version', async () => {
  const w = await world({ app: { 'tiny/posts': '~0.1.0' } }, ['tiny/house']);
  w.cloud.org.skills = [skill('tiny/house'), skill('tiny/posts', '0.1.0', 'superseded'), skill('tiny/posts', '0.2.0'), skill('tiny/video'), skill('tiny/unused')];
  await w.install({ SKF_SKILLS: 'tiny/video acme/video alpha' });
  assert.deepEqual(await w.skills(), { alpha: 'alpha', house: 'tiny/house@0.1.0', posts: 'tiny/posts@0.1.0', video: 'tiny/video@0.1.0' });
  assert.equal(await fs.readFile(path.join(w.homeDir, '.claude/skills/house/references/a 100%.md'), 'utf8'), 'tiny/house 0.1.0\n');
  assert.deepEqual(w.cloud.asked.sort(), [LIST, `${LIST}/house/0.1.0`, `${LIST}/posts/0.1.0`, `${LIST}/video/0.1.0`]);
  const state = await w.state();
  assert.equal(state.version, 2);
  assert.deepEqual(state.orgSkills, { video: { version: '0.1.0', name: 'tiny/video' }, house: { version: '0.1.0', name: 'tiny/house' }, posts: { version: '0.1.0', name: 'tiny/posts' } });
  assert.deepEqual(state.orgNames, ['tiny']);
  assert.deepEqual(state.fullNames, { video: 'tiny/video', house: 'tiny/house', posts: 'tiny/posts' });
  assert.deepEqual(state.skillSources, { video: 'env', alpha: 'env', house: 'project', posts: ['app'] });
  assert.equal(state.clashes['acme/video'].installed, 'tiny/video');
  assert.equal(state.catalog, undefined);
  assert.deepEqual(w.cloud.reports.at(-1).skills.find(({ name }) => name === 'tiny/house'), { name: 'tiny/house', version: '0.1.0', origin: 'project', state: 'current' });
  // A thread start with main unchanged checks the list, and fetches no text that is already here.
  assert.match(await w.refresh({ SKF_SKILLS: 'tiny/video acme/video alpha' }), /project: tiny\/house 0\.1\.0/);
  assert.deepEqual(w.cloud.asked, [LIST]);
  assert.deepEqual((await w.state()).orgSkills, state.orgSkills);
  assert.deepEqual(await w.findings(), []);
});

test('an update, a retirement, a revival and a deletion each reach the next thread start with main unchanged', async () => {
  for (const by of ['env', 'project', 'repos']) {
    const SKF_SKILLS = by === 'env' ? 'tiny/house alpha' : 'alpha';
    const w = await world(by === 'repos' ? { app: { 'tiny/house': '^0.1.0' } } : {}, by === 'project' ? ['tiny/house'] : []);
    w.cloud.org.skills = [skill('tiny/house')];
    await w.install({ SKF_SKILLS });
    w.cloud.org.skills = [skill('tiny/house', '0.1.0', 'superseded'), skill('tiny/house', '0.1.1')];
    await w.refresh();
    assert.equal((await w.skills()).house, 'tiny/house@0.1.1', by);
    w.cloud.org.skills = w.cloud.org.skills.map((row) => ({ ...row, status: 'retired' }));
    assert.match(await w.refresh(), /tiny\/house \(retired by this organization\)/, by);
    assert.deepEqual(await w.skills(), { alpha: 'alpha' }, by);
    assert.equal((await w.state()).orgSkills, undefined);
    assert.deepEqual(ids(await w.findings()), ['D-org-skill-retired'], by);
    w.cloud.org.skills.push(skill('tiny/house', '0.1.2'));
    await w.refresh();
    assert.equal((await w.skills()).house, 'tiny/house@0.1.2', by);
    assert.deepEqual(await w.findings(), [], by);
    w.cloud.org.skills = [];
    assert.match(await w.refresh(), /tiny\/house \([^)]*not found in this organization or the catalog/, by);
    assert.deepEqual(await w.skills(), { alpha: 'alpha' }, by);
    const [found, ...more] = await w.findings();
    assert.equal(more.length, 0);
    assert.equal(found.id, 'D-org-skill-unknown', by);
    assert.equal(found.owner, { env: 'owner-paste', project: 'owner-account', repos: 'thread-pr' }[by]);
  }
});

test('the switch off, a refused token, a rate limit and a broken server keep the copy, say why, and are tried again at the next start', async () => {
  for (const by of ['env', 'project', 'repos']) {
    const SKF_SKILLS = by === 'env' ? 'tiny/house' : '';
    const w = await world(by === 'repos' ? { app: { 'tiny/house': '^0.1.0' } } : {}, by === 'project' ? ['tiny/house'] : []);
    w.cloud.org.skills = [skill('tiny/house')];
    await w.install({ SKF_SKILLS });
    const { orgSkills, skillSources } = await w.state();
    for (const [status, id, why] of [[403, 'D-org-skills-off', 'not allowed to read them'], [401, 'D-org-skills-unreachable', 'refused the token'], [429, 'D-org-skills-unreachable', 'HTTP 429'], [500, 'D-org-skills-unreachable', 'HTTP 500'], [404, 'D-org-skills-unreachable', 'does not serve them']]) {
      w.cloud.answer = status;
      for (const again of [() => w.refresh(), () => w.install({ SKF_SKILLS }).then(() => w.refresh())]) {
        const said = await again();
        assert.match(said, new RegExp(`tiny/house \\(kept at 0\\.1\\.0: [^)]*${why}`), `${by} ${status}`);
        assert.deepEqual(w.cloud.asked, [LIST]);
        assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0' });
        const state = await w.state();
        assert.deepEqual([state.orgSkills, state.orgNames, state.skillSources], [orgSkills, ['tiny'], skillSources], `${by} ${status}`);
      }
      const found = await w.findings();
      assert.deepEqual(ids(found), [id], `${by} ${status}`);
      if (status === 403) assert.match(found[0].fix, /set_token_skills/);
    }
    w.cloud.answer = null;
    w.cloud.org.skills.push(skill('tiny/house', '0.1.1'));
    await w.refresh();
    assert.equal((await w.skills()).house, 'tiny/house@0.1.1', by);
    const state = await w.state();
    assert.equal(state.orgSkillsError, undefined);
    assert.deepEqual(state.failed, []);
  }
});

test('turning the switch on, or approving the first version, installs at the next start; until then a name is missing with its reason', async () => {
  const w = await world({}, ['tiny/house', 'acme/video']);
  w.cloud.org.skills = [skill('tiny/house')];
  w.cloud.answer = 403;
  await w.install();
  assert.deepEqual(await w.skills(), { video: 'acme/video@0.2.0' }, 'a catalog skill is unaffected');
  assert.deepEqual(w.cloud.reports.at(-1).skills.find(({ name }) => name === 'tiny/house'), { name: 'tiny/house', origin: 'project', state: 'missing', reason: 'not-in-registry' });
  assert.match(await w.refresh(), /tiny\/house \([^)]*not allowed to read its organization's own skills/);
  assert.deepEqual(ids(await w.findings()), ['D-org-skills-off']);
  w.cloud.answer = null;
  await w.refresh();
  assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0', video: 'acme/video@0.2.0' });
  assert.deepEqual(await w.findings(), []);

  const waiting = await world({}, ['tiny/house']);
  await waiting.install();
  assert.deepEqual(ids(await waiting.findings()), ['D-org-skill-unknown']);
  waiting.cloud.org.skills = [skill('tiny/house')];
  await waiting.refresh();
  assert.deepEqual(await waiting.skills(), { house: 'tiny/house@0.1.0' });
});

test('an environment that only uses catalog full names is told nothing about the switch', async () => {
  const w = await world({}, ['acme/video']);
  w.cloud.answer = 403;
  await w.install();
  assert.deepEqual(await w.findings(), []);
  assert.equal((await w.state()).orgSkillsError, undefined);
  await w.refresh();
  assert.deepEqual(await w.skills(), { video: 'acme/video@0.2.0' });
});

test('a file that does not match its hash installs nothing of the skill and keeps the old copy whole', async () => {
  const w = await world({}, ['tiny/house']);
  w.cloud.org.skills = [skill('tiny/house')];
  w.cloud.damage = true;
  await w.install();
  assert.deepEqual(await w.skills(), {});
  w.cloud.damage = false;
  await w.refresh();
  assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0' });
  w.cloud.org.skills = [skill('tiny/house', '0.1.0', 'superseded'), skill('tiny/house', '0.2.0')];
  w.cloud.damage = true;
  assert.match(await w.refresh(), /tiny\/house \(kept at 0\.1\.0: hash mismatch/);
  assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0' });
  assert.equal(await fs.readFile(path.join(w.homeDir, '.claude/skills/house/references/a 100%.md'), 'utf8'), 'tiny/house 0.1.0\n');
  assert.deepEqual((await w.state()).orgSkills, { house: { version: '0.1.0', name: 'tiny/house' } });
});

test('a token of another organization removes the copy, and an edited copy stays', async () => {
  const w = await world({}, ['tiny/house', 'tiny/posts']);
  w.cloud.org.skills = [skill('tiny/house'), skill('tiny/posts')];
  await w.install();
  const edited = path.join(w.homeDir, '.claude/skills/posts/SKILL.md');
  await fs.writeFile(edited, 'mine\n');
  w.cloud.org = { names: ['other'], skills: [skill('other/house')] };
  await w.refresh();
  assert.deepEqual(await w.skills(), { posts: 'mine' });
});

test('an old name of the organization keeps working beside the current one, and doctor names the change', async () => {
  const w = await world({ app: { 'old/house': '^0.1.0' }, web: { 'tiny/house': '^0.1.0' } });
  w.cloud.org = { names: ['tiny', 'old'], skills: [skill('tiny/house')] };
  await w.install();
  assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0' });
  const state = await w.state();
  assert.equal(state.clashes, undefined);
  assert.deepEqual(state.skillSources.house, ['app', 'web']);
  const found = await w.findings();
  assert.deepEqual(ids(found), ['D-org-name-old']);
  assert.match(found[0].fix, /PR in app: change old\/house to tiny\/house/);
  assert.doesNotMatch(await w.refresh(), /not installed/);
  // Only the old spelling left.
  await w.setRepos({ web: {} });
  await w.refresh();
  assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0' });
  assert.deepEqual((await w.state()).skillSources.house, ['app']);
  w.cloud.answer = 500;
  assert.match(await w.refresh(), /tiny\/house \(kept at 0\.1\.0: HTTP 500/);
});

test('top-up adds one in a running thread and removes nothing', async () => {
  const w = await world({ app: { alpha: '^0.1.0' } });
  w.cloud.org.skills = [skill('tiny/house')];
  await w.install();
  await w.setRepos({ app: { alpha: '^0.1.0', 'tiny/house': '^0.1.0' } });
  await w.skf(['install', '--top-up']);
  assert.deepEqual(await w.skills(), { alpha: 'alpha', house: 'tiny/house@0.1.0' });
  assert.deepEqual((await w.state()).orgSkills, { house: { version: '0.1.0', name: 'tiny/house' } });
  assert.match(await w.skf(['install', '--top-up']), /nothing to add/);
});

test('top-up names the skills left out while the switch is off and where to turn it on, and adds them once it is on', async () => {
  const w = await world({ app: { 'tiny/posts': '^0.1.0' } }, ['tiny/house']);
  w.cloud.org.skills = [skill('tiny/house'), skill('tiny/posts'), skill('tiny/video')];
  w.cloud.answer = 403;
  const env = { SKF_SKILLS: 'tiny/video' };
  await w.install(env);
  for (let time = 0; time < 2; time += 1) {
    const said = await w.skf(['install', '--top-up'], env);
    assert.doesNotMatch(said, /every declared skill/);
    assert.match(said, /not installed: tiny\/posts, tiny\/house, tiny\/video: organization skills are off for this environment's token/);
    assert.match(said, /Allow skills .*Tokens page.*set_token_skills/);
    assert.ok(!said.includes(TOKEN));
    assert.deepEqual(await w.skills(), {});
  }
  w.cloud.answer = null;
  const said = await w.skf(['install', '--top-up'], env);
  assert.match(said, /added: house, posts|added: tiny\/house, tiny\/posts/);
  assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0', posts: 'tiny/posts@0.1.0' });
  assert.equal((await w.state()).orgSkillsError, undefined);
});

test('top-up with nothing to add says why a declared skill is not installed, and names no skill the project removed', async () => {
  const w = await world({ app: { alpha: '^9.0.0', 'tiny/gone': '^0.1.0' } });
  w.cloud.org.skills = [skill('tiny/gone', '0.1.0', 'retired')];
  await w.install();
  const said = await w.skf(['install', '--top-up']);
  assert.match(said, /nothing to add/);
  assert.doesNotMatch(said, /every declared skill|organization skills are off/);
  assert.match(said, /not installed: alpha \([^)]+\)/);
  assert.match(said, /not installed: tiny\/gone \(retired by this organization\)/);
});

test('without SKF Cloud a full name resolves as before', async () => {
  const w = await world({ app: { 'tiny/house': '^0.1.0', 'acme/video': '^0.2.0' } });
  await w.install({ SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined });
  assert.deepEqual(await w.skills(), { video: 'acme/video@0.2.0' });
  const { skipped } = await w.state();
  assert.deepEqual(skipped, { 'tiny/house': { reason: 'not-in-registry', detail: 'not an installable registry skill at SKF_REF', version: null, repos: ['app'] } });
});

test('the installer before organization skills reads this state, and this one reads its state', async () => {
  // The last release without them (main 372d86d), from this repository's history.
  const { stdout } = await run('git', ['show', '372d86d:bin/skf-cloud.mjs'], { cwd: REPO, maxBuffer: 8 * 1024 * 1024 });
  assert.ok(!stdout.includes('orgSkills'));
  const old = path.join(await tempDir('skf-org-old-'), 'skf-cloud.mjs');
  await fs.writeFile(old, stdout);
  const w = await world({ app: { 'tiny/posts': '^0.1.0', alpha: '^0.1.0' } });
  w.cloud.org.skills = [skill('tiny/posts')];
  await w.install();
  // As a rollback of main would: the older script's thread start, doctor and top-up.
  await w.skf(['install', '--refresh', '--hook'], {}, old);
  await w.skf(['install', '--top-up'], {}, old);
  const report = JSON.parse(await w.skf(['doctor', '--json', '--offline'], {}, old));
  assert.equal(report.version, 1);
  assert.deepEqual(await w.skills(), { alpha: 'alpha', posts: 'tiny/posts@0.1.0' }, 'a repo-declared copy stays');
  // And forward again.
  w.cloud.org.skills = [skill('tiny/posts', '0.1.0', 'superseded'), skill('tiny/posts', '0.1.1')];
  await w.refresh();
  assert.deepEqual(await w.skills(), { alpha: 'alpha', posts: 'tiny/posts@0.1.1' });
  assert.equal((await w.state()).orgSkills.posts.version, '0.1.1');
});

test('the organization is renamed and the switch goes off before the next thread start: the copy stays', async () => {
  for (const status of [403, 404]) {
    const w = await world({}, ['tiny/house']);
    w.cloud.org.skills = [skill('tiny/house')];
    await w.install();
    // The rename moves the Project's list to the new name; this environment has not heard it from the organization's own list.
    w.cloud.project = ['grand/house'];
    w.cloud.org = { names: ['grand', 'tiny'], skills: [skill('grand/house')] };
    w.cloud.answer = status;
    for (let start = 0; start < 2; start += 1) {
      assert.match(await w.refresh(), /tiny\/house \(kept at 0\.1\.0: /, `${status}, start ${start}`);
      assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0' });
    }
    assert.deepEqual(ids(await w.findings()), [status === 403 ? 'D-org-skills-off' : 'D-org-skills-unreachable']);
    w.cloud.answer = null;
    await w.refresh();
    assert.deepEqual((await w.state()).orgSkills, { house: { version: '0.1.0', name: 'grand/house' } });
    assert.deepEqual(await w.findings(), []);
  }
});

test('a version listed in a way this script does not know keeps the copy instead of reading as deleted', async () => {
  for (const rows of [
    [skill('tiny/house', '0.1.1', 'paused')],
    [skill('tiny/house', '2026-12')],
    // Never back to an older version because the installed one has a status from later.
    [skill('tiny/house', '0.1.1', 'paused'), skill('tiny/house', '0.1.0', 'superseded')]
  ]) {
    const w = await world({ app: { 'tiny/house': '^0.1.0' } });
    w.cloud.org.skills = [skill('tiny/house', '0.1.1')];
    await w.install();
    w.cloud.org.skills = rows;
    for (let start = 0; start < 2; start += 1) {
      assert.match(await w.refresh(), /tiny\/house \(kept at 0\.1\.1: [^)]*cannot read/);
      assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.1' });
    }
    // A newer one it does know installs, whatever the others say.
    w.cloud.org.skills = [skill('tiny/house', '0.1.0', 'paused'), skill('tiny/house', '0.1.2')];
    await w.refresh();
    assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.2' });
  }
});

/** Runs session-install as a cloud session does: { code, out, err }. */
async function sessionInstall(w, name, extra = {}) {
  try {
    return { code: 0, out: await w.skf(['session-install', ...[name].flat()], { CLAUDE_CODE_REMOTE: 'true', ...extra }), err: '' };
  } catch (error) {
    return { code: error.code, out: error.stdout, err: error.stderr };
  }
}

test('a session install puts the live version and its marker in this session only', async () => {
  const w = await world();
  w.cloud.org.skills = [skill('tiny/house', '0.1.0', 'superseded'), skill('tiny/house', '0.2.0')];
  await w.install();
  const statePath = path.join(w.homeDir, '.claude/skill-forge/state.json');
  const before = await fs.readFile(statePath, 'utf8');
  const { code, out } = await sessionInstall(w, 'tiny/house');
  assert.deepEqual([code, out], [0, 'installed tiny/house 0.2.0: session install, not declared\n']);
  assert.deepEqual(w.cloud.all, [`GET ${LIST}`, `GET ${LIST}/house/0.2.0`]);
  const dir = path.join(w.homeDir, '.claude/skills/house');
  assert.deepEqual((await fs.readdir(dir)).sort(), ['.skf-session-install', 'SKILL.md', 'references']);
  assert.equal(await fs.readFile(path.join(dir, 'references/a 100%.md'), 'utf8'), 'tiny/house 0.2.0\n');
  const { at, ...marker } = JSON.parse(await fs.readFile(path.join(dir, '.skf-session-install'), 'utf8'));
  assert.deepEqual(marker, { version: '0.2.0', name: 'tiny/house' });
  assert.ok(Date.parse(at));
  assert.equal(await fs.readFile(statePath, 'utf8'), before);
  assert.deepEqual((await fs.readdir(path.dirname(statePath))).filter((name) => name.startsWith('session-install')), []);
  // The next thread start leaves it alone.
  await w.refresh();
  assert.deepEqual(await w.skills(), { house: 'tiny/house@0.2.0' });
});

test('a session install brings every file byte for byte, and its load is sent as a session install', async () => {
  const w = await world();
  const files = { 'SKILL.md': text('tiny/house@0.1.0'), 'scripts/run.sh': '#!/bin/sh\r\necho "$1"\n', 'scripts/lib/a.mjs': 'export const a = 1;', 'assets/logo.png': Buffer.from([0x89, 0x50, 0, 0xff, 0xfe, 10, 13]) };
  w.cloud.org.skills = [{ name: 'tiny/house', version: '0.1.0', status: 'live', text: files }];
  assert.equal((await sessionInstall(w, 'tiny/house')).code, 0);
  const dir = path.join(w.homeDir, '.claude/skills/house');
  for (const [rel, content] of Object.entries(files)) assert.deepEqual(await fs.readFile(path.join(dir, rel)), Buffer.from(content), rel);
  const at = new Date().toISOString();
  const transcript = path.join(w.homeDir, 'session.jsonl');
  await fs.writeFile(transcript, `${JSON.stringify({ type: 'assistant', uuid: 'a1', sessionId: 's1', timestamp: at, cwd: w.homeDir, message: { id: 'm1', role: 'assistant', model: 'm',
    usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', id: 'toolu_1', name: 'Skill', input: { skill: 'house' } }] } })}\n`);
  const sent = await w.skf(['usage', '--push', '--transcript', transcript, '--dry-run']);
  const { skill: name, version, source, origin } = JSON.parse(sent).batches[0].skill_loads[0];
  assert.deepEqual([name, version, source, origin], ['tiny/house', '0.1.0', 'session', 'registry']);
});

test('later thread starts neither remove nor change a session install, also once organization skills are off', async () => {
  for (const declared of [false, true]) {
    const w = await world();
    w.cloud.org.skills = [skill('tiny/house')];
    await w.install();
    await sessionInstall(w, 'tiny/house');
    const dir = path.join(w.homeDir, '.claude/skills/house');
    const marker = await fs.readFile(path.join(dir, '.skf-session-install'), 'utf8');
    // Someone also puts it on the Project's list, and a newer version goes live.
    if (declared) w.cloud.project = ['tiny/house'];
    w.cloud.org.skills = [skill('tiny/house', '0.1.0', 'superseded'), skill('tiny/house', '0.2.0')];
    w.cloud.answer = 403;
    for (const again of [w.refresh, w.refresh, () => w.skf(['install', '--top-up'])]) {
      await again();
      assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0' }, String(declared));
      assert.equal(await fs.readFile(path.join(dir, '.skf-session-install'), 'utf8'), marker);
    }
    if (declared) continue;
    w.cloud.answer = null;
    await w.refresh();
    assert.deepEqual(await w.skills(), { house: 'tiny/house@0.1.0' });
  }
});

test('a session install under an old name of the organization is recorded by the current one', async () => {
  const w = await world();
  w.cloud.org = { names: ['tiny', 'old'], skills: [skill('tiny/house')] };
  assert.match((await sessionInstall(w, 'old/house')).out, /^installed tiny\/house 0\.1\.0/);
});

test('a session install that cannot be done writes nothing and says why in one line', async () => {
  const live = [skill('tiny/house')];
  const cases = [
    ['switch off', { answer: 403 }, {}, /organization skills are off for this environment's token.*Allow skills.*set_token_skills/],
    ['server down', { answer: 500 }, {}, /HTTP 500/],
    ['not served', { answer: 404 }, {}, /does not serve organization skills/],
    ['switched off between the list and the text', { answer: (url) => (url === LIST ? null : 403) }, {}, /organization skills are off/],
    ['unknown', { org: { names: ['tiny'], skills: [] } }, {}, /not one of this organization's own skills/],
    ['another organization', { org: { names: ['other'], skills: [skill('other/house')] } }, {}, /not one of this organization's own skills/],
    ['retired', { org: { names: ['tiny'], skills: [skill('tiny/house', '0.1.0', 'superseded'), skill('tiny/house', '0.2.0', 'retired')] } }, {}, /retired by this organization/],
    ['no live version', { org: { names: ['tiny'], skills: [skill('tiny/house', '0.1.0', 'superseded')] } }, {}, /no live version/],
    ['damaged', { damage: true }, {}, /hash mismatch/],
    ['no SKF Cloud', {}, { SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined }, /SKF_CLOUD_URL and SKF_CLOUD_TOKEN are not set/],
    ['a person\'s computer', {}, { CLAUDE_CODE_REMOTE: undefined }, /for cloud sessions/]
  ];
  for (const [label, cloud, env, why] of cases) {
    const w = await world();
    w.cloud.org.skills = live;
    Object.assign(w.cloud, cloud);
    const { code, out, err } = await sessionInstall(w, 'tiny/house', env);
    assert.deepEqual([code, out], [1, ''], label);
    assert.match(err, why, label);
    assert.equal(err.trim().split('\n').length, 1, label);
    assert.ok(!err.includes(TOKEN) && !err.includes('description: d.'), label);
    assert.deepEqual(await w.skills(), {}, label);
    assert.deepEqual(await fs.readdir(path.join(w.homeDir, '.claude/skill-forge')).catch(() => []), [], label);
  }
});

test('a session install takes a public skill from its author by its full name, whatever the token may read', async () => {
  const w = await world();
  for (const [label, answer, env] of [['read', null, {}], ['switch off', 403, {}], ['server down', 500, {}], ['no token', null, { SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined }]]) {
    w.cloud.answer = answer;
    const { code, out } = await sessionInstall(w, 'acme/video', env);
    assert.deepEqual([code, out], [0, 'installed acme/video 0.2.0: session install, not declared\n'], label);
    const dir = path.join(w.homeDir, '.claude/skills/video');
    assert.equal(await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8'), text('acme/video@0.2.0'));
    const { at, ...marker } = JSON.parse(await fs.readFile(path.join(dir, '.skf-session-install'), 'utf8'));
    assert.deepEqual(marker, { version: '0.2.0', name: 'acme/video' });
    await fs.rm(dir, { recursive: true });
  }
  // Its short name never means it.
  const { code, err } = await sessionInstall(w, 'video');
  assert.equal(code, 1);
  assert.match(err, /^video not installed: not in the SKF Cloud catalog\n$/);
  assert.deepEqual(w.cloud.asked, []);
});

test('a session install never replaces a skill, and a name that is not one asks nothing', async () => {
  const w = await world();
  w.cloud.org.skills = [skill('tiny/house')];
  await writeFiles(w.homeDir, { '.claude/skills/house/SKILL.md': 'mine\n' });
  const taken = await sessionInstall(w, 'tiny/house');
  assert.equal(taken.code, 1);
  assert.match(taken.err, /already in ~\/\.claude\/skills/);
  assert.deepEqual(await w.skills(), { house: 'mine' });
  for (const bad of ['tiny/../house', 'tiny/a/b', '--help', '', [], ['tiny/house', 'tiny/posts']]) {
    const { code, err } = await sessionInstall(w, bad);
    assert.equal(code, 2, String(bad));
    assert.match(err, /^usage: /);
    assert.deepEqual(w.cloud.all, []);
  }
  const elsewhere = await tempDir('skf-org-link-');
  await fs.rm(path.join(w.homeDir, '.claude/skills'), { recursive: true });
  await fs.symlink(elsewhere, path.join(w.homeDir, '.claude/skills'));
  assert.equal((await sessionInstall(w, 'tiny/house')).code, 1);
  assert.deepEqual(await fs.readdir(elsewhere), []);
});
