import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The short setup script (spec issue #264): `bootstrap` installs what the long block did, and a project's thread
// settings (work gate, Defect Drainer project, hidden connectors) come from SKF Cloud, each before its setup variable.

const run = promisify(execFile);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const TOKEN = `skfi_${'t'.repeat(43)}`;
const DD = 'prj_0123456789abcdef';
const DD_VAR = 'prj_fedcba9876543210';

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

/** A git repository to read main from, and this repository served as the registry at its commit. */
async function registry() {
  const git = await tempDir('skf-bs-git-');
  await run('git', ['init', '-q', '-b', 'main', git]);
  await run('git', ['-C', git, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x']);
  const sha = (await run('git', ['-C', git, 'rev-parse', 'HEAD'])).stdout.trim();
  const base = await tempDir('skf-bs-base-');
  await fs.symlink(REPO, path.join(base, sha));
  return { git, base, sha };
}
const mirror = await registry();

async function world(extra = {}) {
  const homeDir = await tempDir('skf-bs-home-');
  const reposDir = await tempDir('skf-bs-repos-');
  const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SKF_|TUTORED_|CLAUDE)/.test(name) && !/_proxy$/i.test(name)));
  const env = { ...base, HOME: homeDir, SKF_BASE: mirror.base, SKF_REGISTRY_GIT: mirror.git, SKF_REPOS_DIR: reposDir, ...extra };
  const skf = async (args, more = {}) => {
    try {
      const { stdout } = await run('node', [CLOUD, ...args], { env: { ...env, ...more }, cwd: reposDir });
      return { code: 0, stdout };
    } catch (error) {
      return { code: error.code, stdout: error.stdout };
    }
  };
  const claude = path.join(homeDir, '.claude');
  const json = async (file) => JSON.parse(await fs.readFile(path.join(claude, file), 'utf8'));
  const deny = async () => (await json('settings.json')).permissions?.deny ?? [];
  const gated = async () => Boolean((await json('settings.json')).hooks.PreToolUse);
  return { homeDir, reposDir, claude, skf, deny, gated, state: () => json('skill-forge/state.json'), settings: () => json('settings.json') };
}

/** SKF Cloud's Project read with `cloud.settings` (undefined: one from before the field), an ETag as the real one's. */
async function fakeCloud() {
  const cloud = { settings: undefined, down: false, matched: 0 };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(body && JSON.stringify(body)); };
      if (cloud.down) return send(503, { error: 'down' });
      if (req.url !== '/ingest/v1/project-skills') return send(200, { status: 'applied' });
      const etag = JSON.stringify(Buffer.from(JSON.stringify(cloud.settings ?? null)).toString('hex'));
      if (req.headers['if-none-match'] === etag) {
        cloud.matched += 1;
        return send(304, null, { etag });
      }
      return send(200, { v: 1, project: { id: 'p1', name: 'App' }, skills: [], rules: [], rule_states: [], rules_chosen: false, excluded: [], org_rules: [], settings: cloud.settings }, { etag });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  cloud.env = { SKF_CLOUD_URL: `http://127.0.0.1:${server.address().port}`, SKF_CLOUD_TOKEN: TOKEN };
  return cloud;
}
const unset = { work_gate: null, dd_project_id: null, hidden_connectors: null };

async function tree(dir, root = dir) {
  const out = {};
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(out, await tree(file, root));
    else out[path.relative(root, file)] = await fs.readFile(file, 'utf8');
  }
  return out;
}

// A mirror gets no refresh hook (syncRefreshHook), so the hook itself is not compared here.
test('bootstrap with no variables writes the files the long block wrote', async () => {
  const [short, long] = [await world(), await world()];
  const done = await short.skf(['bootstrap']);
  assert.equal(done.code, 0, done.stdout);
  assert.equal((await long.skf(['install'], { SKF_REF: mirror.sha, SKF_RULES: 'cloud', SKF_AGENTS: 'claude-code' })).code, 0);
  const files = async (w) => Object.fromEntries(Object.entries(await tree(w.claude)).map(([name, text]) => [name, text.replaceAll(w.homeDir, '~').replaceAll(w.reposDir, '<repos>')]));
  const [a, b] = [await files(short), await files(long)];
  assert.ok(a['rules/skill-forge.md'] && a['skills/claude-project-steward/SKILL.md']);
  assert.deepEqual(a, b);
});

test('bootstrap: a variable that is set wins, an empty one too, and a fixed SKF_REF needs no main', async () => {
  const w = await world({ SKF_RULES: '', SKF_REF: mirror.sha, SKF_REGISTRY_GIT: path.join(mirror.git, 'gone') });
  assert.equal((await w.skf(['bootstrap'])).code, 0);
  const state = await w.state();
  assert.deepEqual([state.rules, state.agents, state.ref], [null, 'claude-code', mirror.sha]);
});

