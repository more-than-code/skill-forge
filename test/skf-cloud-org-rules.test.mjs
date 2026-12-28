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

// An organization's own rules (docs/PROJECT-SKILLS.md, "Organization rules"; skill-forge issue #259): which are on comes
// with the Project read and their text from SKF Cloud, against a fake SKF Cloud that answers as the real one does. A
// public rule goes only when its replacement is on disk, so no thread is ever without both.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'c'.repeat(40);
const NEXT = 'e'.repeat(40);
const TOKEN = `skfi_${'b'.repeat(43)}`;
const CORE = '# Rules\n\n<!-- rule alpha -->\nPublic alpha.\n<!-- /rule -->\n\n<!-- rule work-items-first -->\nPublic items.\n<!-- /rule -->\n';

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
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
/** A live organization rule as SKF Cloud holds it. */
const rule = (name, text, more = {}) => ({ name, version: '0.1.0', text: `${text}\n`, replaces: '', description: `About ${name}.`, fits: 'yes', skip: 'no', checks: [], ...more });

let mirrored;
/** A registry with the core rules alpha and work-items-first and the opt-in rule ask-first, at two commits. */
const mirror = () => (mirrored ??= (async () => {
  const root = await tempDir('skf-or-reg-');
  const entry = (name, extra) => ({ name, version: '0.1.0', description: `${name}.`, fits: 'yes', skip: 'no', ...extra });
  const askFirst = entry('ask-first', { file: 'inventory/agents/opt-in/ask-first.md' });
  await writeFiles(root, {
    'inventory/agents/variants/cloud/core.md': CORE,
    'inventory/agents/opt-in/ask-first.md': 'Public ask.\n',
    'bin/skf-cloud.mjs': await fs.readFile(CLOUD, 'utf8'),
    'registry.json': JSON.stringify({
      name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1, skills: [], managedAgents: [], managedSubagents: [], managedHooks: [],
      instructionVariants: [{ name: 'cloud', version: '0.1.0', description: 'Cloud.', core: 'inventory/agents/variants/cloud/core.md' }],
      optInRules: [askFirst], rules: [entry('alpha', { in: ['cloud'] }), entry('work-items-first', { in: ['cloud'] }), askFirst]
    })
  });
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-or-base-');
  await fs.symlink(root, path.join(base, REF));
  await fs.symlink(root, path.join(base, NEXT));
  return base;
})());

/**
 * One environment and its SKF Cloud. `cloud.on` is the organization rules on (null: an SKF Cloud from before them),
 * `cloud.states` the public rules' settings, `cloud.text` a status or body that replaces the text answer.
 */
