import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// skf-cloud.mjs setup: a person's own computer (docs/LOCAL-SETUP.md, skill-forge-cloud issue #201), against a stand-in
// SKF Cloud. The registry is a local mirror laid out as <base>/<ref>/<path>, and its main a local git repository.
// These tests also run on Windows and macOS (.github/workflows/ci.yml, job local-setup).

const run = promisify(execFile);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'bin', 'cli.js');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const WINDOWS = process.platform === 'win32';
const HOOK = 'node "$HOME/.claude/skill-forge/skf-cloud.mjs" setup --hook';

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
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})));
});
async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
}
const read = (file) => fs.readFile(file, 'utf8');
const readJson = async (file) => JSON.parse(await read(file));
const exists = (file) => fs.lstat(file).then(() => true, () => false);
const skillText = (name, version) => `---\nname: ${name}\ndescription: ${name}.\n---\n${name} ${version}.\n`;
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
/** A mirror address the installer takes as a local path on Windows too: without the drive letter. */
const mirrorPath = (dir) => dir.replace(/^[A-Za-z]:/, '').replaceAll('\\', '/');

/** A registry whose main can move: `release(versions)` commits it and returns the commit. */
async function registry(versions) {
  const base = await tempDir('skf-setup-base-');
  const main = await tempDir('skf-setup-main-');
  git(main, 'init', '-q', '-b', 'main');
  const release = async (skills) => {
    git(main, 'commit', '-q', '--allow-empty', '-m', JSON.stringify(skills));
    const ref = git(main, 'rev-parse', 'HEAD');
    const root = path.join(base, ref);
    const files = { 'inventory/agents/cloud.md': '# Cloud rules\n', 'inventory/agents/opt-in/ask-first.md': '## Ask first\n\nAsk.\n', 'bin/skf-cloud.mjs': await fs.readFile(CLOUD) };
    for (const [name, version] of Object.entries(skills)) files[`inventory/skills/${name}/SKILL.md`] = skillText(name, version);
    await writeFiles(root, files);
    await fs.writeFile(path.join(root, 'registry.json'), JSON.stringify({
      name: 'skill-forge-test', version: '0.0.0', schemaVersion: 1, managedAgents: [], managedSubagents: [], managedHooks: [],
      skills: Object.entries(skills).map(([name, version]) => ({ type: 'skill', name, version, scope: 'custom', path: `inventory/skills/${name}`, installable: true, tags: [] })),
      instructionVariants: [{ name: 'cloud', version: '0.1.0', description: 'Cloud.', core: 'inventory/agents/cloud.md' }],
      optInRules: [{ name: 'ask-first', version: '0.1.0', description: 'Ask.', file: 'inventory/agents/opt-in/ask-first.md' }]
    }));
    await run(process.execPath, [CLI, 'lock'], { cwd: root, env: { ...process.env, SKILL_FORGE_ROOT: root } });
    return ref;
  };
  const ref = await release(versions);
  // Git for Windows reads "/x" as a folder of its own install, and "/C:/x" as the drive's.
  return { base: mirrorPath(base), main, git: WINDOWS ? `/${main.replaceAll('\\', '/')}` : main, ref, release };
}

/**
 * A stand-in SKF Cloud: the kit's OAuth endpoints, the computer's own answer and the ingest routes by repository.
 * `projects`: { 'owner/name': { id, name, skills, rules } }. `down` cuts every connection, `drop` those to one path;
 * `loseAnswer` does what one path asks once, and cuts the connection instead of answering.
 */