test('bootstrap exits 1 with the cause when main cannot be read, and so does the setup script', async () => {
  const w = await world({ SKF_REGISTRY_GIT: path.join(mirror.git, 'gone') });
  const script = path.join(w.homeDir, 'setup.sh');
  await fs.writeFile(script, `true \\\n  && node "${CLOUD}" bootstrap\n# <<< skill-forge <<<\n`);
  const failed = await run('bash', [script], { env: { ...process.env, HOME: w.homeDir, SKF_REF: '', SKF_MAIN_SHA: '', SKF_REGISTRY_GIT: path.join(mirror.git, 'gone') } }).then(() => null, (error) => error);
  assert.equal(failed?.code, 1);
  assert.match(failed.stdout, /^skill-forge: nothing installed: network \(could not read the registry's main.*save it again or start a new session to retry\.\n$/);
  assert.deepEqual(await fs.readdir(w.homeDir), ['setup.sh', 'skf-setup.log']);
});

test('thread settings reach a thread with main unmoved: the project first, then the variable, then what setup recorded', async () => {
  const cloud = await fakeCloud();
  // Setup has no SKF Cloud address, as in a Claude Project; its variables are gone at the thread start.
  const w = await world();
  await w.skf(['bootstrap'], { SKF_WORK_GATE: 'warn', SKF_DD_PROJECT: DD_VAR, SKF_MCP_HIDE: 'Gmail' });
  const settingsFile = path.join(w.claude, 'settings.json');
  const own = await w.settings();
  own.permissions.deny.push('mcp__Mine');
  await fs.writeFile(settingsFile, JSON.stringify(own));
  const start = async (settings) => {
    cloud.settings = settings;
    assert.equal((await w.skf(['install', '--refresh', '--hook'], cloud.env)).code, 0);
    const status = JSON.parse((await w.skf(['work', '--status', '--json'], cloud.env)).stdout);
    return { gate: status.gate, dd: status.ddProject, hooks: await w.gated(), deny: (await w.deny()).sort() };
  };
  const recorded = { gate: 'warn', dd: DD_VAR, hooks: true, deny: ['mcp__Gmail', 'mcp__Mine'] };
  assert.deepEqual(await start(undefined), recorded, 'an SKF Cloud from before the field changes nothing');
  assert.deepEqual(await start(unset), recorded, 'nothing set changes nothing');
  assert.deepEqual(await start({ ...unset, work_gate: 'block' }), { ...recorded, gate: 'block' });
  assert.deepEqual(await start({ ...unset, dd_project_id: DD }), { ...recorded, dd: DD });
  assert.deepEqual(await start({ ...unset, hidden_connectors: ['Vercel', 'Mine'] }), { ...recorded, deny: ['mcp__Mine', 'mcp__Vercel'] });
  const off = await start({ work_gate: 'off', dd_project_id: DD, hidden_connectors: [] });
  assert.deepEqual(off, { gate: 'off', dd: DD, hooks: false, deny: ['mcp__Mine'] }, 'off and an empty list are choices; an entry written by hand stays');
  const before = cloud.matched;
  assert.deepEqual(await start(cloud.settings), off);
  assert.equal(cloud.matched, before + 1, 'an unchanged answer is not sent again');
  cloud.down = true;
  assert.deepEqual(await start(cloud.settings), off, 'one that cannot be read keeps the last known');
  cloud.down = false;
  assert.deepEqual(await start(unset), recorded, 'cleared: back to what setup recorded');
  assert.ok((await w.state()).refresh.result === 'current');
});

test('thread settings also apply where SKF Cloud is there at setup, and win over its variables', async () => {
  const cloud = await fakeCloud();
  cloud.settings = { work_gate: 'warn', dd_project_id: DD, hidden_connectors: ['Vercel'] };
  const w = await world(cloud.env);
  await w.skf(['bootstrap'], { SKF_MCP_HIDE: 'Gmail', SKF_WORK_GATE: 'off' });
  assert.deepEqual([await w.gated(), await w.deny()], [true, ['mcp__Vercel']]);
  cloud.settings = { ...cloud.settings, hidden_connectors: ['Slack'] };
  await w.skf(['install', '--top-up']);
  assert.deepEqual(await w.deny(), ['mcp__Slack'], 'a top-up applies a change to the running thread');
});

test('a list cleared after a setup that read it goes back to what setup itself asked for', async () => {
  for (const [variables, left] of [[{}, []], [{ SKF_MCP_HIDE: 'Gmail' }, ['mcp__Gmail']]]) {
    const cloud = await fakeCloud();
    cloud.settings = { work_gate: null, dd_project_id: null, hidden_connectors: ['Vercel'] };
    const w = await world(cloud.env);
    await w.skf(['bootstrap'], variables);
    assert.deepEqual(await w.deny(), ['mcp__Vercel']);
    cloud.settings = { ...cloud.settings, hidden_connectors: null };
    await w.skf(['install', '--refresh']);
    assert.deepEqual(await w.deny(), left);
  }
});

test('a bad thread setting writes nothing, and the good ones beside it still apply', async () => {
  const cloud = await fakeCloud();
  const w = await world();
  await w.skf(['bootstrap']);
  for (const bad of [
    { work_gate: 'allow', dd_project_id: 'prj_x"; rm', hidden_connectors: ['*'] },
    { work_gate: ['warn'], dd_project_id: { id: DD }, hidden_connectors: 'Vercel' },
    { work_gate: 'warn', dd_project_id: null, hidden_connectors: ['Vercel', 'a b'] },
    { ...unset, hidden_connectors: Array.from({ length: 51 }, (_, i) => `c${i}`) },
    { ...unset, allow: ['Bash'], permissions: { allow: ['Bash'] } }, 'warn', null
  ]) {
    cloud.settings = bad;
    await w.skf(['install', '--refresh'], cloud.env);
    const { hooks, ...rest } = await w.settings();
    assert.deepEqual([Object.keys(hooks).sort(), rest], [['SessionEnd', 'Stop'], {}], `only the usage hooks SKF Cloud brings: ${JSON.stringify(bad).slice(0, 80)}`);
  }
  cloud.settings = { work_gate: 'loud', dd_project_id: DD, hidden_connectors: ['Vercel'] };
  assert.match((await w.skf(['install', '--refresh'], cloud.env)).stdout, /Thread settings: work_gate ignored/);
  assert.deepEqual(await w.deny(), ['mcp__Vercel']);
});

test('a state from before the settings refreshes, and keeps the connectors setup hid', async () => {
  const cloud = await fakeCloud();
  const w = await world();
  await w.skf(['bootstrap'], { SKF_MCP_HIDE: 'Gmail' });
  const { mcpHideSetup, ...old } = await w.state();
  assert.deepEqual(mcpHideSetup, ['Gmail']);
  await fs.writeFile(path.join(w.claude, 'skill-forge/state.json'), JSON.stringify(old));
  for (const [hidden, want] of [[null, 'Gmail'], [['Vercel'], 'Vercel'], [null, 'Gmail']]) {
    cloud.settings = { ...unset, hidden_connectors: hidden };
    await w.skf(['install', '--refresh'], cloud.env);
    assert.deepEqual(await w.deny(), [`mcp__${want}`]);
  }
});

test('the first reply names the project choices a thread lacks when SKF Cloud was never read', async () => {
  const cloud = await fakeCloud();
  const w = await world();
  await w.skf(['bootstrap']);
  const context = async () => JSON.parse((await w.skf(['install', '--refresh', '--hook'], cloud.env)).stdout).hookSpecificOutput.additionalContext;
  cloud.down = true;
  const lost = await context();
  assert.match(lost, /Project choices missing: SKF Cloud could not be read \(.+\)\. Not in this thread: skills from the project's list, .*rules.*work item reminder and hidden connectors\./);
  assert.match(lost, /In your first reply, .*runs without the project's own choices/);
  cloud.down = false;
  cloud.settings = unset;
  assert.doesNotMatch(await context(), /Project choices missing/);
  cloud.down = true;
  assert.doesNotMatch(await context(), /Project choices missing/, 'the last known choices apply');
});

test('doctor --setup-script takes the short script, and names each setting an old one still carries', async () => {
  const w = await world();
  await w.skf(['bootstrap']);
  const check = async (text, extra = { SKF_CLOUD_URL: 'https://cloud.example', SKF_CLOUD_TOKEN: TOKEN }) => {
    const file = path.join(w.homeDir, 'setup.sh');
    await fs.writeFile(file, text);
    return JSON.parse((await w.skf(['doctor', '--offline', '--json', '--setup-script', file], extra)).stdout).findings.filter((entry) => entry.id.startsWith('D-setup-script'));
  };
  const short = '# >>> skill-forge >>>\n# Keep this block last.\ncurl -fsSL --retry 3 https://raw.githubusercontent.com/more-than-code/skill-forge/main/bin/skf-cloud.mjs -o /tmp/skf-cloud.mjs \\\n  && node /tmp/skf-cloud.mjs bootstrap\n# <<< skill-forge <<<\n';
  assert.deepEqual(await check(short), []);
  for (const bad of [`${short}echo done\n`, short.replace('bootstrap\n', 'bootstrap || true\n')]) assert.deepEqual((await check(bad)).map((entry) => entry.id), ['D-setup-script-exit']);
  const old = `export SKF_REF=${mirror.sha} SKF_RULES=cloud SKF_SKILLS="private-name"\n# export SKF_PROJECT_RULES_FILE=/tmp/x\nexport SKF_WORK_GATE=warn SKF_DD_PROJECT=${DD}\nexport SKF_MCP_HIDE=\nnode /tmp/skf-cloud.mjs install\n`;
  const [left, ...rest] = await check(old);
  assert.deepEqual([left.id, left.severity, left.owner, rest], ['D-setup-script-settings', 'note', 'owner-paste', []]);
  assert.match(left.evidence, /: SKF_SKILLS, SKF_WORK_GATE, SKF_DD_PROJECT$/);
  assert.ok(!JSON.stringify(left).includes('private-name'));
  assert.deepEqual(await check(old, {}), [], 'without SKF Cloud they have no other home');
});
