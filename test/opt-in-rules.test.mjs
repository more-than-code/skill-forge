import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Opt-in rules: `instructions.rules` in skill-forge.json switches a registry rule on, and sync
// writes it into AGENTS.md as its own marked block (docs/OPT-IN-RULES.md).

const run = promisify(execFile);
const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO_ROOT, 'bin', 'cli.js');
const GIT_ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

const RULE = '## Ask first (opt-in rule)\n\nAsk before any step.\n';
const RULE_BEGIN = '<!-- >>> skill-forge rule ask-first@0.1.0 >>> -->';
const RULE_END = '<!-- <<< skill-forge rule ask-first <<< -->';
const RULE_BLOCK = `${RULE_BEGIN}\n${RULE.trimEnd()}\n${RULE_END}\n`;
const VARIANT_BEGIN = '<!-- >>> skill-forge instructions slim@0.1.0 >>> -->';
const VARIANT_END = '<!-- <<< skill-forge instructions <<< -->';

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

/** A registry with one variant (`slim`) and two opt-in rules (`ask-first`, `be-brief`). */
async function registryFixture() {
  const root = await tempDir('skf-rules-reg-');
  await writeFiles(root, {
    'inventory/skills/.keep': '',
    'inventory/agents/variants/slim/core.md': '# Slim core\n',
    'inventory/agents/opt-in/ask-first.md': RULE,
    'inventory/agents/opt-in/be-brief.md': 'Be brief.\n'
  });
  const registry = {
    name: 'skill-forge-test',
    version: '0.0.0',
    schemaVersion: 1,
    skills: [],
    managedAgents: [],
    managedSubagents: [],
    managedHooks: [],
    instructionVariants: [{ name: 'slim', version: '0.1.0', description: 'Slim.', core: 'inventory/agents/variants/slim/core.md' }],
    optInRules: [
      { name: 'ask-first', version: '0.1.0', description: 'Ask before any step.', file: 'inventory/agents/opt-in/ask-first.md' },
      { name: 'be-brief', version: '0.2.0', description: 'Keep replies short.', file: 'inventory/agents/opt-in/be-brief.md' }
    ]
  };
  const env = { ...process.env, ...GIT_ENV, SKILL_FORGE_ROOT: root };
  const fx = {
    root,
    registry,
    cli: (cwd, args, extraEnv = {}) => run('node', [CLI, ...args], { cwd, env: { ...env, ...extraEnv } }),
    async writeRegistry(next) {
      await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify(next, null, 2)}\n`);
      await fx.cli(root, ['lock']);
    }
  };
  await fx.writeRegistry(registry);
  return fx;
}

async function projectAt(dir, files = {}, instructions) {
  const manifest = { schemaVersion: 2, extends: [], skills: { dependencies: {}, shims: [] } };
  if (instructions !== undefined) manifest.instructions = instructions;
  await writeFiles(dir, { 'skill-forge.json': `${JSON.stringify(manifest, null, 2)}\n`, ...files });
  return dir;
}

const read = (dir, rel) => fs.readFile(path.join(dir, rel), 'utf8');
const readJson = async (dir, rel) => JSON.parse(await read(dir, rel));
const exists = (p) => fs.lstat(p).then(() => true, () => false);

test('rules lists every rule as off; on writes the block, manifest and lock; off records false; default restores both byte for byte', async () => {
  const fx = await registryFixture();
  const agents = '# Mine\n\nKeep this.\n';
  const dir = await projectAt(await tempDir('skf-rules-'), { 'AGENTS.md': agents });
  const manifestBefore = await read(dir, 'skill-forge.json');

  const listed = JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout);
  assert.equal(listed.instructions, null);
  assert.deepEqual(listed.rules.map(({ name, version, on }) => [name, version, on]), [['ask-first', '0.1.0', false], ['be-brief', '0.2.0', false]]);
  assert.match((await fx.cli(dir, ['project', 'rules'])).stdout, /ask-first@0\.1\.0 off \(default off\): Ask before any step\./);

  await fx.cli(dir, ['project', 'rules', 'on', 'ask-first']);
  assert.equal(await read(dir, 'AGENTS.md'), `${agents}\n${RULE_BLOCK}`);
  assert.deepEqual((await readJson(dir, 'skill-forge.json')).instructions, { rules: { 'ask-first': true } });
  const lock = await readJson(dir, 'skill-forge.lock.json');
  assert.deepEqual(Object.keys(lock.instructions), ['rules']);
  assert.equal(lock.instructions.rules['ask-first'].version, '0.1.0');
  assert.match(lock.instructions.rules['ask-first'].sha256, /^sha256-/);
  await fx.cli(dir, ['sync', '--check']);
  assert.equal(JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout).rules[0].on, true);

  const status = JSON.parse((await fx.cli(dir, ['project', 'status', '--json'])).stdout);
  assert.deepEqual(status.instructions, { variant: null, rules: [{ name: 'ask-first', version: '0.1.0' }] });
  assert.match((await fx.cli(dir, ['project', 'status'])).stdout, /opt-in rules on: ask-first@0\.1\.0/);

  // off records the repo declining the rule; default removes the setting.
  await fx.cli(dir, ['project', 'rules', 'off', 'ask-first']);
  assert.equal(await read(dir, 'AGENTS.md'), agents);
  assert.equal((await readJson(dir, 'skill-forge.lock.json')).instructions, undefined);
  assert.deepEqual((await readJson(dir, 'skill-forge.json')).instructions, { rules: { 'ask-first': false } });
  await fx.cli(dir, ['project', 'rules', 'default', 'ask-first']);
  assert.equal(await read(dir, 'AGENTS.md'), agents);
  assert.equal(await read(dir, 'skill-forge.json'), manifestBefore);
  await fx.cli(dir, ['sync', '--check']);
});

test('rules sit beside a variant block: either can go without touching the other', async () => {
  const fx = await registryFixture();
  const agents = '# Mine\n';
  const dir = await projectAt(await tempDir('skf-rules-'), { 'AGENTS.md': agents });
  await fx.cli(dir, ['project', 'instructions', 'use', 'slim']);
  await fx.cli(dir, ['project', 'rules', 'on', 'be-brief']);
  await fx.cli(dir, ['project', 'rules', 'on', 'ask-first']);
  const both = await read(dir, 'AGENTS.md');
  assert.ok(both.indexOf(VARIANT_BEGIN) < both.indexOf('skill-forge rule be-brief@0.2.0'), both);
  assert.ok(both.includes(RULE_BLOCK), both);
  const listed = JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout);
  assert.deepEqual(listed.instructions, { variant: 'slim', range: '^0.1.0', version: '0.1.0' });
  const lock = await readJson(dir, 'skill-forge.lock.json');
  assert.equal(lock.instructions.variant, 'slim');
  assert.deepEqual(Object.keys(lock.instructions.rules), ['ask-first', 'be-brief']);
  await fx.cli(dir, ['sync', '--check']);

  await fx.cli(dir, ['project', 'instructions', 'use', 'none']);
  const rulesOnly = await read(dir, 'AGENTS.md');
  assert.ok(!rulesOnly.includes(VARIANT_END) && rulesOnly.includes(RULE_BLOCK), rulesOnly);
  await fx.cli(dir, ['project', 'rules', 'off', 'be-brief']);
  await fx.cli(dir, ['project', 'rules', 'off', 'ask-first']);
  assert.equal(await read(dir, 'AGENTS.md'), agents);
});

test('a missing AGENTS.md is created for a rule, and removed when the rule goes and nothing else is left', async () => {
  const fx = await registryFixture();
  const dir = await projectAt(await tempDir('skf-rules-'));
  await fx.cli(dir, ['project', 'rules', 'on', 'ask-first']);
  assert.equal(await read(dir, 'AGENTS.md'), RULE_BLOCK);
  await fx.cli(dir, ['project', 'rules', 'off', 'ask-first']);
  assert.equal(await exists(path.join(dir, 'AGENTS.md')), false);
});

test('sync --check flags a missing, edited, stale and no longer switched-on rule block; sync repairs each', async () => {
  const fx = await registryFixture();
  const dir = await projectAt(await tempDir('skf-rules-'), { 'AGENTS.md': '# Mine\n' });
  await fx.cli(dir, ['project', 'rules', 'on', 'ask-first']);

  await fs.writeFile(path.join(dir, 'AGENTS.md'), '# Mine\n');
  await assert.rejects(fx.cli(dir, ['sync', '--check']), /the skill-forge rule ask-first block is missing/);
  await fx.cli(dir, ['sync']);
  await fx.cli(dir, ['sync', '--check']);

  await fs.writeFile(path.join(dir, 'AGENTS.md'), (await read(dir, 'AGENTS.md')).replace('Ask before', 'Ask after'));
  await assert.rejects(fx.cli(dir, ['sync', '--check']), /the skill-forge rule ask-first block was edited/);
  const { stdout } = await fx.cli(dir, ['sync']);
  assert.match(stdout, /replaced an edited skill-forge rule ask-first block/);
  assert.ok((await read(dir, 'AGENTS.md')).includes(RULE_BLOCK));

  const registry = structuredClone(fx.registry);
  registry.optInRules[0].version = '0.1.1';
  await fs.writeFile(path.join(fx.root, 'inventory/agents/opt-in/ask-first.md'), `${RULE}Then wait.\n`);
  await fx.writeRegistry(registry);
  await assert.rejects(fx.cli(dir, ['sync', '--check']), /the skill-forge rule ask-first block is stale/);
  await fx.cli(dir, ['sync']);
  assert.match(await read(dir, 'AGENTS.md'), /skill-forge rule ask-first@0\.1\.1 >>>[\s\S]*Then wait\./);

  const manifest = await readJson(dir, 'skill-forge.json');
  delete manifest.instructions;
  await fs.writeFile(path.join(dir, 'skill-forge.json'), JSON.stringify(manifest, null, 2));
  await assert.rejects(fx.cli(dir, ['sync', '--check']), /rule ask-first block is no longer switched on/);
  await fx.cli(dir, ['sync']);
  assert.equal(await read(dir, 'AGENTS.md'), '# Mine\n');
  await fx.cli(dir, ['sync', '--check']);
});

test('false and absent both mean off, and a declined rule writes nothing', async () => {
  const fx = await registryFixture();
  const dir = await projectAt(await tempDir('skf-rules-'), { 'AGENTS.md': '# Mine\n' }, { rules: { 'ask-first': false } });
  await fx.cli(dir, ['sync']);
  assert.equal(await read(dir, 'AGENTS.md'), '# Mine\n');
  assert.equal((await readJson(dir, 'skill-forge.lock.json')).instructions, undefined);
  assert.equal(JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout).rules[0].on, false);
});

test('refusals write nothing: unknown rule, non-boolean switch, $HOME, malformed markers', async () => {
  const fx = await registryFixture();
  const dir = await projectAt(await tempDir('skf-rules-'), { 'AGENTS.md': '# Mine\n' });
  const manifestBefore = await read(dir, 'skill-forge.json');
  await assert.rejects(fx.cli(dir, ['project', 'rules', 'on', 'nope']), /Unknown rule "nope"/);
  await assert.rejects(fx.cli(dir, ['project', 'rules', 'on']), /Name a rule/);
  await assert.rejects(fx.cli(dir, ['project', 'rules', 'flip', 'ask-first']), /Unknown action "flip"/);
  assert.equal(await read(dir, 'skill-forge.json'), manifestBefore);

  const unknown = await projectAt(await tempDir('skf-rules-'), { 'AGENTS.md': '# Mine\n' }, { rules: { nope: true } });
  await assert.rejects(fx.cli(unknown, ['sync']), /Unknown rule "nope"/);
  assert.equal(await read(unknown, 'AGENTS.md'), '# Mine\n');
  assert.equal(await exists(path.join(unknown, 'skill-forge.lock.json')), false);
  assert.deepEqual(JSON.parse((await fx.cli(unknown, ['project', 'rules', '--json'])).stdout).unknown, ['nope']);
  // default may clear a name the registry no longer has; on and off may not.
  await assert.rejects(fx.cli(unknown, ['project', 'rules', 'off', 'nope']), /Unknown rule "nope"/);
  await fx.cli(unknown, ['project', 'rules', 'default', 'nope']);
  assert.equal((await readJson(unknown, 'skill-forge.json')).instructions, undefined);

  const notBool = await projectAt(await tempDir('skf-rules-'), {}, { rules: { 'ask-first': 'yes' } });
  await assert.rejects(fx.cli(notBool, ['sync']), /"instructions\.rules\.ask-first" must be true or false/);

  const home = await projectAt(await tempDir('skf-rules-home-'), { 'AGENTS.md': '# Mine\n' }, { rules: { 'ask-first': true } });
  await assert.rejects(fx.cli(home, ['sync'], { HOME: home }), /Opt-in rules never go in \$HOME/);
  await assert.rejects(fx.cli(home, ['project', 'rules', 'on', 'be-brief'], { HOME: home }), /\$HOME/);
  assert.equal(await read(home, 'AGENTS.md'), '# Mine\n');

  const malformed = await projectAt(await tempDir('skf-rules-'), { 'AGENTS.md': `# Mine\n${RULE_BEGIN}\nhalf\n` }, { rules: { 'ask-first': true } });
  await assert.rejects(fx.cli(malformed, ['sync']), /malformed skill-forge rule ask-first markers/);
  assert.equal(await read(malformed, 'AGENTS.md'), `# Mine\n${RULE_BEGIN}\nhalf\n`);
});

