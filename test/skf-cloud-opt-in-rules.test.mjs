import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Opt-in rules in cloud threads (docs/RULES.md, spec #142): skf-cloud reads `instructions.rules` from every
// cloned repo's skill-forge.json and writes each rule that is on to ~/.claude/rules/skill-forge-<name>.md.

// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const run = promisify(execFile);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'b'.repeat(40);
const RULE = '## Ask first (opt-in rule)\n\nAsk before any step.\n';
const STEWARD = '---\nname: claude-project-steward\ndescription: Steward.\n---\nSteward.\n';

const tempDirs = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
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

/** A locked registry with the cloud variant, the steward and two opt-in rules, mirrored at <base>/<REF>. */
async function registryMirror() {
  const root = await tempDir('skf-oir-reg-');
  await writeFiles(root, {
    'inventory/agents/variants/cloud/core.md': '# Cloud rules\n',
    'inventory/agents/opt-in/ask-first.md': RULE,
    'inventory/agents/opt-in/be-brief.md': 'Be brief.\r\n\r\n',
    'inventory/skills/claude-project-steward/SKILL.md': STEWARD,
    // A refresh keeps main's script for doctor: here, this one.
    'bin/skf-cloud.mjs': await read(CLOUD)
  });
  const registry = {
    name: 'skill-forge-test',
    version: '0.0.0',
    schemaVersion: 1,
    skills: [{ type: 'skill', name: 'claude-project-steward', version: '0.1.0', scope: 'custom', path: 'inventory/skills/claude-project-steward', installable: true, tags: [] }],
    managedAgents: [],
    managedSubagents: [],
    managedHooks: [],
    instructionVariants: [{ name: 'cloud', version: '0.1.0', description: 'Cloud.', core: 'inventory/agents/variants/cloud/core.md' }],
    optInRules: [
      { name: 'ask-first', version: '0.1.0', description: 'Ask before any step.', file: 'inventory/agents/opt-in/ask-first.md' },
      { name: 'be-brief', version: '0.2.0', description: 'Keep replies short.', file: 'inventory/agents/opt-in/be-brief.md' }
    ]
  };
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify(registry, null, 2)}\n`);
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-oir-base-');
  await fs.symlink(root, path.join(base, REF));
  return { root, base };
}

/** A repos folder with git work trees whose manifests carry the given `instructions.rules` (undefined: no field). */
async function reposWith(rulesByRepo) {
  const dir = await tempDir('skf-oir-repos-');
  for (const [name, rules] of Object.entries(rulesByRepo)) await setRules(dir, name, rules);
  return dir;
}
async function setRules(reposDir, name, rules, extra = {}) {
  const manifest = { schemaVersion: 2, skills: { dependencies: {} }, ...(rules === undefined ? {} : { instructions: { rules } }) };
  await writeFiles(path.join(reposDir, name), { '.git/HEAD': 'x\n', 'skill-forge.json': JSON.stringify(manifest), ...extra });
}

function envFor(mirror, homeDir, reposDir, extra = {}) {
  const env = { ...process.env, HOME: homeDir, SKF_BASE: mirror.base, SKF_REF: REF, SKF_REPOS_DIR: reposDir, SKF_RULES: 'cloud', SKF_MAIN_SHA: REF, ...extra };
  for (const key of ['SKF_DEFAULT_SKILLS', 'SKF_SKILLS', 'SKF_CLOUD_URL', 'SKF_CLOUD_TOKEN', 'SKF_FROM_REPOS']) if (!(key in extra)) delete env[key];
  return env;
}
const cloud = (env, args) => run('node', [CLOUD, ...args], { env });
const stateOf = async (homeDir) => JSON.parse(await read(path.join(homeDir, '.claude/skill-forge/state.json')));
const ruleFile = (homeDir, name) => path.join(homeDir, '.claude/rules', `skill-forge-${name}.md`);
async function context(env) {
  const out = JSON.parse((await cloud(env, ['install', '--refresh', '--hook'])).stdout);
  return out.hookSpecificOutput.additionalContext;
}

test('no repo switches a rule on: no rule file and no line, but the rules available are recorded', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const env = envFor(mirror, homeDir, await reposWith({ one: undefined, two: { 'ask-first': false } }));
  await cloud(env, ['install']);
  assert.deepEqual(await fs.readdir(path.join(homeDir, '.claude/rules')), ['skill-forge.md']);
  assert.deepEqual((await stateOf(homeDir)).optIn, { 'ask-first': { version: '0.1.0', repos: [] }, 'be-brief': { version: '0.2.0', repos: [] } });
  assert.doesNotMatch(await context(env), /Opt-in rules/);
  const text = (await cloud(env, ['installed'])).stdout;
  assert.match(text, /\nOpt-in rules on: none\n/);
  assert.match(text, /\nOpt-in rules available: ask-first 0\.1\.0; be-brief 0\.2\.0\n/);
  assert.match(text, /\nRules: cloud 0\.1\.0\n/);
  assert.match(text, /\nSkills: claude-project-steward 0\.1\.0 \(environment\)\n/);
});

test('rules any cloned repo switches on are written once, named on the first line, listed by installed and doctor', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const reposDir = await reposWith({ one: { 'ask-first': true }, two: { 'ask-first': true, 'be-brief': true }, three: { 'be-brief': false } });
  const env = envFor(mirror, homeDir, reposDir);
  await cloud(env, ['install']);
  assert.equal(await read(ruleFile(homeDir, 'ask-first')), RULE);
  assert.equal(await read(ruleFile(homeDir, 'be-brief')), 'Be brief.\n', 'LF endings and one final newline, as locked');
  const state = await stateOf(homeDir);
  assert.deepEqual(state.optIn, { 'ask-first': { version: '0.1.0', repos: ['one', 'two'] }, 'be-brief': { version: '0.2.0', repos: ['two'] } });
  assert.equal(state.versions['rule:ask-first'], '0.1.0');
  assert.ok(ruleFile(homeDir, 'ask-first') in state.files);

  assert.match(await context(env), /\nOpt-in rules on: ask-first 0\.1\.0 \(one, two\); be-brief 0\.2\.0 \(two\)\n/);

  const json = JSON.parse((await cloud(env, ['installed', '--json'])).stdout);
  assert.deepEqual(json.optIn, {
    on: [{ name: 'ask-first', version: '0.1.0', repos: ['one', 'two'] }, { name: 'be-brief', version: '0.2.0', repos: ['two'] }],
    available: [],
    unknown: []
  });
  assert.deepEqual(json.rules, { variant: 'cloud', version: '0.1.0', installed: true });
  assert.deepEqual(json.skills, [{ name: 'claude-project-steward', version: '0.1.0', source: 'env' }]);

  const report = JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout);
  assert.equal(report.version, 1);
  assert.deepEqual(report.optIn, json.optIn);
  assert.ok(!report.findings.some((entry) => entry.id.startsWith('D-rule-')), JSON.stringify(report.findings));
});

test('a rule switched off (or a repo dropping the field) goes at the next thread start, even with main unchanged', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const reposDir = await reposWith({ one: { 'ask-first': true } });
  const env = envFor(mirror, homeDir, reposDir);
  await cloud(env, ['install']);
  assert.ok(await exists(ruleFile(homeDir, 'ask-first')));

  await setRules(reposDir, 'one', undefined);
  const after = await context(env);
  assert.doesNotMatch(after, /Opt-in rules/);
  assert.equal(await exists(ruleFile(homeDir, 'ask-first')), false);
  assert.deepEqual((await stateOf(homeDir)).optIn['ask-first'], { version: '0.1.0', repos: [] });
  assert.match((await cloud(env, ['installed'])).stdout, /Opt-in rules on: none/);

  // Switched on after the snapshot: the next start adds it, with main unchanged.
  await setRules(reposDir, 'one', { 'be-brief': true });
  assert.match(await context(env), /\nOpt-in rules on: be-brief 0\.2\.0 \(one\)\n/);
  // Nothing changed since: already current, the rule stays.
  await context(env);
  assert.equal((await stateOf(homeDir)).refresh.result, 'current');
  assert.ok(await exists(ruleFile(homeDir, 'be-brief')));

  // No repo cloned at all: the recorded rules stay on.
  const bare = envFor(mirror, homeDir, await tempDir('skf-oir-empty-'));
  await cloud(bare, ['install', '--refresh']);
  assert.ok(await exists(ruleFile(homeDir, 'be-brief')));
});

test('an edited rule file is kept by refresh while other rules still update', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const reposDir = await reposWith({ one: { 'ask-first': true } });
  const env = envFor(mirror, homeDir, reposDir);
  await cloud(env, ['install']);
  await fs.appendFile(ruleFile(homeDir, 'ask-first'), 'My note.\n');
  await setRules(reposDir, 'two', { 'be-brief': true });
  await cloud(env, ['install', '--refresh']);
  assert.match(await read(ruleFile(homeDir, 'ask-first')), /My note\./);
  assert.ok(await exists(ruleFile(homeDir, 'be-brief')));
});

test('a name the registry lacks is skipped and reported; install still exits 0', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const env = envFor(mirror, homeDir, await reposWith({ one: { 'no-such-rule': true, 'ask-first': true }, two: { 'Bad Name': true } }));
  await cloud(env, ['install']);
  const state = await stateOf(homeDir);
  assert.deepEqual(state.optIn['no-such-rule'], { version: null, repos: ['one'] });
  assert.equal(state.optIn['Bad Name'], undefined);
  assert.deepEqual(state.failed, []);
  const log = await read(path.join(homeDir, 'skf-setup.log'));
  assert.match(log, /skipped opt-in rule no-such-rule \(not in the registry/);
  assert.match(log, /skipped two rule "Bad Name": bad name or value/);
  assert.equal(await exists(ruleFile(homeDir, 'no-such-rule')), false);
  assert.match(await context(env), /\nOpt-in rules on: ask-first 0\.1\.0 \(one\)\n/);

  const report = JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout);
  const unknown = report.findings.find((entry) => entry.id === 'D-rule-unknown');
  assert.equal(unknown.severity, 'issue');
  assert.equal(unknown.owner, 'thread-pr');
  assert.match(unknown.evidence, /one switches on opt-in rule no-such-rule/);
  assert.deepEqual(report.optIn.unknown, [{ name: 'no-such-rule', repos: ['one'] }]);
  assert.match((await cloud(env, ['installed'])).stdout, /unknown to the registry: no-such-rule \(one\)/);
});

test('doctor notes a rule that also sits in a committed AGENTS.md block', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const reposDir = await tempDir('skf-oir-repos-');
  await setRules(reposDir, 'one', { 'ask-first': true }, {
    'AGENTS.md': `# One\n\n<!-- >>> skill-forge rule ask-first@0.1.0 >>> -->\n${RULE}<!-- <<< skill-forge rule ask-first <<< -->\n`
  });
  const env = envFor(mirror, homeDir, reposDir);
  await cloud(env, ['install']);
  const twice = JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout).findings.find((entry) => entry.id === 'D-rule-twice');
  assert.equal(twice.severity, 'note');
  assert.match(twice.evidence, /ask-first loads twice in threads: .* one\/AGENTS\.md/);
});

