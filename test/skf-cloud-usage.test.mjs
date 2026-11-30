import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// skf-cloud usage (docs/THREAD-USAGE.md, spec issue #79): a thread's token usage for the DD item it resolves,
// read from fixture transcripts shaped like Claude Code's.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
process.env.SKF_CLOUD_NO_MAIN = '1';
const { buildUsage } = await import(pathToFileURL(CLOUD).href);
delete process.env.SKF_CLOUD_NO_MAIN;

const ITEM = 'DEF-20261130-item-aaaa';
const OTHER = 'DEF-20261130-other-bbbb';
const SECRET = 'PROMPT-TEXT-MUST-NOT-LEAK';
const SUBMIT = 'mcp__Defect_Drainer__submit_fix';

const tempDirs = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
});

const at = (minute) => `2026-11-30T10:${String(minute).padStart(2, '0')}:00.000Z`;
const usage = (out, extra = {}) => ({ input_tokens: 2, output_tokens: out, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100 }, ...extra });
/** One model call, written as Claude Code does: a line per content block, each repeating the usage. */
function call(id, minute, out, blocks, extra = {}) {
  return blocks.map((block) => ({ type: 'assistant', timestamp: at(minute), effort: 'medium', perTurnEffort: 'high', entrypoint: 'remote_projects', ...extra, message: { id, model: 'claude-opus-5-5', usage: usage(out), content: [block] } }));
}
const text = (value) => ({ type: 'text', text: value });
const tool = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (minute, id, isError = false) => ({ type: 'user', timestamp: at(minute), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: SECRET }] } });

/** A session: a prompt, diagnosis, a claim of ITEM, a stage mark, a skill, a claim of OTHER in the middle, the fix. */
function session({ otherFirst = false } = {}) {
  return [
    { type: 'user', timestamp: at(0), message: { content: SECRET } },
    ...(otherFirst ? [...call('m0', 1, 5, [tool('t0', 'mcp__Defect_Drainer__claim_defect', { defect_id: OTHER })]), result(1, 't0'),
      ...call('m0b', 1, 5, [tool('t0b', SUBMIT, { defect_id: OTHER, summary: 'x' })]), result(1, 't0b')] : []),
    ...call('m1', 2, 10, [text(SECRET), tool('t1', 'Read', { file_path: '/x' })]),
    ...call('m2', 3, 20, [tool('t2', 'mcp__Defect_Drainer__claim_defect', { defect_id: ITEM, session: SECRET })]),
    result(3, 't2'),
    ...call('m3', 4, 30, [tool('t3', 'Skill', { skill: 'coding-discipline' })]),
    ...call('m4', 5, 40, [tool('t4', 'mcp__Defect_Drainer__report_progress', { defect_id: ITEM, claim_token: 'dct_x', note: `${SECRET}\nSkills used:\n- ${at(5).slice(0, 16)}Z r1 fix coding-discipline@0.3.3: guardrails` })]),
    ...call('m5', 6, 50, [tool('t5', 'mcp__Defect_Drainer__claim_defect', { defect_id: OTHER })]),
    ...call('m6', 7, 60, [text('other work')]),
    ...call('m7', 8, 70, [tool('t7', 'mcp__Defect_Drainer__resolve_defect', { defect_id: OTHER })]),
    ...call('m8', 9, 80, [tool('t8', 'Skill', { skill: 'testing-strategy' })])
  ];
}

async function writeSession(records, sidechain = null) {
  const dir = await tempDir('skf-usage-');
  const file = path.join(dir, 'sess-1.jsonl');
  await fs.writeFile(file, `${records.map((record) => JSON.stringify(record)).join('\n')}\n{"truncated":`);
  if (sidechain) {
    await fs.mkdir(path.join(dir, 'sess-1', 'subagents'), { recursive: true });
    await fs.writeFile(path.join(dir, 'sess-1', 'subagents', 'agent-1.jsonl'), sidechain.map((record) => JSON.stringify(record)).join('\n'));
  }
  return file;
}

const NOW = Date.parse(at(10));

