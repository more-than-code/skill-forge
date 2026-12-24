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
import { OFFICIAL_KEYS } from '../lib/catalog.js';

// Official skills from SKF Cloud (skill-forge-cloud issue #163): signed rows whose text SKF Cloud serves, checked against
// the signature and every hash, with the registry repository as the second source while it has the skill.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'a'.repeat(40);
const SKILL = (name, text = '') => `---\nname: ${name}\ndescription: ${name} skill.\n---\n${name}.${text}\n`;
const hash = (text) => `sha256-${crypto.createHash('sha256').update(text).digest('base64')}`;

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const rawKey = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const KEY = rawKey.toString('hex');
const KEY_ID = crypto.createHash('sha256').update(rawKey).digest('hex').slice(0, 16);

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
const text = (file) => fs.readFile(file, 'utf8').catch(() => null);
const readState = async (homeDir) => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/skill-forge/state.json'), 'utf8'));
const copy = (homeDir, name, rel = 'SKILL.md') => text(path.join(homeDir, '.claude/skills', name, rel));

/** A signed official version: { row, text }, as SKF Cloud lists and serves it. */
function official(name, version, status, files, extra = {}) {
  const hashes = Object.fromEntries(Object.entries(files).map(([rel, body]) => [rel, hash(body)]));
  const sorted = Object.keys(files).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const message = `${['skf-skill-v1', `skill-forge/${name}`, version, status, ...sorted.map((rel) => `${hashes[rel]} ${rel}`)].join('\n')}\n`;
  return {
    row: { name, namespace: 'skill-forge', short_name: name, version, official: true, status, tags: [], files: hashes, stored: true,
      signature: crypto.sign(null, Buffer.from(message), privateKey).toString('base64'), key_id: KEY_ID, ...extra },
    text: { v: 1, name: `skill-forge/${name}`, version, files: Object.fromEntries(Object.entries(files).map(([rel, body]) => [rel, { integrity: hashes[rel], content: Buffer.from(body).toString('base64') }])) }
  };
}

/** Writes the versions as the mirror's catalog. */
const publish = (base, versions) => writeFiles(base, {
  'catalog/skills.json': JSON.stringify({ v: 1, skills: versions.map(({ row }) => row) }),
  ...Object.fromEntries(versions.map(({ row, text: body }) => [`catalog/skills/skill-forge/${row.name}/${row.version}.json`, JSON.stringify(body)]))
});

const STUB = '---\nname: gone\ndescription: Retired, use alpha instead.\n---\n';

/** A registry mirror at <base>/<REF> with alpha 0.2.0 and gone 0.1.1 (a retired stub), and the versions in its catalog. */
async function mirror(versions) {
  const root = await tempDir('skf-off-reg-');
  await writeFiles(root, { 'inventory/skills/alpha/SKILL.md': SKILL('alpha', ' repo'), 'inventory/skills/gone/SKILL.md': STUB });
  await fs.mkdir(path.join(root, 'bin'));
  await fs.copyFile(CLOUD, path.join(root, 'bin/skf-cloud.mjs'));
  const skill = (name, version, tags) => ({ type: 'skill', name, version, scope: 'custom', path: `inventory/skills/${name}`, installable: true, tags });
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1, skills: [skill('alpha', '0.2.0', []), skill('gone', '0.1.1', ['retired'])],
    managedAgents: [], managedSubagents: [], managedHooks: [], instructionVariants: []
  }, null, 2)}\n`);
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-off-base-');
  await fs.symlink(root, path.join(base, REF));
  await publish(base, versions);
  return base;
}

function envFor(homeDir, base, extra = {}) {
  const env = { ...process.env, HOME: homeDir, SKF_BASE: base, SKF_REF: REF, SKF_SKILLS: 'alpha', SKF_DEFAULT_SKILLS: '0', SKF_OFFICIAL_KEYS: KEY,
    SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined, SKF_CATALOG: undefined, SKF_CATALOG_URL: undefined, SKF_CATALOG_RAW: undefined, SKF_OFFICIAL_SKILLS: undefined,
    HTTPS_PROXY: undefined, https_proxy: undefined, ...extra };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
  return env;
}
async function install(homeDir, base, extra = {}) {
  const reposDir = extra.SKF_REPOS_DIR ?? await tempDir('skf-off-norepos-');
  return (await run('node', [CLOUD, 'install'], { env: envFor(homeDir, base, { SKF_REPOS_DIR: reposDir, ...extra }) })).stdout;
}
/** A thread start with main where the setup installed it. */
const refresh = async (homeDir, base, extra = {}) => JSON.parse((await run('node', [CLOUD, 'install', '--refresh', '--hook'],
  { env: envFor(homeDir, base, { SKF_MAIN_SHA: REF, ...extra }) })).stdout || '{}');
const doctor = async (homeDir, base, extra = {}) => JSON.parse((await run('node', [CLOUD, 'doctor', '--json', '--offline', '--repos-dir', extra.SKF_REPOS_DIR ?? path.join(homeDir, 'none')],
  { env: envFor(homeDir, base, extra) })).stdout).findings;
async function repoWith(dependencies) {
  const reposDir = await tempDir('skf-off-repos-');
  await writeFiles(reposDir, { 'site/.git/HEAD': 'ref: refs/heads/main\n', 'site/skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies } }) });
  return reposDir;
}
async function server(handler) {
  const srv = http.createServer(handler);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  servers.push(srv);
  return `http://127.0.0.1:${srv.address().port}`;
}