test('CRLF files get CRLF rule lines, a second sync changes nothing, and off restores them', async () => {
  const fx = await registryFixture();
  const agents = '# Mine\r\n\r\nKeep.\r\n';
  const dir = await projectAt(await tempDir('skf-rules-'), { 'AGENTS.md': agents });
  await fx.cli(dir, ['project', 'rules', 'on', 'ask-first']);
  const text = await read(dir, 'AGENTS.md');
  assert.doesNotMatch(text, /[^\r]\n/);
  assert.match(text, /skill-forge rule ask-first@0\.1\.0/);
  assert.doesNotMatch((await fx.cli(dir, ['sync'])).stdout, /updated AGENTS/);
  await fx.cli(dir, ['sync', '--check']);
  await fx.cli(dir, ['project', 'rules', 'off', 'ask-first']);
  assert.equal(await read(dir, 'AGENTS.md'), agents);
});

test('a symlinked AGENTS.md is refused when a rule is on', async () => {
  const fx = await registryFixture();
  const dir = await projectAt(await tempDir('skf-rules-'), { 'REAL.md': '# Mine\n' }, { rules: { 'ask-first': true } });
  await fs.symlink('REAL.md', path.join(dir, 'AGENTS.md'));
  await assert.rejects(fx.cli(dir, ['sync']), /AGENTS\.md is a symlink/);
  assert.equal(await read(dir, 'REAL.md'), '# Mine\n');
});