async function fakeCloud(projects) {
  const cloud = { projects, tokens: new Map(), usage: [], installs: [], asked: [], codes: new Map(), consent: 'allow', organization: 'Acme', down: false, drop: null, loseAnswer: null };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const url = new URL(req.url, cloud.url);
      if (cloud.down || cloud.drop === url.pathname) return req.socket.destroy();
      const json = (status, value) => {
        if (cloud.loseAnswer === url.pathname) {
          cloud.loseAnswer = null;
          return req.socket.destroy();
        }
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(value === undefined ? undefined : JSON.stringify(value));
      };
      const resource = `${cloud.url}/ingest`;
      switch (url.pathname) {
        case '/.well-known/oauth-protected-resource': return json(200, { resource, authorization_servers: [cloud.url] });
        case '/.well-known/oauth-authorization-server': return json(200, {
          issuer: cloud.url, authorization_endpoint: `${cloud.url}/oauth/authorize`, token_endpoint: cloud.tokenEndpoint ?? `${cloud.url}/oauth/token`,
          registration_endpoint: `${cloud.url}/oauth/register`, revocation_endpoint: `${cloud.url}/oauth/revoke`
        });
        case '/oauth/register': {
          const client = JSON.parse(body);
          assert.match(client.redirect_uris[0], /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
          cloud.computer = client.client_name;
          return json(201, { client_id: 'mcl_test', ...client });
        }
        case '/oauth/authorize': { // the Allow page, pressed at once
          const q = url.searchParams;
          assert.equal(q.get('resource'), resource);
          assert.equal(q.get('code_challenge_method'), 'S256');
          const answer = new URL(q.get('redirect_uri'));
          answer.searchParams.set('state', q.get('state'));
          answer.searchParams.set('iss', cloud.url);
          if (cloud.consent === 'deny') answer.searchParams.set('error', 'access_denied');
          else {
            const code = crypto.randomBytes(16).toString('hex');
            cloud.codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
            answer.searchParams.set('code', code);
          }
          res.writeHead(302, { location: answer.toString() });
          return res.end();
        }
        case '/oauth/token': {
          const f = new URLSearchParams(body);
          const code = cloud.codes.get(f.get('code'));
          if (code?.token) cloud.tokens.delete(code.token); // a code used twice ends what it gave
          if (!code || code.token || code.redirect !== f.get('redirect_uri') || crypto.createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== code.challenge) return json(400, { error: 'invalid_grant' });
          const token = `skfi_${crypto.randomBytes(32).toString('base64url')}`;
          // As the real one: a new sign-in ends the earlier one of the same computer in the same step.
          for (const old of cloud.tokens.keys()) if (cloud.tokens.get(old) === cloud.computer) cloud.tokens.delete(old);
          cloud.tokens.set(token, cloud.computer);
          code.token = token;
          return json(200, { access_token: token, token_type: 'Bearer', scope: 'ingest:usage' });
        }
        case '/oauth/revoke': {
          cloud.tokens.delete(new URLSearchParams(body).get('token'));
          return json(200);
        }
        default:
      }
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (!cloud.tokens.has(token)) return json(401, { error: 'unauthorized' });
      if (url.pathname === '/ingest/v1/workstation') return json(200, { v: 1, computer: { name: cloud.computer }, organization: { name: cloud.organization }, expires_at: '2027-06-22T00:00:00Z', tokens_url: `${cloud.url}/tokens` });
      const repository = req.headers['skf-repository'];
      const project = cloud.projects[repository];
      cloud.asked.push(`${url.pathname} ${repository}`);
      if (!project) return json(403, { error: 'repo_not_in_project' });
      if (url.pathname === '/ingest/v1/project-skills') {
        return json(200, { v: 1, project: { id: project.id, name: project.name }, skills: (project.skills ?? []).map((name) => ({ name })), rules: (project.rules ?? []).map((name) => ({ name })),
          rule_states: (project.rules ?? []).map((name) => ({ name, state: 'on' })), excluded: (project.excluded ?? []).map((name) => ({ name })),
          ...(project.orgRules ? { org_rules: project.orgRules.map(({ text, ...row }) => ({ ...row, sha256: crypto.createHash('sha256').update(text).digest('hex') })) } : {}) });
      }
      if (url.pathname === '/ingest/v1/usage') cloud.usage.push({ repository, ...JSON.parse(body) });
      else if (url.pathname === '/skills/v1/org-rules') return json(200, { v: 1, rules: project.orgRules ?? [] });
      else if (url.pathname === '/ingest/v1/installs') cloud.installs.push({ repository, ...JSON.parse(body) });
      else return json(404, { error: 'not_found' });
      return json(200, { status: 'applied' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  cloud.url = `http://127.0.0.1:${server.address().port}`;
  return cloud;
}

/** A computer: a home folder and how commands run on it. `extra` environment values win; undefined removes one. */
async function computer(reg, cloud, settings = undefined) {
  const home = await tempDir('skf setup home '); // a space, as in many Windows user names
  if (settings !== undefined) await writeFiles(home, { '.claude/settings.json': settings });
  const env = { ...process.env, HOME: home, USERPROFILE: home, SKF_CLOUD_URL: cloud.url, SKF_BASE: reg.base, SKF_REGISTRY_GIT: reg.git, SKF_SETUP_NO_BROWSER: '1', SKF_CLOUD_NO_MAIN: '0', CLAUDE_CODE_ENTRYPOINT: 'cli' };
  for (const key of ['CLAUDE_CODE_REMOTE', 'SKF_CLOUD_TOKEN', 'SKF_CLOUD', 'SKF_REPOS_DIR', 'HTTPS_PROXY', 'https_proxy']) delete env[key];
  const outputs = [];
  const start = (command, args, { cwd = home, input = '', extra = {}, onOutput = () => {} } = {}) => new Promise((resolve, reject) => {
    const own = { ...env, ...extra };
    for (const key of Object.keys(own)) if (own[key] === undefined) delete own[key];
    const child = spawn(command, args, { cwd, env: own });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; onOutput(stdout); });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      outputs.push(stdout, stderr);
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(input);
  });
  /** `setup`, with a browser that follows the printed address. */
  const setup = async (args = [], extra = {}) => {
    let opened = false;
    return start(process.execPath, [CLOUD, 'setup', ...args], { extra, onOutput: (text) => {
      const address = /^http:\/\/127\.0\.0\.1:\d+\/oauth\/authorize\S+$/m.exec(text)?.[0];
      if (address && !opened) {
        opened = true;
        fetch(address).then((response) => response.text()).then((page) => outputs.push(page), () => {});
      }
    } });
  };
  /** The hook as Claude Code starts it: the command text from settings.json, through a shell. */
  const hook = async (event, cwd, more = {}, extra = {}) => {
    const settingsNow = await readJson(path.join(home, '.claude/settings.json'));
    const { command } = settingsNow.hooks[event].flatMap((group) => group.hooks).find((entry) => entry.command.endsWith('setup --hook'));
    const shell = WINDOWS && process.env.SKF_TEST_SHELL === 'powershell' ? ['powershell', ['-NoProfile', '-Command', command]] : [WINDOWS ? process.env.SKF_TEST_BASH || 'bash' : 'sh', ['-c', command]];
    const result = await start(shell[0], shell[1], { cwd, input: JSON.stringify({ hook_event_name: event, cwd, ...more }),
      // A session has none of the setup's variables: the hook reads what setup recorded.
      extra: { SKF_CLOUD_URL: undefined, SKF_BASE: undefined, SKF_REGISTRY_GIT: undefined, ...extra } });
    assert.equal(result.code, 0, result.stderr);
    return result.stdout ? JSON.parse(result.stdout) : null;
  };
  return { home, env, outputs, start, setup, hook, config: () => readJson(path.join(home, '.skill-forge/config.json')) };
}

/** A checkout of github.com/<slug> declaring `dependencies`, with one commit. */
async function checkout(slug, dependencies, files = {}) {
  const dir = path.join(await tempDir('skf-setup-work-'), slug.split('/')[1]);
  await writeFiles(dir, { 'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies } }), ...files });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'remote', 'add', 'origin', `https://github.com/${slug}.git`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'x');
  return dir;
}
const skillVersion = async (dir, name) => /(\d+\.\d+\.\d+)\.\n$/.exec(await read(path.join(dir, '.claude/skills', name, 'SKILL.md')))[1];

/** A session transcript with one turn (and one Skill call) in each folder. */
async function transcript(pc, session, turns) {
  const at = new Date().toISOString();
  const lines = turns.flatMap(({ cwd, skill }, i) => [
    { type: 'user', uuid: `ask-${session}-${i}`, timestamp: at, cwd, message: { role: 'user', content: 'SECRET PROMPT' } },
    { type: 'assistant', uuid: `a-${session}-${i}`, timestamp: at, cwd, requestId: `req_${session}_${i}`, message: { id: `msg_${session}_${i}`, role: 'assistant', model: 'claude-test-1', usage: { input_tokens: 10, output_tokens: 5 },
      content: [{ type: 'text', text: 'SECRET ANSWER' }, ...(skill ? [{ type: 'tool_use', id: `toolu_${session}_${i}`, name: 'Skill', input: { skill } }] : [])] } }
  ]);
  const file = path.join(pc.home, '.claude/projects/x', `${session}.jsonl`);
  await writeFiles(pc.home, { [`.claude/projects/x/${session}.jsonl`]: lines.map((line) => `${JSON.stringify(line)}\n`).join('') });
  return file;
}
async function until(check, what) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`never happened: ${what}`);
}
async function filesUnder(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath ?? entry.path, entry.name));
}

