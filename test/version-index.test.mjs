import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The skill version index (spec skill-forge #145): `skf lock` writes registry-versions.json from the base branch's
// history, `validate` checks it, and skf-cloud and `skf sync` install the highest published version that fits a
// consumer's range when the current one does not.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
process.env.SKF_CLOUD_NO_MAIN = '1';
const { skillsContext } = await import(pathToFileURL(CLOUD).href);
delete process.env.SKF_CLOUD_NO_MAIN;
const TOKEN = `skfi_${'t'.repeat(43)}`;
const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

const tempDirs = [];
const servers = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
  for (const server of servers) server.close();
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
});
async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
}
const read = (file) => fs.readFile(file, 'utf8');
const git = async (dir, ...args) => (await run('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...args], { env: { ...process.env, ...GIT_ENV } })).stdout.trim();
const cli = (root, args) => run('node', [CLI, ...args], { cwd: root, env: { ...process.env, ...GIT_ENV, SKILL_FORGE_ROOT: root } });
const skillText = (name, body) => `---\nname: ${name}\ndescription: ${name} skill.\n---\n${body}\n`;

async function setRegistry(root, versions) {
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1,
    skills: Object.entries(versions).map(([name, version]) => ({ type: 'skill', name, version, scope: 'custom', path: `inventory/skills/${name}`, installable: true, tags: [] })),
    managedAgents: [], managedSubagents: [], managedHooks: []
  }, null, 2)}\n`);
}

/**
 * A registry repo whose `dev` (mirrored as origin/dev) published alpha 0.1.0, then 0.2.0 and 0.3.0; beta stays 0.1.0.
 * Returns the commit of each alpha version.
 */
async function registryRepo() {
  const root = await tempDir('skf-vi-reg-');
  await git(root, 'init', '-q', '-b', 'dev');
  await git(root, 'commit', '-q', '--allow-empty', '-m', 'start');
  await git(root, 'update-ref', 'refs/remotes/origin/dev', 'HEAD');
  const commits = {};
  for (const [version, body] of [['0.1.0', 'Alpha one.'], ['0.2.0', 'Alpha two.'], ['0.3.0', 'Alpha three.']]) {
    await writeFiles(root, { 'inventory/skills/alpha/SKILL.md': skillText('alpha', body), 'inventory/skills/beta/SKILL.md': skillText('beta', 'Beta.') });
    await setRegistry(root, { alpha: version, beta: '0.1.0' });
    await cli(root, ['lock']);
    await git(root, 'add', '-A');
    await git(root, 'commit', '-q', '-m', `alpha ${version}`);
    await git(root, 'update-ref', 'refs/remotes/origin/dev', 'HEAD');
    commits[version] = await git(root, 'rev-parse', 'HEAD');
  }
  // Lock once more with the full history, as a PR would, and publish that too.
  await cli(root, ['lock']);
  await git(root, 'add', '-A');
  await git(root, 'commit', '-q', '--allow-empty', '-m', 'index');
  await git(root, 'update-ref', 'refs/remotes/origin/dev', 'HEAD');
  return { root, commits };
}

test('lock writes the superseded versions with the last base commit carrying each; validate passes', async () => {
  const { root, commits } = await registryRepo();
  const index = JSON.parse(await read(path.join(root, 'registry-versions.json')));
  assert.equal(index.schemaVersion, 1);
  assert.equal(index.base, 'dev');
  assert.deepEqual(Object.keys(index.skills), ['alpha'], 'beta has never changed version, so it has no entry');
  assert.deepEqual(index.skills.alpha.map((entry) => [entry.version, entry.commit]), [['0.1.0', commits['0.1.0']], ['0.2.0', commits['0.2.0']]]);
  const lock = JSON.parse(await git(root, 'show', `${commits['0.1.0']}:registry-lock.json`));
  assert.equal(index.skills.alpha[0].integrity, lock.packages['inventory/skills/alpha'].integrity);
  assert.match((await cli(root, ['validate'])).stdout, /Registry validation passed/);
});

test('validate refuses an edited published version, a missing or wrong entry, and a shallow clone', async () => {
  const { root, commits } = await registryRepo();
  const failing = async () => (await cli(root, ['validate']).catch((error) => error)).stderr;

  await writeFiles(root, { 'inventory/skills/beta/SKILL.md': skillText('beta', 'Beta, edited.') });
  await cli(root, ['lock']);
  assert.match(await failing(), /beta@0\.1\.0 is published on dev and its files changed; bump its version/);
  await git(root, 'checkout', '-q', '--', '.');

  const file = path.join(root, 'registry-versions.json');
  const good = await read(file);
  const index = JSON.parse(good);
  await fs.writeFile(file, JSON.stringify({ ...index, skills: { alpha: [index.skills.alpha[1]] } }));
  assert.match(await failing(), /registry-versions\.json is missing alpha@0\.1\.0 \(published on dev\)/);
  await fs.writeFile(file, JSON.stringify({ ...index, skills: { alpha: [{ ...index.skills.alpha[0], commit: commits['0.2.0'] }, index.skills.alpha[1]] } }));
  assert.match(await failing(), /alpha@0\.1\.0: registry-lock\.json at [0-9a-f]{12} does not carry that version/);
  await fs.writeFile(file, good);

  const shallow = await tempDir('skf-vi-shallow-');
  await run('git', ['clone', '-q', '--depth', '1', `file://${root}`, shallow]);
  await fs.rm(path.join(shallow, 'registry-lock.json'));
  const refused = await cli(shallow, ['lock']).catch((error) => error);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /shallow clone.*git fetch --unshallow origin dev.*registry-lock\.json was written; registry-versions\.json was not updated/);
  assert.ok(await read(path.join(shallow, 'registry-lock.json')), 'the lock is still written');
  assert.match((await cli(shallow, ['validate']).catch((error) => error)).stderr, /version index: not checked \(shallow clone/);

  // The skill mutators only warn there, so the weekly update workflow and fresh clones keep working.
  const bumped = JSON.parse((await cli(shallow, ['skill', 'bump', 'beta', '--json'])).stdout);
  assert.equal(bumped.version, '0.1.1');
  assert.ok(bumped.warnings.some((warning) => /version index: not checked \(shallow clone/.test(warning)), JSON.stringify(bumped.warnings));

  // No base branch at all is an error for validate, with the fix.
  const nobase = await tempDir('skf-vi-nobase-');
  await run('git', ['clone', '-q', `file://${root}`, nobase]);
  await git(nobase, 'update-ref', '-d', 'refs/remotes/origin/dev');
  for (const ref of (await git(nobase, 'for-each-ref', '--format=%(refname)', 'refs/remotes/')).split('\n').filter(Boolean)) await git(nobase, 'update-ref', '-d', ref);
  assert.match((await cli(nobase, ['validate']).catch((error) => error)).stderr, /version index: not checked \(no base branch; git fetch origin dev\)/);
});