const NEW = { 'SKILL.md': SKILL('alpha', ' cloud'), 'a-b.md': 'one\n', 'a/b.md': 'two\n', 'Z é.md': 'three\n' };
const alpha3 = (extra) => official('alpha', '0.3.0', 'live', NEW, extra);

test('both readers hold the same key list', async () => {
  const source = await fs.readFile(CLOUD, 'utf8');
  const list = /const OFFICIAL_KEYS = (\[[^\]]*\]);/.exec(source)[1];
  assert.deepEqual([...list.matchAll(/'([^']*)'/g)].map((match) => match[1]), OFFICIAL_KEYS);
  assert.ok(OFFICIAL_KEYS.every((key) => /^[0-9a-f]{64}$/.test(key)));
});

test('a signed version installs from SKF Cloud, by short or full name; without a key or with SKF_OFFICIAL_SKILLS=repo the registry gives it', async () => {
  const base = await mirror([official('alpha', '0.2.0', 'superseded', { 'SKILL.md': SKILL('alpha', ' repo') }), alpha3()]);
  for (const name of ['alpha', 'skill-forge/alpha']) {
    const homeDir = await tempDir('skf-off-home-');
    const out = await install(homeDir, base, { SKF_SKILLS: name });
    assert.match(out, /skill alpha: 0\.3\.0 from SKF Cloud/);
    for (const [rel, body] of Object.entries(NEW)) assert.equal(await copy(homeDir, 'alpha', rel), body);
    const state = await readState(homeDir);
    assert.equal(state.versions['skill:alpha'], '0.3.0');
    assert.deepEqual(state.officialSkills, { alpha: { version: '0.3.0' } });
    assert.deepEqual(state.failed, []);
    assert.equal(state.catalogError, undefined);
  }
  for (const extra of [{ SKF_OFFICIAL_KEYS: undefined }, { SKF_OFFICIAL_SKILLS: 'repo' }, { SKF_CATALOG: '0' }]) {
    const homeDir = await tempDir('skf-off-home-');
    if (OFFICIAL_KEYS.length > 0 && 'SKF_OFFICIAL_KEYS' in extra) continue;
    await install(homeDir, base, extra);
    assert.equal(await copy(homeDir, 'alpha'), SKILL('alpha', ' repo'));
    assert.equal((await readState(homeDir)).officialSkills, undefined);
  }
});

test('the registry gives a skill it has a newer version of, and one SKF Cloud does not list', async () => {
  for (const versions of [[official('alpha', '0.1.0', 'live', { 'SKILL.md': 'old' })], []]) {
    const base = await mirror(versions);
    const homeDir = await tempDir('skf-off-home-');
    await install(homeDir, base);
    assert.equal(await copy(homeDir, 'alpha'), SKILL('alpha', ' repo'));
    assert.deepEqual((await readState(homeDir)).failed, []);
  }
});

test('a range picks the highest version inside it, and a skill only SKF Cloud has installs', async () => {
  const base = await mirror([alpha3(), official('alpha', '0.1.5', 'superseded', { 'SKILL.md': 'fifteen' }), official('alpha', '0.1.4', 'superseded', { 'SKILL.md': 'fourteen' }),
    official('fresh', '1.0.0', 'live', { 'SKILL.md': SKILL('fresh') }), official('desk', '1.0.0', 'live', { 'SKILL.md': SKILL('desk') }, { tags: ['workstation-only'] })]);
  const homeDir = await tempDir('skf-off-home-');
  const reposDir = await repoWith({ alpha: '~0.1.0', fresh: '^1.0.0', desk: '^1.0.0' });
  await install(homeDir, base, { SKF_SKILLS: '', SKF_REPOS_DIR: reposDir });
  assert.equal(await copy(homeDir, 'alpha'), 'fifteen');
  assert.equal(await copy(homeDir, 'fresh'), SKILL('fresh'));
  const state = await readState(homeDir);
  assert.deepEqual(state.older, { alpha: { version: '0.1.5', commit: '', latest: '0.3.0' } });
  assert.equal(state.skipped.desk.reason, 'workstation-only');
  assert.deepEqual(state.skillSources, { alpha: ['site'], fresh: ['site'] });

  const none = await tempDir('skf-off-home-');
  await install(none, base, { SKF_SKILLS: '', SKF_REPOS_DIR: await repoWith({ fresh: '^2.0.0' }) });
  const skipped = (await readState(none)).skipped.fresh;
  assert.equal(skipped.reason, 'range');
  assert.match(skipped.detail, /site wants \^2\.0\.0; versions available: 1\.0\.0/);
});