test('buildUsage: one row per model call, window from the session start, other items left out, stages and skills', async () => {
  const side = [{ type: 'assistant', timestamp: at(9), isSidechain: true, message: { id: 's1', model: 'claude-haiku-5-5', usage: usage(7, { cache_creation: undefined }), content: [text('x')] } }];
  const transcript = await writeSession(session(), side);
  const built = buildUsage({ transcript, defectId: ITEM, input: { defect_id: ITEM, stage: 'review' }, now: NOW, versions: { 'skill:coding-discipline': '0.3.3' }, harness: `skf@${'a'.repeat(40)}` });
  const { usage: record } = built;
  assert.equal(record.v, 1);
  assert.equal(record.source, 'transcript');
  assert.equal(record.harness, `skf@${'a'.repeat(40)}`);
  assert.equal(record.session, 'sess-1');
  // No other item was claimed before ITEM: the session's first record starts the window.
  assert.deepEqual(record.window, { start: at(0), end: new Date(NOW).toISOString(), start_rule: 'session_start' });
  // m1..m4 and m8 (m5..m7 are inside OTHER's claim), plus the subagent's call; each id once.
  assert.deepEqual(record.turns.map((turn) => turn.out), [10, 20, 30, 40, 80, 7]);
  assert.deepEqual(record.turns[0], { at: at(2), model: 'claude-opus-5-5', effort: 'high', sidechain: false, in: 2, out: 10, cache_w_5m: 0, cache_w_1h: 100, cache_r: 1000, stage: 'diagnose' });
  // Without the 5m/1h split, cache writes count as 5m.
  assert.deepEqual(record.turns.at(-1), { at: at(9), model: 'claude-haiku-5-5', sidechain: true, in: 2, out: 7, cache_w_5m: 100, cache_w_1h: 0, cache_r: 1000, stage: 'fix' });
  // Turns before the first mark are diagnose; the dated entry at 10:05 starts fix; the call's own stage marks now.
  assert.deepEqual(record.turns.map((turn) => turn.stage), ['diagnose', 'diagnose', 'diagnose', 'fix', 'fix', 'fix']);
  assert.deepEqual(record.skills, [
    { at: at(4), stage: 'diagnose', skill: 'coding-discipline@0.3.3' },
    { at: at(9), stage: 'fix', skill: 'testing-strategy' }
  ]);
  // Metadata only.
  assert.doesNotMatch(JSON.stringify(built), new RegExp(SECRET));
  assert.doesNotMatch(JSON.stringify(built), /dct_x/);
});

test('buildUsage: a claim after another item starts the window at the claim; no claim or a failed resolving call sends nothing', async () => {
  const transcript = await writeSession(session({ otherFirst: true }));
  const { usage: record } = buildUsage({ transcript, defectId: ITEM, now: NOW });
  assert.deepEqual(record.window, { start: at(3), end: new Date(NOW).toISOString(), start_rule: 'claim' });
  // No stage marks at all: stage is unknown, not guessed.
  const unmarked = await writeSession(session().filter((record) => !JSON.stringify(record).includes('report_progress')));
  assert.ok(buildUsage({ transcript: unmarked, defectId: ITEM, now: NOW }).usage.turns.every((turn) => turn.stage === null));

  assert.deepEqual(buildUsage({ transcript, defectId: 'DEF-unclaimed', now: NOW }), { skip: 'no claim of this item in this session', quiet: true });

  const refused = await writeSession([...session(), ...call('m9', 9, 5, [tool('t9', SUBMIT, { defect_id: ITEM, usage: {} })]), result(9, 't9', true)]);
  assert.match(buildUsage({ transcript: refused, defectId: ITEM, now: NOW }).skip, /earlier resolving call of this item failed/);
});

test('buildUsage: over 64 KB the rows become sums per stage, model, effort and sidechain', async () => {
  const many = Array.from({ length: 900 }, (_, index) => call(`b${index}`, 4, 1, [text('x')])).flat();
  const transcript = await writeSession([...session().slice(0, 4), ...many]);
  const { usage: record } = buildUsage({ transcript, defectId: ITEM, now: NOW });
  assert.equal(record.summarized, true);
  assert.deepEqual(record.turns, [{ stage: null, model: 'claude-opus-5-5', effort: 'high', sidechain: false, turns: 902, in: 1804, out: 930, cache_w_5m: 0, cache_w_1h: 90200, cache_r: 902000 }]);
});

/** Runs the hook as Claude Code does: event JSON on stdin. */
function hook(homeDir, event, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [CLOUD, 'usage', '--hook'], { env: { ...process.env, HOME: homeDir, CLAUDE_CODE_ENTRYPOINT: 'remote_projects', SKF_USAGE: '', ...env } });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout }));
    child.stdin.end(JSON.stringify(event));
  });
}