/** The registry at each commit, mirrored as SKF_BASE lays it out (<base>/<sha>/<path>). */
async function mirrorOf(root, commits) {
  const base = await tempDir('skf-vi-base-');
  for (const sha of commits) {
    const dir = path.join(base, sha);
    await fs.mkdir(dir);
    await run('sh', ['-c', `git -C "${root}" archive ${sha} | tar -x -C "${dir}"`]);
  }
  return base;
}

async function reposDeclaring(ranges) {
  const dir = await tempDir('skf-vi-repos-');
  for (const [repo, dependencies] of Object.entries(ranges)) {
    await writeFiles(path.join(dir, repo), {
      '.git/HEAD': 'ref: refs/heads/main\n',
      '.git/config': `[remote "origin"]\n\turl = https://github.com/acme/${repo}.git\n`,
      'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies } })
    });
  }
  return dir;
}

async function cloudInstall(base, ref, homeDir, reposDir, extra = {}) {
  const env = { ...process.env, HOME: homeDir, SKF_BASE: base, SKF_REF: ref, SKF_REPOS_DIR: reposDir, SKF_DEFAULT_SKILLS: '0', ...extra };
  for (const key of ['SKF_SKILLS', 'SKF_RULES', 'SKF_AGENTS', 'SKF_CLOUD_URL', 'SKF_CLOUD_TOKEN', 'SKF_PROJECT_SKILLS', 'HTTPS_PROXY', 'https_proxy']) if (!(key in extra)) delete env[key];
  await run('node', [CLOUD, 'install'], { env });
  return env;
}
const stateOf = async (homeDir) => JSON.parse(await read(path.join(homeDir, '.claude/skill-forge/state.json')));

