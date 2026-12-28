import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Rule adoption checks (spec #198, docs/RULES.md): a registry rule's `adoption` checks are recorded in state.json
// (`checks`) at install, then evaluated live on the cloned repos by doctor, `installed` and the install report.
// Only rules that are on are checked; a repo a check applies to is `adopted`, `missing` or `unknown`.

// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const run = promisify(execFile);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'e'.repeat(40);
const TOKEN = `skfi_${'t'.repeat(43)}`;
const GIT_ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };

const CORE = '# Cloud rules\n\n<!-- rule gates -->\n## Gates\n\nRun the gates.\n<!-- /rule -->\n\n<!-- rule other -->\nOther.\n<!-- /rule -->\n';
const PATH_MAP = {
  name: 'path-map',
  applies: [{ files: ['.github/workflows/*.yml', '.github/workflows/*.yaml'], contains: 'pull_request' }],
  adopted: [{ files: ['AGENTS.md', 'CLAUDE.md'], contains: 'path map|path-gates' }],
  fix: 'Add a path map and name it in AGENTS.md (the ci-gates skill).'
};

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
const read = (file) => fs.readFile(file, 'utf8');
const rule = (name, extra) => ({ name, version: '0.1.0', description: `${name} does it.`, fits: `has ${name}`, skip: `no ${name}`, in: ['cloud'], ...extra });

