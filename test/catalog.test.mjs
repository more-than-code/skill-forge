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

// `skf sync` and `project add` with the SKF Cloud catalog (spec #190), served by a local stand-in for SKF Cloud and
// raw.githubusercontent.com: a name the registry lacks is vendored from its author's repo at the pinned commit and
// locked as source "catalog"; the registry wins a name both have.

const run = promisify(execFile);
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'cli.js');
const PIN1 = '1'.repeat(40);
const PIN2 = '2'.repeat(40);
const DEMO = '---\nname: demo-skill\ndescription: Demo.\n---\n\n# Demo\n';
const POSTIZ = '---\nname: postiz\ndescription: Post to social media.\n---\nPostiz.\n';
const v1 = { 'SKILL.md': POSTIZ, LICENSE: 'AGPL' };
const v2 = { 'SKILL.md': `${POSTIZ}v2\n`, LICENSE: 'AGPL', 'references/api.md': 'API\n', 'notes #1?.md': 'escaped\n' };
const hash = (text) => `sha256-${crypto.createHash('sha256').update(text).digest('base64')}`;
const row = (version, status, commit, files, extra = {}) => ({
  name: 'postiz', version, official: false, status, source: 'github:gitroomhq/postiz-agent', path: 'skills/postiz', commit,
  license: 'AGPL-3.0', tags: ['marketing'], files: Object.fromEntries(Object.entries(files).map(([rel, text]) => [rel, hash(text)])), ...extra
});

const tempDirs = [];
const servers = [];
async function tempDir(prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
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

/** A stand-in SKF Cloud catalog plus raw file host; state.rows and state.status can change between calls. */
async function catalogServer(rows) {
  const state = { rows, status: 200, raw: { [PIN1]: v1, [PIN2]: v2 }, rawCalls: 0 };
  const server = http.createServer((req, res) => {
    if (req.url === '/catalog/v1/skills') {
      if (state.status !== 200) return res.writeHead(state.status).end();
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ v: 1, skills: state.rows }));
    }
    const match = /^\/raw\/(?:gitroomhq\/postiz-agent|acme\/tools)\/([0-9a-f]{40})\/skills\/postiz\/(.+)$/.exec(req.url);
    const body = match && state.raw[match[1]]?.[decodeURIComponent(match[2])];
    if (body === undefined) return res.writeHead(404).end();
    state.rawCalls += 1;
    return res.writeHead(200).end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { state, url: `http://127.0.0.1:${server.address().port}` };
}