test('skf-cloud installs the highest published version that fits every range, says so, and warns when none fits', async () => {
  const { root, commits } = await registryRepo();
  const head = await git(root, 'rev-parse', 'HEAD');
  const base = await mirrorOf(root, [head, commits['0.1.0'], commits['0.2.0']]);
  const homeDir = await tempDir('skf-vi-home-');
  const reposDir = await reposDeclaring({ site: { alpha: '^0.2.0' }, app: { alpha: '~0.2.0', beta: '^0.4.0' } });
  await cloudInstall(base, head, homeDir, reposDir);

  assert.equal(await read(path.join(homeDir, '.claude/skills/alpha/SKILL.md')), skillText('alpha', 'Alpha two.'), '0.2.0, fetched at its own commit');
  const state = await stateOf(homeDir);
  assert.equal(state.versions['skill:alpha'], '0.2.0');
  assert.deepEqual(state.older, { alpha: { version: '0.2.0', commit: commits['0.2.0'], latest: '0.3.0' } });
  assert.deepEqual(state.skillSources.alpha, ['app', 'site']);
  assert.equal(state.skipped.beta.reason, 'range');
  assert.equal(state.skipped.beta.available, '0.1.0');
  assert.match(state.skipped.beta.detail, /app wants \^0\.4\.0; versions available: 0\.1\.0$/);

  const context = skillsContext(reposDir, path.join(homeDir, '.claude'));
  const lines = context.split('\n');
  assert.match(lines[1], /^WARNING: skill beta not installed: no published version fits \(SKF_REF has 0\.1\.0; app wants \^0\.4\.0; versions available: 0\.1\.0\)\.$/, 'the warning leads');
  assert.match(context, /\nOlder than latest: alpha 0\.2\.0 \(app wants ~0\.2\.0, site wants \^0\.2\.0; latest 0\.3\.0\)\n/);
  assert.doesNotMatch(context, /Declared but not installed/);
  assert.match(context, /In your first reply, tell the user which skill pins cannot be met .* moves the range, or moving SKF_REF/);

  const installed = JSON.parse((await run('node', [CLOUD, 'installed', '--json'], { env: { ...process.env, HOME: homeDir } })).stdout);
  assert.deepEqual(installed.skills.find((entry) => entry.name === 'alpha'), { name: 'alpha', version: '0.2.0', source: ['app', 'site'], latest: '0.3.0', commit: commits['0.2.0'] });

  const report = JSON.parse((await run('node', [CLOUD, 'doctor', '--repos-dir', reposDir, '--json', '--offline'], { env: { ...process.env, HOME: homeDir } })).stdout);
  const older = report.findings.find((entry) => entry.id === 'D-skill-older');
  assert.equal(older.severity, 'note');
  assert.match(older.evidence, /skill alpha 0\.2\.0 installed for app's ~0\.2\.0, site's \^0\.2\.0; latest is 0\.3\.0/);
  assert.ok(report.findings.some((entry) => entry.id === 'D-skill-range' && /beta/.test(entry.evidence)));
});

test('an old lock that does not match the index is a failure that keeps the copy on disk; an older ref skips as before', async () => {
  const { root, commits } = await registryRepo();
  const head = await git(root, 'rev-parse', 'HEAD');
  const base = await mirrorOf(root, [head, commits['0.2.0'], commits['0.1.0']]);
  // The mirror at 0.2.0's commit serves a lock whose alpha package differs from the indexed integrity.
  const tampered = path.join(base, commits['0.2.0'], 'registry-lock.json');
  const lock = JSON.parse(await read(tampered));
  lock.packages['inventory/skills/alpha'].integrity = 'sha256-x';
  await fs.writeFile(tampered, JSON.stringify(lock));
  const homeDir = await tempDir('skf-vi-home-');
  const reposDir = await reposDeclaring({ site: { alpha: '^0.2.0' } });
  await cloudInstall(base, head, homeDir, reposDir);
  const state = await stateOf(homeDir);
  assert.ok(state.failed.some((entry) => /^skill alpha@0\.2\.0 \(the lock at that commit does not match the version index\)$/.test(entry)));
  assert.equal(state.older, undefined);

  // A malformed index (wrong schemaVersion) is ignored: the range miss skips as before.
  const badHome = await tempDir('skf-vi-home-');
  const badBase = await mirrorOf(root, [head]);
  await fs.writeFile(path.join(badBase, head, 'registry-versions.json'), JSON.stringify({ schemaVersion: 2, skills: { alpha: [] } }));
  await cloudInstall(badBase, head, badHome, reposDir);
  assert.equal((await stateOf(badHome)).skipped.alpha.reason, 'range');

  // At a ref with no index (an SKF_REF from before #145), the range miss skips as before.
  const oldHome = await tempDir('skf-vi-home-');
  const oldBase = await mirrorOf(root, [commits['0.3.0']]);
  await fs.rm(path.join(oldBase, commits['0.3.0'], 'registry-versions.json'));
  await cloudInstall(oldBase, commits['0.3.0'], oldHome, reposDir);
  const oldState = await stateOf(oldHome);
  assert.equal(oldState.skipped.alpha.reason, 'range');
  assert.equal(oldState.skipped.alpha.available, '0.3.0');
});