const VERSIONS = { alpha: '0.2.0', beta: '0.1.0', gamma: '0.1.0', 'claude-project-steward': '0.3.0' };

test('setup signs in through the browser, writes the hooks beside the person\'s own, and a second run changes nothing but the sign-in', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({});
  const mine = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } };
  const pc = await computer(reg, cloud, JSON.stringify(mine));
  const first = await pc.setup();
  assert.equal(first.code, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /Skill Forge is set up on this computer \(.+, organization Acme\)\./);
  const settings = await readJson(path.join(pc.home, '.claude/settings.json'));
  assert.equal(settings.model, 'opus');
  assert.deepEqual(settings.hooks.Stop[0], mine.hooks.Stop[0]);
  for (const event of ['SessionStart', 'Stop', 'SessionEnd']) assert.equal(settings.hooks[event].flatMap((group) => group.hooks).filter((hook) => hook.command === HOOK).length, 1, event);
  if (!WINDOWS) {
    assert.equal((await fs.stat(path.join(pc.home, '.skill-forge/config.json'))).mode & 0o777, 0o600);
    assert.equal((await fs.stat(path.join(pc.home, '.skill-forge'))).mode & 0o777, 0o700);
  } else {
    // By SID, so any display language: everyone, signed-in users, the Users group and guests have no entry.
    const access = execFileSync('powershell', ['-NoProfile', '-Command', '[System.IO.File]::GetAccessControl($env:SKF_FILE).GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value }'],
      { encoding: 'utf8', env: { ...process.env, SKF_FILE: path.join(pc.home, '.skill-forge/config.json') } }).trim().split(/\r?\n/);
    assert.ok(access.length > 0 && access[0].startsWith('S-1-'), access.join());
    for (const sid of ['S-1-1-0', 'S-1-5-11', 'S-1-5-32-545', 'S-1-5-32-546', 'S-1-5-7']) assert.ok(!access.includes(sid), `${sid} can open the sign-in: ${access}`);
  }
  const before = await pc.config();
  assert.equal((await pc.setup()).code, 0);
  const again = await pc.config();
  assert.deepEqual(await readJson(path.join(pc.home, '.claude/settings.json')), settings);
  assert.deepEqual({ ...again, token: '' }, { ...before, token: '' });
  assert.deepEqual([...cloud.tokens.keys()], [again.token], 'the earlier sign-in is ended');
  const status = await pc.setup(['--status']);
  assert.equal(status.code, 0, status.stdout);
  assert.match(status.stdout, /Organization: Acme\nSign-in: lasts until 2027-06-22\nHooks: in place\nRepositories: none yet/);
});

test('setup that is not finished leaves nothing behind and says why in a sentence', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({});
  const pc = await computer(reg, cloud);
  const clean = async (what) => {
    assert.equal(await exists(path.join(pc.home, '.skill-forge')), false, what);
    assert.equal(await exists(path.join(pc.home, '.claude/settings.json')), false, what);
    assert.equal(await exists(path.join(pc.home, '.claude/skill-forge')), false, what);
    assert.equal(cloud.tokens.size, 0, what);
  };
  cloud.consent = 'deny';
  let out = await pc.setup();
  assert.equal(out.code, 1);
  assert.match(out.stdout, /Skill Forge is not set up\. Allow was not given\.\n$/);
  await clean('denied');
  out = await pc.start(process.execPath, [CLOUD, 'setup'], { extra: { SKF_SETUP_TIMEOUT_MS: '300' } });
  assert.match(out.stdout, /Skill Forge is not set up\. Nobody pressed Allow in time\. Run the command again when you are ready\.\n$/);
  await clean('no answer');
  cloud.tokenEndpoint = 'https://evil.example/token';
  out = await pc.setup();
  assert.match(out.stdout, /another host, so setup stopped/);
  await clean('another host');
  cloud.down = true;
  out = await pc.setup();
  assert.equal(out.code, 1);
  assert.match(out.stdout, /Skill Forge is not set up\. SKF Cloud could not be reached: .+ Check the internet connection and try again\.\n$/);
  assert.doesNotMatch(out.stdout + out.stderr, /\bat .*\.mjs/);
  await clean('offline');
  out = await pc.start(process.execPath, [CLOUD, 'setup'], { extra: { CLAUDE_CODE_REMOTE: 'true' } });
  assert.match(out.stdout, /This is a cloud session/);
});

