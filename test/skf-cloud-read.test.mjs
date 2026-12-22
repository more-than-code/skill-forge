import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// skf-cloud usage --cloud (spec issue #86, phase 1c): this environment's usage read back from SKF Cloud's read API
// (skill-forge-cloud docs/API-V1.md) with a read token. A local HTTP server stands in for the API.

// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const run = promisify(execFile);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
const READ = `skfr_${'R'.repeat(43)}`;
const INGEST = `skfi_${'A'.repeat(43)}`;

const tempDirs = [];
const servers = [];
after(async () => {
  for (const server of servers) server.close();
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
});

const SKILLS = {
  headline: { sessions: 3, tokens: { turns: 12, total: 1530000 }, usd: 4.2, unpriced_turns: 0 },
  skills: [
    { skill: 'code-quality', reach: { environments: 1, repos: 2, behind: 0, versions: ['0.3.1'] }, use: { loads: 14, sessions: 3, loads_per_session: 4.7, last_loaded: null },
      cost: { context_tokens_est: 31000, work: { turns: 6, total: 820000 }, usd: 1.12, unpriced_turns: 0 }, quality: null },
    { skill: null, cost: { context_tokens_est: null, work: { turns: 6, total: 710000 }, usd: null, unpriced_turns: 2 }, quality: null }
  ]
};
const GAPS = {
  from: '2026-11-01', to: '2026-12-01',
  environments: [{ environment: 'env-1', installed_never_loaded: [{ skill: 'api-contracts', declared_by: 'org/api', version: '0.1.0' }],
    installed_behind: [{ skill: 'code-quality', declared_by: 'org/api', version: '0.3.0' }], loaded_not_installed: [{ skill: 'docx', loads: 2 }] }]
};

/** A stand-in read API: records each request and answers with `answer(entry)` ({ status, body } or a raw string). */
async function fakeApi(answer) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const entry = { url: new URL(req.url, 'http://x'), auth: req.headers.authorization };
    requests.push(entry);
    const { status = 200, body, raw } = answer(entry);
    res.writeHead(status, { 'content-type': raw ? 'text/html' : 'application/json' });
    res.end(raw ?? JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

async function cloud(args, env) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'skf-read-')));
  tempDirs.push(home);
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('SKF_')));
  try {
    const { stdout, stderr } = await run(process.execPath, [CLOUD, 'usage', '--cloud', ...args], { env: { ...clean, HOME: home, ...env } });
    return { code: 0, stdout, stderr, home };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr, home };
  }
}

const routes = (entry) => (entry.url.pathname === '/v1/skills/gaps' ? { body: GAPS } : { body: SKILLS });

test('usage --cloud prints the per-skill table, last 7 days by default, with the read token', async () => {
  const api = await fakeApi(routes);
  const result = await cloud([], { SKF_CLOUD_URL: api.url, SKF_CLOUD_READ_TOKEN: READ, SKF_CLOUD_TOKEN: INGEST });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(api.requests.length, 1);
  assert.equal(api.requests[0].url.pathname, '/v1/skills');
  assert.equal(api.requests[0].auth, `Bearer ${READ}`, 'reads use the read token, never the ingest token');
  const from = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  assert.equal(api.requests[0].url.searchParams.get('from'), from);
  assert.match(result.stdout, /3 sessions, 1\.5M tokens, \$4\.20/);
  assert.match(result.stdout, /^code-quality\s+14\s+3\s+1\s+2\s+820\.0k\s+31\.0k\s+\$1\.12$/m);
  assert.match(result.stdout, /^\(no skill\)\s+710\.0k\s+- \(\+2 unpriced turns\)$/m);
});

test('usage --cloud passes filters and --json returns the API body', async () => {
  const api = await fakeApi(routes);
  const result = await cloud(['--from', '2026-11-01', '--to', '2026-11-30', '--model', 'opus', '--effort', 'high', '--repo', 'org/api', '--sort', 'usd', '--json'],
    { SKF_CLOUD_URL: api.url, SKF_CLOUD_READ_TOKEN: READ });
  assert.equal(result.code, 0, result.stderr);
  const query = Object.fromEntries(api.requests[0].url.searchParams);
  assert.deepEqual(query, { from: '2026-11-01', to: '2026-11-30', model: 'opus', effort: 'high', repo: 'org/api', sort: 'usd' });
  assert.deepEqual(JSON.parse(result.stdout), SKILLS);
});

