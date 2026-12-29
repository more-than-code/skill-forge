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

// The pack (issue #271, skill-forge-cloud issue #268): a thread start asks SKF Cloud once for everything only it holds
// for the project, installs from it what the separate routes give, and keeps a signed copy.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const REF = 'a'.repeat(40);
const TOKEN = `skfi_${'t'.repeat(43)}`;
const DAY = 24 * 60 * 60 * 1000;
const SKILL = (name, text = '') => `---\nname: ${name}\ndescription: ${name} skill.\n---\n${name}.${text}\n`;
const hash = (text) => `sha256-${crypto.createHash('sha256').update(text).digest('base64')}`;
const hex = (text) => crypto.createHash('sha256').update(text).digest('hex');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const rawKey = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const KEY = rawKey.toString('hex');
const KEY_ID = hex(rawKey).slice(0, 16);
const sign = (text) => crypto.sign(null, Buffer.from(text), privateKey).toString('base64');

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
const exists = (file) => fs.lstat(file).then(() => true, () => false);

let mirrored;
/** A registry with alpha. */
const mirror = () => (mirrored ??= (async () => {
  const root = await tempDir('skf-pack-reg-');
  await writeFiles(root, { 'inventory/skills/alpha/SKILL.md': SKILL('alpha') });
  await fs.mkdir(path.join(root, 'bin'));
  await fs.copyFile(CLOUD, path.join(root, 'bin/skf-cloud.mjs'));
  await fs.writeFile(path.join(root, 'registry.json'), JSON.stringify({
    name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1,
    skills: [{ type: 'skill', name: 'alpha', version: '0.1.0', scope: 'custom', path: 'inventory/skills/alpha', installable: true, tags: [] }],
    managedAgents: [], managedSubagents: [], managedHooks: [], instructionVariants: []
  }));
  await run('node', [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
  const base = await tempDir('skf-pack-base-');
  await fs.symlink(root, path.join(base, REF));
  return base;
})());

const filesOf = (files) => Object.fromEntries(Object.entries(files).map(([rel, body]) => [rel, { integrity: hash(body), content: Buffer.from(body).toString('base64') }]));
const hashesOf = (files) => Object.fromEntries(Object.entries(files).map(([rel, body]) => [rel, hash(body)]));

/**
 * One environment and its SKF Cloud. `cloud.routes()` is what the separate routes answer; the pack is made of the same
 * answers. `cloud.pack` is how the pack route behaves: 'on', a status, 'hang', or text to answer with. `cloud.down` is
 * how every route does: null, 'hang' or 'refuse'. `cloud.asked`: the requests of the last run.
 */
async function world() {
  const base = await mirror();
  const homeDir = await tempDir('skf-pack-home-');
  const reposDir = await tempDir('skf-pack-repos-');
  const git = await tempDir('skf-pack-git-');
  const shared = await tempDir('skf-pack-shared-');
  const cloud = {
    asked: [], pack: 'on', down: null, days: 7, issuedAt: null, omit: [], wrap: (pack) => pack,
    settings: { work_gate: 'warn', dd_project_id: 'prj_1', hidden_connectors: ['Vercel'] },
    list: [], rules: [], demo: SKILL('demo'), cv: SKILL('cv'),
    /** The project gets its skills, a rule and settings. */
    fill() {
      Object.assign(cloud, { list: ['alpha', 'demo', 'tiny/cv'], rules: [{ name: 'tiny/tone', version: '0.1.0', text: '# Tone\nBe brief.\n', replaces: '' }] });
    },
    catalog() {
      const files = hashesOf({ 'SKILL.md': cloud.demo });
      return [{ name: 'demo', namespace: 'skill-forge', short_name: 'demo', version: '1.0.0', official: true, status: 'live', tags: [], files, stored: true, key_id: KEY_ID,
        signature: sign(['skf-skill-v1', 'skill-forge/demo', '1.0.0', 'live', `${files['SKILL.md']} SKILL.md`, ''].join('\n')) }];
    },
    routes() {
      const cv = { 'SKILL.md': cloud.cv, 'references/a 100%.md': 'notes\n' };
      return {
        '/ingest/v1/project-skills': { status: 200, etag: `"${hex(JSON.stringify([cloud.list, cloud.rules, cloud.settings])).slice(0, 32)}"`, body: { v: 1, project: { id: 'p1', name: 'Demo' }, skills: cloud.list.map((name) => ({ name })),
          rules: [], rule_states: [], rules_chosen: false, excluded: [], org_rules: cloud.rules.map(({ text, ...rule }) => ({ ...rule, sha256: hex(text) })), settings: cloud.settings } },
        '/skills/v1/org': { status: 200, body: { v: 1, names: ['tiny'], skills: [{ name: 'tiny/cv', short_name: 'cv', version: '0.1.0', status: 'live', files: hashesOf(cv) }] } },
        '/skills/v1/org-rules': { status: 200, body: { v: 1, rules: cloud.rules.map((rule) => ({ ...rule, sha256: hex(rule.text), fits: '', skip: '' })) } },
        ...(cloud.list.includes('tiny/cv') ? { '/skills/v1/org/cv/0.1.0': { status: 200, body: { v: 1, name: 'tiny/cv', version: '0.1.0', files: filesOf(cv) } } } : {}),
        '/catalog/v1/skills/skill-forge/demo/1.0.0': { status: 200, body: { v: 1, name: 'skill-forge/demo', version: '1.0.0', files: filesOf({ 'SKILL.md': cloud.demo }) } }
      };
    },
    signed(token = TOKEN) {
      const issued = cloud.issuedAt ?? Date.now();
      const answers = Object.fromEntries(Object.entries(cloud.routes()).filter(([route]) => !cloud.omit.includes(route) && (cloud.list.includes('demo') || !route.startsWith('/catalog/'))));
      const pack = JSON.stringify(cloud.wrap({ v: 1, issued_at: new Date(issued).toISOString(), expires_at: new Date(issued + cloud.days * DAY).toISOString(),
        for: { token: hex(`skf-pack-v1\0${token}`), repository: null }, answers, catalog: cloud.list.includes('demo') ? cloud.catalog() : [], omitted: cloud.omit }));
      return { v: 1, pack, signature: sign(`skf-pack-v1\n${pack}`), key_id: KEY_ID };
    },
    etag: () => `"${hex(JSON.stringify([cloud.routes(), cloud.days])).slice(0, 32)}"`
  };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      cloud.asked.push(`${req.method} ${req.url}`);
      const send = (status, value, etag) => res.writeHead(status, { 'content-type': 'application/json', ...(etag ? { etag } : {}) }).end(status === 304 ? undefined : typeof value === 'string' ? value : JSON.stringify(value));
      if (cloud.down === 'hang') return;
      if (cloud.down === 'refuse') return req.socket.destroy();
      if (req.url === '/catalog/v1/skills') return send(200, { v: 1, skills: cloud.catalog() });
      if (req.url === '/ingest/v1/pack') {
        cloud.ifNoneMatch = req.headers['if-none-match'] ?? null;
        if (cloud.pack === 'hang') return;
        if (cloud.pack === 'on') return cloud.ifNoneMatch === cloud.etag() ? send(304, '', cloud.etag()) : send(200, cloud.signed(), cloud.etag());
        return typeof cloud.pack === 'number' ? send(cloud.pack, { error: 'x' }) : send(200, cloud.pack);
      }
      if (req.method === 'POST') return send(200, { status: 'applied', accepted: 1, duplicates: 0, rejected: [] });
      const answer = cloud.routes()[req.url];
      return answer ? send(answer.status, answer.body, answer.etag) : send(404, { error: 'not_found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const url = `http://127.0.0.1:${server.address().port}`;
  const own = path.join(homeDir, '.claude/skill-forge/pack.json');
  const w = {
    homeDir, cloud, own, shared,
    folder: path.join(shared, '.skill-forge'),
    async skf(args, extra = {}, script = CLOUD) {
      const env = { ...process.env, HOME: homeDir, SKF_BASE: base, SKF_REF: REF, SKF_SKILLS: '', SKF_DEFAULT_SKILLS: '0', SKF_REPOS_DIR: reposDir, SKF_REGISTRY_GIT: git, SKF_MAIN_SHA: REF,
        SKF_CLOUD_URL: url, SKF_CLOUD_TOKEN: TOKEN, SKF_CATALOG_URL: url, SKF_OFFICIAL_KEYS: KEY, SKF_CATALOG: undefined, SKF_CATALOG_RAW: undefined, SKF_OFFICIAL_SKILLS: undefined,
        SKF_SHARED_DIR: shared, SKF_PROJECT_SKILLS: undefined, SKF_DEADLINE_MS: undefined, HTTPS_PROXY: undefined, https_proxy: undefined, ...w.env, ...extra };
      for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
      cloud.asked = [];
      return (await run('node', [script, ...args], { env })).stdout;
    },
    install: (extra) => w.skf(['install'], extra),
    /** A thread start; the context the agent gets. */
    start: async (extra, script) => JSON.parse((await w.skf(['install', '--refresh', '--hook'], extra, script)) || '{}').hookSpecificOutput?.additionalContext ?? '',
    /** The names in the shared folder once `ready` holds; a start does not wait for what it writes there. */
    async packs(ready = (names) => names.length > 0) {
      let names;
      for (let i = 0; i < 100; i++) {
        names = (await fs.readdir(w.folder).catch(() => [])).sort();
        if (ready(names)) return names;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return assert.fail(`the shared folder has ${names}`);
    },
    /** Another thread of the same project: a new home, set up while SKF Cloud was up, and the same shared folder. */
    async another() {
      const next = await world();
      next.cloud.fill();
      next.env = { SKF_SHARED_DIR: shared };
      next.shared = shared;
      next.folder = w.folder;
      next.cloud.list = [];
      await next.install({ SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined });
      return next;
    },
    reads: () => cloud.asked.filter((entry) => entry.startsWith('GET ')).sort(),
    state: async () => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/skill-forge/state.json'), 'utf8')),
    log: () => fs.readFile(path.join(homeDir, 'skf-setup.log'), 'utf8'),
    /** Every file under ~/.claude but logs and the pack, with the home folder and the times taken out. */
    async tree() {
      const root = path.join(homeDir, '.claude');
      const found = {};
      for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
        const file = path.join(entry.parentPath, entry.name);
        const rel = path.relative(root, file);
        if (!entry.isFile() || rel.endsWith('.log') || rel === 'skill-forge/pack.json') continue;
        let text = await fs.readFile(file, 'utf8');
        if (rel === 'skill-forge/state.json') text = JSON.stringify({ ...JSON.parse(text), pack: undefined }, null, 1);
        found[rel] = text.replaceAll(homeDir, '<home>').replaceAll(reposDir, '<repos>').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>');
      }
      return found;
    }
  };
  return w;
}

const ONE_REQUEST = ['GET /catalog/v1/skills', 'GET /ingest/v1/pack'];

test('a start with the pack installs byte for byte what the routes give, in one request', async () => {
  const [packed, routed] = [await world(), await world()];
  routed.cloud.pack = 404;
  for (const w of [packed, routed]) {
    await w.install();
    w.cloud.fill();
    await w.start();
  }
  assert.deepEqual(packed.reads(), ONE_REQUEST);
  assert.ok(routed.reads().length > 5, `the routes: ${routed.reads()}`);
  const tree = await packed.tree();
  assert.deepEqual(tree, await routed.tree());
  for (const rel of ['skills/alpha/SKILL.md', 'skills/demo/SKILL.md', 'skills/cv/SKILL.md', 'skills/cv/references/a 100%.md']) assert.ok(tree[rel], rel);
  assert.ok(Object.values(tree).some((text) => text.includes('Be brief.')), 'the organization rule');
  assert.match(tree['settings.json'], /mcp__Vercel/);

  const state = await packed.state();
  assert.deepEqual({ ...state.pack, issuedAt: undefined, expiresAt: undefined }, { source: 'cloud', issuedAt: undefined, expiresAt: undefined, etag: packed.cloud.etag() });
  assert.equal(Date.parse(state.pack.expiresAt) - Date.parse(state.pack.issuedAt), 7 * DAY);
  assert.equal((await routed.state()).pack, undefined);
  assert.equal(await exists(routed.own), false);
  assert.ok(!(await packed.log()).includes(JSON.parse(await fs.readFile(packed.own, 'utf8')).signature), 'the pack is not logged');
});

test('the next start asks with the kept pack\'s ETag and works from it, until that is due for renewal', async () => {
  const w = await world();
  await w.install();
  w.cloud.fill();
  await w.start();
  const kept = await fs.readFile(w.own, 'utf8');
  await fs.rm(path.join(w.homeDir, '.claude/skills/cv'), { recursive: true });
  await w.start();
  assert.equal(w.cloud.ifNoneMatch, w.cloud.etag());
  assert.deepEqual(w.reads(), ONE_REQUEST);
  assert.equal(await fs.readFile(w.own, 'utf8'), kept, 'nothing to write');
  assert.equal(await fs.readFile(path.join(w.homeDir, '.claude/skills/cv/SKILL.md'), 'utf8'), SKILL('cv'), 'a missing file comes back from the kept pack');

  w.cloud.cv = SKILL('cv', ' changed');
  await w.start();
  assert.equal(await fs.readFile(path.join(w.homeDir, '.claude/skills/cv/SKILL.md'), 'utf8'), SKILL('cv', ' changed'));

  // A day old, or a quarter of its life when that is shorter: asked for whole.
  for (const [days, age] of [[7, DAY], [2, DAY / 2]]) {
    Object.assign(w.cloud, { days, issuedAt: Date.now() - age - 60000 });
    await fs.writeFile(w.own, JSON.stringify({ ...w.cloud.signed(), etag: w.cloud.etag() }));
    w.cloud.issuedAt = null;
    await w.start();
    assert.equal(w.cloud.ifNoneMatch, null, `${days} days`);
    assert.ok(Date.now() - Date.parse((await w.state()).pack.issuedAt) < 60000);
  }
});

test('only a pack that is signed, this environment\'s and has a life is kept; a live one is used all the same', async () => {
  const w = await world();
  await w.install();
  w.cloud.fill();
  const cases = {
    'no signature': () => ({ ...w.cloud.signed(), signature: '', key_id: '' }),
    'a changed byte': () => { const signed = w.cloud.signed(); return { ...signed, pack: signed.pack.replace('"p1"', '"p2"') }; },
    'another token\'s': () => w.cloud.signed(`skfi_${'x'.repeat(43)}`),
    'the age setting at 0': () => { w.cloud.days = 0; return w.cloud.signed(); }
  };
  for (const [what, make] of Object.entries(cases)) {
    await fs.rm(path.join(w.homeDir, '.claude/skills/cv'), { recursive: true, force: true });
    w.cloud.pack = JSON.stringify(make());
    await w.start();
    assert.equal(await exists(w.own), false, what);
    assert.equal(await exists(path.join(w.homeDir, '.claude/skills/cv/SKILL.md')), true, what);
  }
  Object.assign(w.cloud, { pack: 'on', days: 7 });
  await w.start();
  assert.equal(await exists(w.own), true);
  w.cloud.days = 0;
  await w.start();
  assert.equal(await exists(w.own), false, 'turned off: the copy goes');
});

test('a text the pack left out is asked for by its own route', async () => {
  const w = await world();
  await w.install();
  w.cloud.fill();
  w.cloud.omit = ['/skills/v1/org/cv/0.1.0'];
  await w.start();
  assert.deepEqual(w.reads(), [...ONE_REQUEST, 'GET /skills/v1/org/cv/0.1.0']);
  assert.equal(await exists(path.join(w.homeDir, '.claude/skills/cv/SKILL.md')), true);
});

test('text in a pack gets the same hash check as text from a route', async () => {
  const w = await world();
  await w.install();
  w.cloud.fill();
  w.cloud.wrap = (pack) => {
    pack.answers['/skills/v1/org/cv/0.1.0'].body.files['SKILL.md'].content = Buffer.from('changed').toString('base64');
    return pack;
  };
  await w.start();
  assert.equal(await exists(path.join(w.homeDir, '.claude/skills/cv')), false);
  assert.match(await w.log(), /hash mismatch/);
});

for (const [what, pack] of [['no such route', 404], ['a server error', 503], ['too many requests', 429], ['another answer', '{"status":"applied"}'], ['a proxy page', '<html>'], ['a pack of a later kind', JSON.stringify({ v: 2, pack: '{}' })]]) {
  test(`${what} for the pack: the routes are asked as before, and state.json has no pack`, async () => {
    const w = await world();
    await w.install();
    w.cloud.fill();
    w.cloud.pack = pack;
    w.cloud.demo = SKILL('demo', ' changed');
    await w.start();
    assert.ok(w.reads().includes('GET /ingest/v1/project-skills'));
    assert.equal(await fs.readFile(path.join(w.homeDir, '.claude/skills/demo/SKILL.md'), 'utf8'), SKILL('demo', ' changed'));
    assert.equal((await w.state()).pack, undefined);
  });
}

test('401 for the pack removes the kept one', async () => {
  const w = await world();
  await w.install();
  w.cloud.fill();
  await w.start();
  assert.equal(await exists(w.own), true);
  w.cloud.pack = 401;
  await w.start();
  assert.equal(await exists(w.own), false);
});

test('SKF Cloud that never answers costs one time limit, not one for each route', async () => {
  const w = await world();
  await w.install();
  w.cloud.fill();
  await w.start();
  await w.packs();
  await fs.rm(w.own);
  await fs.rm(w.folder, { recursive: true });
  w.cloud.down = 'hang';
  const started = Date.now();
  await w.start();
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
  assert.deepEqual(w.reads(), ONE_REQUEST);
  assert.equal((await w.state()).project.error, 'timed out');
  assert.equal(await exists(path.join(w.homeDir, '.claude/skills/cv/SKILL.md')), true, 'what was installed stays');
});

test('SKF_PROJECT_SKILLS=0 asks for no pack', async () => {
  const w = await world();
  await w.install();
  await w.start({ SKF_PROJECT_SKILLS: '0' });
  assert.ok(!w.reads().includes('GET /ingest/v1/pack'));
});

// --- the shared folder and an outage ---

const CV = '.claude/skills/cv/SKILL.md';
const has = (w, rel = CV) => exists(path.join(w.homeDir, rel));

/** A world whose project has its skills and whose shared folder has its pack. */
async function kept() {
  const w = await world();
  await w.install();
  w.cloud.fill();
  await w.start();
  await w.packs();
  return w;
}

test('a start keeps one file in the shared folder; one with nothing changed writes nothing, a change replaces it', async () => {
  const w = await kept();
  const [name] = await w.packs();
  assert.equal(name, `pack-${hex(`skf-pack-v1\0${TOKEN}`).slice(0, 16)}-${w.cloud.etag().slice(1, 17)}.json`);
  const file = path.join(w.folder, name);
  const before = await fs.stat(file);
  await w.skf(['install', '--keep-pack']);
  const same = await fs.stat(file);
  assert.deepEqual([same.mtimeMs, same.ino], [before.mtimeMs, before.ino]);

  const expired = path.join(w.folder, `pack-${'1'.repeat(16)}-${'2'.repeat(16)}.json`);
  const others = { [`pack-${'1'.repeat(16)}-${'3'.repeat(16)}.json`]: 'not a pack', [`pack-${'4'.repeat(16)}-${'5'.repeat(16)}.json`]: JSON.stringify(w.cloud.signed(`skfi_${'x'.repeat(43)}`)), 'notes.md': 'mine' };
  w.cloud.issuedAt = Date.now() - 8 * DAY;
  await fs.writeFile(expired, JSON.stringify(w.cloud.signed(`skfi_${'y'.repeat(43)}`)));
  w.cloud.issuedAt = null;
  await writeFiles(w.folder, others);
  w.cloud.cv = SKILL('cv', ' changed');
  await w.start();
  const next = name.replace(/-[0-9a-f]{16}\.json$/, `-${w.cloud.etag().slice(1, 17)}.json`);
  await w.packs((names) => names.includes(next) && !names.includes(name) && !names.includes(path.basename(expired)));
  assert.deepEqual(await w.packs(), [next, ...Object.keys(others)].sort(), 'only its own older file and the expired one go');

  // Older than a day: written again, so that it does not run out.
  const old = new Date(Date.now() - DAY - 60000);
  await fs.utimes(path.join(w.folder, next), old, old);
  await w.skf(['install', '--keep-pack']);
  assert.ok((await fs.stat(path.join(w.folder, next))).mtimeMs > old.getTime());
});

test('two threads that start together leave one valid file', async () => {
  const w = await kept();
  const other = await w.another();
  other.cloud.fill();
  w.cloud.cv = other.cloud.cv = SKILL('cv', ' both');
  await Promise.all([w.start(), other.start()]);
  const names = await w.packs((found) => found.length === 1 && found[0].includes(w.cloud.etag().slice(1, 17)));
  assert.equal(JSON.parse(await fs.readFile(path.join(w.folder, names[0]), 'utf8')).key_id, KEY_ID);
});

test('a slower thread does not put its older pack in place of a newer one', async () => {
  const w = await kept();
  await w.packs();
  const other = await w.another();
  other.cloud.fill();
  other.cloud.cv = SKILL('cv', ' newer');
  other.cloud.issuedAt = Date.now() + 60000;
  await other.start();
  const newer = (await w.packs((names) => names.length === 1 && names[0].includes(other.cloud.etag().slice(1, 17))))[0];
  // The first thread's writer comes only now, with what it read before the project changed.
  await w.skf(['install', '--keep-pack']);
  assert.deepEqual(await w.packs(), [newer]);
  // One that is not valid stops nobody.
  await fs.writeFile(path.join(w.folder, newer), 'cut');
  await w.skf(['install', '--keep-pack']);
  assert.deepEqual(await w.packs(), [`pack-${newer.slice(5, 21)}-${w.cloud.etag().slice(1, 17)}.json`]);
});

for (const down of ['refuse', 'hang']) {
  test(`SKF Cloud down (${down}): a new thread has the same skills, rules and settings from the shared copy, and says so`, async () => {
    const w = await kept();
    const [up, out] = [await w.another(), await w.another()];
    up.cloud.fill();
    await up.start();
    out.cloud.down = down;
    const started = Date.now();
    const context = await out.start();
    assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
    const [normal, saved] = [await up.tree(), await out.tree()];
    const names = (tree) => Object.keys(tree).sort();
    assert.deepEqual(names(saved), names(normal));
    for (const rel of names(normal).filter((file) => file !== 'skill-forge/state.json')) assert.equal(saved[rel], normal[rel], rel);
    assert.match(context, /Project choices from a saved copy: SKF Cloud could not be read \((timed out|[^)]+)\)\. The copy is from \d{4}-[^,]+, \d+ minutes? old; a change made since is not in this thread\./);
    assert.doesNotMatch(context, /Project choices missing|not installed/i);
    assert.deepEqual(out.reads(), ONE_REQUEST, 'nothing else is asked');

    const state = await out.state();
    assert.equal(state.pack.source, 'saved');
    assert.equal(state.project.error, null);
    assert.equal(state.project.fetchedAt, state.pack.issuedAt);
    const findings = JSON.parse(await out.skf(['doctor', '--json', '--offline'])).findings.map(({ id }) => id);
    assert.ok(findings.includes('D-project-saved-copy'));

    // Up again: the next start is an ordinary one.
    out.cloud.down = null;
    out.cloud.fill();
    assert.doesNotMatch(await out.start(), /saved copy/);
    assert.equal((await out.state()).pack.source, 'cloud');
  });
}

for (const [what, pack] of [['503', 503], ['429', 429], ['a proxy page', '<html>']]) {
  test(`${what} for the pack uses the copy`, async () => {
    const out = await (await kept()).another();
    out.cloud.pack = pack;
    assert.match(await out.start(), /Project choices from a saved copy/);
    assert.equal(await has(out), true);
    assert.deepEqual(out.reads(), ONE_REQUEST);
  });
}

test('403 and 404 use no copy and leave it; 401 uses none and removes this environment\'s', async () => {
  const w = await kept();
  for (const pack of [403, 404, 401]) {
    const out = await w.another();
    out.cloud.pack = pack;
    assert.doesNotMatch(await out.start(), /saved copy/, String(pack));
    assert.equal(await has(out), false, String(pack));
    if (pack === 401) await w.packs((names) => names.length === 0);
    else assert.equal((await w.packs()).length, 1);
  }
});

test('the age setting at 0 removes this environment\'s copies everywhere', async () => {
  const w = await kept();
  w.cloud.days = 0;
  await w.start();
  await w.packs((names) => names.length === 0);
  assert.equal(await exists(w.own), false);
});

test('a copy that was changed, cut, linked, another\'s, expired or from the future is refused, and the log says why', async () => {
  const w = await kept();
  const [name] = await w.packs();
  const file = path.join(w.folder, name);
  const good = await fs.readFile(file, 'utf8');
  const at = async (ms) => {
    w.cloud.issuedAt = Date.now() + ms;
    await fs.writeFile(file, JSON.stringify(w.cloud.signed()));
    w.cloud.issuedAt = null;
  };
  const cases = {
    'wrong signature': () => fs.writeFile(file, good.replace('tiny/tone', 'tiny/tune')),
    'not a pack': () => fs.writeFile(file, good.slice(0, good.length / 2)),
    'it is a link': async () => {
      await fs.writeFile(path.join(w.shared, 'elsewhere.json'), good);
      await fs.rm(file);
      await fs.symlink(path.join(w.shared, 'elsewhere.json'), file);
    },
    'it is another environment\'s': async () => {
      await fs.rm(file);
      await fs.writeFile(file, JSON.stringify(w.cloud.signed(`skfi_${'x'.repeat(43)}`)));
    },
    expired: () => at(-8 * DAY),
    'it is from the future': () => at(10 * 60 * 1000)
  };
  for (const [why, spoil] of Object.entries(cases)) {
    await spoil();
    const out = await w.another();
    out.cloud.down = 'refuse';
    assert.match(await out.start(), /Project choices missing/, why);
    assert.equal(await has(out), false, why);
    assert.ok((await out.log()).includes(`kept pack ignored: ${name}: ${why}`), `${why}: ${await out.log()}`);
  }
  await fs.writeFile(file, good);
});

test('of this container\'s copy and the shared one, the newest is used', async () => {
  const w = await kept();
  const other = await w.another();
  other.cloud.fill();
  other.cloud.cv = SKILL('cv', ' newer');
  await new Promise((resolve) => setTimeout(resolve, 20));
  await other.start();
  await w.packs((names) => names.length === 1 && names[0].includes(other.cloud.etag().slice(1, 17)));
  w.cloud.down = 'refuse';
  await w.start();
  assert.equal(await fs.readFile(path.join(w.homeDir, CV), 'utf8'), SKILL('cv', ' newer'));
});

test('a skill the copy\'s catalog lacks keeps its files and is never taken for retired or unknown', async () => {
  const w = await world();
  const env = { SKF_SKILLS: 'skill-forge/demo' };
  await w.install(env);
  w.cloud.list = ['alpha'];
  await w.start(env);
  await w.packs();
  const before = await w.state();
  assert.equal(before.versions['skill:demo'], '1.0.0');
  w.cloud.down = 'refuse';
  await fs.rm(path.join(w.homeDir, '.claude/skills/alpha'), { recursive: true });
  await w.start(env);
  const state = await w.state();
  assert.equal(await has(w, '.claude/skills/demo/SKILL.md'), true);
  assert.deepEqual(state.skipped, {});
  assert.equal(state.officialSeen, before.officialSeen);
});

test('a missing, read-only or unusable shared folder changes nothing but the log', async () => {
  const w = await world();
  await w.install();
  w.cloud.fill();
  const plain = path.join(w.shared, 'file');
  await fs.writeFile(plain, '');
  for (const dir of [path.join(w.shared, 'none'), plain]) {
    await fs.rm(path.join(w.homeDir, CV), { force: true });
    await w.start({ SKF_SHARED_DIR: dir });
    await w.skf(['install', '--keep-pack'], { SKF_SHARED_DIR: dir });
    assert.equal(await has(w), true);
  }
  assert.equal(await exists(path.join(w.shared, 'none')), false, 'the project folder is never made');
  await fs.writeFile(w.folder, 'in the way');
  await w.skf(['install', '--keep-pack']);
  assert.match(await w.log(), /not kept in the shared folder: .*is not a folder/);
});

test('a shared folder that hangs is given up on', async () => {
  const w = await kept();
  const out = await w.another();
  const name = (await w.packs())[0];
  // Reading a script that never ends stands in for a mount that never answers.
  const bin = await tempDir('skf-pack-bin-');
  const slow = path.join(bin, 'skf-cloud.mjs');
  const source = await fs.readFile(CLOUD, 'utf8');
  await fs.writeFile(slow, source.replace('function runSharedPack() {', 'function runSharedPack() {\n  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);'), { mode: 0o755 });
  out.cloud.down = 'refuse';
  const started = Date.now();
  assert.match(await out.start({}, slow), /Project choices missing/);
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
  assert.match(await out.log(), /the shared folder did not answer in time/);
  assert.ok(name);
});