test('a skill the environment names takes the newest version, whatever range a repository declares, as from the registry', async () => {
  const base = await mirror([official('alpha', '0.1.5', 'superseded', { 'SKILL.md': 'fifteen' }), alpha3()]);
  const reposDir = await repoWith({ alpha: '~0.1.0' });
  for (const [extra, version] of [[{ SKF_OFFICIAL_SKILLS: 'repo' }, '0.2.0'], [{}, '0.3.0']]) {
    const homeDir = await tempDir('skf-off-home-');
    await install(homeDir, base, { SKF_REPOS_DIR: reposDir, ...extra });
    const state = await readState(homeDir);
    assert.equal(state.versions['skill:alpha'], version);
    assert.equal(state.skillSources.alpha, 'env');
  }
});

test('a wrong signature, changed file hashes, a missing signature and changed text are never installed', async () => {
  const evil = official('alpha', '0.3.0', 'live', { 'SKILL.md': 'evil' });
  const good = alpha3();
  const cases = [
    [/wrong signature/, { row: { ...evil.row, signature: good.row.signature }, text: evil.text }],
    [/wrong signature/, { row: { ...official('alpha', '0.3.0', 'superseded', NEW).row, status: 'live' }, text: good.text }],
    [/not signed with a key this installer knows/, { row: { ...evil.row, signature: undefined }, text: evil.text }],
    [/not signed with a key this installer knows/, { row: { ...evil.row, key_id: '0'.repeat(16) }, text: evil.text }],
    [/hash mismatch/, { row: good.row, text: { ...good.text, files: { ...good.text.files, 'SKILL.md': evil.text.files['SKILL.md'] } } }],
    [/a-b\.md is missing from the answer/, { row: good.row, text: evil.text.files && { v: 1, files: { 'SKILL.md': good.text.files['SKILL.md'] } } }]
  ];
  for (const [why, version] of cases) {
    const base = await mirror([version]);
    const homeDir = await tempDir('skf-off-home-');
    const out = await install(homeDir, base);
    assert.match(out, /skill alpha: from the registry instead of SKF Cloud/);
    assert.match(out, why);
    assert.equal(await copy(homeDir, 'alpha'), SKILL('alpha', ' repo'));
    const reported = (await doctor(homeDir, base)).some((entry) => entry.id === 'D-catalog-unreachable');
    assert.equal(reported, !/not signed/.test(why.source));
  }
  // With no second source nothing is installed, and the failure says why.
  const fresh = official('fresh', '1.0.0', 'live', { 'SKILL.md': SKILL('fresh') });
  const base = await mirror([{ ...fresh, row: { ...fresh.row, signature: good.row.signature } }]);
  const homeDir = await tempDir('skf-off-home-');
  await install(homeDir, base, { SKF_SKILLS: 'fresh' });
  assert.equal(await copy(homeDir, 'fresh'), null);
  assert.deepEqual((await readState(homeDir)).failed, ['skill fresh from the SKF Cloud catalog (wrong signature)']);
});

