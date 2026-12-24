import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// skf-cloud usage --push (spec issue #83): a session's usage records and the install state, sent to SKF Cloud's
// ingest API (skill-forge-cloud docs/API-V1.md). A local HTTP server stands in for the API.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
process.env.SKF_CLOUD_NO_MAIN = '1';
const { awaitInstallReport, cloudBatches, cloudConfig, proxyFor, tokenExpiring, cloudRecords, tunnelRequest } = await import(pathToFileURL(CLOUD).href);
delete process.env.SKF_CLOUD_NO_MAIN;

const TOKEN = `skfi_${'A'.repeat(43)}`;
const SECRET = 'PROMPT-TEXT-MUST-NOT-LEAK';
const ITEM = 'DEF-20261201-item-aaaa';

const tempDirs = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
const servers = [];
const tunnels = [];
after(async () => {
  for (const socket of tunnels) socket.destroy();
  for (const server of servers) {
    server.close();
    server.closeAllConnections?.();
  }
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
});

/** A stand-in API: records each request; `answer` decides the status per call. */
async function fakeApi(answer = () => 200, more = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, auth: req.headers.authorization, body: JSON.parse(body || 'null') };
      requests.push(entry);
      const status = answer(entry, requests.length);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(status === 200 ? { accepted: 1, duplicates: 0, rejected: [], status: 'applied', ...more } : { error: 'nope' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

const now = Date.now();
const at = (minute) => new Date(now - (60 - minute) * 60000).toISOString();
const usage = (out) => ({ input_tokens: 2, output_tokens: out, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100 } });
function call(id, minute, out, blocks, cwd) {
  return blocks.map((block) => ({ type: 'assistant', uuid: `${id}-${block.type}`, cwd, timestamp: at(minute), effort: 'high', message: { id, model: 'claude-opus-5-5', usage: usage(out), content: [block] } }));
}
const text = (value) => ({ type: 'text', text: value });
const tool = (id, name, input) => ({ type: 'tool_use', id, name, input });
const ask = (minute, uuid, extra = {}) => ({ type: 'user', uuid, timestamp: at(minute), message: { content: SECRET }, ...extra });
const result = (minute, id) => ({ type: 'user', uuid: `r-${id}`, timestamp: at(minute), message: { content: [{ type: 'tool_result', tool_use_id: id, content: SECRET }] } });

/** A home with an installed registry skill, a clone with a GitHub remote, and a session transcript. */
async function fixture() {
  const homeDir = await tempDir('skf-push-home-');
  const reposDir = await tempDir('skf-push-repos-');
  const clone = path.join(reposDir, 'app');
  await fs.mkdir(path.join(clone, '.git'), { recursive: true });
  await fs.writeFile(path.join(clone, '.git', 'config'), '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://github.com/acme/app.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n');
  await fs.mkdir(path.join(homeDir, '.claude/skill-forge'), { recursive: true });
  await fs.mkdir(path.join(homeDir, '.claude/skills/code-quality'), { recursive: true });
  await fs.writeFile(path.join(homeDir, '.claude/skills/code-quality/SKILL.md'), 'x'.repeat(4000));
  await fs.copyFile(CLOUD, path.join(homeDir, '.claude/skill-forge/skf-cloud.mjs'));
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/state.json'), JSON.stringify({
    version: 2, ref: 'a'.repeat(40), skills: ['code-quality'], skillSources: { 'code-quality': 'env' }, files: {},
    versions: { 'skill:code-quality': '0.3.1' }, failed: [], reposDir
  }));
  const dir = path.join(homeDir, '.claude/projects/-home-user');
  await fs.mkdir(dir, { recursive: true });
  const transcript = path.join(dir, '0b8e3f6a-1111-2222-3333-444455556666.jsonl');
  const records = [
    ask(0, 'u0'),
    ...call('msg_1', 1, 10, [text(SECRET), tool('toolu_1', 'Skill', { skill: 'code-quality' })], clone),
    result(1, 'toolu_1'),
    ...call('msg_2', 2, 20, [tool('toolu_2', 'mcp__Defect_Drainer__claim_defect', { defect_id: ITEM, session: SECRET })], clone),
    result(2, 'toolu_2'),
    ...call('msg_3', 3, 30, [tool('toolu_3', 'mcp__Defect_Drainer__report_progress', { defect_id: ITEM, stage: 'fix', note: SECRET })], clone),
    ...call('msg_4', 4, 40, [text('fixing')], clone),
    { type: 'system', subtype: 'compact_boundary', uuid: 'c1', timestamp: at(5), content: SECRET },
    ask(5, 'summary', { isCompactSummary: true }),
    ...call('msg_5', 6, 50, [tool('toolu_5', 'mcp__Defect_Drainer__submit_fix', { defect_id: ITEM })], clone),
    ...call('msg_6', 7, 60, [tool('toolu_6', 'Skill', { skill: 'anthropic-skills:docx' })], clone),
    ask(8, 'u1', { isMeta: true })
  ];
  await fs.writeFile(transcript, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`);
  const side = path.join(dir, '0b8e3f6a-1111-2222-3333-444455556666', 'subagents');
  await fs.mkdir(side, { recursive: true });
  await fs.writeFile(path.join(side, 'agent-1.jsonl'), `${JSON.stringify({ type: 'assistant', isSidechain: true, timestamp: at(4), message: { id: 'msg_s1', model: 'claude-haiku-5-5', usage: usage(7), content: [text(SECRET)] } })}\n`);
  return { homeDir, reposDir, transcript };
}

const envFor = (homeDir, extra = {}) => {
  // No proxy unless a test gives one: a session's own proxy must not reach the fake APIs.
  const env = { ...process.env, HOME: homeDir, SKF_CLOUD_TOKEN: TOKEN, CLAUDE_CODE_ENTRYPOINT: 'remote_projects', HTTPS_PROXY: undefined, https_proxy: undefined, NO_PROXY: undefined, no_proxy: undefined, NODE_USE_ENV_PROXY: undefined, ...extra };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
  return env;
};
const push = (homeDir, url, transcript, extra = {}) => run('node', [CLOUD, 'usage', '--push', '--transcript', transcript], { env: envFor(homeDir, { SKF_CLOUD_URL: url, ...extra }) });
const readLog = async (homeDir) => (await fs.readFile(path.join(homeDir, '.claude/skill-forge/usage.log'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line));

test('cloudConfig: on only with a well-formed URL and ingest token; SKF_CLOUD=0 turns it off', () => {
  assert.deepEqual(cloudConfig({}), { off: null });
  assert.deepEqual(cloudConfig({ SKF_CLOUD_URL: 'https://api.example.com/', SKF_CLOUD_TOKEN: TOKEN }), { url: 'https://api.example.com', token: TOKEN });
  assert.deepEqual(cloudConfig({ SKF_CLOUD_URL: 'https://api.example.com', SKF_CLOUD_TOKEN: TOKEN, SKF_CLOUD: '0' }), { off: null });
  assert.match(cloudConfig({ SKF_CLOUD_URL: 'https://api.example.com' }).off, /SKF_CLOUD_TOKEN is not/);
  assert.match(cloudConfig({ SKF_CLOUD_TOKEN: TOKEN }).off, /SKF_CLOUD_URL is not/);
  assert.match(cloudConfig({ SKF_CLOUD_URL: 'https://api.example.com', SKF_CLOUD_TOKEN: 'skfr_x' }).off, /not an ingest token/);
  assert.match(cloudConfig({ SKF_CLOUD_URL: 'http://api.example.com', SKF_CLOUD_TOKEN: TOKEN }).off, /not an https URL/);
  assert.ok(cloudConfig({ SKF_CLOUD_URL: 'http://127.0.0.1:9', SKF_CLOUD_TOKEN: TOKEN }).url, 'plain http only to this machine');
});

test('cloudBatches keeps each request within 2,000 records', () => {
  const turns = Array.from({ length: 4500 }, (_, index) => ({ id: `m${index}`, at: 'x', model: 'm', in: 1, out: 1 }));
  const batches = cloudBatches({ v: 1, session: 's' }, { turns, skill_loads: [], boundaries: [{ id: 'b', at: 'x', kind: 'ask' }] });
  assert.deepEqual(batches.map((body) => body.turns.length + body.boundaries.length), [2000, 2000, 501]);
  assert.ok(batches.every((body) => body.v === 1 && body.session === 's'));
});

test('usage --push sends turns, skill loads and boundaries once, with no content, and moves the cursor', async () => {
  const { homeDir, transcript } = await fixture();
  const api = await fakeApi();
  await push(homeDir, api.url, transcript);
  assert.equal(api.requests.length, 1);
  const [request] = api.requests;
  assert.equal(request.url, '/ingest/v1/usage');
  assert.equal(request.auth, `Bearer ${TOKEN}`);
  const body = request.body;
  assert.equal(body.session, '0b8e3f6a-1111-2222-3333-444455556666');
  assert.equal(body.harness, `skf@${'a'.repeat(40)}`);
  assert.equal(body.agent, 'claude-code');
  assert.deepEqual(body.turns.map((turn) => turn.id), ['msg_1', 'msg_2', 'msg_3', 'msg_4', 'msg_5', 'msg_6', 'msg_s1']);
  const byId = Object.fromEntries(body.turns.map((turn) => [turn.id, turn]));
  assert.deepEqual(byId.msg_1, { id: 'msg_1', model: 'claude-opus-5-5', effort: 'high', sidechain: false, in: 2, out: 10, cache_w_5m: 0, cache_w_1h: 100, cache_r: 1000, at: at(1), repo: 'acme/app' });
  assert.equal(byId.msg_2.work_ref, `dd:${ITEM}`);
  assert.equal(byId.msg_2.stage, 'diagnose');
  assert.equal(byId.msg_4.stage, 'fix', 'a stage mark applies to later turns of the claim');
  assert.equal(byId.msg_6.work_ref, undefined, 'after the resolving call the turn is outside the item');
  assert.equal(byId.msg_s1.sidechain, true);
  assert.deepEqual(body.skill_loads, [
    { id: 'toolu_1', at: at(1), skill: 'code-quality', origin: 'registry', version: '0.3.1', load_bytes: 4000, source: 'declared', sidechain: false },
    { id: 'toolu_6', at: at(7), skill: 'docx', origin: 'other', source: 'external', sidechain: false }
  ]);
  assert.deepEqual(body.boundaries.map((entry) => [entry.id, entry.kind]), [['u0', 'ask'], ['c1', 'compact']], 'tool results, meta lines and the compact summary are not asks');
  assert.ok(!JSON.stringify(body).includes(SECRET));

  // Nothing new: no request. New lines: only those go.
  await push(homeDir, api.url, transcript);
  assert.equal(api.requests.length, 1);
  await fs.appendFile(transcript, `${JSON.stringify(ask(9, 'u2'))}\n${call('msg_7', 9, 5, [text('more')]).map((record) => JSON.stringify(record)).join('\n')}\n`);
  await push(homeDir, api.url, transcript);
  assert.equal(api.requests.length, 2);
  assert.deepEqual(api.requests[1].body.turns.map((turn) => turn.id), ['msg_7']);
  assert.deepEqual(api.requests[1].body.boundaries.map((entry) => entry.id), ['u2']);
  assert.equal(api.requests[1].body.skill_loads.length, 0);
  assert.deepEqual(await readLog(homeDir), []);
});

test('a failed push keeps the cursor and is retried whole; failures are logged without the token', async () => {
  const { homeDir, transcript } = await fixture();
  const api = await fakeApi((entry, n) => (n === 1 ? 500 : 200));
  await push(homeDir, api.url, transcript);
  await push(homeDir, api.url, transcript);
  assert.equal(api.requests.length, 2);
  assert.deepEqual(api.requests[1].body, api.requests[0].body, 'the retry sends the same records (the server keeps each once)');
  const log = await readLog(homeDir);
  assert.deepEqual(log.map((entry) => [entry.sink, entry.kind, entry.reason, entry.status]), [['cloud', 'failed', 'HTTP 500', 500]]);
  assert.ok(!JSON.stringify(log).includes(TOKEN));
});

test('doctor names a refused token, a blocked host and a missing token, and stays quiet after a success', async () => {
  const { homeDir, reposDir, transcript } = await fixture();
  const doctor = async (extra) => JSON.parse((await run('node', [CLOUD, 'doctor', '--repos-dir', reposDir, '--json', '--offline'], { env: envFor(homeDir, extra) })).stdout);
  const cloudIds = (report) => report.findings.map((entry) => entry.id).filter((id) => /^D-usage-(push|token)/.test(id));

  const refusing = await fakeApi(() => 401);
  await push(homeDir, refusing.url, transcript);
  const report = await doctor({ SKF_CLOUD_URL: refusing.url });
  assert.deepEqual(cloudIds(report), ['D-usage-token-rejected']);
  assert.ok(!report.findings.some((entry) => entry.id === 'D-usage-failed'), 'cloud lines are not DD resolving calls');
  assert.ok(!JSON.stringify(report).includes(TOKEN));

  // A host that does not resolve: what the thread proxy does for a host not on Allowed domains.
  await push(homeDir, 'https://skf-cloud-test.invalid', transcript);
  assert.deepEqual(cloudIds(await doctor({ SKF_CLOUD_URL: 'https://skf-cloud-test.invalid' })), ['D-usage-push-blocked']);
  assert.match((await doctor({ SKF_CLOUD_URL: 'https://skf-cloud-test.invalid' })).findings.find((entry) => entry.id === 'D-usage-push-blocked').fix, /skf-cloud-test\.invalid under Allowed domains .*added after this thread's container started, it works from the next new thread/);

  const ok = await fakeApi();
  await push(homeDir, ok.url, transcript);
  assert.deepEqual(cloudIds(await doctor({ SKF_CLOUD_URL: ok.url })), []);
  assert.deepEqual(cloudIds(await doctor({ SKF_CLOUD_URL: ok.url, SKF_CLOUD_TOKEN: undefined })), ['D-usage-token-missing']);
  assert.deepEqual(cloudIds(await doctor({ SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined })), []);
});

test('the push hook starts a detached push in interactive sessions only and returns at once', async () => {
  const { homeDir, transcript } = await fixture();
  const api = await fakeApi();
  const hook = (env, event = { hook_event_name: 'Stop', transcript_path: transcript }) => new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn('node', [path.join(homeDir, '.claude/skill-forge/skf-cloud.mjs'), 'usage', '--push', '--hook'], { env: envFor(homeDir, { SKF_CLOUD_URL: api.url, ...env }) });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, ms: Date.now() - started }));
    child.stdin.end(JSON.stringify(event));
  });
  const waitFor = async (n) => {
    for (let i = 0; i < 100 && api.requests.length < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  };

  for (const entrypoint of ['sdk-cli', 'sdk-ts', 'unknown', undefined]) {
    assert.deepEqual(await hook({ CLAUDE_CODE_ENTRYPOINT: entrypoint }).then(({ code, stdout }) => ({ code, stdout })), { code: 0, stdout: '' });
  }
  assert.deepEqual(await hook({ SKF_CLOUD: '0' }).then(({ stdout }) => stdout), '');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(api.requests.length, 0, 'headless runs and SKF_CLOUD=0 send nothing');

  const stop = await hook({});
  assert.deepEqual([stop.code, stop.stdout], [0, '']);
  assert.ok(stop.ms < 2000, `the hook returns before the push (${stop.ms} ms)`);
  await waitFor(1);
  assert.equal(api.requests.length, 1);

  await hook({}, { hook_event_name: 'SessionEnd', transcript_path: transcript });
  await waitFor(2);
  assert.deepEqual(api.requests[1].body.boundaries.map((entry) => entry.kind), ['end']);
});

test('install --refresh adds the Stop and SessionEnd hooks and reports installs when on, and removes the hooks when off', async () => {
  const { homeDir } = await fixture();
  const api = await fakeApi();
  const other = { hooks: [{ type: 'command', command: 'echo mine' }] };
  await fs.writeFile(path.join(homeDir, '.claude/settings.json'), JSON.stringify({ hooks: { Stop: [other] } }));
  const settings = async () => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/settings.json'), 'utf8'));
  const refresh = (extra) => run('node', [CLOUD, 'install', '--refresh'], { env: envFor(homeDir, { SKF_REFRESH_FAILED: 'offline test', SKF_CLOUD_URL: api.url, ...extra }) });
  const ours = { hooks: [{ type: 'command', command: 'node "$HOME/.claude/skill-forge/skf-cloud.mjs" usage --push --hook', timeout: 5 }] };

  const { stdout } = await refresh({});
  assert.deepEqual((await settings()).hooks, { Stop: [other, ours], SessionEnd: [ours] });
  // With time to spare the report is awaited, so it is in before the refresh returns (spec #107).
  const installs = api.requests.filter((entry) => entry.url === '/ingest/v1/installs');
  assert.equal(installs.length, 1);
  assert.equal(installs[0].body.trigger, 'refresh');
  assert.equal(installs[0].body.skf_ref, 'a'.repeat(40));
  assert.deepEqual(installs[0].body.skills, [{ name: 'code-quality', version: '0.3.1', origin: 'home', state: 'edited' }], 'no recorded hash: the copy reads as edited');
  assert.match(installs[0].body.install_id, /^[0-9a-f]{32}$/);
  assert.ok(!stdout.includes(TOKEN));
  assert.ok(!(await fs.readFile(path.join(homeDir, 'skf-setup.log'), 'utf8')).includes(TOKEN));

  await refresh({});
  assert.deepEqual((await settings()).hooks, { Stop: [other, ours], SessionEnd: [ours] }, 'a second refresh adds no second hook');
  await refresh({ SKF_CLOUD_TOKEN: undefined });
  assert.deepEqual((await settings()).hooks, { Stop: [other] });
});

test('a hanging API delays install --refresh by at most the 5 s request cap, and the thread hears of it', async () => {
  const { homeDir } = await fixture();
  const hanging = http.createServer(() => {});
  await new Promise((resolve) => hanging.listen(0, '127.0.0.1', resolve));
  servers.push(hanging);
  const started = Date.now();
  const { stdout } = await run('node', [CLOUD, 'install', '--refresh', '--hook'], { env: envFor(homeDir, { SKF_REFRESH_FAILED: 'offline test', SKF_CLOUD_URL: `http://127.0.0.1:${hanging.address().port}` }) });
  assert.ok(Date.now() - started < 8000, `refresh took ${Date.now() - started} ms`);
  assert.match(JSON.parse(stdout).hookSpecificOutput.additionalContext, /\nUsage: not reaching SKF Cloud \(timed out\)\. Records wait in the transcript/);
  hanging.closeAllConnections();
});