test('a renewal that fails halfway keeps the new sign-in, since the earlier one is over, and says so', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One' } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', { alpha: '^0.2.0' });
  await pc.hook('SessionStart', dir);
  const before = await pc.config();
  const live = async (what) => {
    const { token } = await pc.config();
    assert.deepEqual([...cloud.tokens.keys()], [token], `${what}: the one live sign-in is the one kept here`);
    return token;
  };

  // SKF Cloud goes away right after it gave the new sign-in.
  cloud.drop = '/ingest/v1/workstation';
  let out = await pc.setup();
  assert.equal(out.code, 1);
  assert.match(out.stdout, /You are signed in again on this computer, but setup did not finish\. SKF Cloud did not confirm the sign-in \(.+\)\. Run the command again\.\n$/);
  assert.doesNotMatch(out.stdout, /unchanged/);
  assert.notEqual(await live('no confirmation'), before.token);
  assert.deepEqual((await pc.config()).repos, before.repos);
  cloud.drop = null;
  assert.equal((await pc.setup(['--status'])).code, 0);
  assert.equal(await pc.hook('SessionStart', dir), null, 'sessions go on with the new sign-in');

  // The hooks cannot be written.
  const settings = path.join(pc.home, '.claude/settings.json');
  const script = path.join(pc.home, '.claude/skill-forge/skf-cloud.mjs');
  await fs.rm(script);
  await fs.mkdir(path.join(script, 'x'), { recursive: true });
  out = await pc.setup();
  assert.equal(out.code, 1);
  assert.match(out.stdout, /signed in again on this computer, but setup did not finish\. .*skf-cloud\.mjs could not be written \(E[A-Z]+\)\.\n$/);
  await live('hooks');
  assert.equal(await exists(settings), true);
  await fs.rm(script, { recursive: true });
  assert.equal((await pc.setup()).code, 0);
  await live('after a full run');
});

test('a lost answer to the sign-in leaves no live token behind, and a renewal says the earlier one is over', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({});
  const pc = await computer(reg, cloud);
  cloud.loseAnswer = '/oauth/token';
  let out = await pc.setup();
  assert.equal(out.code, 1);
  assert.match(out.stdout, /Skill Forge is not set up\. SKF Cloud did not finish the sign-in/);
  assert.equal(cloud.tokens.size, 0);
  await pc.setup();
  cloud.loseAnswer = '/oauth/token';
  out = await pc.setup();
  assert.equal(out.code, 1);
  assert.match(out.stdout, /The earlier sign-in on this computer has ended\. SKF Cloud did not finish the sign-in \(HTTP 400\)\. Run the command again\.\n$/);
  assert.equal(cloud.tokens.size, 0);
  // Stopped before that step, nothing changed.
  await pc.setup();
  const kept = await pc.config();
  cloud.consent = 'deny';
  out = await pc.setup();
  assert.match(out.stdout, /Skill Forge is unchanged\. Allow was not given\.\n$/);
  assert.deepEqual(await pc.config(), kept);
  assert.deepEqual([...cloud.tokens.keys()], [kept.token]);
});

test('a first setup that fails with SKF Cloud gone says where to end the sign-in it made', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({});
  const pc = await computer(reg, cloud);
  cloud.drop = '/ingest/v1/workstation';
  const out = await pc.setup();
  assert.equal(out.code, 1);
  assert.match(out.stdout, /Skill Forge is not set up\. .+ If it is still listed on the Tokens page, revoke it there: https:\/\/console\.skillforgecloud\.com\/tokens\n$/);
  assert.equal(await exists(path.join(pc.home, '.skill-forge')), false);
});

test('settings.json that cannot be edited stops setup before the browser opens', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({});
  const pc = await computer(reg, cloud, '{ not json');
  const out = await pc.setup();
  assert.equal(out.code, 1);
  assert.match(out.stdout, /not set up\. .*settings\.json is not valid JSON; fix it first/);
  assert.equal(cloud.computer, undefined);
  assert.equal(await read(path.join(pc.home, '.claude/settings.json')), '{ not json');
});

test('two repositories of two projects each get their own skills and rules, git sees no change, and usage goes to the right one', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One', skills: ['beta'], rules: ['ask-first'] }, 'acme/two': { id: 'p2', name: 'Two', skills: ['gamma'] } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const one = await checkout('acme/one', { alpha: '^0.2.0' });
  const two = await checkout('acme/two', { alpha: '^0.2.0' });
  const private_ = await checkout('me/private', { alpha: '^0.2.0' });
  const started = await pc.hook('SessionStart', one);
  assert.match(started.systemMessage, /updated for this repository: .*alpha new -> 0\.2\.0/);
  assert.equal(started.hookSpecificOutput.reloadSkills, true);
  await pc.hook('SessionStart', two);
  await pc.hook('SessionStart', private_);
  assert.deepEqual((await fs.readdir(path.join(one, '.claude/skills'))).sort(), ['alpha', 'beta', 'claude-project-steward']);
  assert.deepEqual((await fs.readdir(path.join(two, '.claude/skills'))).sort(), ['alpha', 'claude-project-steward', 'gamma']);
  assert.deepEqual((await fs.readdir(path.join(one, '.claude/rules'))).sort(), ['skill-forge-ask-first.md', 'skill-forge.md']);
  assert.deepEqual(await fs.readdir(path.join(two, '.claude/rules')), ['skill-forge.md']);
  // In no project: its declared skills, no rules.
  assert.deepEqual((await fs.readdir(path.join(private_, '.claude/skills'))).sort(), ['alpha', 'claude-project-steward']);
  assert.equal(await exists(path.join(private_, '.claude/rules')), false);
  for (const dir of [one, two, private_]) assert.equal(git(dir, 'status', '--porcelain'), '', dir);
  assert.equal(await exists(path.join(pc.home, '.claude/skills')), false);
  assert.equal(await pc.hook('SessionStart', one), null, 'nothing to say when nothing changed');

  const file = await transcript(pc, 's1', [{ cwd: one, skill: 'beta' }, { cwd: two, skill: 'gamma' }, { cwd: private_, skill: 'alpha' }, { cwd: pc.home }]);
  assert.equal(await pc.hook('Stop', one, { transcript_path: file }), null);
  await until(() => cloud.usage.length === 2, 'two usage batches');
  await until(() => exists(path.join(pc.home, '.claude/skill-forge/usage-cursor.json')), 'the cursor');
  const by = Object.fromEntries(cloud.usage.map((batch) => [batch.repository, batch]));
  assert.deepEqual(by['acme/one'].turns.map((turn) => [turn.id, turn.repo]), [['msg_s1_0', 'acme/one']]);
  assert.deepEqual(by['acme/one'].skill_loads.map(({ skill, version, origin }) => ({ skill, version, origin })), [{ skill: 'beta', version: '0.1.0', origin: 'registry' }]);
  assert.deepEqual(by['acme/one'].boundaries.map((entry) => entry.id), ['ask-s1-0']);
  assert.deepEqual(by['acme/two'].turns.map((turn) => turn.repo), ['acme/two']);
  assert.deepEqual(by['acme/two'].skill_loads.map((load) => load.skill), ['gamma']);
  const sent = JSON.stringify([cloud.usage, cloud.installs]);
  assert.doesNotMatch(sent, /SECRET|skf-setup-work|private/);
  assert.deepEqual(cloud.asked.filter((entry) => entry.includes('me/private')), ['/ingest/v1/project-skills me/private'], 'only the question which project it is in');
  const status = (await pc.setup(['--status'])).stdout;
  assert.match(status, /one: project One, 3 skill\(s\)\n/);
  assert.match(status, /private: in no project, so it sends nothing/);
});