async function world({ on = [], states = {}, repos = {} } = {}) {
  const base = await mirror();
  const homeDir = await tempDir('skf-or-home-');
  const reposDir = await tempDir('skf-or-repos-');
  for (const [name, manifest] of Object.entries(repos)) {
    await writeFiles(reposDir, { [`${name}/.git/HEAD`]: 'x\n', [`${name}/skill-forge.json`]: JSON.stringify({ schemaVersion: 2, skills: { dependencies: {} }, instructions: manifest }) });
  }
  const cloud = { on, states, text: null, read: null, asked: 0, reports: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const send = (status, value, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(status === 304 ? undefined : JSON.stringify(value));
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: 'unauthorized' });
      if (req.url === '/ingest/v1/installs') cloud.reports.push(JSON.parse(body));
      if (req.url === '/ingest/v1/project-skills') {
        if (cloud.read) return send(cloud.read, { error: 'x' });
        const value = { v: 1, project: { id: 'p1', name: 'Demo' }, skills: [], excluded: [], rules_chosen: false,
          rules: Object.keys(cloud.states).filter((name) => name === 'ask-first' && cloud.states[name] === 'on').map((name) => ({ name })),
          rule_states: Object.entries(cloud.states).map(([name, state]) => ({ name, state })),
          ...(cloud.on ? { org_rules: cloud.on.map(({ name, version, text, replaces, sha256 }) => ({ name, version, sha256: sha256 ?? sha(text), replaces })) } : {}) };
        const etag = `"${sha(JSON.stringify(value))}"`;
        return req.headers['if-none-match'] === etag ? send(304) : send(200, value, { etag });
      }
      if (req.url === '/skills/v1/org-rules') {
        cloud.asked += 1;
        if (typeof cloud.text === 'number') return send(cloud.text, { error: cloud.text === 403 ? 'missing_scope' : 'x' });
        return send(200, cloud.text ?? { v: 1, rules: cloud.on.map((row) => ({ ...row, sha256: sha(row.text) })) });
      }
      return send(200, { status: 'applied', accepted: 1, duplicates: 0, rejected: [] });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const rules = path.join(homeDir, '.claude/rules');
  const w = {
    homeDir, cloud, rules,
    copy: (short) => path.join(rules, `skill-forge-org-${short}.md`),
    async skf(args, extra = {}, script = CLOUD) {
      const env = { ...process.env, HOME: homeDir, SKF_BASE: base, SKF_REF: REF, SKF_RULES: 'cloud', SKF_SKILLS: '', SKF_DEFAULT_SKILLS: '0', SKF_REPOS_DIR: reposDir, SKF_MAIN_SHA: REF,
        SKF_CLOUD_URL: `http://127.0.0.1:${server.address().port}`, SKF_CLOUD_TOKEN: TOKEN, SKF_CATALOG: '0', SKF_OFFICIAL_SKILLS: 'repo',
        SKF_PROJECT_SKILLS: undefined, SKF_WORK_GATE: undefined, SKF_DD_PROJECT: undefined, HTTPS_PROXY: undefined, https_proxy: undefined, ...extra };
      for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
      cloud.asked = 0;
      return (await run('node', [script, ...args], { env })).stdout;
    },
    install: (extra) => w.skf(['install'], extra),
    start: async (extra, script) => JSON.parse((await w.skf(['install', '--refresh', '--hook'], extra, script)) || '{}').hookSpecificOutput?.additionalContext ?? '',
    state: async () => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/skill-forge/state.json'), 'utf8')),
    /** Every rule text that loads, by its line. */
    loaded: async () => (await Promise.all((await fs.readdir(rules).catch(() => [])).sort().map((name) => fs.readFile(path.join(rules, name), 'utf8'))))
      .join('\n').split('\n').filter((line) => line && !line.startsWith('#')).sort(),
    findings: async (extra) => JSON.parse(await w.skf(['doctor', '--json', '--offline', '--repos-dir', reposDir], extra)).findings.filter(({ id }) => /^D-org-rule/.test(id))
  };
  return w;
}
/** The script of f2facb2, the last main before organization rules, as a file; null in a shallow clone. */
async function before() {
  const source = await run('git', ['show', 'f2facb2e8294d7fcdc70063d6cebfff4e0f9bcfa:bin/skf-cloud.mjs'], { cwd: REPO, maxBuffer: 16 * 1024 * 1024 }).catch(() => null);
  if (!source) return null;
  const file = path.join(await tempDir('skf-or-old-'), 'skf-cloud.mjs');
  await fs.writeFile(file, source.stdout);
  return file;
}
const ITEMS = 'Public items.';
const ALPHA = rule('acme/alpha', 'Our alpha.', { replaces: 'alpha' });
const settings = async (homeDir) => fs.readFile(path.join(homeDir, '.claude/settings.json'), 'utf8').catch(() => '');

test('a rule that replaces a core rule: its text loads, the public section does not, and the next start asks for nothing', async () => {
  const w = await world({ on: [ALPHA, rule('acme/tone', 'Our tone.')] });
  const out = await w.install();
  assert.deepEqual(await w.loaded(), ['Our alpha.', 'Our tone.', ITEMS]);
  assert.doesNotMatch(out, /Our (alpha|tone)/, 'no rule text in the log');
  assert.ok(!out.includes(TOKEN));
  const state = await w.state();
  assert.deepEqual(state.orgRules.alpha, { name: 'acme/alpha', version: '0.1.0', sha256: sha('Our alpha.\n'), replaces: 'alpha', description: 'About acme/alpha.' });
  assert.equal(state.ruleStates.alpha.state, 'off');
  assert.equal(state.ruleStates.alpha.replacedBy, 'acme/alpha');
  assert.equal(state.orgRulesError, undefined);
  const line = await w.start();
  assert.equal(w.cloud.asked, 0);
  assert.equal((await w.state()).refresh.result, 'current');
  assert.match(line, /\nOrganization rules on: acme\/alpha 0\.1\.0 \(in place of alpha\); acme\/tone 0\.1\.0\n/);
  assert.doesNotMatch(line, /Rules off/);
  assert.deepEqual(w.cloud.reports.at(-1).org_rules, [{ name: 'acme/alpha', version: '0.1.0', state: 'installed' }, { name: 'acme/tone', version: '0.1.0', state: 'installed' }]);
  assert.deepEqual(await w.findings(), []);
  const installed = JSON.parse(await w.skf(['installed', '--json']));
  assert.deepEqual(installed.orgRules[0], { name: 'acme/alpha', version: '0.1.0', state: 'installed', replaces: 'alpha' });
  assert.equal(installed.ruleStates.rules.find((entry) => entry.name === 'alpha').replacedBy, 'acme/alpha');
  assert.match(await w.skf(['installed']), /alpha off \(core; replaced by acme\/alpha\)[\s\S]*Organization rules: acme\/alpha 0\.1\.0 \(installed, in place of alpha\)/);
  const report = JSON.parse(await w.skf(['doctor', '--json', '--offline']));
  assert.equal(report.version, 1);
  assert.equal(report.orgRules.length, 2);
  assert.ok(!report.findings.some(({ id }) => id === 'D-rule-off'), 'replaced is not set off');
});