test('the install report is awaited only while 10 s of the 30 s hook budget are left', () => {
  assert.equal(awaitInstallReport(0), true);
  assert.equal(awaitInstallReport(20000), true);
  assert.equal(awaitInstallReport(20001), false);
});

test('thread start tells the agent when usage is not reaching SKF Cloud, and stays quiet when it is', async () => {
  const { homeDir } = await fixture();
  const context = async (extra) => {
    const { stdout } = await run('node', [CLOUD, 'install', '--refresh', '--hook'], { env: envFor(homeDir, { SKF_REFRESH_FAILED: 'offline test', ...extra }) });
    return JSON.parse(stdout).hookSpecificOutput.additionalContext;
  };
  const ask = /tell the user in one sentence that this thread's skill usage is not reaching SKF Cloud, and the fix the Usage line names/;

  const refusing = await fakeApi(() => 401);
  const rejected = await context({ SKF_CLOUD_URL: refusing.url });
  assert.match(rejected, /\nUsage: not reaching SKF Cloud \(the server refused the token \(401\)\)\. The server refused the token: create a new ingest token in the Console/);
  assert.match(rejected, ask);
  assert.ok(!rejected.includes(TOKEN));
  assert.equal(refusing.requests.length, 1);
  assert.deepEqual((await readLog(homeDir)).map((entry) => [entry.kind, entry.status]), [['rejected', 401]], 'usage.log keeps its line as before');

  const blocked = await context({ SKF_CLOUD_URL: 'https://skf-cloud-test.invalid' });
  assert.match(blocked, /\nUsage: not reaching SKF Cloud \(the host did not resolve \((?:ENOTFOUND|EAI_AGAIN)\)\)\. Add skf-cloud-test\.invalid under Allowed domains .*it works from the next new thread\./);

  const halfSet = await context({ SKF_CLOUD_URL: 'https://skf-cloud-test.invalid', SKF_CLOUD_TOKEN: undefined });
  assert.match(halfSet, /\nUsage: not sent to SKF Cloud: SKF_CLOUD_URL is set but SKF_CLOUD_TOKEN is not\. The fix is in the environment's settings/);
  assert.match(halfSet, ask);

  const ok = await fakeApi();
  for (const extra of [{ SKF_CLOUD_URL: ok.url }, { SKF_CLOUD_URL: undefined, SKF_CLOUD_TOKEN: undefined }, { SKF_CLOUD: '0', SKF_CLOUD_URL: ok.url }]) {
    const quiet = await context(extra);
    assert.ok(!quiet.includes('Usage:'), quiet);
    assert.doesNotMatch(quiet, ask);
  }
  assert.equal(ok.requests.length, 1, 'SKF_CLOUD=0 sends nothing');
});

test('thread start warns when the ingest token expires soon, and only then (DD chkb)', async () => {
  const { homeDir } = await fixture();
  const context = async (url) => {
    const { stdout } = await run('node', [CLOUD, 'install', '--refresh', '--hook'], { env: envFor(homeDir, { SKF_REFRESH_FAILED: 'offline test', SKF_CLOUD_URL: url }) });
    return JSON.parse(stdout).hookSpecificOutput.additionalContext;
  };
  const soon = await fakeApi(() => 200, { token: { expires_at: '2027-05-30T09:00:00Z', state: 'expiring', days_left: 12 } });
  const warned = await context(soon.url);
  assert.match(warned, /\nUsage: this environment's SKF Cloud ingest token expires on 2027-05-30 \(in 12 days\); after that its usage stops reaching SKF Cloud and is lost\. The user makes a replacement in the Console \(Tokens, Replace\)/);
  assert.match(warned, /tell the user in one sentence that this environment's SKF Cloud token expires on 2027-05-30, and the fix the Usage line names/);
  assert.ok(!warned.includes(TOKEN));

  const far = await fakeApi(() => 200, { token: { expires_at: '2027-05-30T09:00:00Z', state: 'active', days_left: 120 } });
  assert.ok(!(await context(far.url)).includes('Usage:'), 'an active token says nothing');
});

test('records up to a year old are sent, older ones are not (DD chkb)', async () => {
  const dir = await tempDir('skf-push-age-');
  const transcript = path.join(dir, 'aged.jsonl');
  const day = 24 * 3600 * 1000;
  const turn = (id, ago) => ({ type: 'assistant', uuid: id, timestamp: new Date(now - ago * day).toISOString(), message: { id, model: 'claude-opus-5-5', usage: usage(1), content: [text('x')] } });
  await fs.writeFile(transcript, [turn('msg_month', 30), turn('msg_old', 400)].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const { records } = cloudRecords({ transcript, now });
  assert.deepEqual(records.turns.map((entry) => entry.id), ['msg_month']);
});

test('tokenExpiring reads only a well-formed expiring answer', () => {
  assert.deepEqual(tokenExpiring({ expires_at: '2027-05-30T09:00:00Z', state: 'expiring', days_left: 0 }), { on: '2027-05-30', days: 0 });
  for (const bad of [undefined, null, {}, { state: 'active', expires_at: '2027-05-30T09:00:00Z', days_left: 3 },
    { state: 'expiring', expires_at: 'soon', days_left: 3 }, { state: 'expiring', expires_at: '2027-05-30T09:00:00Z', days_left: '3' },
    { state: 'expiring', expires_at: '2027-05-30T09:00:00Z', days_left: -1 }]) {
    assert.equal(tokenExpiring(bad), null, JSON.stringify(bad));
  }
});

test('usage --push without --transcript says it sent nothing', async () => {
  const { homeDir } = await fixture();
  const api = await fakeApi();
  const { stdout, stderr } = await run('node', [CLOUD, 'usage', '--push'], { env: envFor(homeDir, { SKF_CLOUD_URL: api.url }) });
  assert.equal(stdout, '');
  assert.match(stderr, /sent nothing: give --transcript/);
  assert.equal(api.requests.length, 0);
});

// --- the session proxy (DD zz8d): Node's fetch ignores HTTPS_PROXY, so the script tunnels itself ---

test('proxyFor: HTTPS_PROXY for https hosts unless NO_PROXY names them', () => {
  const env = { HTTPS_PROXY: 'http://127.0.0.1:3128', NO_PROXY: 'localhost, .internal.example,*.svc.local,10.0.0.0/8,::1,api.example.com:443' };
  const via = (url, over = {}) => proxyFor(url, { ...env, ...over })?.href ?? null;
  assert.equal(via('https://ingest.skillforgecloud.com'), 'http://127.0.0.1:3128/');
  assert.equal(via('http://ingest.skillforgecloud.com'), null, 'only https requests tunnel');
  assert.equal(via('https://localhost:8443'), null);
  assert.equal(via('https://internal.example'), null, '.domain covers the domain itself');
  assert.equal(via('https://a.b.internal.example'), null);
  assert.equal(via('https://notinternal.example'), 'http://127.0.0.1:3128/');
  assert.equal(via('https://x.svc.local'), null);
  assert.equal(via('https://10.2.3.4'), null, 'CIDR range');
  assert.equal(via('https://11.2.3.4'), 'http://127.0.0.1:3128/');
  assert.equal(via('https://[::1]:9'), null);
  assert.equal(via('https://api.example.com'), null, 'a :port suffix is ignored');
  assert.equal(via('https://anything.example', { NO_PROXY: '*' }), null);
  assert.equal(via('https://x.example', { HTTPS_PROXY: undefined, https_proxy: 'proxy.local:8080', NO_PROXY: undefined }), 'http://proxy.local:8080/', 'lower case and no scheme');
  assert.equal(via('https://x.example', { HTTPS_PROXY: '' }), null);
  assert.equal(via('https://x.example', { HTTPS_PROXY: 'socks5://127.0.0.1:1080' }), null, 'only http:// proxies');
});

const hasOpenssl = await run('openssl', ['version']).then(() => true, () => false);

/** A self-signed certificate for 127.0.0.1 and ingest.skf.invalid, trusted by child processes through NODE_EXTRA_CA_CERTS. */
async function testCert() {
  const dir = await tempDir('skf-push-tls-');
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:ingest.skf.invalid']);
  return { key: await fs.readFile(key), cert: await fs.readFile(cert), certFile: cert };
}

/** The fake API over HTTPS. */
async function fakeHttpsApi(cert) {
  const https = await import('node:https');
  const requests = [];
  const server = https.createServer({ key: cert.key, cert: cert.cert }, (req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body || 'null') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ accepted: 1, duplicates: 0, rejected: [], status: 'applied' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `https://127.0.0.1:${server.address().port}`, requests };
}

/** A CONNECT proxy like the session's: tunnels to allowed authorities, answers 403 to the rest. */
async function fakeProxy(allow = () => true) {
  const net = await import('node:net');
  const connects = [];
  const server = http.createServer((req, res) => {
    res.writeHead(405);
    res.end();
  });
  server.on('connect', (req, client, head) => {
    connects.push({ authority: req.url, auth: req.headers['proxy-authorization'] });
    if (!allow(req.url)) {
      client.end('HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\nblocked');
      return;
    }
    const [host, port] = req.url.split(':');
    // The proxy does the DNS: a `.invalid` host (no DNS anywhere) is the fake API on 127.0.0.1.
    const upstream = net.connect(Number(port), host.endsWith('.invalid') ? '127.0.0.1' : host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    tunnels.push(client, upstream);
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, connects };
}

test('usage --push goes through HTTPS_PROXY with the CA from NODE_EXTRA_CA_CERTS, and skips it for NO_PROXY hosts', { skip: !hasOpenssl && 'openssl is not installed here' }, async () => {
  const cert = await testCert();
  const { homeDir, transcript } = await fixture();
  const api = await fakeHttpsApi(cert);
  const proxy = await fakeProxy();
  const authority = new URL(api.url).host;

  // DNS for the ingest host fails here unless the proxy does it, as in a limited-network environment.
  await push(homeDir, api.url, transcript, { HTTPS_PROXY: proxy.url.replace('http://', 'http://user:p%40ss@'), NO_PROXY: 'localhost', NODE_EXTRA_CA_CERTS: cert.certFile });
  assert.equal(proxy.connects.length, 1);
  assert.equal(proxy.connects[0].authority, authority);
  assert.equal(proxy.connects[0].auth, `Basic ${Buffer.from('user:p@ss').toString('base64')}`);
  assert.equal(api.requests.length, 1);
  assert.equal(api.requests[0].url, '/ingest/v1/usage');
  assert.equal(api.requests[0].auth, `Bearer ${TOKEN}`);
  assert.equal(api.requests[0].body.turns.length, 7);
  assert.deepEqual(await readLog(homeDir), [], 'the cursor moved: nothing logged');

  // NO_PROXY names the host: the request goes direct and the proxy sees nothing.
  await fs.appendFile(transcript, `${call('msg_8', 10, 5, [text('more')]).map((record) => JSON.stringify(record)).join('\n')}\n`);
  await push(homeDir, api.url, transcript, { HTTPS_PROXY: proxy.url, NO_PROXY: '127.0.0.0/8', NODE_EXTRA_CA_CERTS: cert.certFile });
  assert.equal(proxy.connects.length, 1);
  assert.equal(api.requests.length, 2);
});

test('usage --push reaches a host only the proxy can resolve (DD 40su)', { skip: !hasOpenssl && 'openssl is not installed here' }, async () => {
  const cert = await testCert();
  const { homeDir, transcript } = await fixture();
  const api = await fakeHttpsApi(cert);
  const proxy = await fakeProxy();
  // No DNS answers for `.invalid`: a request that looks the host up itself fails ENOTFOUND, as in a cloud sandbox.
  const url = api.url.replace('127.0.0.1', 'ingest.skf.invalid');
  await push(homeDir, url, transcript, { HTTPS_PROXY: proxy.url, NODE_EXTRA_CA_CERTS: cert.certFile });
  assert.deepEqual(await readLog(homeDir), [], 'nothing logged: the push went through');
  assert.equal(proxy.connects.length, 1);
  assert.equal(proxy.connects[0].authority, new URL(url).host);
  assert.equal(api.requests.length, 1);
  assert.equal(api.requests[0].url, '/ingest/v1/usage');
});

test('a tunnel whose server answers before the request takes the socket still gets through (DD m1h5)', { skip: !hasOpenssl && 'openssl is not installed here' }, async () => {
  // The requester runs in its own process and is busy right after starting TLS, so the API's handshake reply is
  // already waiting in its socket when the request takes it. Node 22.24 drops such a socket ("socket hang up").
  const cert = await testCert();
  const api = await fakeHttpsApi(cert);
  const proxy = await fakeProxy();
  const script = `
    import tls from 'node:tls';
    const connect = tls.connect;
    tls.connect = (...args) => {
      const socket = connect.apply(tls, args);
      const until = Date.now() + 150;
      while (Date.now() < until);
      return socket;
    };
    const { tunnelRequest } = await import(process.env.CLOUD_MODULE);
    const answer = await tunnelRequest(new URL(process.env.PROXY_URL), process.env.API_URL + '/ingest/v1/usage', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"turns":[]}', signal: AbortSignal.timeout(5000), maxBytes: 1024
    }).catch((error) => ({ error: error.code ?? error.message }));
    console.log(JSON.stringify(answer));`;
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...envFor(os.tmpdir()), SKF_CLOUD_NO_MAIN: '1', CLOUD_MODULE: pathToFileURL(CLOUD).href, PROXY_URL: proxy.url, API_URL: api.url, NODE_EXTRA_CA_CERTS: cert.certFile }
  });
  assert.equal(JSON.parse(stdout.trim().split('\n').pop()).status, 200, stdout);
  assert.equal(api.requests.length, 1);
  assert.equal(proxy.connects.length, 1);
});

test('a proxy that refuses the host is logged as blocked, and doctor says to allow it', { skip: !hasOpenssl && 'openssl is not installed here' }, async () => {
  const cert = await testCert();
  const { homeDir, reposDir, transcript } = await fixture();
  const api = await fakeHttpsApi(cert);
  const proxy = await fakeProxy(() => false);
  const extra = { SKF_CLOUD_URL: api.url, HTTPS_PROXY: proxy.url, NODE_EXTRA_CA_CERTS: cert.certFile };
  await push(homeDir, api.url, transcript, extra);
  assert.equal(api.requests.length, 0);
  assert.deepEqual((await readLog(homeDir)).map((entry) => [entry.kind, entry.reason, entry.status]), [['blocked', 'the network refused the host (403)', 403]]);
  const report = JSON.parse((await run('node', [CLOUD, 'doctor', '--repos-dir', reposDir, '--json', '--offline'], { env: envFor(homeDir, extra) })).stdout);
  assert.ok(report.findings.some((entry) => entry.id === 'D-usage-push-blocked'));
});

// Spec issue #105: agent, load source, sidechain and compaction trigger.
const dryRun = async (homeDir, transcript) => JSON.parse((await run('node', [CLOUD, 'usage', '--push', '--dry-run', '--transcript', transcript], { env: envFor(homeDir) })).stdout).batches;

test('usage --push --dry-run: every batch head names the agent', async () => {
  const { homeDir, transcript } = await fixture();
  const batches = await dryRun(homeDir, transcript);
  assert.ok(batches.length > 0);
  assert.ok(batches.every((body) => body.agent === 'claude-code' && body.v === 1));
});

/** A transcript that loads one skill, installed under ~/.claude/skills/<name> with no declaration. */
async function loadOnly(name, marker) {
  const { homeDir, transcript } = await fixture();
  const dir = path.join(homeDir, '.claude/skills', name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'SKILL.md'), 'y'.repeat(900));
  if (marker) await marker(path.join(dir, '.skf-session-install'));
  await fs.writeFile(transcript, `${[ask(0, 'u0'), ...call('msg_1', 1, 10, [tool('toolu_1', 'Skill', { skill: name })])].map((record) => JSON.stringify(record)).join('\n')}\n`);
  const [body] = await dryRun(homeDir, transcript);
  return body.skill_loads.find((load) => load.id === 'toolu_1');
}

test('a load is declared, a session install (marker) or external', async () => {
  assert.deepEqual(await loadOnly('competitor-research', (file) => fs.writeFile(file, JSON.stringify({ version: '0.2.1', ref: 'b'.repeat(40), at: at(0) }))),
    { id: 'toolu_1', at: at(1), skill: 'competitor-research', origin: 'registry', version: '0.2.1', load_bytes: 900, source: 'session', sidechain: false });
  assert.deepEqual(await loadOnly('my-account-skill'),
    { id: 'toolu_1', at: at(1), skill: 'my-account-skill', origin: 'account', load_bytes: 900, source: 'external', sidechain: false });
});

test('a session install of an organization skill is sent by the full name in its marker, when that names the folder', async () => {
  const load = (folder, name) => loadOnly(folder, (file) => fs.writeFile(file, JSON.stringify({ version: '0.2.0', name, at: at(0) })));
  assert.deepEqual(await load('house', 'tiny/house'),
    { id: 'toolu_1', at: at(1), skill: 'tiny/house', origin: 'registry', version: '0.2.0', load_bytes: 900, source: 'session', sidechain: false });
  for (const name of ['tiny/other', 'house', 'Tiny/house', '../house', 7, null]) assert.equal((await load('house', name)).skill, 'house', String(name));
});

test('a bad marker never breaks a push: no version, or external when it is not a regular file', async () => {
  const session = { origin: 'registry', load_bytes: 900, source: 'session' };
  const pick = (load) => ({ origin: load.origin, version: load.version, load_bytes: load.load_bytes, source: load.source });
  assert.deepEqual(pick(await loadOnly('big', (file) => fs.writeFile(file, JSON.stringify({ version: '1.0.0', pad: 'z'.repeat(2000) })))), { ...session, version: undefined });
  assert.deepEqual(pick(await loadOnly('notjson', (file) => fs.writeFile(file, '{nope'))), { ...session, version: undefined });
  assert.deepEqual(pick(await loadOnly('badversion', (file) => fs.writeFile(file, JSON.stringify({ version: '1.0.0; rm -rf /' })))), { ...session, version: undefined });
  assert.deepEqual(pick(await loadOnly('empty', (file) => fs.writeFile(file, ''))), { ...session, version: undefined });
  const linked = await loadOnly('linked', async (file) => {
    await fs.writeFile(`${file}.real`, JSON.stringify({ version: '1.0.0' }));
    await fs.symlink(`${file}.real`, file);
  });
  assert.deepEqual(pick(linked), { origin: 'account', version: undefined, load_bytes: 900, source: 'external' });
  const folder = await loadOnly('folder', (file) => fs.mkdir(file));
  assert.equal(folder.source, 'external');
});

test('a Skill call in a subagent transcript is sent with sidechain: true', async () => {
  const { homeDir, transcript } = await fixture();
  const side = path.join(path.dirname(transcript), path.basename(transcript, '.jsonl'), 'subagents', 'agent-2.jsonl');
  await fs.writeFile(side, `${call('msg_s2', 4, 3, [tool('toolu_s2', 'Skill', { skill: 'code-quality' })]).map((record) => JSON.stringify({ ...record, isSidechain: true })).join('\n')}\n`);
  const [body] = await dryRun(homeDir, transcript);
  const load = body.skill_loads.find((entry) => entry.id === 'toolu_s2');
  assert.equal(load.sidechain, true);
  assert.equal(load.source, 'declared');
  assert.equal(body.skill_loads.find((entry) => entry.id === 'toolu_1').sidechain, false);
});

test('a compact boundary carries its trigger when the transcript gives one, and none otherwise', async () => {
  const { homeDir, transcript } = await fixture();
  const lines = [
    ask(0, 'u0'),
    { type: 'system', subtype: 'compact_boundary', uuid: 'cm', timestamp: at(1), content: SECRET, compactMetadata: { trigger: 'manual', preTokens: 9 } },
    { type: 'system', subtype: 'compact_boundary', uuid: 'ca', timestamp: at(2), compactMetadata: { trigger: 'auto' } },
    { type: 'system', subtype: 'compact_boundary', uuid: 'cs', timestamp: at(3), compact_metadata: { trigger: 'manual' } },
    { type: 'system', subtype: 'compact_boundary', uuid: 'cx', timestamp: at(4), compactMetadata: { trigger: 'other' } },
    { type: 'system', subtype: 'compact_boundary', uuid: 'cn', timestamp: at(5) }
  ];
  await fs.writeFile(transcript, `${lines.map((record) => JSON.stringify(record)).join('\n')}\n`);
  const [body] = await dryRun(homeDir, transcript);
  assert.deepEqual(body.boundaries.map(({ id, kind, trigger }) => [id, kind, trigger]), [
    ['u0', 'ask', undefined], ['cm', 'compact', 'manual'], ['ca', 'compact', 'auto'], ['cs', 'compact', 'manual'], ['cx', 'compact', undefined], ['cn', 'compact', undefined]
  ]);
  assert.ok(!JSON.stringify(body).includes(SECRET));
});

// Spec issue #165 (DD qnrs): a load is sent with a version only when the text it served holds the installed body.
// Claude Code writes the served text as a meta line after the call: sourceToolUseID is the call's id, and the text is
// "Base directory for this skill: <dir>", a blank line, the body without front matter, then any arguments.
const SKILL_A = '---\nname: code-quality\ndescription: Code quality.\n---\n# Code quality\n\nVersion A body.\n';
const SKILL_B = '---\nname: code-quality\ndescription: Code quality.\n---\n# Code quality\n\nVersion B body, with more rules.\n';
const bodyOf = (skill) => skill.replace(/^---\n[\s\S]*?\n---\n/, '');
const servedLine = (minute, id, body, args = '') => ({
  type: 'user', uuid: `s-${id}`, isMeta: true, sourceToolUseID: id, timestamp: at(minute),
  message: { role: 'user', content: [{ type: 'text', text: `Base directory for this skill: /root/.claude/skills/code-quality\n\n${body}${args ? `\n\nARGUMENTS: ${args}` : ''}` }] }
});
async function servedFixture(skill, lines) {
  const fx = await fixture();
  await fs.writeFile(path.join(fx.homeDir, '.claude/skills/code-quality/SKILL.md'), skill);
  await fs.writeFile(fx.transcript, `${lines.map((record) => JSON.stringify(record)).join('\n')}\n`);
  return fx;
}
const loadCall = (minute, id, skill = 'code-quality', input = {}) => call(`msg_${id}`, minute, 1, [tool(id, 'Skill', { skill, ...input })]);

test('a load whose served text holds the installed body is sent as today, with or without arguments', async () => {
  const { homeDir, transcript } = await servedFixture(SKILL_B, [
    ask(0, 'u0'),
    ...loadCall(1, 'toolu_1'), result(1, 'toolu_1'), servedLine(1, 'toolu_1', bodyOf(SKILL_B)),
    ...loadCall(2, 'toolu_2', 'code-quality', { args: 'review the diff' }), result(2, 'toolu_2'), servedLine(2, 'toolu_2', bodyOf(SKILL_B), 'review the diff')
  ]);
  const [body] = await dryRun(homeDir, transcript);
  const bytes = Buffer.byteLength(SKILL_B);
  assert.deepEqual(body.skill_loads, [
    { id: 'toolu_1', at: at(1), skill: 'code-quality', origin: 'registry', version: '0.3.1', load_bytes: bytes, source: 'declared', sidechain: false },
    { id: 'toolu_2', at: at(2), skill: 'code-quality', origin: 'registry', version: '0.3.1', load_bytes: bytes, source: 'declared', sidechain: false }
  ]);
});

test('the item\'s repro: after a swap, the load that served the old text goes with no version, the next with the new one', async () => {
  // Version B installed and recorded; the first load after the swap still served A's text.
  const { homeDir, transcript } = await servedFixture(SKILL_B, [
    ask(0, 'u0'),
    ...loadCall(1, 'toolu_1'), result(1, 'toolu_1'), servedLine(1, 'toolu_1', bodyOf(SKILL_A)),
    ...loadCall(2, 'toolu_2'), result(2, 'toolu_2'), servedLine(2, 'toolu_2', bodyOf(SKILL_B))
  ]);
  const [body] = await dryRun(homeDir, transcript);
  const bytes = Buffer.byteLength(SKILL_B);
  assert.deepEqual(body.skill_loads, [
    { id: 'toolu_1', at: at(1), skill: 'code-quality', origin: 'registry', load_bytes: bytes, source: 'declared', sidechain: false },
    { id: 'toolu_2', at: at(2), skill: 'code-quality', origin: 'registry', version: '0.3.1', load_bytes: bytes, source: 'declared', sidechain: false }
  ]);
  const sent = JSON.stringify(body);
  for (const leak of ['Version A body', 'Version B body', 'Base directory', '/root/.claude', 'sha256']) assert.ok(!sent.includes(leak), `no skill text, hash or path: ${leak}`);
});

test('a load with no served-text line, or a skill whose body has a substitution, is sent as labelled', async () => {
  const withArgs = '---\nname: code-quality\n---\nRun on $ARGUMENTS.\n';
  const lines = [ask(0, 'u0'), ...loadCall(1, 'toolu_1'), result(1, 'toolu_1')];
  const none = await servedFixture(SKILL_B, lines);
  assert.equal((await dryRun(none.homeDir, none.transcript))[0].skill_loads[0].version, '0.3.1', 'no served text: as today');
  const substituted = await servedFixture(withArgs, [...lines, servedLine(1, 'toolu_1', 'Run on the diff.')]);
  assert.equal((await dryRun(substituted.homeDir, substituted.transcript))[0].skill_loads[0].version, '0.3.1', 'a rewritten body is not checked');
  for (const marker of ['Read ${CLAUDE_SKILL_DIR}/x.md.', '!`git status`']) {
    const fx = await servedFixture(`---\nname: code-quality\n---\n${marker}\n`, [...lines, servedLine(1, 'toolu_1', 'something else')]);
    assert.equal((await dryRun(fx.homeDir, fx.transcript))[0].skill_loads[0].version, '0.3.1', marker);
  }
});

test('a session-install load is checked against its marker\'s version the same way', async () => {
  const { homeDir, transcript } = await fixture();
  const dir = path.join(homeDir, '.claude/skills/competitor-research');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'SKILL.md'), '---\nname: competitor-research\n---\nNew text.\n');
  await fs.writeFile(path.join(dir, '.skf-session-install'), JSON.stringify({ version: '0.2.1' }));
  await fs.writeFile(transcript, `${[ask(0, 'u0'),
    ...loadCall(1, 'toolu_1', 'competitor-research'), servedLine(1, 'toolu_1', 'Old text.'),
    ...loadCall(2, 'toolu_2', 'competitor-research'), servedLine(2, 'toolu_2', 'New text.')].map((record) => JSON.stringify(record)).join('\n')}\n`);
  const [body] = await dryRun(homeDir, transcript);
  assert.deepEqual(body.skill_loads.map((load) => [load.id, load.source, load.version]), [['toolu_1', 'session', undefined], ['toolu_2', 'session', '0.2.1']]);
});