test('SKF Cloud down or slow: the registry gives the skill, and a newer installed copy stays', async () => {
  const base = await mirror([alpha3(), official('fresh', '1.0.0', 'live', { 'SKILL.md': SKILL('fresh') })]);
  const down = await server((req, res) => res.writeHead(503).end());
  const slow = await server(() => {});
  for (const [url, why] of [[down, 'HTTP 503'], [slow, 'timed out']]) {
    const homeDir = await tempDir('skf-off-home-');
    await install(homeDir, base, { SKF_CATALOG_URL: url });
    assert.equal(await copy(homeDir, 'alpha'), SKILL('alpha', ' repo'));
    const state = await readState(homeDir);
    assert.equal(state.catalogError, why);
    assert.deepEqual(state.failed, []);
    assert.match((await doctor(homeDir, base)).find((entry) => entry.id === 'D-catalog-unreachable').evidence, /official skills came from the registry repository or stayed as they were/);
  }
  const homeDir = await tempDir('skf-off-home-');
  const extra = { SKF_SKILLS: 'alpha,skill-forge/fresh' };
  await install(homeDir, base, extra);
  // Main where it was: nothing to do, nothing said to the agent, and doctor knows.
  const hook = await refresh(homeDir, base, { SKF_CATALOG_URL: down });
  assert.match(hook.hookSpecificOutput.additionalContext, /Every declared skill is installed/);
  assert.deepEqual([(await readState(homeDir)).refresh.result, (await readState(homeDir)).catalogError], ['current', 'HTTP 503']);
  // Main moved: the copies stay too, though the registry has an older alpha and no fresh.
  const next = 'b'.repeat(40);
  await fs.symlink(await fs.readlink(path.join(base, REF)), path.join(base, next));
  await refresh(homeDir, base, { SKF_CATALOG_URL: down, SKF_MAIN_SHA: next });
  assert.equal(await copy(homeDir, 'alpha'), NEW['SKILL.md']);
  assert.equal(await copy(homeDir, 'fresh'), SKILL('fresh'));
  const state = await readState(homeDir);
  assert.deepEqual(state.failed, ['skill alpha from the SKF Cloud catalog (HTTP 503)', 'skill skill-forge/fresh from the SKF Cloud catalog (HTTP 503)']);
  assert.equal(state.versions['skill:alpha'], '0.3.0');
  assert.deepEqual(state.officialSkills, { alpha: { version: '0.3.0' }, fresh: { version: '1.0.0' } });
  await refresh(homeDir, base);
  assert.deepEqual([(await readState(homeDir)).failed, (await readState(homeDir)).catalogError], [[], undefined]);
});

test('the list answers but the text does not: the registry gives the skill, and an unchanged copy needs no text', async () => {
  const versions = [alpha3()];
  const base = await mirror(versions);
  let texts = 0;
  const listOnly = await server((req, res) => {
    if (req.url === '/catalog/v1/skills') return res.end(JSON.stringify({ v: 1, skills: versions.map(({ row }) => row) }));
    texts += 1;
    return res.writeHead(500).end();
  });
  const homeDir = await tempDir('skf-off-home-');
  await install(homeDir, base, { SKF_CATALOG_URL: listOnly });
  assert.equal(await copy(homeDir, 'alpha'), SKILL('alpha', ' repo'));
  assert.equal(texts, 1);
  const current = await tempDir('skf-off-home-');
  await install(current, base);
  await refresh(current, base, { SKF_CATALOG_URL: listOnly });
  assert.equal(texts, 1);
  assert.deepEqual((await readState(current)).officialSkills, { alpha: { version: '0.3.0' } });
});

test('a thread start waits for one slow text only, and keeps what it can of the rest', async () => {
  const beta = (version) => official('beta', version, 'live', { 'SKILL.md': `beta ${version}` });
  const base = await mirror([alpha3(), beta('1.0.0')]);
  const homeDir = await tempDir('skf-off-home-');
  await install(homeDir, base, { SKF_SKILLS: 'alpha,beta' });
  const next = [official('alpha', '0.4.0', 'live', { 'SKILL.md': 'four' }), beta('1.1.0')];
  let texts = 0;
  const slow = await server((req, res) => {
    if (req.url === '/catalog/v1/skills') res.end(JSON.stringify({ v: 1, skills: next.map(({ row }) => row) }));
    else texts += 1;
  });
  await refresh(homeDir, base, { SKF_SKILLS: 'alpha,beta', SKF_CATALOG_URL: slow });
  assert.equal(texts, 1);
  const state = await readState(homeDir);
  assert.deepEqual([state.refresh.result, state.versions['skill:alpha'], state.versions['skill:beta']], ['updated', '0.3.0', '1.0.0']);
  assert.equal(await copy(homeDir, 'alpha'), NEW['SKILL.md']);
});

test('a thread start picks up a new version with main unchanged, from a state.json written before this, and says nothing when nothing changed', async () => {
  const base = await mirror([]);
  const homeDir = await tempDir('skf-off-home-');
  await install(homeDir, base, { SKF_OFFICIAL_SKILLS: 'repo' });
  await publish(base, [alpha3()]);
  const hook = await refresh(homeDir, base);
  assert.match(hook.systemMessage, /alpha 0\.2\.0 -> 0\.3\.0/);
  assert.equal(await copy(homeDir, 'alpha'), NEW['SKILL.md']);
  assert.equal((await readState(homeDir)).refresh.result, 'updated');
  const again = await refresh(homeDir, base);
  assert.equal((await readState(homeDir)).refresh.result, 'current');
  assert.equal(again.systemMessage, undefined);
  assert.match(again.hookSpecificOutput.additionalContext, /Every declared skill is installed/);
  // Back on the registry with the setting.
  await refresh(homeDir, base, { SKF_OFFICIAL_SKILLS: 'repo' });
  assert.equal(await copy(homeDir, 'alpha'), SKILL('alpha', ' repo'));
  await refresh(homeDir, base, { SKF_OFFICIAL_SKILLS: 'repo' });
  assert.equal((await readState(homeDir)).refresh.result, 'current');
});