test('a rule that replaces an opt-in rule the Project has on; top-up does not bring the public one back', async () => {
  const w = await world({ on: [rule('acme/ask', 'Our ask.', { replaces: 'ask-first' })], states: { 'ask-first': 'on' } });
  await w.install();
  assert.deepEqual(await w.loaded(), ['Our ask.', 'Public alpha.', ITEMS]);
  await w.skf(['install', '--top-up']);
  assert.deepEqual(await w.loaded(), ['Our ask.', 'Public alpha.', ITEMS]);
  assert.match(await w.skf(['installed']), /ask-first 0\.1\.0 \(replaced by acme\/ask\)/);
  w.cloud.on = [];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Public alpha.', 'Public ask.', ITEMS]);
});

test('on, updated and off reach the next start with main unchanged', async () => {
  const w = await world();
  await w.install();
  assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS]);
  w.cloud.on = [ALPHA];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS], 'on');
  w.cloud.on = [{ ...ALPHA, version: '0.2.0', text: 'Our newer alpha.\n' }];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Our newer alpha.', ITEMS], 'updated');
  w.cloud.on = [{ ...w.cloud.on[0], version: '0.3.0', replaces: '' }];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Our newer alpha.', 'Public alpha.', ITEMS], 'no longer replaces');
  w.cloud.on = [];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS], 'off');
  const state = await w.state();
  assert.equal(state.orgRules, undefined);
  assert.equal(state.ruleStates.alpha.replacedBy, undefined);
  assert.deepEqual(w.cloud.reports.at(-1).org_rules, []);
});

for (const [what, answer, id, reason] of [['a refusal', 403, 'D-org-rules-off', 'not_allowed'], ['an outage', 503, 'D-org-rules-unreachable', 'unreachable'], ['401', 401, 'D-org-rules-unreachable', 'unreachable'],
  ['429', 429, 'D-org-rules-unreachable', 'unreachable'], ['no such route', 404, 'D-org-rules-unreachable', 'unreachable'], ['a proxy page', { hello: 1 }, 'D-org-rules-unreachable', 'unreachable']]) {
  test(`${what} when the text is read: no copy keeps the public rule, a copy stays with what it replaces, and the next start asks again`, async () => {
    const w = await world({ on: [ALPHA] });
    w.cloud.text = answer;
    await w.install();
    assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS]);
    assert.deepEqual((await w.findings()).map((entry) => entry.id), [id]);
    assert.deepEqual(w.cloud.reports.at(-1).org_rules, [{ name: 'acme/alpha', version: '0.1.0', state: 'missing', reason }]);
    w.cloud.text = null;
    await w.start();
    assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
    assert.deepEqual(await w.findings(), []);

    w.cloud.text = answer;
    w.cloud.on = [{ ...ALPHA, version: '0.2.0', text: 'Our newer alpha.\n' }];
    for (let i = 0; i < 2; i++) {
      await w.start();
      assert.equal(w.cloud.asked, 1, `start ${i + 1} asks`);
      assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
      assert.deepEqual(w.cloud.reports.at(-1).org_rules, [{ name: 'acme/alpha', version: '0.1.0', state: 'kept', reason }]);
    }
    w.cloud.text = null;
    await w.start();
    assert.deepEqual(await w.loaded(), ['Our newer alpha.', ITEMS]);
    assert.equal((await w.state()).orgRulesError, undefined);
  });
}

