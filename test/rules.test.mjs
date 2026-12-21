import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeRuleSections, parseRuleSections } from '../lib/rule-sections.js';

// Every rule has a per-project switch (docs/RULES.md, issue #157 revision 2): core rules are marked
// sections of the cloud variant, and instructions.rules turns any of them off for a repo.

const run = promisify(execFile);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const GIT_ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const MARKER = /^<!-- (rule [a-z0-9-]+|\/rule) -->$/;
const stripMarkers = (text) => text.split('\n').filter((line) => !MARKER.test(line)).join('\n');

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

// --- composeRuleSections and parseRuleSections ---

const SOURCE = [
  '# Rules',
  '',
  'Opening line.',
  '',
  '<!-- rule alpha -->',
  '## 1) Alpha',
  '',
  'Alpha text.',
  '<!-- /rule -->',
  '',
  '## 2) Shared',
  '',
  '<!-- rule beta -->',
  '- Beta one.',
  '<!-- /rule -->',
  '<!-- rule gamma -->',
  '- Gamma one.',
  '<!-- /rule -->',
  '',
  '## 3) Plain',
  '',
  'Not a rule.'
].join('\n');

test('compose with every rule on is the source without marker lines', () => {
  assert.equal(composeRuleSections(SOURCE, () => true), stripMarkers(SOURCE));
});

test('compose cuts a rule that is off and closes the gap', () => {
  assert.equal(composeRuleSections(SOURCE, (name) => name !== 'alpha'),
    '# Rules\n\nOpening line.\n\n## 2) Shared\n\n- Beta one.\n- Gamma one.\n\n## 3) Plain\n\nNot a rule.');
  assert.equal(composeRuleSections(SOURCE, (name) => name !== 'gamma'),
    '# Rules\n\nOpening line.\n\n## 1) Alpha\n\nAlpha text.\n\n## 2) Shared\n\n- Beta one.\n\n## 3) Plain\n\nNot a rule.');
});

test('a shared heading goes only when every rule under it is off; a plain heading always stays', () => {
  const composed = composeRuleSections(SOURCE, (name) => name === 'alpha');
  assert.equal(composed, '# Rules\n\nOpening line.\n\n## 1) Alpha\n\nAlpha text.\n\n## 3) Plain\n\nNot a rule.');
  assert.equal(composeRuleSections('# Title\n\n## Empty heading\n', () => false), '# Title\n\n## Empty heading\n');
});

test('with every rule off the text is empty; text without markers comes back unchanged', () => {
  assert.equal(composeRuleSections(SOURCE, () => false), '');
  assert.equal(composeRuleSections('# Plain\n\nText.\n', () => false), '# Plain\n\nText.\n');
});

test('parse lists the marked rules and refuses unclosed, nested, stray, doubled and malformed markers', () => {
  assert.deepEqual(parseRuleSections(SOURCE).map(({ name }) => name), ['alpha', 'beta', 'gamma']);
  assert.equal(parseRuleSections(SOURCE)[0].text, '## 1) Alpha\n\nAlpha text.');
  assert.throws(() => parseRuleSections('<!-- rule a -->\ntext'), /rule a is not closed/);
  assert.throws(() => parseRuleSections('<!-- rule a -->\n<!-- rule b -->\n<!-- /rule -->'), /opens inside rule a/);
  assert.throws(() => parseRuleSections('text\n<!-- /rule -->'), /closes no rule/);
  assert.throws(() => parseRuleSections('<!-- rule a -->\n<!-- /rule -->\n<!-- rule a -->\n<!-- /rule -->'), /marked twice/);
  assert.throws(() => parseRuleSections('<!-- rule A_b -->\n<!-- /rule -->'), /malformed rule marker/);
});

// --- the shipped registry ---