test('SKF_FROM_REPOS=0 reads no rules: no file, no optIn, and installed says so', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const env = envFor(mirror, homeDir, await reposWith({ one: { 'ask-first': true } }), { SKF_FROM_REPOS: '0' });
  await cloud(env, ['install']);
  assert.equal(await exists(ruleFile(homeDir, 'ask-first')), false);
  assert.equal((await stateOf(homeDir)).optIn, undefined);
  assert.match((await cloud(env, ['installed'])).stdout, /Opt-in rules: not recorded/);
  assert.equal(JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout).optIn, null);
});

test('install --top-up adds a rule switched on after setup and removes nothing', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const reposDir = await reposWith({ one: { 'ask-first': true } });
  const env = envFor(mirror, homeDir, reposDir);
  await cloud(env, ['install']);
  await setRules(reposDir, 'one', { 'be-brief': true });
  const { stdout } = await cloud(env, ['install', '--top-up']);
  assert.match(stdout, /added: rule be-brief/);
  assert.ok(await exists(ruleFile(homeDir, 'be-brief')));
  assert.ok(await exists(ruleFile(homeDir, 'ask-first')), 'top-up removes nothing');
  const state = await stateOf(homeDir);
  assert.deepEqual(state.optIn['be-brief'], { version: '0.2.0', repos: ['one'] });
  assert.equal(state.versions['rule:be-brief'], '0.2.0');
  assert.match((await cloud(env, ['install', '--top-up'])).stdout, /nothing to add/);
});