test('a Project read that fails, or an SKF Cloud that says nothing about them, keeps the copies', async () => {
  const w = await world({ on: [ALPHA] });
  await w.install();
  w.cloud.read = 503;
  await w.start({ SKF_MAIN_SHA: NEXT });
  assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
  w.cloud.read = null;
  w.cloud.on = null;
  await w.start();
  await w.install();
  assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
  assert.equal((await w.state()).ruleStates.alpha.replacedBy, 'acme/alpha');
  assert.deepEqual(await w.findings(), []);
  // The copy was deleted meanwhile and cannot be read again: the public rule is back at that start.
  await fs.rm(w.copy('alpha'));
  w.cloud.text = 404;
  await w.start();
  assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS]);
});

test('a text that does not match its hash is not written', async () => {
  const w = await world({ on: [{ ...ALPHA, sha256: '0'.repeat(64) }] });
  await w.install();
  assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS]);
  assert.deepEqual(w.cloud.reports.at(-1).org_rules, [{ name: 'acme/alpha', version: '0.1.0', state: 'missing', reason: 'bad_hash' }]);
  w.cloud.on = [ALPHA];
  await w.start();
  w.cloud.on = [{ ...ALPHA, version: '0.2.0', text: 'Damaged.\n', sha256: '0'.repeat(64) }];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
});

test('a copy edited by hand is kept and reported, and stays when its rule goes off', async () => {
  const w = await world({ on: [ALPHA] });
  await w.install();
  await fs.writeFile(w.copy('alpha'), 'Edited alpha.\n');
  w.cloud.on = [{ ...ALPHA, version: '0.2.0', text: 'Our newer alpha.\n' }];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Edited alpha.', ITEMS]);
  assert.deepEqual((await w.findings()).map((entry) => entry.id), ['D-org-rule-kept']);
  assert.deepEqual(w.cloud.reports.at(-1).org_rules, [{ name: 'acme/alpha', version: '0.1.0', state: 'edited', reason: 'edited' }]);
  w.cloud.on = [];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Edited alpha.', 'Public alpha.', ITEMS]);
  assert.deepEqual((await w.findings()).map((entry) => entry.id), ['D-org-rule-kept']);
  // On again: the file is not ours any more, so the public rule stays until it is deleted.
  w.cloud.on = [ALPHA];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Edited alpha.', 'Public alpha.', ITEMS]);
  await fs.rm(w.copy('alpha'));
  await w.start();
  assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
});

test('an unknown public rule replaces nothing and doctor says so', async () => {
  const w = await world({ on: [{ ...ALPHA, replaces: 'gone-rule' }] });
  await w.install();
  assert.deepEqual(await w.loaded(), ['Our alpha.', 'Public alpha.', ITEMS]);
  assert.deepEqual((await w.findings()).map((entry) => entry.id), ['D-org-rule-replaces']);
});

test('SKF_PROJECT_SKILLS=0 or no SKF Cloud any more: they go and the public rules are back', async () => {
  for (const extra of [{ SKF_PROJECT_SKILLS: '0' }, { SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined }]) {
    const w = await world({ on: [ALPHA] });
    await w.install();
    await w.start(extra);
    assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS]);
    assert.equal((await w.state()).orgRules, undefined);
  }
});

test('a file or folder that cannot be written never leaves a thread without both', async () => {
  // Turning on: the copy's place is a symlink, so nothing is written through it and the public rule stays.
  const w = await world({ on: [ALPHA] });
  await fs.mkdir(w.rules, { recursive: true });
  await fs.symlink(path.join(w.homeDir, 'elsewhere.md'), w.copy('alpha'));
  await w.install();
  assert.equal(await fs.access(path.join(w.homeDir, 'elsewhere.md')).then(() => true, () => false), false);
  assert.match(await fs.readFile(path.join(w.rules, 'skill-forge.md'), 'utf8'), /Public alpha/);
  await fs.rm(w.copy('alpha'));
  await w.start();
  assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
  // Turning off while the public rules cannot be fetched: the copy stays until they are.
  w.cloud.on = [];
  const base = await mirror();
  const broken = await tempDir('skf-or-broken-');
  const root = path.join(broken, REF);
  await fs.cp(await fs.realpath(path.join(base, REF)), root, { recursive: true });
  await fs.rm(path.join(root, 'inventory/agents/variants/cloud/core.md'));
  await w.start({ SKF_BASE: broken });
  assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
  assert.ok((await w.state()).orgRules.alpha, 'still recorded, so the next start tries again');
  await w.start();
  assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS]);
});