test('usage --hook adds usage to a resolving call in an interactive session, keeps every field, and stays out otherwise', async () => {
  const homeDir = await tempDir('skf-usage-home-');
  const transcript = await writeSession(session());
  const input = { defect_id: ITEM, claim_token: 'dct_x', summary: 'fixed', commit: 'abc' };
  const event = { hook_event_name: 'PreToolUse', tool_name: SUBMIT, tool_input: input, transcript_path: transcript, session_id: 'sess-1' };

  const sent = await hook(homeDir, event);
  assert.equal(sent.code, 0);
  const out = JSON.parse(sent.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.equal(out.permissionDecision, undefined, 'the hook never approves or denies');
  const { usage: added, ...rest } = out.updatedInput;
  assert.deepEqual(rest, input);
  assert.equal(added.v, 1);
  assert.equal(added.turns.length, 5);

  const silent = async (changed, env = {}) => assert.equal((await hook(homeDir, { ...event, ...changed }, env)).stdout, '');
  // Headless or unknown sessions: the program that started them collects usage.
  for (const entrypoint of ['sdk-cli', 'sdk-ts', 'sdk-py', 'cli-unknown', '']) await silent({}, { CLAUDE_CODE_ENTRYPOINT: entrypoint });
  await silent({}, { SKF_USAGE: '0' });
  await silent({ tool_name: 'mcp__Defect_Drainer__report_progress' });
  await silent({ tool_name: 'mcp__Other__submit_fix' });
  await silent({ tool_name: 'mcp__Defect_Drainer__update_defect', tool_input: { defect_id: ITEM, status: 'triaged' } });
  await silent({ tool_input: { ...input, usage: { v: 1 } } });
  await silent({ hook_event_name: 'PostToolUse' });
  // Resolving an item claimed elsewhere: nothing to send, nothing to log.
  await silent({ tool_input: { defect_id: 'DEF-unclaimed' } });
  assert.equal(await fs.readFile(path.join(homeDir, '.claude/skill-forge/usage.log'), 'utf8').catch(() => ''), '');

  // update_defect to wontfix resolves too.
  const wontfix = await hook(homeDir, { ...event, tool_name: 'mcp__Defect_Drainer__update_defect', tool_input: { defect_id: ITEM, status: 'wontfix', reason: 'r' } });
  assert.equal(JSON.parse(wontfix.stdout).hookSpecificOutput.updatedInput.status, 'wontfix');

  // A failure passes the call unchanged and leaves one log line, no content.
  await silent({ transcript_path: path.join(homeDir, 'missing.jsonl') });
  const log = (await fs.readFile(path.join(homeDir, '.claude/skill-forge/usage.log'), 'utf8')).trim().split('\n');
  assert.equal(log.length, 1);
  assert.deepEqual(Object.keys(JSON.parse(log[0])), ['at', 'item', 'reason']);
  assert.equal(JSON.parse(log[0]).reason, 'no transcript');

  // Garbage on stdin: nothing, exit 0.
  const garbage = await new Promise((resolve) => {
    const child = spawn('node', [CLOUD, 'usage', '--hook'], { env: { ...process.env, HOME: homeDir, CLAUDE_CODE_ENTRYPOINT: 'remote_projects' } });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('close', (code) => resolve({ code, stdout }));
    child.stdin.end('not json');
  });
  assert.deepEqual(garbage, { code: 0, stdout: '' });
});

test('usage --item prints totals, models and skills; --json gives the record', async () => {
  const homeDir = await tempDir('skf-usage-home-');
  const transcript = await writeSession(session());
  const env = { ...process.env, HOME: homeDir };
  const { stdout } = await run('node', [CLOUD, 'usage', '--item', ITEM, '--transcript', transcript], { env });
  assert.match(stdout, /^skf-cloud usage DEF-20261130-item-aaaa: 2026-11-30T10:00:00\.000Z -> .* \(session_start\)\n/);
  assert.match(stdout, /\ntokens: in=10 out=180 cache_w_5m=0 cache_w_1h=500 cache_r=5000\n/);
  assert.match(stdout, /\nmodels: claude-opus-5-5\/high\n/);
  assert.match(stdout, /\nskills: coding-discipline, testing-strategy\n$/);
  const json = JSON.parse((await run('node', [CLOUD, 'usage', '--item', ITEM, '--transcript', transcript, '--json'], { env })).stdout);
  assert.equal(json.usage.turns.length, 5);
  await assert.rejects(run('node', [CLOUD, 'usage', '--transcript', transcript], { env }), (error) => error.code === 2 && /--item <defect id> is required/.test(error.stderr));
});

async function writeState(homeDir, extra = {}, copy = 'async function runUsageHook() {}\n') {
  await fs.mkdir(path.join(homeDir, '.claude/skill-forge'), { recursive: true });
  // The kept copy the hook runs (install and refresh write this script there).
  if (copy !== null) await fs.writeFile(path.join(homeDir, '.claude/skill-forge/skf-cloud.mjs'), copy);
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/state.json'), JSON.stringify({ version: 2, ref: 'a'.repeat(40), skills: [], files: {}, versions: {}, failed: [], ...extra }));
}
const settingsOf = async (homeDir) => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/settings.json'), 'utf8').catch(() => '{}'));

test('install --refresh adds the usage hook when the setup chose SKF_USAGE=1, keeps other hooks, and removes it when off', async () => {
  const homeDir = await tempDir('skf-usage-home-');
  await writeState(homeDir, { usage: true });
  const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  await fs.writeFile(path.join(homeDir, '.claude/settings.json'), JSON.stringify({ model: 'x', hooks: { PreToolUse: [other] } }));
  // Offline: the refresh only records the bootstrap failure, then syncs the usage hook.
  const env = { ...process.env, HOME: homeDir, SKF_REFRESH_FAILED: 'offline test', SKF_USAGE: undefined };
  delete env.SKF_USAGE;
  await run('node', [CLOUD, 'install', '--refresh'], { env });
  const settings = await settingsOf(homeDir);
  assert.equal(settings.model, 'x');
  assert.deepEqual(settings.hooks.PreToolUse[0], other);
  assert.deepEqual(settings.hooks.PreToolUse[1], {
    matcher: '^mcp__[Dd]efect[_-]?[Dd]rainer__(submit_fix|resolve_defect|update_defect)$',
    hooks: [{ type: 'command', command: 'node "$HOME/.claude/skill-forge/skf-cloud.mjs" usage --hook', timeout: 5 }]
  });
  await run('node', [CLOUD, 'install', '--refresh'], { env });
  assert.equal((await settingsOf(homeDir)).hooks.PreToolUse.length, 2, 'a second refresh adds no second hook');

  // SKF_USAGE=0 in the thread's environment wins over the recorded choice.
  await run('node', [CLOUD, 'install', '--refresh'], { env: { ...env, SKF_USAGE: '0' } });
  assert.deepEqual(await settingsOf(homeDir), { model: 'x', hooks: { PreToolUse: [other] } });

  // A failed refresh leaves an older kept copy without the usage mode: that copy would exit 2 on `usage --hook` and
  // block the DD call, so the hook is not written, and an existing one is removed.
  await run('node', [CLOUD, 'install', '--refresh'], { env });
  assert.equal((await settingsOf(homeDir)).hooks.PreToolUse.length, 2);
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/skf-cloud.mjs'), '// an older skf-cloud\n');
  await run('node', [CLOUD, 'install', '--refresh'], { env });
  assert.deepEqual(await settingsOf(homeDir), { model: 'x', hooks: { PreToolUse: [other] } });
  assert.match(await fs.readFile(path.join(homeDir, 'skf-setup.log'), 'utf8'), /usage hook not written: .* has no usage mode yet/);
  const old = await tempDir('skf-usage-home-');
  await writeState(old, { usage: true }, null);
  await run('node', [CLOUD, 'install', '--refresh'], { env: { ...env, HOME: old } });
  assert.equal((await settingsOf(old)).hooks?.PreToolUse, undefined, 'no kept copy at all: no hook');

  // No choice recorded: the release default (off) applies, and no settings file appears.
  const fresh = await tempDir('skf-usage-home-');
  await writeState(fresh);
  await run('node', [CLOUD, 'install', '--refresh'], { env: { ...env, HOME: fresh } });
  assert.equal((await settingsOf(fresh)).hooks?.PreToolUse, undefined);
});

test('doctor reports a missing usage hook in a thread while on, and resolving calls sent without usage', async () => {
  const homeDir = await tempDir('skf-usage-home-');
  const reposDir = await tempDir('skf-usage-repos-');
  await writeState(homeDir, { usage: true });
  const doctor = async (env = {}) => JSON.parse((await run('node', [CLOUD, 'doctor', '--repos-dir', reposDir, '--json', '--offline'], { env: { ...process.env, HOME: homeDir, ...env } })).stdout);
  const ids = (report) => report.findings.map((entry) => entry.id);

  assert.ok(ids(await doctor({ CLAUDE_CODE_REMOTE: 'true' })).includes('D-usage-hook-missing'));
  assert.ok(!ids(await doctor()).includes('D-usage-hook-missing'), 'thread-only');
  assert.ok(!ids(await doctor({ CLAUDE_CODE_REMOTE: 'true', SKF_USAGE: '0' })).includes('D-usage-hook-missing'));

  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/usage.log'), `${JSON.stringify({ at: at(1), item: ITEM, reason: 'no transcript' })}\n${JSON.stringify({ at: at(2), item: ITEM, reason: 'transcript too large' })}\n`);
  const failed = (await doctor()).findings.find((entry) => entry.id === 'D-usage-failed');
  assert.equal(failed.owner, 'thread');
  assert.match(failed.evidence, /sent 2 resolving call\(s\) without usage; last at 2026-11-30T10:02:00\.000Z: transcript too large/);
  assert.equal((await doctor()).version, 1, 'doctor JSON stays version 1 (additive findings)');
});