test('the install report carries why a pin cannot install, who pins what, and the latest for an older copy', async () => {
  const { root, commits } = await registryRepo();
  const head = await git(root, 'rev-parse', 'HEAD');
  const base = await mirrorOf(root, [head, commits['0.2.0']]);
  const homeDir = await tempDir('skf-vi-home-');
  const reposDir = await reposDeclaring({ site: { alpha: '^0.2.0', beta: '^0.4.0' } });
  const reports = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.url === '/ingest/v1/installs') reports.push(JSON.parse(body));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"applied"}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const env = await cloudInstall(base, head, homeDir, reposDir);
  await run('node', [CLOUD, 'usage', '--report-installs', 'setup'], { env: { ...env, SKF_CLOUD_URL: `http://127.0.0.1:${server.address().port}`, SKF_CLOUD_TOKEN: TOKEN } });
  const skills = reports.at(-1).skills;
  assert.deepEqual(skills.find((entry) => entry.name === 'alpha'), { name: 'alpha', version: '0.2.0', origin: 'repo', declared_by: 'acme/site', state: 'current', latest: '0.3.0' });
  assert.deepEqual(skills.find((entry) => entry.name === 'beta'), {
    name: 'beta', origin: 'repo', declared_by: 'acme/site', state: 'missing', reason: 'range', wanted: [{ repo: 'acme/site', range: '^0.4.0' }], available: '0.1.0'
  });
});

test('skf sync vendors the highest published version that fits, records its commit, and sync --check agrees', async () => {
  const { root, commits } = await registryRepo();
  const project = await tempDir('skf-vi-project-');
  await writeFiles(project, { 'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: { alpha: '^0.1.0' } } }) });
  const env = { ...process.env, ...GIT_ENV, SKILL_FORGE_ROOT: root, SKF_CATALOG: '0' };
  await run('node', [CLI, 'sync', '--no-home'], { cwd: project, env });
  assert.equal(await read(path.join(project, '.agents/skills/alpha/SKILL.md')), skillText('alpha', 'Alpha one.'));
  const lock = JSON.parse(await read(path.join(project, 'skill-forge.lock.json')));
  assert.equal(lock.skills.alpha.version, '0.1.0');
  assert.equal(lock.skills.alpha.commit, commits['0.1.0']);
  await run('node', [CLI, 'sync', '--check', '--no-home'], { cwd: project, env });

  // A second sync reuses the copy materialised in the registry's git directory.
  const cached = path.join(root, '.git', 'skf-versions', 'alpha@0.1.0', 'SKILL.md');
  const before = (await fs.stat(cached)).mtimeMs;
  await run('node', [CLI, 'sync', '--check', '--no-home'], { cwd: project, env });
  assert.equal((await fs.stat(cached)).mtimeMs, before);

  // A registry clone that lacks the indexed commit says how to fetch it.
  const shallow = await tempDir('skf-vi-shallow-');
  await run('git', ['clone', '-q', '--depth', '1', `file://${root}`, shallow]);
  const lacking = await run('node', [CLI, 'sync', '--no-home'], { cwd: project, env: { ...env, SKILL_FORGE_ROOT: shallow } }).catch((error) => error);
  assert.match(lacking.stderr, /alpha@0\.1\.0 is at registry commit [0-9a-f]{12}, which this clone lacks; run `git -C ".*" fetch --unshallow origin`/);

  await writeFiles(project, { 'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: { alpha: '^0.9.0' } } }) });
  const refused = await run('node', [CLI, 'sync', '--no-home'], { cwd: project, env }).catch((error) => error);
  assert.match(refused.stderr, /no published version fits every range \(\^0\.9\.0\); versions available: 0\.1\.0, 0\.2\.0, 0\.3\.0/);
});