test('the shipped cloud variant marks every core rule, and with no setting composes to its text without markers', async () => {
  const registry = JSON.parse(await fs.readFile(path.join(REPO, 'registry.json'), 'utf8'));
  const cloud = registry.instructionVariants.find((variant) => variant.name === 'cloud');
  const core = await fs.readFile(path.join(REPO, cloud.core), 'utf8');
  const claude = await fs.readFile(path.join(REPO, cloud.claude), 'utf8');
  const marked = [...parseRuleSections(core), ...parseRuleSections(claude)].map(({ name }) => name);
  const coreRules = registry.rules.filter((rule) => rule.in);
  assert.equal(coreRules.length, 20);
  assert.deepEqual(marked, coreRules.map((rule) => rule.name));
  assert.ok(coreRules.every((rule) => rule.in.includes('cloud') && !rule.file));
  assert.equal(composeRuleSections(core.trimEnd(), () => true), stripMarkers(core.trimEnd()));
  assert.doesNotMatch(core, /§\d/, 'cross-references name the rule, not a section number');

  const optIn = registry.rules.filter((rule) => rule.file);
  assert.deepEqual(optIn.map((rule) => rule.name), ['mcp-first', 'release-only-ci']);
  assert.deepEqual(registry.optInRules.map((rule) => rule.name), ['mcp-first', 'release-only-ci']);
  for (const name of ['gates', 'bug-fix', 'independent-review']) {
    assert.deepEqual(registry.rules.find((rule) => rule.name === name).needs, ['risk-tiers']);
  }
  assert.deepEqual(registry.rules.filter((rule) => rule.coordinator).map((rule) => rule.name).sort(),
    ['mcp-first', 'model-choice', 'no-match-skill', 'project-memory', 'work-items-first']);
});

// --- the CLI, on a fixture registry ---

const CORE = [
  '# Cloud rules',
  '',
  'Opening.',
  '',
  '<!-- rule tiers -->',
  '## 1) Tiers',
  '',
  'Classify first.',
  '<!-- /rule -->',
  '',
  '<!-- rule gates -->',
  '## 2) Gates',
  '',
  'Run the gates by tier.',
  '<!-- /rule -->',
  ''
].join('\n');
const CLAUDE = '<!-- rule agents -->\n## Claude Code\n\nSubagents.\n<!-- /rule -->\n';
const BEGIN = '<!-- >>> skill-forge instructions cloud@0.1.0 >>> -->';
const END = '<!-- <<< skill-forge instructions <<< -->';

const coreRule = (name, extra = {}) => ({
  name, version: '0.1.0', description: `${name} rule.`, fits: `needs ${name}`, skip: `${name} is covered`, ...extra, in: ['cloud']
});