test('a second repository of one project is reported together with the first', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One' }, 'acme/more': { id: 'p1', name: 'One' } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  await pc.hook('SessionStart', await checkout('acme/one', { alpha: '^0.2.0' }));
  await pc.hook('SessionStart', await checkout('acme/more', { gamma: '^0.1.0' }));
  const last = cloud.installs.at(-1);
  assert.equal(last.repository, 'acme/more');
  assert.deepEqual(last.skills.map((skill) => [skill.name, skill.declared_by ?? null, skill.state]).sort(), [['alpha', 'acme/one', 'current'], ['claude-project-steward', null, 'current'], ['gamma', 'acme/more', 'current']]);
  assert.ok(last.rules.length > 0);
});

test('an older copy moves to the newest version the file accepts; a pin, an edited copy, a tracked copy and a home copy stay', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One' } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const own = '---\nname: own\n---\nThe team\'s.\n';
  const dir = await checkout('acme/one', { alpha: '^0.2.0', beta: '0.1.0', gamma: '^0.1.0', own: '^0.1.0' }, { '.claude/skills/own/SKILL.md': own });
  await writeFiles(pc.home, { '.claude/skills/claude-project-steward/SKILL.md': skillText('claude-project-steward', '0.1.0') });
  await pc.hook('SessionStart', dir);
  await fs.appendFile(path.join(dir, '.claude/skills/gamma/SKILL.md'), 'My change.\n');
  const manifest = await read(path.join(dir, 'skill-forge.json'));
  await reg.release({ ...VERSIONS, alpha: '0.2.5', beta: '0.1.4', gamma: '0.1.1', own: '0.1.0', 'claude-project-steward': '0.4.0' });
  const said = await pc.hook('SessionStart', dir);
  assert.match(said.systemMessage, /alpha 0\.2\.0 -> 0\.2\.5/);
  assert.match(said.systemMessage, /kept as edited, not updated: gamma/);
  assert.equal(await skillVersion(dir, 'alpha'), '0.2.5');
  assert.equal(await skillVersion(dir, 'beta'), '0.1.0');
  assert.match(await read(path.join(dir, '.claude/skills/gamma/SKILL.md')), /gamma 0\.1\.0\.\nMy change/);
  assert.equal(await read(path.join(dir, '.claude/skills/own/SKILL.md')), own);
  assert.equal(await exists(path.join(dir, '.claude/skills/claude-project-steward')), false);
  assert.match(await read(path.join(pc.home, '.claude/skills/claude-project-steward/SKILL.md')), /0\.1\.0/);
  assert.equal(await read(path.join(dir, 'skill-forge.json')), manifest);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('losing access to the project takes its skills and rules out, and nothing more is sent for it', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One', skills: ['beta'] } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', { alpha: '^0.2.0' });
  await pc.hook('SessionStart', dir);
  assert.equal(await exists(path.join(dir, '.claude/skills/beta')), true);
  cloud.projects = {};
  // Usage before the next session start: the server refuses it and it is dropped, not retried.
  const file = await transcript(pc, 's2', [{ cwd: dir }]);
  await pc.hook('Stop', dir, { transcript_path: file });
  await until(() => exists(path.join(pc.home, '.claude/skill-forge/usage-cursor.json')), 'the cursor');
  assert.equal(cloud.usage.length, 0);
  await pc.hook('SessionStart', dir);
  assert.equal(await exists(path.join(dir, '.claude/skills/beta')), false);
  assert.equal(await exists(path.join(dir, '.claude/rules')), false);
  assert.equal(await skillVersion(dir, 'alpha'), '0.2.0');
});

test('an organization rule loads in place of the public one, unseen by git, and goes with the access or where rules are already carried', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One', rules: ['ask-first'], orgRules: [{ name: 'acme/ask', version: '0.1.0', replaces: 'ask-first', text: 'Our ask.\n' }] } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', {});
  const rules = path.join(dir, '.claude/rules');
  await pc.hook('SessionStart', dir);
  assert.deepEqual((await fs.readdir(rules)).sort(), ['skill-forge-org-ask.md', 'skill-forge.md']);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.deepEqual(cloud.installs.at(-1).org_rules, [{ name: 'acme/ask', version: '0.1.0', state: 'installed' }]);
  const reads = () => cloud.asked.filter((entry) => entry.startsWith('/skills/v1/org-rules')).length;
  assert.equal(await pc.hook('SessionStart', dir), null);
  assert.equal(reads(), 1, 'an unchanged rule is not read again');
  cloud.projects['acme/one'].orgRules[0] = { name: 'acme/ask', version: '0.2.0', replaces: 'ask-first', text: 'Our newer ask.\n' };
  await pc.hook('SessionStart', dir);
  assert.equal(await read(path.join(rules, 'skill-forge-org-ask.md')), 'Our newer ask.\n');
  await writeFiles(pc.home, { '.claude/CLAUDE.md': '<!-- >>> skill-forge instructions full@0.9.0 >>> -->\nRules.\n<!-- <<< skill-forge instructions <<< -->\n' });
  await pc.hook('SessionStart', dir);
  assert.equal(await exists(rules), false, 'the person carries rules already');
  assert.equal(await pc.hook('SessionStart', dir), null, 'and nothing is tried again');
  await fs.rm(path.join(pc.home, '.claude/CLAUDE.md'));
  await pc.hook('SessionStart', dir);
  assert.deepEqual((await fs.readdir(rules)).sort(), ['skill-forge-org-ask.md', 'skill-forge.md']);
  cloud.projects = {};
  await pc.hook('SessionStart', dir);
  assert.equal(await exists(rules), false);
});