test('a state.json from before opt-in rules is read: installed, doctor, top-up and refresh all work', async () => {
  const mirror = await registryMirror();
  const homeDir = await tempDir('skf-oir-home-');
  const reposDir = await reposWith({ one: undefined });
  const env = envFor(mirror, homeDir, reposDir);
  await cloud(env, ['install']);
  const statePath = path.join(homeDir, '.claude/skill-forge/state.json');
  const { optIn: _gone, ...older } = await stateOf(homeDir);
  await fs.writeFile(statePath, JSON.stringify(older));
  assert.match((await cloud(env, ['installed'])).stdout, /Opt-in rules: not recorded/);
  JSON.parse((await cloud(env, ['doctor', '--json', '--offline'])).stdout);
  assert.match((await cloud(env, ['install', '--top-up'])).stdout, /nothing to add/);
  // A repo switches one on: the thread start sees the difference and installs it.
  await setRules(reposDir, 'one', { 'ask-first': true });
  assert.match(await context(env), /\nOpt-in rules on: ask-first 0\.1\.0 \(one\)\n/);
});

test('installed without an install says so and exits 1', async () => {
  const homeDir = await tempDir('skf-oir-home-');
  await assert.rejects(cloud({ ...process.env, HOME: homeDir }, ['installed']), (error) => error.code === 1 && /no install recorded/.test(error.stdout));
});