test('usage --cloud --gaps prints the three lists, last 30 days by default', async () => {
  const api = await fakeApi(routes);
  const result = await cloud(['--gaps'], { SKF_CLOUD_URL: api.url, SKF_CLOUD_READ_TOKEN: READ });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(api.requests[0].url.pathname, '/v1/skills/gaps');
  const from = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  assert.equal(api.requests[0].url.searchParams.get('from'), from);
  assert.match(result.stdout, /installed, never loaded: api-contracts@0\.1\.0 \[org\/api\]/);
  assert.match(result.stdout, /installed, behind: code-quality@0\.3\.0 \[org\/api\]/);
  assert.match(result.stdout, /loaded, not installed: docx \(2 loads\)/);
  const json = await cloud(['--gaps', '--json'], { SKF_CLOUD_URL: api.url, SKF_CLOUD_READ_TOKEN: READ });
  assert.deepEqual(JSON.parse(json.stdout), GAPS);
});

test('usage --cloud refuses locally without a usable read token, and never sends the ingest token', async () => {
  const api = await fakeApi(routes);
  const none = await cloud([], { SKF_CLOUD_URL: api.url, SKF_CLOUD_TOKEN: INGEST });
  assert.equal(none.code, 1);
  assert.match(none.stderr, /set SKF_CLOUD_READ_TOKEN/);
  const ingest = await cloud([], { SKF_CLOUD_URL: api.url, SKF_CLOUD_READ_TOKEN: INGEST });
  assert.equal(ingest.code, 1);
  assert.match(ingest.stderr, /holds an ingest token/);
  const plainHttp = await cloud([], { SKF_CLOUD_URL: 'http://example.com', SKF_CLOUD_READ_TOKEN: READ });
  assert.match(plainHttp.stderr, /not an https URL/);
  const badOption = await cloud(['--sort', 'bogus'], { SKF_CLOUD_URL: api.url, SKF_CLOUD_READ_TOKEN: READ });
  assert.equal(badOption.code, 2);
  assert.equal(api.requests.length, 0);
  for (const result of [none, ingest, plainHttp]) assert.ok(!result.stderr.includes(INGEST) && !result.stderr.includes(READ));
});

test('usage --cloud gives one line and exit 1 on 401, a proxy 403 and an unreachable host, never the token', async () => {
  const refused = await fakeApi(() => ({ status: 401, body: { error: 'unauthorized' } }));
  const blocked = await fakeApi(() => ({ status: 403, raw: '<html>blocked</html>' }));
  const gone = http.createServer();
  await new Promise((resolve) => gone.listen(0, '127.0.0.1', resolve));
  const closed = `http://127.0.0.1:${gone.address().port}`;
  await new Promise((resolve) => gone.close(resolve));
  const results = [
    [await cloud([], { SKF_CLOUD_URL: refused.url, SKF_CLOUD_READ_TOKEN: READ }), /read token was refused \(401\)/],
    [await cloud([], { SKF_CLOUD_URL: blocked.url, SKF_CLOUD_READ_TOKEN: READ }), /network refused the host \(403\): add 127\.0\.0\.1:\d+ under Allowed domains/],
    [await cloud([], { SKF_CLOUD_URL: closed, SKF_CLOUD_READ_TOKEN: READ }), /could not reach 127\.0\.0\.1:\d+: /]
  ];
  for (const [result, line] of results) {
    assert.equal(result.code, 1);
    assert.match(result.stderr, line);
    assert.equal(result.stderr.trim().split('\n').length, 1);
    assert.equal(result.stdout, '');
    assert.ok(!result.stderr.includes(READ));
    // Reads write nothing: no usage.log, no state.
    await assert.rejects(fs.access(path.join(result.home, '.claude', 'skill-forge', 'usage.log')));
  }
});