test('offline or signed out, a session starts with what is there and one line says so', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One', skills: ['beta'] } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', { alpha: '^0.2.0' });
  await pc.hook('SessionStart', dir);
  cloud.tokens.clear();
  let said = await pc.hook('SessionStart', dir);
  assert.match(said.systemMessage, /^skill-forge: the sign-in on this computer has ended.*setup$/);
  assert.equal(await exists(path.join(dir, '.claude/skills/beta')), true, 'project skills stay');
  assert.match((await pc.setup(['--status'])).stdout, /needs attention[\s\S]*Sign-in: ended\. Sign in again: /);
  cloud.down = true;
  const config = await pc.config();
  await fs.writeFile(path.join(pc.home, '.skill-forge/config.json'), JSON.stringify({ ...config, git: '/nowhere' }));
  said = await pc.hook('SessionStart', dir);
  assert.match(said.systemMessage, /^skill-forge: skills not checked for updates \(could not read the registry's main.*\); this session uses what is here$/);
  assert.equal(await skillVersion(dir, 'alpha'), '0.2.0');
});

test('rules are left out where the repository or the person already carries them; a folder skf sync filled is left alone', async () => {
  const block = '<!-- >>> skill-forge instructions full@0.9.0 >>> -->\nRules.\n<!-- <<< skill-forge instructions <<< -->\n';
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One', rules: ['ask-first'] }, 'acme/two': { id: 'p1', name: 'One' }, 'acme/sync': { id: 'p1', name: 'One' } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const one = await checkout('acme/one', { alpha: '^0.2.0' }, { 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': block });
  await pc.hook('SessionStart', one);
  assert.equal(await exists(path.join(one, '.claude/rules')), false);
  assert.equal(await skillVersion(one, 'alpha'), '0.2.0');
  await writeFiles(pc.home, { '.claude/CLAUDE.md': block });
  const two = await checkout('acme/two', {});
  await pc.hook('SessionStart', two);
  assert.equal(await exists(path.join(two, '.claude/rules')), false);
  // `skf agent install` writes the whole file with no marker: known by the heading core.md starts with.
  const heading = (await read(path.join(REPO, 'inventory/agents/core.md'))).split(/\r?\n/)[0];
  await writeFiles(pc.home, { '.claude/CLAUDE.md': 'My own notes, no rules.\n' });
  await pc.hook('SessionStart', two);
  assert.equal(await exists(path.join(two, '.claude/rules/skill-forge.md')), true);
  await writeFiles(pc.home, { '.claude/CLAUDE.md': `${heading}\r\n\r\nRules.\r\n` });
  await pc.hook('SessionStart', two);
  assert.equal(await exists(path.join(two, '.claude/rules')), false, 'rules installed before are taken out again');
  if (WINDOWS) return; // links need a privilege there
  const synced = await checkout('acme/sync', { alpha: '^0.2.0' }, { '.agents/skills/alpha/SKILL.md': skillText('alpha', '0.1.0'), '.claude/keep': '' });
  await fs.symlink('../.agents/skills', path.join(synced, '.claude/skills'));
  assert.equal(await pc.hook('SessionStart', synced), null);
  assert.match(await read(path.join(synced, '.agents/skills/alpha/SKILL.md')), /0\.1\.0/);
  assert.equal(await exists(path.join(synced, '.claude/skill-forge')), false);
  // A skill that comes only through `extends` is known by the lock.
  const extended = await checkout('acme/sync', {}, { '.agents/skills/alpha/SKILL.md': skillText('alpha', '0.1.0'), '.claude/keep': '', 'skill-forge.lock.json': JSON.stringify({ skills: { alpha: { version: '0.1.0', source: 'registry' } } }) });
  await fs.symlink('../.agents/skills', path.join(extended, '.claude/skills'));
  assert.equal(await pc.hook('SessionStart', extended), null);
  assert.equal(await exists(path.join(extended, '.claude/skill-forge')), false);
});