async function registryFixture() {
  const root = await tempDir('skf-rules-reg-');
  await writeFiles(root, {
    'inventory/skills/.keep': '',
    'inventory/agents/variants/cloud/core.md': CORE,
    'inventory/agents/variants/cloud/CLAUDE.md': CLAUDE,
    'inventory/agents/opt-in/ask-first.md': 'Ask first.\n'
  });
  const optIn = { name: 'ask-first', version: '0.1.0', description: 'Ask first.', file: 'inventory/agents/opt-in/ask-first.md' };
  const registry = {
    name: 'skill-forge-test',
    version: '0.0.0',
    schemaVersion: 1,
    skills: [],
    managedAgents: [],
    managedSubagents: [],
    managedHooks: [],
    instructionVariants: [{
      name: 'cloud', version: '0.1.0', description: 'Cloud.', core: 'inventory/agents/variants/cloud/core.md',
      claude: 'inventory/agents/variants/cloud/CLAUDE.md', requiresClaude: true, maxLines: 20
    }],
    optInRules: [optIn],
    rules: [
      coreRule('tiers'),
      coreRule('gates', { needs: ['tiers'] }),
      coreRule('agents'),
      { ...optIn, fits: 'wants questions', skip: 'it does not' }
    ]
  };
  const env = { ...process.env, ...GIT_ENV, SKILL_FORGE_ROOT: root };
  const fx = {
    root,
    registry,
    cli: (cwd, args) => run('node', [CLI, ...args], { cwd, env }),
    async writeRegistry(next) {
      await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify(next, null, 2)}\n`);
      await fx.cli(root, ['lock']);
    }
  };
  await fx.writeRegistry(registry);
  return fx;
}

async function cloudProject(fx, rules) {
  const dir = await tempDir('skf-rules-');
  const manifest = { schemaVersion: 2, extends: [], skills: { dependencies: {}, shims: ['claude-code'] }, instructions: { variant: 'cloud', version: '^0.1.0' } };
  if (rules) manifest.instructions.rules = rules;
  await writeFiles(dir, { 'skill-forge.json': `${JSON.stringify(manifest, null, 2)}\n`, 'AGENTS.md': '# Mine\n' });
  await fx.cli(dir, ['sync']);
  return dir;
}

const registryHasNoDefaults = (listed) => listed.rules.every((rule) => !('default' in rule));
const read = (dir, rel) => fs.readFile(path.join(dir, rel), 'utf8');
const readJson = async (dir, rel) => JSON.parse(await read(dir, rel));
const failsWith = async (promise, pattern) => {
  const error = await promise.then(() => null, (caught) => caught);
  assert.ok(error, 'expected a non-zero exit');
  assert.match(`${error.stdout}\n${error.stderr}`, pattern);
};

test('lock records a core rule by its marked text per variant, and the variant by its whole source', async () => {
  const fx = await registryFixture();
  const lock = JSON.parse(await fs.readFile(path.join(fx.root, 'registry-lock.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.packages['rule:gates'].files), ['cloud']);
  assert.deepEqual(Object.keys(lock.packages['rule:ask-first'].files), ['ask-first.md']);
  assert.ok(lock.packages['instructions:cloud'].files['AGENTS.md']);
  await fx.cli(fx.root, ['validate']);
});

test('with no setting the block holds every rule without markers; listing shows states and the fits and skip lines', async () => {
  const fx = await registryFixture();
  const dir = await cloudProject(fx);
  assert.equal(await read(dir, 'AGENTS.md'), `# Mine\n\n${BEGIN}\n${stripMarkers(CORE).trimEnd()}\n${END}\n`);
  assert.equal(await read(dir, 'CLAUDE.md'), `@AGENTS.md\n\n${BEGIN}\n${stripMarkers(CLAUDE).trimEnd()}\n${END}\n`);

  const listed = JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout);
  const gates = listed.rules.find((rule) => rule.name === 'gates');
  assert.equal(listed.rulesChosen, false);
  assert.deepEqual({ kind: gates.kind, setting: gates.setting, state: gates.state, applies: gates.applies, needs: gates.needs },
    { kind: 'core', setting: null, state: 'on', applies: true, needs: ['tiers'] });
  assert.equal(gates.fits, 'needs gates');
  assert.ok(registryHasNoDefaults(listed));
  assert.equal(listed.rules.find((rule) => rule.name === 'ask-first').state, 'off');
  const text = (await fx.cli(dir, ['project', 'rules'])).stdout;
  assert.match(text, /gates@0\.1\.0 on \(no setting\)/);
  assert.match(text, /leave it off when gates is covered/);
});

test('off cuts a core rule from the block and records it; unset restores AGENTS.md and the manifest byte for byte', async () => {
  const fx = await registryFixture();
  const dir = await cloudProject(fx);
  const agentsBefore = await read(dir, 'AGENTS.md');
  const manifestBefore = await read(dir, 'skill-forge.json');
  const lockBefore = await read(dir, 'skill-forge.lock.json');

  await fx.cli(dir, ['project', 'rules', 'off', 'gates']);
  const agents = await read(dir, 'AGENTS.md');
  assert.doesNotMatch(agents, /Gates/);
  assert.match(agents, /## 1\) Tiers/);
  assert.equal((await readJson(dir, 'skill-forge.json')).instructions.rules.gates, false);
  const lock = await readJson(dir, 'skill-forge.lock.json');
  assert.deepEqual(lock.instructions.rules, { gates: { version: '0.1.0', state: 'off' } });
  await fx.cli(dir, ['sync', '--check']);

  await fx.cli(dir, ['project', 'rules', 'unset', 'gates']);
  assert.equal(await read(dir, 'AGENTS.md'), agentsBefore);
  assert.equal(await read(dir, 'skill-forge.json'), manifestBefore);
  assert.equal(await read(dir, 'skill-forge.lock.json'), lockBefore);
});

test('turning off a rule others lean on warns and goes on; the listing names them', async () => {
  const fx = await registryFixture();
  const dir = await cloudProject(fx);
  const { stdout } = await fx.cli(dir, ['project', 'rules', 'off', 'tiers']);
  assert.match(stdout, /gates leans on tiers/);
  assert.doesNotMatch(await read(dir, 'AGENTS.md'), /Tiers/);
  const tiers = JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout).rules.find((rule) => rule.name === 'tiers');
  assert.deepEqual(tiers.neededBy, ['gates']);
});

