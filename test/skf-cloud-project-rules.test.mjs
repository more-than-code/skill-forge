import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Project rules (platform issue #50, docs/RULES.md): the Project-skills read from SKF Cloud also names the
// opt-in rules the Project's list switches on. A rule is on in a thread when that list has it or any cloned repo
// switches it on; a repo's false does not switch a Project rule off.

// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const run = promisify(execFile);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'c'.repeat(40);
const TOKEN = `skfi_${'t'.repeat(43)}`;
const RULE = '## Ask first (opt-in rule)\n\nAsk before any step.\n';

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
const exists = (file) => fs.lstat(file).then(() => true, () => false);

/** A locked registry with the cloud variant and two opt-in rules, mirrored at <base>/<REF>. */
async function registryMirror() {
  const root = await tempDir('skf-pr-reg-');
  await writeFiles(root, {
    'inventory/agents/variants/cloud/core.md': '# Cloud rules\n',
    'inventory/agents/opt-in/ask-first.md': RULE,
    'inventory/agents/opt-in/be-brief.md': 'Be brief.\n',
    'bin/skf-cloud.mjs': await read(CLOUD)
  });
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1, skills: [], managedAgents: [], managedSubagents: [], managedHooks: [],
    instructionVariants: [{ name: 'cloud', version: '0.1.0', description: 'Cloud.', core: 'inventory/agents/variants/cloud/core.md' }],
    optInRules: [
      { name: 'ask-first', version: '0.1.0', description: 'Ask before any step.', file: 'inventory/agents/opt-in/ask-first.md' },
      { name: 'be-brief', version: '0.2.0', description: 'Keep replies short.', file: 'inventory/agents/opt-in/be-brief.md' }
    ]
  }, null, 2)}\n`);
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-pr-base-');
  await fs.symlink(root, path.join(base, REF));
  return { root, base };
}

/** A repos folder with git work trees whose manifests carry the given `instructions.rules`. */
async function reposWith(rulesByRepo) {
  const dir = await tempDir('skf-pr-repos-');
  for (const [name, rules] of Object.entries(rulesByRepo)) {
    const manifest = { schemaVersion: 2, skills: { dependencies: {} }, ...(rules === undefined ? {} : { instructions: { rules } }) };
    await writeFiles(path.join(dir, name), { '.git/HEAD': 'x\n', 'skill-forge.json': JSON.stringify(manifest) });
  }
  return dir;
}

/** A stand-in SKF Cloud: `answer()` gives { status, body } for the Project-skills read; install reports are accepted. */
async function fakeCloud(answer) {
  const reads = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url !== '/ingest/v1/project-skills') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"status":"applied"}');
      }
      reads.push(req.url);
      const out = answer(req);
      res.writeHead(out.status, { 'content-type': 'application/json', ...(out.etag ? { etag: out.etag } : {}) });
      res.end(out.status === 304 ? undefined : JSON.stringify(out.body ?? { error: 'nope' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, reads };
}
const listing = (rules, extra = {}) => ({ v: 1, project: { id: 'p1', name: 'Skill Forge' }, skills: [], rules: rules.map((name) => ({ name })), ...extra });

function envFor(mirror, homeDir, reposDir, extra = {}) {
  const env = { ...process.env, HOME: homeDir, SKF_BASE: mirror.base, SKF_REF: REF, SKF_REPOS_DIR: reposDir, SKF_RULES: 'cloud', SKF_MAIN_SHA: REF, SKF_CLOUD_TOKEN: TOKEN, ...extra };
  for (const key of ['SKF_DEFAULT_SKILLS', 'SKF_SKILLS', 'SKF_FROM_REPOS', 'SKF_PROJECT_SKILLS', 'SKF_CLOUD', 'HTTPS_PROXY', 'https_proxy']) if (!(key in extra)) delete env[key];
  return env;
}
const cloud = (env, args) => run('node', [CLOUD, ...args], { env });
const stateOf = async (homeDir) => JSON.parse(await read(path.join(homeDir, '.claude/skill-forge/state.json')));
const ruleFile = (homeDir, name) => path.join(homeDir, '.claude/rules', `skill-forge-${name}.md`);
async function context(env) {
  return JSON.parse((await cloud(env, ['install', '--refresh', '--hook'])).stdout).hookSpecificOutput.additionalContext;
}

test('a Project rule joins the repo switches: written, named as project, listed by installed, and a repo false does not switch it off', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-pr-home-');
  const sf = await fakeCloud(() => ({ status: 200, body: listing(['ask-first', 'nope']) }));
  const env = envFor(mirror, homeDir, await reposWith({ one: { 'ask-first': false, 'be-brief': true } }), { SKF_CLOUD_URL: sf.url });
  const out = (await cloud(env, ['install'])).stdout;
  assert.match(out, /Project rules: ask-first, nope/);
  assert.match(out, /skipped opt-in rule nope \(not in the registry at SKF_REF; switched on by project\)/);
  assert.equal(await read(ruleFile(homeDir, 'ask-first')), RULE);
  assert.equal(await read(ruleFile(homeDir, 'be-brief')), 'Be brief.\n');
  assert.equal(await exists(ruleFile(homeDir, 'nope')), false);
  const state = await stateOf(homeDir);
  assert.deepEqual(state.optIn, {
    'ask-first': { version: '0.1.0', repos: [], project: true },
    'be-brief': { version: '0.2.0', repos: ['one'] },
    nope: { version: null, repos: [], project: true }
  });
  assert.deepEqual(state.project.rules, ['ask-first', 'nope']);

  assert.match(await context(env), /\nOpt-in rules on: ask-first 0\.1\.0 \(project\); be-brief 0\.2\.0 \(one\)\n/);
  assert.equal((await stateOf(homeDir)).refresh.result, 'current', 'an unchanged list and repo switches need no refresh');

  const json = JSON.parse((await cloud(env, ['installed', '--json'])).stdout);
  assert.deepEqual(json.optIn, {
    on: [{ name: 'ask-first', version: '0.1.0', repos: [], project: true }, { name: 'be-brief', version: '0.2.0', repos: ['one'] }],
    available: [],
    unknown: [{ name: 'nope', repos: [], project: true }]
  });
  assert.match((await cloud(env, ['installed'])).stdout, /\nOpt-in rules on: ask-first 0\.1\.0 \(project\); be-brief 0\.2\.0 \(one\)\n/);

  const report = JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout);
  const unknown = report.findings.filter((entry) => entry.id === 'D-project-rule-unknown');
  assert.equal(unknown.length, 1);
  assert.match(unknown[0].summary ?? JSON.stringify(unknown[0]), /nope/);
  assert.deepEqual(report.project.rules, ['ask-first', 'nope']);
  assert.ok(!report.findings.some((entry) => entry.id === 'D-rule-unknown'), 'the repo switches nothing unknown');
});

test('a changed list applies at the next thread start; a failed read keeps the cached rules', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-pr-home-');
  let answer = { status: 200, body: listing(['ask-first']) };
  const sf = await fakeCloud(() => answer);
  const env = envFor(mirror, homeDir, await reposWith({ one: undefined }), { SKF_CLOUD_URL: sf.url });
  await cloud(env, ['install']);
  assert.equal(await exists(ruleFile(homeDir, 'ask-first')), true);

  answer = { status: 200, body: listing(['be-brief']) };
  assert.match(await context(env), /\nOpt-in rules on: be-brief 0\.2\.0 \(project\)\n/);
  assert.equal(await exists(ruleFile(homeDir, 'ask-first')), false, 'a rule taken off the list goes');
  assert.equal(await exists(ruleFile(homeDir, 'be-brief')), true);

  answer = { status: 503 };
  assert.match(await context(env), /\nOpt-in rules on: be-brief 0\.2\.0 \(project\)\n/);
  const state = await stateOf(homeDir);
  assert.deepEqual(state.project.rules, ['be-brief']);
  assert.ok(state.project.error);
  assert.equal(await exists(ruleFile(homeDir, 'be-brief')), true, 'SKF Cloud unreachable: the last list stays');

  answer = { status: 200, body: listing([]) };
  assert.doesNotMatch(await context(env), /Opt-in rules on/);
  assert.equal(await exists(ruleFile(homeDir, 'be-brief')), false);
});

test('an answer without rules, a 404 and SKF_PROJECT_SKILLS=0 all mean no Project rules', async () => {
  const mirror = await registryMirror();
  for (const [answer, extra] of [
    [{ status: 200, body: { v: 1, project: { id: 'p1', name: 'Skill Forge' }, skills: [] } }, {}],
    [{ status: 404 }, {}],
    [{ status: 200, body: listing(['ask-first']) }, { SKF_PROJECT_SKILLS: '0' }]
  ]) {
    const homeDir = await tempDir('skf-pr-home-');
    const sf = await fakeCloud(() => answer);
    const env = envFor(mirror, homeDir, await reposWith({ one: undefined }), { SKF_CLOUD_URL: sf.url, ...extra });
    await cloud(env, ['install']);
    assert.equal(await exists(ruleFile(homeDir, 'ask-first')), false, JSON.stringify(extra));
    const state = await stateOf(homeDir);
    assert.ok(!Object.values(state.optIn).some((entry) => entry.project), JSON.stringify(state.optIn));
    if (extra.SKF_PROJECT_SKILLS) assert.equal(sf.reads.length, 0, 'the read is off');
    else assert.deepEqual(state.project.rules, []);
  }
});

test('Project rules apply with SKF_FROM_REPOS=0, and top-up adds one listed after setup', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-pr-home-');
  let rules = ['ask-first'];
  const sf = await fakeCloud(() => ({ status: 200, body: listing(rules) }));
  const env = envFor(mirror, homeDir, await reposWith({ one: { 'be-brief': true } }), { SKF_CLOUD_URL: sf.url, SKF_FROM_REPOS: '0' });
  await cloud(env, ['install']);
  assert.equal(await exists(ruleFile(homeDir, 'ask-first')), true);
  assert.equal(await exists(ruleFile(homeDir, 'be-brief')), false, 'repo switches are not read');

  rules = ['ask-first', 'be-brief'];
  const { stdout } = await cloud(env, ['install', '--top-up']);
  assert.match(stdout, /added: rule be-brief/);
  assert.equal(await exists(ruleFile(homeDir, 'be-brief')), true);
  assert.deepEqual((await stateOf(homeDir)).optIn['be-brief'], { version: '0.2.0', repos: [], project: true });
  assert.doesNotMatch((await cloud(env, ['install', '--top-up'])).stdout, /added:/, 'nothing left to add');
});

test('a cache from before Project rules (an ETag, no rules key) is read in full, not answered 304', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-pr-home-');
  // SKF Cloud's ETag already covers the rules; an older script stored that ETag without them.
  const sf = await fakeCloud((req) => (req.headers['if-none-match'] === '"E"' ? { status: 304, etag: '"E"' } : { status: 200, etag: '"E"', body: listing(['ask-first']) }));
  const env = envFor(mirror, homeDir, await reposWith({ one: undefined }), { SKF_CLOUD_URL: sf.url });
  await cloud(env, ['install']);
  const statePath = path.join(homeDir, '.claude/skill-forge/state.json');
  const old = await stateOf(homeDir);
  delete old.project.rules;
  delete old.optIn;
  await fs.rm(ruleFile(homeDir, 'ask-first'));
  await fs.writeFile(statePath, JSON.stringify(old));

  assert.match(await context(env), /\nOpt-in rules on: ask-first 0\.1\.0 \(project\)\n/);
  assert.equal(await exists(ruleFile(homeDir, 'ask-first')), true);
  assert.deepEqual((await stateOf(homeDir)).project.rules, ['ask-first']);
  // With rules cached, the ETag is sent again and a 304 keeps them.
  assert.match(await context(env), /\nOpt-in rules on: ask-first 0\.1\.0 \(project\)\n/);
  assert.deepEqual((await stateOf(homeDir)).project.rules, ['ask-first']);
});