test('the work hooks stay when work-items-first is replaced, and go when it is turned off', async () => {
  const w = await world({ on: [rule('acme/items', 'Our items.', { replaces: 'work-items-first' })] });
  const gate = { SKF_WORK_GATE: 'warn', SKF_DD_PROJECT: 'prj_04cbc9005cfa7d06' };
  await w.install(gate);
  assert.deepEqual(await w.loaded(), ['Our items.', 'Public alpha.']);
  assert.match(await settings(w.homeDir), /skf-cloud\.mjs\\" work --hook/);
  w.cloud.on = [];
  w.cloud.states = { 'work-items-first': 'off' };
  await w.start(gate);
  assert.doesNotMatch(await settings(w.homeDir), /work --hook/);
  // Turned off and an organization rule names it: off stays off, with no replacement marked.
  w.cloud.on = [rule('acme/items', 'Our items.', { replaces: 'work-items-first' })];
  await w.start(gate);
  assert.equal((await w.state()).ruleStates['work-items-first'].replacedBy, undefined);
  assert.doesNotMatch(await settings(w.homeDir), /work --hook/);
});

test('a repo that switches the replaced rule on: nothing is planned again while the repos are not cloned', async () => {
  const w = await world({ on: [ALPHA], repos: { one: { rules: { alpha: true } } } });
  await w.install();
  assert.deepEqual((await w.state()).ruleStates.alpha.source, ['one']);
  await w.start({ SKF_REPOS_DIR: await tempDir('skf-or-none-') });
  assert.equal((await w.state()).refresh.result, 'current');
  w.cloud.on = [];
  await w.start();
  assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS]);
});

test('without org_rules the files and state.json are what the script before them writes', async (t) => {
  const w = await world({ on: null });
  await w.install();
  const text = JSON.stringify(await w.state());
  assert.doesNotMatch(text, /orgRule|replacedBy|rule:org-/);
  assert.deepEqual(await fs.readdir(w.rules), ['skill-forge.md']);
  assert.equal(w.cloud.reports.at(-1).org_rules, undefined);
  assert.equal(w.cloud.asked, 0);
  const old = await before();
  if (!old) return t.skip('no full history here');
  const plain = (state) => JSON.parse(JSON.stringify(state).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'at'));
  const now = [plain(await w.state()), await fs.readFile(path.join(w.rules, 'skill-forge.md'), 'utf8')];
  await fs.rm(path.join(w.homeDir, '.claude'), { recursive: true });
  await w.skf(['install'], {}, old);
  assert.deepEqual(now, [plain(await w.state()), await fs.readFile(path.join(w.rules, 'skill-forge.md'), 'utf8')]);
});

test('a script from before them removes the copies and composes the whole public variant; the next start of this one puts them back', async (t) => {
  const w = await world({ on: [ALPHA] });
  await w.install();
  const old = await before();
  if (!old) return t.skip('no full history here');
  await w.start({}, old);
  assert.deepEqual(await w.loaded(), ['Public alpha.', ITEMS]);
  await w.start();
  assert.deepEqual(await w.loaded(), ['Our alpha.', ITEMS]);
});

test('validate refuses a public rule whose name starts with org-', async () => {
  const root = await fs.realpath(path.join(await mirror(), REF));
  const dir = await tempDir('skf-or-val-');
  await fs.cp(root, dir, { recursive: true });
  const registry = JSON.parse(await fs.readFile(path.join(dir, 'registry.json'), 'utf8'));
  registry.rules.push({ ...registry.rules.at(-1), name: 'org-ask' });
  await fs.writeFile(path.join(dir, 'registry.json'), JSON.stringify(registry));
  const failed = await run('node', [CLI, 'validate'], { cwd: dir, env: { ...process.env, SKILL_FORGE_ROOT: dir } }).then(() => null, (error) => error);
  assert.match(`${failed?.stdout}${failed?.stderr}`, /rule org-ask has a name starting with "org-"/);
});