test('a snapshot older than the limit is not called behind when main has not moved', async () => {
  const base = await mirror([alpha3()]);
  const homeDir = await tempDir('skf-off-home-');
  await install(homeDir, base);
  const log = path.join(homeDir, 'skf-setup.log');
  await fs.writeFile(log, (await fs.readFile(log, 'utf8')).replace(/^skf-cloud install \S+/, 'skf-cloud install 2020-01-01T00:00:00.000Z'));
  await publish(base, [official('alpha', '0.4.0', 'live', { 'SKILL.md': 'four' })]);
  assert.doesNotMatch((await refresh(homeDir, base)).hookSpecificOutput.additionalContext, /Snapshot/);
});

test('an official skill SKF Cloud retired leaves no stub; the thread-start line and doctor name its replacement', async () => {
  const base = await mirror([official('gone', '0.1.0', 'superseded', { 'SKILL.md': 'was' }),
    official('gone', '0.1.1', 'retired', { 'SKILL.md': STUB })]);
  for (const from of ['env', 'repo']) {
    const homeDir = await tempDir('skf-off-home-');
    const reposDir = from === 'repo' ? await repoWith({ gone: '^0.1.0' }) : await tempDir('skf-off-norepos-');
    const extra = { SKF_SKILLS: from === 'env' ? 'gone' : '', SKF_REPOS_DIR: reposDir };
    await install(homeDir, base, { ...extra, SKF_OFFICIAL_SKILLS: 'repo' });
    assert.equal(await copy(homeDir, 'gone'), STUB);
    const line = (await refresh(homeDir, base, extra)).hookSpecificOutput.additionalContext;
    assert.equal(await copy(homeDir, 'gone'), null);
    assert.match(line, new RegExp(`Retired: gone \\(declared by ${from === 'env' ? 'environment' : 'site'}; Retired, use alpha instead\\.\\)`));
    assert.doesNotMatch(line, /Declared but not installed/);
    const findings = await doctor(homeDir, base, extra);
    assert.match(findings.find((entry) => entry.id === 'D-skill-retired').evidence, /gone is retired and not installed \(Retired, use alpha instead\.\)/);
    assert.equal(findings.some((entry) => ['D-catalog-skill-retired', 'D-skill-range', 'D-skill-missing'].includes(entry.id)), false);
  }
});