test('every core rule off removes both blocks; sync --check flags a block that does not match the settings', async () => {
  const fx = await registryFixture();
  const dir = await cloudProject(fx, { tiers: false, gates: false, agents: false });
  assert.equal(await read(dir, 'AGENTS.md'), '# Mine\n');
  assert.equal(await read(dir, 'CLAUDE.md'), '@AGENTS.md\n');

  const on = await cloudProject(fx);
  const manifest = await readJson(on, 'skill-forge.json');
  manifest.instructions.rules = { gates: false };
  await fs.writeFile(path.join(on, 'skill-forge.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await failsWith(fx.cli(on, ['sync', '--check']), /instructions block is stale/);
  await fx.cli(on, ['sync']);
  await fx.cli(on, ['sync', '--check']);
});

test('a core rule setting in a repo without the variant changes nothing there and says so', async () => {
  const fx = await registryFixture();
  const dir = await tempDir('skf-rules-');
  await writeFiles(dir, { 'skill-forge.json': `${JSON.stringify({ schemaVersion: 2, extends: [], skills: { dependencies: {}, shims: [] } }, null, 2)}\n`, 'AGENTS.md': '# Mine\n' });
  const { stdout } = await fx.cli(dir, ['project', 'rules', 'off', 'gates']);
  assert.match(stdout, /changes nothing here yet/);
  assert.equal(await read(dir, 'AGENTS.md'), '# Mine\n');
  assert.equal(JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout).rules.find((rule) => rule.name === 'gates').applies, false);
});

test('validate checks rule entries against the markers, needs, help lines and optInRules', async () => {
  const fx = await registryFixture();
  const variants = async (next, pattern) => {
    await fs.writeFile(path.join(fx.root, 'registry.json'), `${JSON.stringify(next, null, 2)}\n`);
    await fx.cli(fx.root, ['lock']);
    await failsWith(fx.cli(fx.root, ['validate']), pattern);
  };
  let next = structuredClone(fx.registry);
  next.rules = next.rules.filter((rule) => rule.name !== 'agents');
  await variants(next, /marks rule agents, which registry\.json rules does not have/);

  next = structuredClone(fx.registry);
  next.rules.push(coreRule('ghost'));
  await variants(next, /rule ghost is not marked in variant cloud/);

  next = structuredClone(fx.registry);
  next.rules[1].needs = ['nope'];
  await variants(next, /rule gates needs "nope", which is not another rule/);

  next = structuredClone(fx.registry);
  next.rules[0].skip = 'x'.repeat(201);
  await variants(next, /rule tiers skip is 201 characters; at most 200/);

  next = structuredClone(fx.registry);
  next.optInRules = [];
  await variants(next, /optInRules must list exactly the rules that have a file/);

  next = structuredClone(fx.registry);
  next.rules[3].in = ['cloud'];
  await variants(next, /rule ask-first needs exactly one of file/);

  next = structuredClone(fx.registry);
  delete next.rules[0].fits;
  await variants(next, /rule tiers needs name, version, description, fits and skip/);

  // Lock refuses an unclosed marker outright, and validate names it.
  await fx.writeRegistry(fx.registry);
  await fs.writeFile(path.join(fx.root, 'inventory/agents/variants/cloud/core.md'), `${CORE}<!-- rule open -->\n`);
  await failsWith(fx.cli(fx.root, ['lock']), /rule open is not closed/);
  await failsWith(fx.cli(fx.root, ['validate']), /rule open is not closed/);
});

test('chosen on: exactly the rules set on stay, a rule with no setting is new and off; chosen off restores', async () => {
  const fx = await registryFixture();
  const dir = await cloudProject(fx, { tiers: true, agents: true });
  const agentsBefore = await read(dir, 'AGENTS.md');
  const manifestBefore = await read(dir, 'skill-forge.json');

  const { stdout } = await fx.cli(dir, ['project', 'rules', 'chosen', 'on']);
  assert.match(stdout, /Rules chosen/);
  assert.equal((await readJson(dir, 'skill-forge.json')).instructions.rulesChosen, true);
  const agents = await read(dir, 'AGENTS.md');
  assert.match(agents, /## 1\) Tiers/);
  assert.doesNotMatch(agents, /Gates/);
  assert.match(await read(dir, 'CLAUDE.md'), /Subagents\./);
  const listed = JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout);
  assert.equal(listed.rulesChosen, true);
  assert.deepEqual(listed.rules.map(({ name, state }) => [name, state]),
    [['tiers', 'on'], ['gates', 'new'], ['agents', 'on'], ['ask-first', 'new']]);
  assert.equal((await readJson(dir, 'skill-forge.lock.json')).instructions.rulesChosen, true);
  await fx.cli(dir, ['sync', '--check']);

  await fx.cli(dir, ['project', 'rules', 'chosen', 'off']);
  assert.equal(await read(dir, 'AGENTS.md'), agentsBefore);
  assert.equal(await read(dir, 'skill-forge.json'), manifestBefore);
  await failsWith(fx.cli(dir, ['project', 'rules', 'chosen', 'maybe']), /chosen on/);
});

test('a rule added to the registry later is new and off in a repo whose rules are chosen, and on in one that is not', async () => {
  const fx = await registryFixture();
  const chosen = await cloudProject(fx, { tiers: true });
  await fx.cli(chosen, ['project', 'rules', 'chosen', 'on']);
  const unchosen = await cloudProject(fx);

  const next = structuredClone(fx.registry);
  next.rules.push(coreRule('later'));
  await fs.writeFile(path.join(fx.root, 'inventory/agents/variants/cloud/core.md'), `${CORE}\n<!-- rule later -->\n## 3) Later\n\nAdded later.\n<!-- /rule -->\n`);
  await fx.writeRegistry(next);
  await fx.cli(chosen, ['sync']);
  await fx.cli(unchosen, ['sync']);
  assert.doesNotMatch(await read(chosen, 'AGENTS.md'), /Added later/);
  assert.match(await read(unchosen, 'AGENTS.md'), /Added later/);
  const state = JSON.parse((await fx.cli(chosen, ['project', 'rules', '--json'])).stdout).rules.find((rule) => rule.name === 'later').state;
  assert.equal(state, 'new');
});

test('a non-boolean rulesChosen is refused before anything is written', async () => {
  const fx = await registryFixture();
  const dir = await cloudProject(fx);
  const manifest = await readJson(dir, 'skill-forge.json');
  manifest.instructions.rulesChosen = 'yes';
  await fs.writeFile(path.join(dir, 'skill-forge.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const before = await read(dir, 'AGENTS.md');
  await failsWith(fx.cli(dir, ['sync']), /"instructions\.rulesChosen" must be true or false/);
  assert.equal(await read(dir, 'AGENTS.md'), before);
});

// --- follow-ups from the review of part 1 (PR #163) ---

test('maxLines counts the composed text without marker lines: 14 passes, 13 fails', async () => {
  const fx = await registryFixture();
  const withMax = async (maxLines) => {
    const next = structuredClone(fx.registry);
    next.instructionVariants[0].maxLines = maxLines;
    await fx.writeRegistry(next);
    return fx.cli(fx.root, ['validate']);
  };
  await withMax(14);
  await failsWith(withMax(13), /renders 14 lines; its budget \(maxLines\) is 13/);
});

test('validate names each malformed rule entry', async () => {
  const fx = await registryFixture();
  const cases = [
    [(next) => { next.rules[0].fits = 'two\nlines'; }, /rule tiers needs a one-line fits/],
    [(next) => { next.rules[0].fits = 'x'.repeat(201); }, /rule tiers fits is 201 characters; at most 200/],
    [(next) => { next.rules.push(structuredClone(next.rules[0])); }, /rule tiers is declared twice/],
    [(next) => { next.rules[1].needs = ['gates']; }, /rule gates needs "gates", which is not another rule/],
    [(next) => { next.rules[0].coordinator = 'yes'; }, /rule tiers has a non-boolean coordinator/],
    [(next) => { next.rules[0].in = ['nope']; }, /rule tiers names variant "nope", which the registry does not have/],
    [(next) => { next.rules[0].in = []; }, /rule tiers in must list the variants that mark it/],
    [(next) => { next.rules[0].in = ['nope']; }, /instructions variant cloud marks rule tiers, whose in does not name cloud/]
  ];
  for (const [change, pattern] of cases) {
    const next = structuredClone(fx.registry);
    change(next);
    await fs.writeFile(path.join(fx.root, 'registry.json'), `${JSON.stringify(next, null, 2)}\n`);
    await fx.cli(fx.root, ['lock']).catch(() => {});
    await failsWith(fx.cli(fx.root, ['validate']), pattern);
  }
  // Nested markers: lock and validate both refuse them.
  await fx.writeRegistry(fx.registry);
  await fs.writeFile(path.join(fx.root, 'inventory/agents/variants/cloud/core.md'), CORE.replace('Classify first.', '<!-- rule gates -->\nClassify first.\n<!-- /rule -->'));
  await failsWith(fx.cli(fx.root, ['lock']), /opens inside rule tiers/);
  await failsWith(fx.cli(fx.root, ['validate']), /opens inside rule tiers/);
});

test('each shipped core rule off: its text goes, every other rule stays, and no heading is left empty', async () => {
  const registry = JSON.parse(await fs.readFile(path.join(REPO, 'registry.json'), 'utf8'));
  const cloud = registry.instructionVariants.find((variant) => variant.name === 'cloud');
  const parts = [await fs.readFile(path.join(REPO, cloud.core), 'utf8'), await fs.readFile(path.join(REPO, cloud.claude), 'utf8')].map((text) => text.trimEnd());
  const sections = parts.flatMap((text) => parseRuleSections(text));
  const squeeze = (text) => text.replace(/\n{3,}/g, '\n\n').trim();
  for (const off of sections) {
    const composed = parts.map((text) => composeRuleSections(text, (name) => name !== off.name)).join('\n\n');
    assert.ok(!composed.includes(squeeze(off.text)), `${off.name} text is gone`);
    for (const other of sections.filter((section) => section.name !== off.name)) {
      assert.ok(composed.includes(squeeze(other.text)), `${other.name} stays with ${off.name} off`);
    }
    const lines = composed.split('\n');
    lines.forEach((line, index) => {
      if (!/^##? /.test(line)) return;
      const next = lines.slice(index + 1).find((entry) => entry.trim() !== '');
      assert.ok(next !== undefined && !/^##? /.test(next), `${off.name} off leaves "${line}" empty`);
    });
  }
});

test('the AGENTS.md and CLAUDE.md split: only the agents rule on, and it alone off', async () => {
  const fx = await registryFixture();
  const onlyAgents = await cloudProject(fx, { tiers: false, gates: false });
  assert.equal(await read(onlyAgents, 'AGENTS.md'), '# Mine\n');
  assert.equal(await read(onlyAgents, 'CLAUDE.md'), `@AGENTS.md\n\n${BEGIN}\n${stripMarkers(CLAUDE).trimEnd()}\n${END}\n`);
  assert.deepEqual(Object.keys((await readJson(onlyAgents, 'skill-forge.lock.json')).instructions.rules).sort(), ['gates', 'tiers']);
  await fx.cli(onlyAgents, ['sync', '--check']);

  const agentsOff = await cloudProject(fx, { agents: false });
  assert.equal(await read(agentsOff, 'AGENTS.md'), `# Mine\n\n${BEGIN}\n${stripMarkers(CORE).trimEnd()}\n${END}\n`);
  assert.equal(await read(agentsOff, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.deepEqual((await readJson(agentsOff, 'skill-forge.lock.json')).instructions.rules, { agents: { version: '0.1.0', state: 'off' } });
  await fx.cli(agentsOff, ['sync', '--check']);
});

test('the chosen by setting matrix, for a core rule and an opt-in rule', async () => {
  const fx = await registryFixture();
  const expect = {
    core: { true: { false: 'on', true: 'on' }, false: { false: 'off', true: 'off' }, unset: { false: 'on', true: 'new' } },
    'opt-in': { true: { false: 'on', true: 'on' }, false: { false: 'off', true: 'off' }, unset: { false: 'off', true: 'new' } }
  };
  for (const [kind, name] of [['core', 'tiers'], ['opt-in', 'ask-first']]) {
    for (const setting of ['true', 'false', 'unset']) {
      for (const chosen of [false, true]) {
        const rules = { agents: true, ...(setting === 'unset' ? {} : { [name]: setting === 'true' }) };
        const dir = await cloudProject(fx, rules);
        if (chosen) await fx.cli(dir, ['project', 'rules', 'chosen', 'on']);
        const state = JSON.parse((await fx.cli(dir, ['project', 'rules', '--json'])).stdout).rules.find((rule) => rule.name === name).state;
        const want = expect[kind][setting][chosen];
        assert.equal(state, want, `${name} ${setting} chosen=${chosen}`);
        const agents = await read(dir, 'AGENTS.md');
        const present = kind === 'core' ? agents.includes('Classify first.') : agents.includes('Ask first.');
        assert.equal(present, want === 'on', `${name} ${setting} chosen=${chosen}: text ${present ? 'present' : 'absent'}`);
      }
    }
  }
});

test('chosen on warns for a rule it turns off that a rule still on leans on', async () => {
  const fx = await registryFixture();
  const dir = await cloudProject(fx, { gates: true, agents: true });
  const { stdout } = await fx.cli(dir, ['project', 'rules', 'chosen', 'on']);
  assert.match(stdout, /gates leans on tiers/);
  assert.doesNotMatch((await fx.cli(dir, ['project', 'rules', 'chosen', 'off'])).stdout, /leans on/, 'chosen off turns nothing off');
  const on = await cloudProject(fx, { tiers: false });
  assert.match((await fx.cli(on, ['project', 'rules', 'on', 'gates'])).stdout, /gates leans on tiers, which is not on here/);
});

test('sync refuses malformed markers before composing', async () => {
  const fx = await registryFixture();
  const dir = await cloudProject(fx, { gates: false });
  await fs.writeFile(path.join(fx.root, 'inventory/agents/variants/cloud/core.md'), CORE.replace('<!-- /rule -->\n\n<!-- rule gates -->', '\n<!-- rule gates -->'));
  await fx.cli(fx.root, ['lock']).catch(() => {});
  await failsWith(fx.cli(dir, ['sync']), /opens inside rule tiers|not closed/);
});

// --- adoption checks (spec #198) ---

test('validate accepts a rule adoption check and names each malformed one', async () => {
  const fx = await registryFixture();
  const check = () => ({
    name: 'path-map',
    applies: [{ files: ['.github/workflows/*.yml'], contains: 'pull_request' }],
    adopted: [{ files: ['AGENTS.md'], contains: 'path map|path-gates' }],
    fix: 'Add a path map (the ci-gates skill).'
  });
  const good = structuredClone(fx.registry);
  good.rules[0].adoption = [check()];
  await fx.writeRegistry(good);
  await fx.cli(fx.root, ['validate']);
  const cases = [
    [(rule) => { rule.adoption[0].applies[0].files = ['../outside']; }, /rule tiers adoption check path-map applies: files must be 1 to 10 globs relative to the repo root/],
    [(rule) => { rule.adoption[0].adopted[0].contains = '(unclosed'; }, /rule tiers adoption check path-map adopted: contains is not a valid regular expression/],
    [(rule) => { rule.adoption.push(check()); }, /rule tiers adoption check path-map is declared twice/],
    [(rule) => { rule.adoption[0].fix = 'two\nlines'; }, /rule tiers adoption check path-map needs a one-line fix of at most 200 characters/],
    [(rule) => { rule.adoption[0].applies = []; }, /rule tiers adoption check path-map applies must list 1 to 5 conditions/],
    [(rule) => { rule.adoption[0].applies[0].run = 'make'; }, /rule tiers adoption check path-map applies: a condition has only files and contains/],
    [(rule) => { rule.adoption = []; }, /rule tiers adoption must list 1 to 10 checks/]
  ];
  for (const [change, pattern] of cases) {
    const next = structuredClone(good);
    change(next.rules[0]);
    await fx.writeRegistry(next);
    await failsWith(fx.cli(fx.root, ['validate']), pattern);
  }
});