test('lock records rule:<name>; validate rejects a missing file, a bad name, a long rule and a multi-line description', async () => {
  const fx = await registryFixture();
  const lock = await readJson(fx.root, 'registry-lock.json');
  assert.equal(lock.packages['rule:ask-first'].type, 'rule');
  assert.equal(lock.packages['rule:ask-first'].version, '0.1.0');
  await fx.cli(fx.root, ['validate']);

  const write = (next) => fs.writeFile(path.join(fx.root, 'registry.json'), `${JSON.stringify(next, null, 2)}\n`);
  const missing = structuredClone(fx.registry);
  missing.optInRules[0].file = 'inventory/agents/opt-in/nope.md';
  await write(missing);
  await assert.rejects(fx.cli(fx.root, ['validate']), /opt-in rule ask-first missing file/);

  const badName = structuredClone(fx.registry);
  badName.optInRules[0].name = 'Ask_First';
  await write(badName);
  await assert.rejects(fx.cli(fx.root, ['validate']), /opt-in rule Ask_First has an invalid name/);

  const twoLines = structuredClone(fx.registry);
  twoLines.optInRules[0].description = 'One.\nTwo.';
  await write(twoLines);
  await assert.rejects(fx.cli(fx.root, ['validate']), /needs a one-line description/);

  await fs.writeFile(path.join(fx.root, 'inventory/agents/opt-in/be-brief.md'), 'line\n'.repeat(16));
  await write(fx.registry);
  await fx.cli(fx.root, ['lock']);
  await assert.rejects(fx.cli(fx.root, ['validate']), /opt-in rule be-brief is 16 lines; an opt-in rule is at most 15/);
});

test('the registry ships mcp-first, off by default, and no variant includes it', async () => {
  const registry = JSON.parse(await fs.readFile(path.join(REPO_ROOT, 'registry.json'), 'utf8'));
  const rule = registry.optInRules.find((entry) => entry.name === 'mcp-first');
  assert.ok(rule, 'mcp-first is in optInRules');
  const text = await fs.readFile(path.join(REPO_ROOT, rule.file), 'utf8');
  assert.match(text, /file the gap|File the gap/);
  assert.match(text, /Do not do it through a browser/);
  for (const variant of registry.instructionVariants) {
    const core = await fs.readFile(path.join(REPO_ROOT, variant.core), 'utf8');
    assert.doesNotMatch(core, /MCP first \(opt-in rule\)/, `${variant.name} must not include the opt-in rule`);
  }
});
