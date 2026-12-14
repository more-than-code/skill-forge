import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Rule switches in cloud threads (spec #157 section 4, docs/RULES.md): every rule is on, off or new per thread, from
// the Project's setting in SKF Cloud, then the cloned repos', then the variant; ~/.claude/rules/skill-forge.md holds
// only the core rules that are on, without marker lines.

const run = promisify(execFile);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'd'.repeat(40);
const TOKEN = `skfi_${'t'.repeat(43)}`;

const CORE = `# Cloud rules

Opening line.

<!-- rule alpha -->
## Alpha

Do alpha.
<!-- /rule -->

## Beta and items

<!-- rule beta -->
Beta text.
<!-- /rule -->

<!-- rule work-items-first -->
Items text.
<!-- /rule -->
`;
const ALL = '# Cloud rules\n\nOpening line.\n\n## Alpha\n\nDo alpha.\n\n## Beta and items\n\nBeta text.\n\nItems text.\n';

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

const rule = (name, extra) => ({ name, version: '0.1.0', description: `${name} does it.`, fits: `has ${name}`, skip: `no ${name}`, ...extra });

/** A locked registry with a marked cloud variant, three core rules and an opt-in rule, mirrored at <base>/<REF>. */
async function registryMirror() {
  const root = await tempDir('skf-rs-reg-');
  await writeFiles(root, {
    'inventory/agents/variants/cloud/core.md': CORE,
    'inventory/agents/opt-in/ask-first.md': 'Ask first.\n',
    'bin/skf-cloud.mjs': await read(CLOUD)
  });
  const askFirst = rule('ask-first', { file: 'inventory/agents/opt-in/ask-first.md', coordinator: true });
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1, skills: [], managedAgents: [], managedSubagents: [], managedHooks: [],
    instructionVariants: [{ name: 'cloud', version: '0.1.0', description: 'Cloud.', core: 'inventory/agents/variants/cloud/core.md' }],
    optInRules: [askFirst],
    rules: [rule('alpha', { in: ['cloud'] }), rule('beta', { in: ['cloud'], needs: ['alpha'] }), rule('work-items-first', { in: ['cloud'], coordinator: true }), askFirst]
  }, null, 2)}\n`);
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-rs-base-');
  await fs.symlink(root, path.join(base, REF));
  return { root, base };
}

/** A repos folder with git work trees whose manifests carry the given `instructions`. */
async function reposWith(instructionsByRepo) {
  const dir = await tempDir('skf-rs-repos-');
  for (const [name, instructions] of Object.entries(instructionsByRepo)) {
    const manifest = { schemaVersion: 2, skills: { dependencies: {} }, ...(instructions === undefined ? {} : { instructions }) };
    await writeFiles(path.join(dir, name), { '.git/HEAD': 'x\n', 'skill-forge.json': JSON.stringify(manifest) });
  }
  return dir;
}

/** A stand-in SKF Cloud: `answer()` gives { status, body } for the Project-skills read; install reports are kept. */
async function fakeCloud(answer) {
  const reports = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.url === '/ingest/v1/installs') reports.push(JSON.parse(body));
      if (req.url !== '/ingest/v1/project-skills') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"status":"applied"}');
      }
      const out = answer(req);
      res.writeHead(out.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.body ?? { error: 'nope' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, reports };
}
const settings = (states, chosen = false) => ({ status: 200, body: {
  v: 1, project: { id: 'p1', name: 'Web App' }, skills: [],
  rules: Object.entries(states).filter(([name, state]) => state === 'on' && name === 'ask-first').map(([name]) => ({ name })),
  rule_states: Object.entries(states).map(([name, state]) => ({ name, state })), rules_chosen: chosen
} });

function envFor(mirror, homeDir, reposDir, extra = {}) {
  const env = { ...process.env, HOME: homeDir, SKF_BASE: mirror.base, SKF_REF: REF, SKF_REPOS_DIR: reposDir, SKF_RULES: 'cloud', SKF_MAIN_SHA: REF, SKF_CLOUD_TOKEN: TOKEN, ...extra };
  for (const key of ['SKF_DEFAULT_SKILLS', 'SKF_SKILLS', 'SKF_FROM_REPOS', 'SKF_PROJECT_SKILLS', 'SKF_CLOUD', 'SKF_CLOUD_URL', 'SKF_WORK_GATE', 'SKF_DD_PROJECT', 'HTTPS_PROXY', 'https_proxy']) if (!(key in extra)) delete env[key];
  return env;
}
const cloud = (env, args) => run('node', [CLOUD, ...args], { env });
const stateOf = async (homeDir) => JSON.parse(await read(path.join(homeDir, '.claude/skill-forge/state.json')));
const rulesFile = (homeDir) => path.join(homeDir, '.claude/rules/skill-forge.md');
const statesOf = async (homeDir) => Object.fromEntries(Object.entries((await stateOf(homeDir)).ruleStates).map(([name, entry]) => [name, `${entry.state} ${[entry.source].flat().join(',')}`]));
async function context(env) {
  return JSON.parse((await cloud(env, ['install', '--refresh', '--hook'])).stdout).hookSpecificOutput.additionalContext;
}

test('not chosen and nothing set: every core rule, no marker lines, no new thread-start text', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-rs-home-');
  const env = envFor(mirror, homeDir, await reposWith({ one: undefined }));
  await cloud(env, ['install']);
  assert.equal(await read(rulesFile(homeDir)), ALL);
  assert.deepEqual(await statesOf(homeDir), { alpha: 'on variant', beta: 'on variant', 'work-items-first': 'on variant', 'ask-first': 'off variant' });
  const state = await stateOf(homeDir);
  assert.equal(state.rulesChosen, undefined);
  assert.equal(state.ruleStates.beta.fits, 'has beta');
  assert.deepEqual(state.ruleStates.beta.needs, ['alpha']);
  const line = await context(env);
  assert.doesNotMatch(line, /Rules off|New rules/);
  assert.equal((await stateOf(homeDir)).refresh.result, 'current', 'nothing changed: no refresh');
});

test('one rule off in a repo while not chosen: the file lacks it, the heading stays for the rule still on, the line names it', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-rs-home-');
  const env = envFor(mirror, homeDir, await reposWith({ one: { rules: { beta: false } } }));
  await cloud(env, ['install']);
  assert.equal(await read(rulesFile(homeDir)), ALL.replace('Beta text.\n\n', ''));
  assert.match(await context(env), /\nRules off: beta \(one\)\n/);
  const installed = JSON.parse((await cloud(env, ['installed', '--json'])).stdout);
  assert.deepEqual(installed.ruleStates.rules.find((entry) => entry.name === 'beta'), { name: 'beta', version: '0.1.0', kind: 'core', state: 'off', source: 'one' });
  assert.match((await cloud(env, ['installed'])).stdout, /beta off \(core; set by one\)/);
  const doctor = JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout);
  const ids = doctor.findings.map((entry) => entry.id);
  assert.ok(ids.includes('D-rules-unchosen') && ids.includes('D-rule-off'), ids.join(','));
  assert.ok(!ids.includes('D-rule-unknown'), 'a core rule in a repo manifest is not an unknown opt-in rule');
  assert.equal(doctor.rules.rules.length, 4);
});

test('the Project wins over the repos both ways; among repos any true wins', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-rs-home-');
  const sf = await fakeCloud(() => settings({ beta: 'on', 'ask-first': 'off', alpha: 'off' }));
  const env = envFor(mirror, homeDir, await reposWith({ one: { rules: { beta: false, 'ask-first': true, 'work-items-first': true } }, two: { rules: { 'work-items-first': false } } }), { SKF_CLOUD_URL: sf.url });
  await cloud(env, ['install']);
  assert.deepEqual(await statesOf(homeDir), { alpha: 'off project', beta: 'on project', 'work-items-first': 'on one', 'ask-first': 'off project' });
  assert.equal(await exists(path.join(homeDir, '.claude/rules/skill-forge-ask-first.md')), false, 'the Project set the opt-in rule off');
  assert.equal(await read(rulesFile(homeDir)), '# Cloud rules\n\nOpening line.\n\n## Beta and items\n\nBeta text.\n\nItems text.\n');
  const doctor = JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout);
  assert.ok(doctor.findings.some((entry) => entry.id === 'D-rule-needs' && /beta needs alpha/.test(entry.evidence)), JSON.stringify(doctor.findings.map((entry) => entry.id)));
  // The install report carries every rule with its text, as SKF Cloud lists them.
  const report = sf.reports.at(-1);
  assert.deepEqual(report.rules.find((entry) => entry.name === 'beta'),
    { name: 'beta', version: '0.1.0', kind: 'core', state: 'on', source: 'project', description: 'beta does it.', fits: 'has beta', skip: 'no beta', needs: ['alpha'], coordinator: false });
  assert.equal(report.rules.find((entry) => entry.name === 'ask-first').kind, 'opt-in');
});

test('chosen by the Project: exactly the rules set on, the rest new and named; chosen by a repo works the same', async () => {
  const mirror = await registryMirror();
  for (const [how, answer, repos] of [
    ['project', settings({ alpha: 'on' }, true), { one: undefined }],
    ['repo', null, { one: { rules: { alpha: true }, rulesChosen: true } }]
  ]) {
    const homeDir = await tempDir('skf-rs-home-');
    const sf = answer ? await fakeCloud(() => answer) : null;
    const env = envFor(mirror, homeDir, await reposWith(repos), sf ? { SKF_CLOUD_URL: sf.url } : {});
    await cloud(env, ['install']);
    assert.equal(await read(rulesFile(homeDir)), '# Cloud rules\n\nOpening line.\n\n## Alpha\n\nDo alpha.\n', how);
    const states = await statesOf(homeDir);
    assert.equal(states.beta, 'new variant', how);
    assert.equal(states['ask-first'], 'new variant', how);
    assert.deepEqual((await stateOf(homeDir)).rulesChosen, how === 'project' ? 'project' : ['one']);
    const line = await context(env);
    assert.match(line, /\nNew rules to consider: beta, work-items-first, ask-first\n/, how);
    const ids = JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout).findings.map((entry) => entry.id);
    assert.ok(ids.includes('D-rule-new') && !ids.includes('D-rules-unchosen'), `${how}: ${ids.join(',')}`);
    // work-items-first is not on, so the work gate is quiet.
    const work = JSON.parse((await cloud({ ...env, SKF_DD_PROJECT: 'prj_0123456789abcdef', SKF_WORK_GATE: 'block' }, ['work', '--status', '--json'])).stdout);
    assert.equal(work.ruleOff, 'work-items-first', how);
  }
});

test('no core rule on: the rules file goes; a switch since the snapshot refreshes at the same ref', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-rs-home-');
  let answer = settings({});
  const sf = await fakeCloud(() => answer);
  const env = envFor(mirror, homeDir, await reposWith({ one: undefined }), { SKF_CLOUD_URL: sf.url });
  await cloud(env, ['install']);
  assert.equal(await read(rulesFile(homeDir)), ALL);

  answer = settings({ alpha: 'off', beta: 'off', 'work-items-first': 'off' });
  const line = await context(env);
  assert.match(line, /\nRules off: alpha \(project\); beta \(project\); work-items-first \(project\)\n/);
  assert.equal((await stateOf(homeDir)).refresh.result, 'updated');
  assert.equal(await exists(rulesFile(homeDir)), false, 'no core rule on: no file');

  // A failed read keeps the cached settings.
  answer = { status: 503 };
  await context(env);
  assert.equal(await exists(rulesFile(homeDir)), false);
  assert.equal((await stateOf(homeDir)).ruleStates.alpha.state, 'off');

  answer = settings({ beta: 'off' });
  assert.match(await context(env), /\nRules off: beta \(project\)\n/);
  assert.equal(await read(rulesFile(homeDir)), ALL.replace('Beta text.\n\n', ''));
});

test('a state.json from before rule switches is read, and the next thread start composes the file', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-rs-home-');
  const env = envFor(mirror, homeDir, await reposWith({ one: { rules: { beta: false } } }));
  await cloud(env, ['install']);
  const statePath = path.join(homeDir, '.claude/skill-forge/state.json');
  const old = await stateOf(homeDir);
  delete old.ruleStates;
  delete old.rulesChosen;
  await fs.writeFile(statePath, JSON.stringify(old));
  // An older script wrote the whole variant, markers included; ours keeps it as installed by us.
  const whole = `${CORE.trimEnd()}\n`;
  old.files[rulesFile(homeDir)] = `sha256-${(await import('node:crypto')).createHash('sha256').update(whole).digest('base64')}`;
  await fs.writeFile(rulesFile(homeDir), whole);
  await fs.writeFile(statePath, JSON.stringify(old));
  assert.equal(JSON.parse((await cloud(env, ['installed', '--json'])).stdout).ruleStates, null, 'no states recorded yet');

  assert.match(await context(env), /\nRules off: beta \(one\)\n/);
  assert.equal((await stateOf(homeDir)).refresh.result, 'updated');
  assert.equal(await read(rulesFile(homeDir)), ALL.replace('Beta text.\n\n', ''));
});

test('top-up composes nothing and adds no opt-in rule the Project set off', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-rs-home-');
  const sf = await fakeCloud(() => settings({ 'ask-first': 'off' }));
  const reposDir = await reposWith({ one: undefined });
  const env = envFor(mirror, homeDir, reposDir, { SKF_CLOUD_URL: sf.url });
  await cloud(env, ['install']);
  await writeFiles(reposDir, { 'one/skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: {} }, instructions: { rules: { 'ask-first': true, beta: false } } }) });
  const before = await read(rulesFile(homeDir));
  await cloud(env, ['install', '--top-up']);
  assert.equal(await exists(path.join(homeDir, '.claude/rules/skill-forge-ask-first.md')), false);
  assert.equal(await read(rulesFile(homeDir)), before, 'top-up leaves the rules file');
});

test('skf-cloud.mjs carries the same composeRuleSections as lib/rule-sections.js', async () => {
  const body = (text, name) => text.slice(text.indexOf(`function ${name}(`)).split('\n}\n')[0];
  const lib = body(await read(path.join(REPO, 'lib/rule-sections.js')), 'composeRuleSections');
  const copy = body(await read(CLOUD), 'composeRuleSections').replaceAll('RULE_OPEN', 'OPEN').replaceAll('RULE_CLOSE', 'CLOSE');
  assert.equal(copy, lib);
  const constants = (text, prefix) => [...text.matchAll(new RegExp(`^const ${prefix}(OPEN|CLOSE) = (.*);$`, 'gm'))].map((match) => `${match[1]}=${match[2]}`).sort();
  assert.deepEqual(constants(await read(CLOUD), 'RULE_'), constants(await read(path.join(REPO, 'lib/rule-sections.js')), ''));
});