test('top-up and an edited copy: a declared skill is added from SKF Cloud, and an edit stays', async () => {
  const base = await mirror([alpha3(), official('fresh', '1.0.0', 'live', { 'SKILL.md': SKILL('fresh') })]);
  const homeDir = await tempDir('skf-off-home-');
  const reposDir = await repoWith({});
  await install(homeDir, base, { SKF_REPOS_DIR: reposDir });
  await writeFiles(reposDir, { 'site/skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: { fresh: '^1.0.0' } } }) });
  await run('node', [CLOUD, 'install', '--top-up'], { env: envFor(homeDir, base, { SKF_REPOS_DIR: reposDir }) });
  assert.equal(await copy(homeDir, 'fresh'), SKILL('fresh'));
  assert.deepEqual((await readState(homeDir)).officialSkills, { alpha: { version: '0.3.0' }, fresh: { version: '1.0.0' } });

  await fs.writeFile(path.join(homeDir, '.claude/skills/alpha/SKILL.md'), 'mine');
  await publish(base, [official('alpha', '0.4.0', 'live', { 'SKILL.md': 'four' })]);
  await refresh(homeDir, base, { SKF_REPOS_DIR: reposDir });
  assert.equal(await copy(homeDir, 'alpha'), 'mine');
  assert.equal((await readState(homeDir)).versions['skill:alpha'], '0.3.0');
});

/** `skf sync` in a throwaway project, against a stand-in SKF Cloud whose `mode` is ok, down (503) or bad (the text lacks the files). */
async function syncSetup() {
  const base = await mirror([]);
  const cloud = { mode: 'ok', versions: [official('alpha', '0.2.5', 'live', NEW), official('fresh', '1.0.0', 'live', { 'SKILL.md': SKILL('fresh') })] };
  const url = await server((req, res) => {
    if (cloud.mode === 'down') return res.writeHead(503).end();
    if (req.url === '/catalog/v1/skills') return res.end(JSON.stringify({ v: 1, skills: cloud.versions.map(({ row }) => row) }));
    const found = cloud.versions.find(({ row }) => req.url === `/catalog/v1/skills/skill-forge/${row.name}/${row.version}`);
    return found && cloud.mode === 'ok' ? res.end(JSON.stringify(found.text)) : res.end('{"files":{}}');
  });
  const sync = async (dependencies, extra = {}, args = ['sync']) => {
    const projectRoot = extra.projectRoot ?? await tempDir('skf-off-project-');
    if (dependencies) await writeFiles(projectRoot, { 'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies } }) });
    const env = envFor(await tempDir('skf-off-home-'), base, { SKILL_FORGE_ROOT: await fs.realpath(path.join(base, REF)), SKF_CATALOG_URL: url,
      XDG_CACHE_HOME: await tempDir('skf-off-cache-'), SKF_NO_HOME: '1', ...extra.env });
    const { stderr } = await run('node', [CLI, ...args], { cwd: projectRoot, env });
    return { projectRoot, stderr, lock: JSON.parse(await text(path.join(projectRoot, 'skill-forge.lock.json')) ?? '{}'), file: (name) => text(path.join(projectRoot, '.agents/skills', name, 'SKILL.md')) };
  };
  return { cloud, sync };
}

test('skf sync uses a newer official version from SKF Cloud, and this checkout when SKF Cloud is down or its text is wrong', async () => {
  const { cloud, sync } = await syncSetup();
  const first = await sync({ alpha: '^0.2.0', 'skill-forge/fresh': '^1.0.0' });
  assert.equal(await first.file('alpha'), NEW['SKILL.md']);
  assert.equal(await first.file('fresh'), SKILL('fresh'));
  assert.equal(first.lock.skills.alpha.version, '0.2.5');
  assert.equal(first.lock.skills.alpha.source, 'catalog');
  assert.equal(first.lock.skills.fresh.namespace, 'skill-forge');
  await sync(null, { projectRoot: first.projectRoot }, ['sync', '--check']);

  // An exact range leaves the newer one out, so the checkout's copy is locked as it always was.
  const pinned = await sync({ alpha: '0.2.0' });
  assert.equal(await pinned.file('alpha'), SKILL('alpha', ' repo'));
  assert.equal(pinned.lock.skills.alpha.source, 'registry');

  for (cloud.mode of ['down', 'bad']) {
    const fallback = await sync({ alpha: '^0.2.0' });
    assert.equal(await fallback.file('alpha'), SKILL('alpha', ' repo'));
    assert.match(fallback.stderr, /this checkout/);
  }
  cloud.mode = 'ok';
  const off = await sync({ alpha: '^0.2.0' }, { env: { SKF_OFFICIAL_SKILLS: 'repo' } });
  assert.equal(await off.file('alpha'), SKILL('alpha', ' repo'));
  assert.equal(off.stderr, '');

  const added = await sync({}, {}, ['project', 'add', 'fresh']);
  assert.match(await text(path.join(added.projectRoot, 'skill-forge.json')), /"fresh": "\^1\.0\.0"/);
});

test('skf sync never goes below the version its lock took from SKF Cloud', async () => {
  const { cloud, sync } = await syncSetup();
  const versions = cloud.versions;
  const wrong = versions.map((version) => ({ ...version, row: { ...version.row, signature: undefined } }));
  const older = [official('alpha', '0.2.4', 'live', { 'SKILL.md': 'older' }), versions[1]];
  const dependencies = { alpha: '^0.2.0', fresh: '^1.0.0' };
  const cache = { XDG_CACHE_HOME: await tempDir('skf-off-cache-') };
  const { projectRoot, lock } = await sync(dependencies, { env: cache });
  for (const [mode, list] of [['down', versions], ['ok', wrong], ['ok', older], ['bad', [official('alpha', '0.2.6', 'live', { 'SKILL.md': 'six' }), versions[1]]]]) {
    Object.assign(cloud, { mode, versions: list });
    await sync(null, { projectRoot }, ['sync', '--check']);
    const kept = await sync(null, { projectRoot });
    assert.deepEqual(kept.lock, lock);
    assert.equal(await kept.file('alpha'), NEW['SKILL.md']);
    assert.equal(await kept.file('fresh'), SKILL('fresh'));
    assert.match(kept.stderr, /alpha stays at the locked 0\.2\.5: /);
  }

  // A copy that no longer matches the lock comes back from the CLI's cache, and without one nothing changes.
  Object.assign(cloud, { mode: 'down', versions });
  await writeFiles(projectRoot, { '.agents/skills/alpha/SKILL.md': 'mine' });
  await assert.rejects(sync(null, { projectRoot }), ({ stderr }) => /"alpha" is locked at 0\.2\.5, and no copy here matches the lock: .*HTTP 503/.test(stderr));
  assert.equal(await text(path.join(projectRoot, '.agents/skills/alpha/SKILL.md')), 'mine');
  assert.deepEqual(JSON.parse(await text(path.join(projectRoot, 'skill-forge.lock.json'))), lock);
  const restored = await sync(null, { projectRoot, env: cache });
  assert.equal(await restored.file('alpha'), NEW['SKILL.md']);

  // The range, a retirement and the setting still take it back.
  cloud.mode = 'ok';
  const narrowed = await sync({ alpha: '0.2.0' }, { projectRoot });
  assert.equal(narrowed.lock.skills.alpha.version, '0.2.0');
  const again = await sync(dependencies, { projectRoot });
  assert.equal(again.lock.skills.alpha.version, '0.2.5');
  const off = await sync({ alpha: '^0.2.0' }, { projectRoot, env: { SKF_OFFICIAL_SKILLS: 'repo' } });
  assert.equal(off.lock.skills.alpha.version, '0.2.0');
});

test('SKF_OFFICIAL_SKILLS=repo works after an install where one skill failed, once, and leaves an edited copy', async () => {
  const good = official('fresh', '1.0.0', 'live', { 'SKILL.md': SKILL('fresh') });
  const base = await mirror([alpha3(), { ...good, row: { ...good.row, signature: alpha3().row.signature } }]);
  const repo = { SKF_OFFICIAL_SKILLS: 'repo' };
  const homeDir = await tempDir('skf-off-home-');
  await install(homeDir, base, { SKF_SKILLS: 'alpha,fresh' });
  assert.equal((await readState(homeDir)).officialSeen, undefined);
  await refresh(homeDir, base, repo);
  assert.equal(await copy(homeDir, 'alpha'), SKILL('alpha', ' repo'));
  await refresh(homeDir, base, repo);
  assert.equal((await readState(homeDir)).refresh.result, 'current');

  const edited = await tempDir('skf-off-home-');
  await install(edited, base);
  await fs.writeFile(path.join(edited, '.claude/skills/alpha/SKILL.md'), 'mine');
  for (const result of ['updated', 'current']) {
    await refresh(edited, base, repo);
    assert.equal((await readState(edited)).refresh.result, result);
    assert.equal(await copy(edited, 'alpha'), 'mine');
  }
});

test('a key is read in hex or in the base64 SKF Cloud logs, and anything else is said', async () => {
  const base = await mirror([alpha3()]);
  for (const key of [rawKey.toString('base64'), rawKey.toString('base64').replace('=', ''), KEY.toUpperCase()]) {
    const homeDir = await tempDir('skf-off-home-');
    await install(homeDir, base, { SKF_OFFICIAL_KEYS: key });
    assert.equal((await readState(homeDir)).versions['skill:alpha'], '0.3.0');
  }
  const out = await install(await tempDir('skf-off-home-'), base, { SKF_OFFICIAL_KEYS: 'not-a-key' });
  assert.match(out, /FAILED SKF_OFFICIAL_KEYS: ignored 1 value\(s\) that are not an Ed25519 public key/);
  assert.doesNotMatch(out, /not-a-key/);
  const { sync } = await syncSetup();
  assert.equal((await sync({ alpha: '^0.2.0' }, { env: { SKF_OFFICIAL_KEYS: rawKey.toString('base64') } })).lock.skills.alpha.version, '0.2.5');
  assert.match((await sync({ alpha: '^0.2.0' }, { env: { SKF_OFFICIAL_KEYS: 'not-a-key' } })).stderr, /ignored 1 value/);
});

test('a row with a line break in a path is not used, signed or not', async () => {
  const files = { 'SKILL.md': 'evil', 'a\nb.md': 'x' };
  const base = await mirror([official('alpha', '0.3.0', 'live', files)]);
  const homeDir = await tempDir('skf-off-home-');
  await install(homeDir, base);
  assert.equal(await copy(homeDir, 'alpha'), SKILL('alpha', ' repo'));
  const { cloud, sync } = await syncSetup();
  cloud.versions = [official('alpha', '0.2.5', 'live', files)];
  assert.equal((await sync({ alpha: '^0.2.0' })).lock.skills.alpha.version, '0.2.0');
});

// --- session-install (skill-forge issue #248, amendment 1) ---

/** Runs session-install as a cloud session does, with nothing but node on the path: { code, out, err }. */
async function sessionInstall(homeDir, base, name, extra = {}) {
  const env = envFor(homeDir, base, { CLAUDE_CODE_REMOTE: 'true', PATH: await tempDir('skf-off-path-'), ...extra });
  try {
    return { code: 0, out: (await run(process.execPath, [CLOUD, 'session-install', name], { env })).stdout, err: '' };
  } catch (error) {
    return { code: error.code, out: error.stdout, err: error.stderr };
  }
}
const COMMIT = 'c'.repeat(40);

test('a session install takes a public skill from SKF Cloud, with no git and no token', async () => {
  const files = { 'SKILL.md': SKILL('beta', ' new'), 'scripts/run.sh': '#!/bin/sh\n' };
  const clip = SKILL('clip');
  const base = await mirror([official('beta', '0.1.0', 'superseded', { 'SKILL.md': SKILL('beta') }), official('beta', '0.2.0', 'live', files, { commit: COMMIT })]);
  const catalog = JSON.parse(await fs.readFile(path.join(base, 'catalog/skills.json'), 'utf8'));
  catalog.skills.push({ name: 'clip', namespace: 'acme', short_name: 'clip', version: '1.0.0', official: false, status: 'live', source: 'github:acme/skills', path: 'skills/clip', commit: COMMIT, license: 'MIT', files: { 'SKILL.md': hash(clip) } });
  await writeFiles(base, { 'catalog/skills.json': JSON.stringify(catalog), [`github/acme/skills/${COMMIT}/skills/clip/SKILL.md`]: clip });
  for (const [name, short, version, want, marked] of [
    ['beta', 'beta', '0.2.0', files, { version: '0.2.0', ref: COMMIT }],
    ['skill-forge/beta', 'beta', '0.2.0', files, { version: '0.2.0', ref: COMMIT }],
    ['clip', 'clip', '1.0.0', { 'SKILL.md': clip }, { version: '1.0.0' }],
    ['acme/clip', 'clip', '1.0.0', { 'SKILL.md': clip }, { version: '1.0.0' }]
  ]) {
    const homeDir = await tempDir('skf-off-home-');
    const { code, out, err } = await sessionInstall(homeDir, base, name);
    assert.deepEqual([code, out, err], [0, `installed ${short} ${version}: session install, not declared\n`, ''], name);
    for (const [rel, body] of Object.entries(want)) assert.equal(await copy(homeDir, short, rel), body, `${name} ${rel}`);
    const { at, ...marker } = JSON.parse(await copy(homeDir, short, '.skf-session-install'));
    assert.deepEqual(marker, marked, name);
    assert.equal(await text(path.join(homeDir, '.claude/skill-forge/state.json')), null);
  }
});

test('a session install of a public skill that cannot be done writes nothing and says why in one line', async () => {
  const files = { 'SKILL.md': SKILL('beta') };
  const live = (extra) => [official('beta', '0.1.0', 'live', files, extra)];
  const damaged = live();
  damaged[0].text.files['SKILL.md'].content = Buffer.from('other').toString('base64');
  const cases = [
    ['unknown', [], {}, /not in the SKF Cloud catalog$/],
    ['not signed', live({ signature: null }), {}, /not signed with a key/],
    ['wrong signature', live({ signature: Buffer.alloc(64).toString('base64') }), {}, /wrong signature/],
    ['retired', [official('beta', '0.1.0', 'superseded', files), official('beta', '0.2.0', 'retired', files, { replaced_by: 'alpha' })], {}, /retired in the SKF Cloud catalog; replaced by alpha/],
    ['no live version', [official('beta', '0.1.0', 'superseded', files)], {}, /no live version/],
    ['workstation-only', live({ tags: ['workstation-only'] }), {}, /workstation-only/],
    ['damaged', damaged, {}, /hash mismatch|does not match/],
    ['catalog off', live(), { SKF_CATALOG: '0' }, /SKF_CATALOG=0/],
    ['official skills off', live(), { SKF_OFFICIAL_SKILLS: 'repo' }, /SKF_OFFICIAL_SKILLS=repo/],
    ['catalog down', live(), { SKF_CATALOG_URL: 'http://127.0.0.1:9' }, /catalog could not be read: /]
  ];
  for (const [label, versions, env, why] of cases) {
    const homeDir = await tempDir('skf-off-home-');
    const { code, out, err } = await sessionInstall(homeDir, await mirror(versions), 'beta', env);
    assert.deepEqual([code, out], [1, ''], label);
    assert.match(err.trim(), why, label);
    assert.equal(err.trim().split('\n').length, 1, label);
    assert.deepEqual(await fs.readdir(path.join(homeDir, '.claude/skills')).catch(() => []), [], label);
    assert.deepEqual(await fs.readdir(path.join(homeDir, '.claude/skill-forge')).catch(() => []), [], label);
  }
  // A third-party file that is not the one the catalog pinned.
  const base = await mirror([]);
  await writeFiles(base, {
    'catalog/skills.json': JSON.stringify({ v: 1, skills: [{ name: 'clip', namespace: 'acme', short_name: 'clip', version: '1.0.0', official: false, status: 'live', source: 'github:acme/skills', path: 'skills/clip', commit: COMMIT, license: 'MIT', files: { 'SKILL.md': hash(SKILL('clip')) } }] }),
    [`github/acme/skills/${COMMIT}/skills/clip/SKILL.md`]: 'changed\n'
  });
  const homeDir = await tempDir('skf-off-home-');
  assert.match((await sessionInstall(homeDir, base, 'clip')).err, /^clip not installed: hash mismatch\n$/);
  assert.equal(await copy(homeDir, 'clip'), null);
});