async function fixture(rows) {
  const root = await tempDir('skf-catalog-root-');
  await fs.mkdir(path.join(root, 'inventory', 'skills'), { recursive: true });
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1, skills: [], managedAgents: [], managedSubagents: [], managedHooks: []
  }, null, 2)}\n`);
  const cloud = await catalogServer(rows);
  const env = {
    ...process.env, SKILL_FORGE_ROOT: root, SKF_CATALOG_URL: cloud.url, SKF_CATALOG_RAW: `${cloud.url}/raw`,
    XDG_CACHE_HOME: await tempDir('skf-catalog-cache-'), SKF_NO_HOME: '1'
  };
  delete env.SKF_CATALOG;
  const write = run('node', [CLI, 'skill', 'write', 'demo-skill', '--set-version', '0.1.0'], { cwd: root, env });
  write.child.stdin.end(DEMO);
  await write;
  const projectRoot = await tempDir('skf-catalog-project-');
  const inProject = (args, extra = {}) => {
    const all = { ...env, ...extra };
    for (const [key, value] of Object.entries(all)) if (value === undefined) delete all[key];
    return run('node', [CLI, ...args], { cwd: projectRoot, env: all });
  };
  await inProject(['project', 'init']);
  const manifestPath = path.join(projectRoot, 'skill-forge.json');
  return {
    cloud, projectRoot, inProject,
    async setDependencies(dependencies) {
      const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
      manifest.skills.dependencies = dependencies;
      await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    },
    readLock: async () => JSON.parse(await fs.readFile(path.join(projectRoot, 'skill-forge.lock.json'), 'utf8')),
    read: (rel) => fs.readFile(path.join(projectRoot, rel), 'utf8'),
    exists: (rel) => fs.lstat(path.join(projectRoot, rel)).then(() => true, () => false)
  };
}

test('project add and sync vendor a catalog skill from its author\'s repo and lock it as source "catalog"', async () => {
  const fx = await fixture([row('0.1.0', 'superseded', PIN1, v1), row('0.2.0', 'live', PIN2, v2)]);
  const { stdout: added } = await fx.inProject(['project', 'add', 'postiz', 'demo-skill']);
  assert.match(added, /\+ postiz \^0\.2\.0 \(tags: marketing\)/);
  await fx.inProject(['sync']);
  assert.equal(await fx.read('.agents/skills/postiz/SKILL.md'), v2['SKILL.md']);
  assert.equal(await fx.read('.claude/skills/postiz/references/api.md'), 'API\n');
  assert.equal(await fx.read('.agents/skills/postiz/notes #1?.md'), 'escaped\n', 'a file name with # and ? is fetched escaped');
  const lock = await fx.readLock();
  assert.equal(lock.skills.postiz.source, 'catalog');
  assert.equal(lock.skills.postiz.version, '0.2.0');
  assert.equal(lock.skills.postiz.commit, PIN2);
  assert.match(lock.skills.postiz.integrity, /^sha256-/);
  assert.equal(lock.skills['demo-skill'].source, 'registry');

  // The check reuses the cached copy (no file fetched again) and reports the catalog source.
  const calls = fx.cloud.state.rawCalls;
  assert.match((await fx.inProject(['sync', '--check'])).stdout, /in sync/);
  assert.equal(fx.cloud.state.rawCalls, calls);
  const status = JSON.parse((await fx.inProject(['project', 'status', '--json'])).stdout);
  assert.deepEqual(status.skills.find((skill) => skill.name === 'postiz'), { name: 'postiz', version: '0.2.0', source: 'catalog', state: 'clean' });

  // Dropping the dependency prunes the vendored copy, as for a registry skill.
  await fx.setDependencies({ 'demo-skill': '^0.1.0' });
  await assert.rejects(fx.inProject(['sync', '--check']), /no longer in the profile/);
  await fx.inProject(['sync']);
  assert.equal(await fx.exists('.agents/skills/postiz'), false);
});

test('a range picks the highest catalog version inside it, superseded included; a new live version makes the lock stale', async () => {
  const fx = await fixture([row('0.1.0', 'superseded', PIN1, v1), row('0.2.0', 'live', PIN2, v2)]);
  await fx.setDependencies({ postiz: '~0.1.0' });
  await fx.inProject(['sync']);
  assert.equal(await fx.read('.agents/skills/postiz/SKILL.md'), v1['SKILL.md']);
  assert.equal((await fx.readLock()).skills.postiz.commit, PIN1);

  await fx.setDependencies({ postiz: '^0.2.0' });
  await assert.rejects(fx.inProject(['sync', '--check']), /stale/);
  await fx.inProject(['sync']);
  assert.equal((await fx.readLock()).skills.postiz.version, '0.2.0');

  await fx.setDependencies({ postiz: '^1.0.0' });
  await assert.rejects(fx.inProject(['sync']), /postiz" has no SKF Cloud catalog version in range \^1\.0\.0; the catalog has 0\.1\.0, 0\.2\.0/);
});

test('the registry wins a name both have; retired, tampered and unreadable catalog rows refuse', async () => {
  const demoRow = { ...row('9.0.0', 'live', PIN2, v2), name: 'demo-skill' };
  const fx = await fixture([demoRow, row('0.1.0', 'retired', PIN1, v1, { replaced_by: 'social-posts' })]);
  await fx.setDependencies({ 'demo-skill': '^0.1.0' });
  await fx.inProject(['sync']);
  assert.equal((await fx.readLock()).skills['demo-skill'].source, 'registry');
  assert.equal(await fx.read('.agents/skills/demo-skill/SKILL.md'), DEMO);

  await fx.setDependencies({ postiz: '^0.1.0' });
  await assert.rejects(fx.inProject(['sync']), /postiz" is retired in the SKF Cloud catalog; it was replaced by social-posts/);
  // Retiring stops every version: an older superseded version inside the range does not install either.
  fx.cloud.state.rows = [row('0.1.0', 'superseded', PIN1, v1), row('0.1.1', 'retired', PIN2, v2, { replaced_by: 'social-posts' })];
  await assert.rejects(fx.inProject(['sync']), /postiz" is retired in the SKF Cloud catalog/);

  await fx.setDependencies({ postiz: '^0.2.0' });
  fx.cloud.state.rows = [{ ...row('0.2.0', 'live', PIN2, v2), files: { ...row('0.2.0', 'live', PIN2, v2).files, 'SKILL.md': hash('other') } }];
  await assert.rejects(fx.inProject(['sync']), /postiz: SKILL\.md does not match the catalog's hash/);
  assert.equal(await fx.exists('.agents/skills/postiz'), false);

  fx.cloud.state.status = 503;
  await assert.rejects(fx.inProject(['sync']), /"postiz" is not an installable registry skill, and could not read the SKF Cloud catalog .*HTTP 503/);
  const { stdout } = await fx.inProject(['project', 'add', 'demo-skill']);
  assert.match(stdout, /\+ demo-skill/, 'a registry name needs no catalog');
});

// Full names (spec skill-forge-cloud#122, part B): <namespace>/<short name>, installed in the short name's folder.
const named = (version, status, commit, files, name, extra = {}) => ({ ...row(version, status, commit, files), name, namespace: name.includes('/') ? name.split('/')[0] : 'gitroomhq', short_name: 'postiz', ...extra });

test('a skill declared by its full name is installed in its short folder, and the lock records its namespace', async () => {
  const fx = await fixture([named('0.1.0', 'superseded', PIN1, v1, 'gitroomhq/postiz'), named('0.2.0', 'live', PIN2, v2, 'gitroomhq/postiz')]);
  const { stdout } = await fx.inProject(['project', 'add', 'gitroomhq/postiz']);
  assert.match(stdout, /\+ gitroomhq\/postiz \^0\.2\.0/);
  assert.match(stdout, /note: gitroomhq\/postiz is a full name\. A Skill Forge CLI from before full names stops with an error/);
  await fx.inProject(['sync']);
  assert.equal(await fx.read('.agents/skills/postiz/SKILL.md'), v2['SKILL.md']);
  assert.equal(await fx.exists('.agents/skills/gitroomhq'), false);
  const lock = await fx.readLock();
  assert.deepEqual(Object.keys(lock.skills), ['postiz']);
  assert.equal(lock.skills.postiz.namespace, 'gitroomhq');
  assert.match((await fx.inProject(['sync', '--check'])).stdout, /in sync/);

  // Its short name alone means nothing: the error gives the name to use, for sync and for project add.
  await fx.setDependencies({ postiz: '^0.2.0' });
  await assert.rejects(fx.inProject(['sync']), /"postiz" is not an installable registry skill\. The SKF Cloud catalog has gitroomhq\/postiz: declare it by its full name/);
  await fx.setDependencies({});
  await assert.rejects(fx.inProject(['project', 'add', 'postiz']), /The SKF Cloud catalog has gitroomhq\/postiz: add it by its full name/);

  // A local skill in the same folder is refused.
  const manifest = JSON.parse(await fx.read('skill-forge.json'));
  manifest.skills = { ...manifest.skills, dependencies: { 'gitroomhq/postiz': '^0.2.0' }, local: { postiz: 'my/postiz' } };
  await fs.writeFile(path.join(fx.projectRoot, 'skill-forge.json'), JSON.stringify(manifest));
  await assert.rejects(fx.inProject(['sync']), /"postiz" is declared as both a dependency and a local skill/);
});

test('both spellings of a name are one skill under both ranges; short declarations leave the lock as it was', async () => {
  const rows = [named('0.1.0', 'superseded', PIN1, v1, 'postiz'), named('0.2.0', 'live', PIN2, v2, 'postiz')];
  const fx = await fixture(rows);
  await fx.setDependencies({ postiz: '~0.1.0', 'gitroomhq/postiz': '^0.1.0', 'skill-forge/demo-skill': '^0.1.0', 'demo-skill': '^0.1.0' });
  await fx.inProject(['sync']);
  let lock = await fx.readLock();
  assert.equal(lock.skills.postiz.version, '0.1.0');
  assert.equal(lock.skills.postiz.namespace, 'gitroomhq');
  assert.equal(lock.skills['demo-skill'].namespace, 'skill-forge');
  assert.equal(await fx.read('.agents/skills/demo-skill/SKILL.md'), DEMO);

  // An answer from before full names (no namespace) and one with them give the same lock, with no namespace in it.
  await fx.setDependencies({ postiz: '^0.2.0', 'demo-skill': '^0.1.0' });
  fx.cloud.state.rows = [row('0.2.0', 'live', PIN2, v2)];
  await fx.inProject(['sync']);
  lock = await fx.readLock();
  assert.equal(Object.values(lock.skills).some((entry) => 'namespace' in entry), false);
  fx.cloud.state.rows = rows;
  assert.match((await fx.inProject(['sync', '--check'])).stdout, /in sync/);

  // project add keeps the spelling the manifest has.
  await fx.setDependencies({ 'gitroomhq/postiz': '~0.1.0' });
  await fx.inProject(['project', 'add', 'postiz']);
  assert.deepEqual(JSON.parse(await fx.read('skill-forge.json')).skills.dependencies, { 'gitroomhq/postiz': '^0.2.0' });
});

test('two skills with one short name are an error naming both, and an unknown full name never falls back', async () => {
  const acme = named('0.2.0', 'live', PIN2, v2, 'acme/postiz', { source: 'github:acme/tools' });
  const fx = await fixture([named('0.1.0', 'live', PIN1, v1, 'postiz'), acme, { ...acme, name: 'acme/demo-skill' }]);
  await fx.setDependencies({ postiz: '^0.1.0', 'acme/postiz': '^0.2.0' });
  await assert.rejects(fx.inProject(['sync']), /"gitroomhq\/postiz" \(skill-forge\.json\) and "acme\/postiz" \(skill-forge\.json\) are different skills with the same short name/);
  assert.equal(await fx.exists('.agents/skills/postiz'), false);

  await fx.setDependencies({ 'demo-skill': '^0.1.0', 'acme/demo-skill': '^0.2.0' });
  await assert.rejects(fx.inProject(['sync']), /"skill-forge\/demo-skill" .* and "acme\/demo-skill" .* are different skills/);

  await fx.setDependencies({ 'other/demo-skill': '^0.1.0' });
  await assert.rejects(fx.inProject(['sync']), /Skill "other\/demo-skill" is not an installable registry skill/);
  await fx.setDependencies({ 'other/demo-skill': '^0.1.0', 'demo-skill': '^0.1.0' });
  await assert.rejects(fx.inProject(['sync']), /Skill "other\/demo-skill" is not an installable registry skill/);

  await fx.setDependencies({ postiz: '^0.1.0' });
  await assert.rejects(fx.inProject(['project', 'add', 'acme/postiz']), /"acme\/postiz" has the same short name as "postiz", which is already declared/);
});

test('a $HOME copy of another skill with the same short name is reported and never stands in for this repo\'s', async () => {
  const acme = named('0.2.0', 'live', PIN2, v2, 'acme/postiz', { source: 'github:acme/tools' });
  const fx = await fixture([named('0.1.0', 'live', PIN1, v1, 'postiz'), acme]);
  const home = await tempDir('skf-catalog-user-');
  const withHome = { HOME: home, SKF_NO_HOME: undefined };
  await run('git', ['init', '-q'], { cwd: fx.projectRoot });
  await fs.copyFile(path.join(fx.projectRoot, 'skill-forge.json'), path.join(home, 'skill-forge.json'));
  const setHome = async (dependencies) => {
    const file = path.join(home, 'skill-forge.json');
    await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), skills: { dependencies, shims: ['claude-code'] } }));
    await fx.inProject(['home', 'sync'], withHome);
  };
  await setHome({ postiz: '^0.1.0' });
  const manifest = JSON.parse(await fx.read('skill-forge.json'));
  const declare = (dependencies) => fs.writeFile(path.join(fx.projectRoot, 'skill-forge.json'), JSON.stringify({ ...manifest, generated: 'ignored', skills: { ...manifest.skills, dependencies, shims: ['claude-code'] } }));

  // The same skill in its other spelling is provided by $HOME, so the repo needs no copy.
  await declare({ 'gitroomhq/postiz': '^0.1.0' });
  await fx.inProject(['sync'], withHome);
  assert.equal(await fx.exists('.agents/skills/postiz'), false);

  await declare({ 'acme/postiz': '^0.2.0' });
  await fx.inProject(['sync'], withHome);
  assert.equal(await fx.read('.agents/skills/postiz/SKILL.md'), v2['SKILL.md']);
  await assert.rejects(fx.inProject(['sync', '--check'], withHome), /\$HOME has another skill named postiz \(postiz@0\.1\.0\), not this repo's acme\/postiz/);

  // $HOME moving to the repo's skill settles it.
  await setHome({ 'acme/postiz': '^0.2.0' });
  await fx.inProject(['sync'], withHome);
  assert.equal(await fx.exists('.agents/skills/postiz'), false);
});