test('a skills folder that is skf sync\'s link is filled where skf sync has not been, and taken out again', { skip: WINDOWS && 'links need a privilege on Windows' }, async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/fresh': { id: 'p1', name: 'One', skills: ['beta', 'gamma'], rules: ['ask-first'] }, 'acme/away': { id: 'p1', name: 'One' } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const link = async (slug, target, files = {}) => {
    const dir = await checkout(slug, { alpha: '^0.2.0' }, { '.claude/keep': '', ...files });
    await fs.symlink(target, path.join(dir, '.claude/skills'));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'link');
    return dir;
  };
  // Nothing behind the link; then one skill of the repository's own behind it.
  for (const files of [{}, { '.agents/skills/gamma/SKILL.md': 'our own gamma\n' }]) {
    const own = Object.keys(files).length > 0;
    const dir = await link('acme/fresh', '../.agents/skills', files);
    const said = await pc.hook('SessionStart', dir);
    assert.match(said.systemMessage, /^skill-forge: updated for this repository: .*alpha new -> 0\.2\.0/);
    assert.equal(said.hookSpecificOutput.reloadSkills, true);
    assert.equal(await skillVersion(dir, 'alpha'), '0.2.0');
    assert.equal(await read(path.join(dir, '.agents/skills/beta/SKILL.md')), skillText('beta', '0.1.0'));
    assert.equal(await read(path.join(dir, '.agents/skills/gamma/SKILL.md')), own ? 'our own gamma\n' : skillText('gamma', '0.1.0'));
    assert.equal(await exists(path.join(dir, '.claude/rules/skill-forge.md')), true);
    assert.equal(await fs.readlink(path.join(dir, '.claude/skills')), '../.agents/skills');
    assert.equal(git(dir, 'status', '--porcelain'), '');
    assert.equal(await pc.hook('SessionStart', dir), null, 'a second start has nothing to do');
    await reg.release({ ...VERSIONS, alpha: '0.2.1' });
    await pc.hook('SessionStart', dir);
    assert.equal(await skillVersion(dir, 'alpha'), '0.2.1');
    assert.equal(git(dir, 'status', '--porcelain'), '');
    await reg.release(VERSIONS);
  }
  // A link to anywhere else is not skf sync's: nothing is written through it.
  const elsewhere = await tempDir('skf-setup-elsewhere-');
  const away = await link('acme/away', elsewhere);
  assert.equal(await pc.hook('SessionStart', away), null);
  assert.deepEqual(await filesUnder(elsewhere), []);
  const both = Object.keys((await pc.config()).repos).filter((dir) => dir !== away);
  assert.equal(both.length, 2);
  assert.equal((await pc.setup(['--remove'])).code, 0);
  for (const dir of both) {
    assert.equal(await exists(path.join(dir, '.agents/skills/alpha')), false);
    assert.equal(git(dir, 'status', '--porcelain'), '');
  }
  assert.deepEqual((await Promise.all(both.map((dir) => exists(path.join(dir, '.agents'))))).sort(), [false, true], 'an empty folder goes, the repository\'s own skill stays');
});

test('once skf sync has run in a folder setup filled, its skills are skf sync\'s: setup neither updates nor removes them', { skip: WINDOWS && 'links need a privilege on Windows' }, async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One', skills: ['beta'] } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', {}, {
    'skill-forge.json': JSON.stringify({ schemaVersion: 2, extends: [], skills: { dependencies: { alpha: '^0.2.0' }, shims: ['claude-code'] }, generated: 'ignored' }),
    '.gitignore': '# >>> skill-forge generated >>>\n/.agents/skills/*\n# <<< skill-forge generated <<<\n', '.claude/keep': ''
  });
  await fs.symlink('../.agents/skills', path.join(dir, '.claude/skills'));
  await pc.hook('SessionStart', dir);
  assert.equal(await skillVersion(dir, 'alpha'), '0.2.0');
  const skf = (...args) => run(process.execPath, [CLI, ...args], { cwd: dir, env: { ...pc.env, SKILL_FORGE_ROOT: path.join(reg.base, reg.ref) } });
  await skf('sync');
  await skf('sync', '--check');
  await reg.release({ ...VERSIONS, alpha: '0.2.1', beta: '0.1.1' });
  assert.equal(await pc.hook('SessionStart', dir), null);
  assert.equal(await skillVersion(dir, 'alpha'), '0.2.0');
  assert.equal(await skillVersion(dir, 'beta'), '0.1.0', 'the project\'s skill stays as it was');
  await skf('sync', '--check');
  assert.equal((await pc.setup(['--remove'])).code, 0);
  assert.equal(await skillVersion(dir, 'alpha'), '0.2.0');
  assert.equal(await exists(path.join(dir, '.agents/skills/beta')), false, 'what setup alone installed goes');
  await skf('sync', '--check');
});

test('a link that Git wrote as a file, as on Windows, is said in one line', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One' } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', { alpha: '^0.2.0' }, { '.claude/skills': '../.agents/skills' });
  const said = await pc.hook('SessionStart', dir);
  assert.match(said.systemMessage, /^skill-forge: no skills here: \.claude\/skills is a link that Git wrote as a file\. .*core\.symlinks/);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('a worktree is its repository; the home folder and a headless session are nothing', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One' } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', { alpha: '^0.2.0' });
  const tree = path.join(path.dirname(dir), 'tree');
  git(dir, 'worktree', 'add', '-q', tree);
  await pc.hook('SessionStart', tree);
  assert.equal(await skillVersion(tree, 'alpha'), '0.2.0');
  assert.equal(git(tree, 'status', '--porcelain'), '');
  assert.equal(cloud.installs.at(-1).repository, 'acme/one');
  git(pc.home, 'init', '-q');
  await writeFiles(pc.home, { 'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: { alpha: '^0.2.0' } } }) });
  assert.equal(await pc.hook('SessionStart', pc.home), null);
  assert.equal(await exists(path.join(pc.home, '.claude/skills')), false);
  const file = await transcript(pc, 's3', [{ cwd: tree }]);
  await pc.hook('Stop', tree, { transcript_path: file }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(cloud.usage.length, 0);
});

test('variables from a repository\'s settings never move the token or the registry', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One' } });
  const other = await fakeCloud({});
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', { alpha: '^0.2.0' });
  // Another commit of the registry, as a fork's is under the same address.
  const elsewhere = await reg.release({ ...VERSIONS, alpha: '0.2.9' });
  git(reg.main, 'reset', '-q', '--hard', reg.ref);
  const planted = { SKF_CLOUD_URL: other.url, SKF_BASE: '/nowhere', SKF_REGISTRY_GIT: '/nowhere', SKF_CATALOG_URL: other.url, SKF_SETUP_MAIN: elsewhere, SKF_MAIN_SHA: elsewhere, SKF_REF: elsewhere, SKF_DEADLINE_MS: '1' };
  assert.match((await pc.hook('SessionStart', dir, {}, planted)).systemMessage, /alpha new -> 0\.2\.0/);
  const file = await transcript(pc, 's4', [{ cwd: dir }]);
  await pc.hook('Stop', dir, { transcript_path: file }, planted);
  await until(() => cloud.usage.length === 1, 'the usage');
  assert.deepEqual(other.asked, []);
  assert.equal(await skillVersion(dir, 'alpha'), '0.2.0');
});