/** A locked registry whose `gates` rule carries the path-map check, mirrored at <base>/<REF>. */
async function registryMirror(adoption = [PATH_MAP]) {
  const root = await tempDir('skf-ad-reg-');
  await writeFiles(root, { 'inventory/agents/variants/cloud/core.md': CORE, 'bin/skf-cloud.mjs': await read(CLOUD) });
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1, skills: [], managedAgents: [], managedSubagents: [], managedHooks: [],
    instructionVariants: [{ name: 'cloud', version: '0.1.0', description: 'Cloud.', core: 'inventory/agents/variants/cloud/core.md' }],
    optInRules: [],
    rules: [rule('gates', { adoption }), rule('other')]
  }, null, 2)}\n`);
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-ad-base-');
  await fs.symlink(root, path.join(base, REF));
  return { root, base };
}

/** A real git work tree (checks read `git ls-files`) with the given files committed. */
async function gitRepo(dir, files) {
  await writeFiles(dir, files);
  const git = (args) => run('git', args, { cwd: dir, env: { ...process.env, ...GIT_ENV } });
  await git(['init', '-q']);
  await git(['add', '-A']);
  await git(['commit', '-q', '-m', 'init']);
}

const WORKFLOW = { '.github/workflows/ci.yml': 'on:\n  pull_request:\n    branches: [dev]\n' };
const manifest = (instructions) => JSON.stringify({ schemaVersion: 2, skills: { dependencies: {} }, ...(instructions ? { instructions } : {}) });

/** forge: CI and a named path map; site: CI, no map; plain: no CI. */
async function threeRepos(siteInstructions) {
  const dir = await tempDir('skf-ad-repos-');
  await gitRepo(path.join(dir, 'forge'), { ...WORKFLOW, 'AGENTS.md': '- Path map: `.github/path-gates.json`.\n', 'skill-forge.json': manifest() });
  await gitRepo(path.join(dir, 'site'), { ...WORKFLOW, 'AGENTS.md': '# Site\n', 'skill-forge.json': manifest(siteInstructions) });
  await gitRepo(path.join(dir, 'plain'), { 'README.md': 'pull_request\n', 'skill-forge.json': manifest() });
  return dir;
}

async function fakeCloud() {
  const reports = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.url === '/ingest/v1/installs') reports.push(JSON.parse(body));
      res.writeHead(req.url === '/ingest/v1/project-skills' ? 404 : 200, { 'content-type': 'application/json' });
      res.end(req.url === '/ingest/v1/project-skills' ? '{"error":"not_found"}' : '{"status":"applied"}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, reports };
}

function envFor(mirror, homeDir, reposDir, extra = {}) {
  const env = { ...process.env, HOME: homeDir, SKF_BASE: mirror.base, SKF_REF: REF, SKF_REPOS_DIR: reposDir, SKF_RULES: 'cloud', SKF_MAIN_SHA: REF, ...extra };
  for (const key of ['SKF_DEFAULT_SKILLS', 'SKF_SKILLS', 'SKF_FROM_REPOS', 'SKF_PROJECT_SKILLS', 'SKF_CLOUD', 'SKF_CLOUD_URL', 'SKF_CLOUD_TOKEN', 'SKF_WORK_GATE', 'SKF_DD_PROJECT', 'HTTPS_PROXY', 'https_proxy']) if (!(key in extra)) delete env[key];
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  return env;
}
const cloud = (env, args) => run('node', [CLOUD, ...args], { env });
const stateOf = async (homeDir) => JSON.parse(await read(path.join(homeDir, '.claude/skill-forge/state.json')));
const doctorOf = async (env) => JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout);
const rulesOf = (report) => Object.fromEntries(report.rules.map((entry) => [entry.name, entry.adoption ?? null]));

test('install records the checks; doctor reports the repo that has not adopted them, and only that one', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ad-home-');
  const env = envFor(mirror, homeDir, await threeRepos());
  await cloud(env, ['install']);

  const state = await stateOf(homeDir);
  assert.deepEqual(state.ruleStates.gates.checks, [PATH_MAP]);
  assert.equal(state.ruleStates.other.checks, undefined);

  const doctor = await doctorOf(env);
  assert.deepEqual(rulesOf(doctor.rules), {
    gates: [{ check: 'path-map', repo: 'forge', state: 'adopted' }, { check: 'path-map', repo: 'site', state: 'missing' }],
    other: null
  });
  const unadopted = doctor.findings.filter((entry) => entry.id === 'D-rule-unadopted');
  assert.equal(unadopted.length, 1);
  assert.equal(unadopted[0].severity, 'note');
  assert.equal(unadopted[0].owner, 'thread-pr');
  assert.match(unadopted[0].evidence, /^gates\/path-map applies to site and is not adopted there$/);
  assert.match(unadopted[0].fix, /^Add a path map and name it in AGENTS\.md \(the ci-gates skill\)\./);

  const installed = JSON.parse((await cloud(env, ['installed', '--json'])).stdout);
  assert.deepEqual(rulesOf(installed.ruleStates).gates, rulesOf(doctor.rules).gates);
  assert.match((await cloud(env, ['installed'])).stdout, /Rules not adopted where they apply: gates\/path-map \(site\)/);
});

test('results are live: a repo that adopts the rule after install reads as adopted', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ad-home-');
  const reposDir = await threeRepos();
  const env = envFor(mirror, homeDir, reposDir);
  await cloud(env, ['install']);
  await fs.writeFile(path.join(reposDir, 'site', 'AGENTS.md'), '# Site\n\nPath map: .github/path-gates.json\n');
  await run('git', ['commit', '-qam', 'map'], { cwd: path.join(reposDir, 'site'), env: { ...process.env, ...GIT_ENV } });
  const doctor = await doctorOf(env);
  assert.deepEqual(rulesOf(doctor.rules).gates.map((entry) => entry.state), ['adopted', 'adopted']);
  assert.equal(doctor.findings.some((entry) => entry.id === 'D-rule-unadopted'), false);
});

test('a rule that is off is not checked', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ad-home-');
  const env = envFor(mirror, homeDir, await threeRepos({ rules: { gates: false } }));
  await cloud(env, ['install']);
  const doctor = await doctorOf(env);
  assert.equal(rulesOf(doctor.rules).gates, null);
  assert.equal(doctor.findings.some((entry) => entry.id === 'D-rule-unadopted'), false);
});

test('past 200 matching files the result is unknown and nothing is reported; a tracked symlink is not followed', async () => {
  const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`docs/n${i}.md`, 'path map\n']));
  const mirror = await registryMirror([{
    name: 'many', applies: [{ files: ['.github/workflows/*.yml'] }], adopted: [{ files: ['docs/*.md'], contains: 'path map' }], fix: 'Fix it.'
  }, {
    name: 'linked', applies: [{ files: ['.github/workflows/*.yml'] }], adopted: [{ files: ['LINK.md'], contains: 'secret-marker' }], fix: 'Fix it.'
  }]);
  const outside = await tempDir('skf-ad-outside-');
  await fs.writeFile(path.join(outside, 'target.md'), 'secret-marker\n');
  const reposDir = await tempDir('skf-ad-repos-');
  const repo = path.join(reposDir, 'big');
  await writeFiles(repo, { ...WORKFLOW, ...many, 'skill-forge.json': manifest() });
  await fs.symlink(path.join(outside, 'target.md'), path.join(repo, 'LINK.md'));
  await gitRepo(repo, {});
  const homeDir = await tempDir('skf-ad-home-');
  const env = envFor(mirror, homeDir, reposDir);
  await cloud(env, ['install']);
  const doctor = await doctorOf(env);
  assert.deepEqual(rulesOf(doctor.rules).gates, [{ check: 'many', repo: 'big', state: 'unknown' }, { check: 'linked', repo: 'big', state: 'missing' }]);
  assert.deepEqual(doctor.findings.filter((entry) => entry.id === 'D-rule-unadopted').map((entry) => entry.evidence), ['gates/linked applies to big and is not adopted there']);
});

test('the install report carries each rule\'s adoption to SKF Cloud', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ad-home-');
  const fake = await fakeCloud();
  const env = envFor(mirror, homeDir, await threeRepos(), { SKF_CLOUD_URL: fake.url, SKF_CLOUD_TOKEN: TOKEN, SKF_PROJECT_SKILLS: '0' });
  await cloud(env, ['install']);
  const report = fake.reports.at(-1);
  assert.ok(report, 'an install report was sent');
  const gates = report.rules.find((entry) => entry.name === 'gates');
  assert.deepEqual(gates.adoption, [{ check: 'path-map', repo: 'forge', state: 'adopted' }, { check: 'path-map', repo: 'site', state: 'missing' }]);
  assert.equal(report.rules.find((entry) => entry.name === 'other').adoption, undefined);
});

test('a state.json from before adoption checks reads as not checked', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-ad-home-');
  const env = envFor(mirror, homeDir, await threeRepos());
  await cloud(env, ['install']);
  const file = path.join(homeDir, '.claude/skill-forge/state.json');
  const state = JSON.parse(await read(file));
  delete state.ruleStates.gates.checks;
  await fs.writeFile(file, JSON.stringify(state));
  const doctor = await doctorOf(env);
  assert.equal(rulesOf(doctor.rules).gates, null);
  assert.equal(doctor.findings.some((entry) => entry.id === 'D-rule-unadopted'), false);
});

test('a malformed check from the registry is dropped and the others still run', async () => {
  const mirror = await registryMirror([{ name: 'bad', applies: [{ files: ['../x'] }], adopted: [{ files: ['AGENTS.md'] }], fix: 'x' }, PATH_MAP]);
  const homeDir = await tempDir('skf-ad-home-');
  const env = envFor(mirror, homeDir, await threeRepos());
  await cloud(env, ['install']);
  assert.deepEqual((await stateOf(homeDir)).ruleStates.gates.checks.map((check) => check.name), ['path-map']);
});

test('a pattern or a glob that takes too long is stopped: that check is unknown and the others still run', async () => {
  const ci = [{ files: ['.github/workflows/*.yml'] }];
  const mirror = await registryMirror([
    { name: 'slow-pattern', applies: ci, adopted: [{ files: ['notes.md'], contains: '^(\\s*\\w+\\s*)*:$' }], fix: 'x' },
    { name: 'slow-applies', applies: [{ files: ['notes.md'], contains: '^(\\s*\\w+\\s*)*:$' }], adopted: ci, fix: 'x' },
    { name: 'slow-glob', applies: ci, adopted: [{ files: [`${'**a'.repeat(30)}b`] }], fix: 'x' },
    PATH_MAP
  ]);
  const reposDir = await tempDir('skf-ad-repos-');
  await gitRepo(path.join(reposDir, 'forge'), { ...WORKFLOW, 'AGENTS.md': 'path map\n', 'notes.md': `${'a'.repeat(40)}!\n`, ['a'.repeat(100)]: '', 'skill-forge.json': manifest() });
  const env = envFor(mirror, await tempDir('skf-ad-home-'), reposDir);
  await cloud(env, ['install']);
  const started = Date.now();
  const doctor = await doctorOf(env);
  assert.ok(Date.now() - started < 8000, `doctor took ${Date.now() - started} ms`);
  assert.deepEqual(rulesOf(doctor.rules).gates.map((entry) => [entry.check, entry.state]), [
    ['slow-pattern', 'unknown'], ['slow-applies', 'unknown'], ['slow-glob', 'unknown'], ['path-map', 'adopted']
  ]);
});