test('a load in a subagent transcript is checked against the served line in that transcript', async () => {
  const { homeDir, transcript } = await servedFixture(SKILL_B, [ask(0, 'u0')]);
  const side = path.join(path.dirname(transcript), path.basename(transcript, '.jsonl'), 'subagents', 'agent-2.jsonl');
  const records = [...loadCall(3, 'toolu_s1'), servedLine(3, 'toolu_s1', bodyOf(SKILL_A)), ...loadCall(4, 'toolu_s2'), servedLine(4, 'toolu_s2', bodyOf(SKILL_B))];
  await fs.writeFile(side, `${records.map((record) => JSON.stringify({ ...record, isSidechain: true })).join('\n')}\n`);
  const [body] = await dryRun(homeDir, transcript);
  assert.deepEqual(body.skill_loads.map((load) => [load.id, load.sidechain, load.version]), [['toolu_s1', true, undefined], ['toolu_s2', true, '0.3.1']]);
});

test('line endings do not matter; an empty or over-1 MiB installed body is not checked', async () => {
  const lines = (served) => [ask(0, 'u0'), ...loadCall(1, 'toolu_1'), result(1, 'toolu_1'), servedLine(1, 'toolu_1', served)];
  const versionOf = async (skill, served) => {
    const fx = await servedFixture(skill, lines(served));
    return (await dryRun(fx.homeDir, fx.transcript))[0].skill_loads[0].version;
  };
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  assert.equal(await versionOf(crlf(SKILL_B), bodyOf(SKILL_B)), '0.3.1', 'CRLF SKILL.md, LF served text');
  assert.equal(await versionOf(SKILL_B, crlf(bodyOf(SKILL_B))), '0.3.1', 'LF SKILL.md, CRLF served text');
  assert.equal(await versionOf(crlf(SKILL_B), bodyOf(SKILL_A)), undefined, 'CRLF is still checked');
  assert.equal(await versionOf('---\nname: code-quality\n---\n\n', 'anything'), '0.3.1', 'an empty body is not checked');
  assert.equal(await versionOf(`---\nname: code-quality\n---\n${'z'.repeat(1024 * 1024)}\n`, 'other text'), '0.3.1', 'over 1 MiB is not checked');
});