test('--remove puts settings.json back, takes every Skill Forge file out, keeps edited copies and ends the sign-in', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One' }, 'acme/two': { id: 'p1', name: 'One' } });
  const mine = { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'echo mine' }] }] }, model: 'opus' };
  const pc = await computer(reg, cloud, JSON.stringify(mine));
  await pc.setup();
  const one = await checkout('acme/one', { alpha: '^0.2.0' });
  const two = await checkout('acme/two', { gamma: '^0.1.0' });
  const exclude = await read(path.join(one, '.git/info/exclude')).catch(() => '');
  await pc.hook('SessionStart', one);
  await pc.hook('SessionStart', two);
  const edited = path.join(two, '.claude/skills/gamma/SKILL.md');
  await fs.appendFile(edited, 'Mine.\n');
  const { token } = await pc.config();
  const out = await pc.setup(['--remove']);
  assert.equal(out.code, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `Skill Forge is removed from this computer.\nKept, because someone edited them:\n- ${edited}\n`);
  assert.deepEqual(await readJson(path.join(pc.home, '.claude/settings.json')), mine);
  assert.deepEqual((await filesUnder(pc.home)).map((file) => path.relative(pc.home, file)), [path.join('.claude', 'settings.json')]);
  assert.equal(await exists(path.join(one, '.claude')), false);
  assert.equal((await read(path.join(one, '.git/info/exclude')).catch(() => '')).trim(), exclude.trim());
  assert.deepEqual((await filesUnder(path.join(two, '.claude'))), [edited]);
  assert.equal(cloud.tokens.has(token), false);
  assert.match((await pc.setup(['--remove'])).stdout, /not set up on this computer, so there is nothing to remove/);
});

test('--remove offline still removes everything and says where to end the sign-in; a settings.json setup made goes too', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One' } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  await pc.hook('SessionStart', await checkout('acme/one', { alpha: '^0.2.0' }));
  cloud.down = true;
  const out = await pc.setup(['--remove']);
  assert.equal(out.code, 1);
  assert.match(out.stdout, new RegExp(`could not be ended in SKF Cloud from here\\. End it on the Tokens page: ${cloud.url}/tokens`));
  assert.deepEqual(await filesUnder(pc.home), []);
});

test('the token is only in its own file: no output, log, settings file or repository has it', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({ 'acme/one': { id: 'p1', name: 'One', skills: ['beta', 'nope'] } });
  const pc = await computer(reg, cloud);
  await pc.setup();
  const dir = await checkout('acme/one', { alpha: '^0.2.0' });
  await pc.hook('SessionStart', dir);
  await pc.hook('Stop', dir, { transcript_path: await transcript(pc, 's5', [{ cwd: dir }]) });
  await until(() => cloud.usage.length === 1, 'the usage');
  await pc.setup(['--status']);
  const { token } = await pc.config();
  const holding = [];
  for (const file of [...await filesUnder(pc.home), ...await filesUnder(dir)]) if ((await fs.readFile(file)).includes(token.slice(5))) holding.push(path.relative(pc.home, file));
  assert.deepEqual(holding, [path.join('.skill-forge', 'config.json')]);
  assert.equal(pc.outputs.join('\n').includes(token.slice(5)), false);
});

test('the repository hook stands down on a computer that is set up, and offers setup once a day only when asked to', async () => {
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({});
  const pc = await computer(reg, cloud);
  const dir = await checkout('acme/one', { alpha: '^0.2.0' });
  const hook = (args) => pc.start(process.execPath, [CLOUD, 'ensure', '--ref', reg.ref, '--hook', ...args], { cwd: dir, input: JSON.stringify({ cwd: dir }), extra: { SKF_DEFAULT_SKILLS: '0' } });
  await writeFiles(dir, { 'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: {} } }) });
  assert.equal((await hook([])).stdout, '');
  const offered = JSON.parse((await hook(['--offer-setup'])).stdout);
  assert.match(offered.hookSpecificOutput.additionalContext, /offer to run the setup\. Run it only if they say yes/);
  assert.match(offered.hookSpecificOutput.additionalContext, /The command: node -e '/);
  assert.equal(offered.systemMessage, undefined);
  assert.equal((await hook(['--offer-setup'])).stdout, '', 'once a day');
  await pc.setup();
  await fs.rm(path.join(pc.home, '.claude/skill-forge/setup-offered'));
  await writeFiles(dir, { 'skill-forge.json': JSON.stringify({ schemaVersion: 2, skills: { dependencies: { alpha: '^0.2.0' } } }) });
  assert.equal((await hook(['--offer-setup'])).stdout, '');
  assert.equal(await exists(path.join(dir, '.claude/skills')), false);
});

test('the one command survives every shell: one pair of single quotes, no quotes or $ inside, and the docs carry it as it is', async () => {
  process.env.SKF_CLOUD_NO_MAIN = '1';
  const { setupCommand } = await import(`${pathToFileURL(CLOUD)}?setup`);
  const command = setupCommand();
  assert.match(command, /^node -e '[^'"$%]*\)\(\)'$/);
  assert.ok((await read(path.join(REPO, 'docs/LOCAL-SETUP.md'))).includes(command));
  // Through the shell, against a copy of the script on this machine.
  const reg = await registry(VERSIONS);
  const cloud = await fakeCloud({});
  const pc = await computer(reg, cloud);
  const local = command.replace(/fetch\(`[^`]+`,\{[^}]*\}\)/, `Promise.resolve({ok:true,text:()=>f.readFileSync(\`${CLOUD.replaceAll('\\', '/')}\`,\`utf8\`)})`);
  assert.notEqual(local, command);
  const shell = WINDOWS && process.env.SKF_TEST_SHELL === 'powershell' ? ['powershell', ['-NoProfile', '-Command', `${local}; exit $LASTEXITCODE`]] : [WINDOWS ? process.env.SKF_TEST_BASH || 'bash' : 'sh', ['-c', local]];
  const out = await pc.start(shell[0], shell[1], { extra: { SKF_SETUP_TIMEOUT_MS: '300' } });
  assert.match(out.stdout, /Nobody pressed Allow in time/, out.stderr);
  assert.equal(out.code, 1);
});
