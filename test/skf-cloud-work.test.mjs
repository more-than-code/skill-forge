import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// skf-cloud work gate (docs/THREAD-WORK-GATE.md, spec issue #109): changing actions in a thread need an active
// Defect Drainer item and stage. Hook events are shaped like the ones the Phase 0 probe logged in a thread.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
for (const name of ['SKF_WORK_GATE', 'SKF_DD_PROJECT', 'CLAUDE_CODE_SESSION_ID']) delete process.env[name];
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');
process.env.SKF_CLOUD_NO_MAIN = '1';
const { applyDdCall, ddResult, ddSucceeded, shellChange, workChange, workMissing } = await import(pathToFileURL(CLOUD).href);
delete process.env.SKF_CLOUD_NO_MAIN;

const ITEM = 'DEF-20261206-item-aaaa';
const OTHER = 'DEF-20261206-other-bbbb';
const PROJECT = 'prj_04cbc9005cfa7d06';
const SESSION = '7155e6cc-2e7e-54ec-949d-b3a16e8d5a2d';
const DD = (tool) => `mcp__Defect_Drainer__${tool}`;

const tempDirs = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
});

test('shellChange catches commits, pushes, merges, tags and PR create or merge, and nothing else', () => {
  const changes = {
    'git commit -m "x"': 'git commit',
    'cd /home/user/repo && git add -A && git commit -qm wip': 'git commit',
    'git -C /home/user/repo push -u origin feature': 'git push',
    'git -c user.name=x --no-pager merge --no-edit FETCH_HEAD': 'git merge',
    'git tag v1.2.3': 'git tag',
    'gh pr create --base dev': 'PR create',
    'gh pr merge 12 --squash': 'PR merge',
    'gh api repos/o/r/pulls -f title=x -f head=b -f base=dev': 'PR create',
    'gh api -X POST repos/o/r/pulls --input body.json': 'PR create',
    'gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash': 'PR merge',
    'gh api -X PUT repos/o/r/pulls/12/ccr/auto_merge -f merge_method=squash': 'PR merge',
    'echo ok; git push origin HEAD': 'git push'
  };
  for (const [command, expected] of Object.entries(changes)) assert.equal(shellChange(command), expected, command);
  const free = [
    'git status', 'git merge-base --is-ancestor HEAD origin/dev', 'git merge-base HEAD HEAD', 'git merge-tree --write-tree a b', 'git merge-file a base b', 'git log --oneline -5', 'git diff origin/dev', 'git fetch origin dev', 'git tag', 'git tag -l "v*"', 'git tag --list',
    'npm test', 'grep -rn "git commit" docs', 'gh api repos/o/r/pulls', 'gh api repos/o/r/pulls/12/comments -f body=x',
    'gh api repos/o/r/issues -f title=x', 'gh api repos/o/r/pulls/12/requested_reviewers -X POST -f reviewers[]=x', 'cat .git/HEAD', ''
  ];
  for (const command of free) assert.equal(shellChange(command), null, command);
  assert.equal(shellChange(undefined), null);
});

test('shellChange catches repository admin: gh repo rename and friends, gh api PATCH or DELETE on a repo, transfer', () => {
  const changes = {
    'gh repo rename ttd-pack-schema -R o/ttd-ops-pack-schema': 'repo admin',
    'gh repo delete o/r --yes': 'repo admin',
    'gh repo archive o/r -y': 'repo admin',
    'gh repo edit o/r --default-branch dev': 'repo admin',
    'gh api -X PATCH repos/o/r -f name=new-name': 'repo admin',
    'gh api repos/o/r --method PATCH -f default_branch=dev': 'repo admin',
    "gh api --method=patch '/repos/o/r' -F archived=true": 'repo admin',
    'gh api -X DELETE repos/o/r': 'repo admin',
    'gh api repos/o/r/transfer -f new_owner=x': 'repo admin',
    'gh api -X POST repos/o/r/transfer --input t.json': 'repo admin'
  };
  for (const [command, expected] of Object.entries(changes)) assert.equal(shellChange(command), expected, command);
  const free = [
    'gh api repos/o/r', 'gh api repos/o/r --jq .default_branch', 'gh repo view o/r', 'gh repo list o', 'gh repo clone o/r',
    'gh api repos/o/r/transfer', 'gh api -X DELETE repos/o/r/git/refs/heads/old', 'gh api -X PATCH repos/o/r/issues/3 -f state=closed'
  ];
  for (const command of free) assert.equal(shellChange(command), null, command);
});

test('shellChange ignores text fed through a heredoc, unless a shell runs it (DD 1lsu)', () => {
  const report = "cat > /tmp/report.md <<'EOF'\n# Gate\nThe gate sees git commit/push/merge/tag and\ngit push origin dev\nEOF\necho done";
  assert.equal(shellChange(report), null, 'a Markdown report naming git commands');
  assert.equal(shellChange('python3 - <<PY\nprint("git commit")\n git push\nPY'), null, 'a script whose text names git');
  assert.equal(shellChange('cat <<-EOF > x\n\tgit commit -m x\n\tEOF\ngit push'), 'git push', 'the command after the heredoc still counts');
  assert.equal(shellChange('git commit -F - <<EOF\nfix: thing\nEOF'), 'git commit', 'the command that takes the heredoc counts');
  assert.equal(shellChange('bash <<EOF\ngit push origin dev\nEOF'), 'git push', 'a heredoc a shell runs is commands');
  assert.equal(shellChange('ssh host sh -s <<EOF\ngit tag v1\nEOF'), 'git tag');
  assert.equal(shellChange('ssh host <<EOF\ncd repo && git push\nEOF'), 'git push', 'ssh runs the text remotely');
  assert.equal(shellChange('cat <<EOF | bash\ngit push origin dev\nEOF'), 'git push', 'piped to a shell after the delimiter');
  assert.equal(shellChange("cat <<'EOF' | sh -s\ngit commit -m x\nEOF"), 'git commit');
  assert.equal(shellChange("cat > notes.md <<'EOF'\nWe ssh in and git push.\nEOF"), null, 'a word inside the text does not count');
  assert.equal(shellChange('grep -c x <<< "git push"'), null, 'a here-string is not a heredoc and its quoted text is not a command');
  assert.equal(shellChange('cat <<EOF\nunterminated\n git push'), null, 'an unterminated heredoc runs to the end');
});

test('workChange: edits inside a checkout and PR tools change; edits elsewhere and reads do not', async () => {
  const repo = await tempDir('skf-work-repo-');
  await fs.mkdir(path.join(repo, '.git'));
  const outside = await tempDir('skf-work-out-');
  assert.equal(workChange('Edit', { file_path: path.join(repo, 'src/a.js') }), 'Edit in a repository');
  assert.equal(workChange('Write', { file_path: path.join(repo, 'new/dir/b.md') }), 'Write in a repository', 'a new file in a new folder');
  assert.equal(workChange('NotebookEdit', { notebook_path: path.join(repo, 'n.ipynb') }), 'NotebookEdit in a repository');
  assert.equal(workChange('Write', { file_path: path.join(outside, 'notes.md') }), null, 'scratch and project files are free');
  assert.equal(workChange('Edit', { file_path: 'relative/a.js' }), null);
  assert.equal(workChange('Read', { file_path: path.join(repo, 'a.js') }), null);
  assert.equal(workChange('mcp__github__create_pull_request', {}), 'PR create');
  assert.equal(workChange('mcp__github__merge_pull_request', {}), 'PR merge');
  assert.equal(workChange('mcp__github__get_pull_request', {}), null);
  assert.equal(workChange('Bash', { command: 'git push' }), 'git push');
});

test('applyDdCall: one claim at a time; work calls keep it fresh and move its stage; release, resolve and wontfix end it', () => {
  let work = applyDdCall({}, 'claim_defect', { defect_id: ITEM }, 't1');
  assert.deepEqual(work, { item: ITEM, stage: null, claimedAt: 't1', lastCall: 't1' });
  work = applyDdCall(work, 'report_progress', { defect_id: ITEM, stage: 'fix', note: 'x' }, 't2');
  assert.deepEqual(work, { item: ITEM, stage: 'fix', claimedAt: 't1', lastCall: 't2' });
  assert.equal(applyDdCall(work, 'report_progress', { defect_id: ITEM, stage: 'bogus' }, 't3').stage, 'fix');
  assert.equal(applyDdCall(work, 'list_defects', {}, 't3'), work);
  assert.equal(applyDdCall(work, 'report_progress', { defect_id: OTHER, stage: 'review' }, 't3'), work, 'another item leaves it alone');
  assert.equal(applyDdCall(work, 'update_defect', { defect_id: ITEM, status: 'triaged' }, 't3'), work);
  assert.equal(applyDdCall(work, 'submit_fix', { defect_id: ITEM }, 't4').item, ITEM, 'a parked fix stays the active item');
  assert.deepEqual(applyDdCall(work, 'claim_defect', { defect_id: ITEM }, 't4'), { item: ITEM, stage: 'fix', claimedAt: 't1', lastCall: 't4' }, 'a re-claim keeps stage and start');
  const next = applyDdCall(work, 'claim_defect', { defect_id: OTHER, stage: 'review' }, 't5');
  assert.deepEqual(next, { item: OTHER, stage: 'review', claimedAt: 't5', lastCall: 't5' });
  const waived = { waiver: { at: 't0', reason: 'DD down' }, ...work };
  for (const [tool, input] of [['release_defect', {}], ['resolve_defect', {}], ['update_defect', { status: 'wontfix' }]]) {
    assert.deepEqual(applyDdCall(waived, tool, { defect_id: ITEM, ...input }, 't6'), { waiver: { at: 't0', reason: 'DD down' } }, tool);
  }
});

test('ddResult and ddSucceeded read MCP results as text blocks, objects or strings', () => {
  const blocks = (text) => [{ type: 'text', text }];
  assert.ok(ddSucceeded('claim_defect', ddResult(blocks('{"claim_id":"clm_1","claim_token":"dct_x"}'))));
  assert.ok(ddSucceeded('claim_defect', ddResult({ content: blocks('{"claim_id":"clm_1"}') })));
  assert.ok(!ddSucceeded('claim_defect', ddResult(blocks('{"ok":true}'))), 'a claim needs its id or token');
  assert.ok(!ddSucceeded('claim_defect', ddResult({ content: blocks('{"claim_id":"c"}'), is_error: true })));
  assert.ok(ddSucceeded('report_progress', ddResult('{"notes":1,"ok":true}')));
  assert.ok(!ddSucceeded('report_progress', ddResult(blocks('{"error":"not_claimed"}'))));
  assert.ok(!ddSucceeded('report_progress', ddResult(blocks('Error: claim lapsed'))));
  assert.ok(!ddSucceeded('report_progress', ddResult(null)));
  assert.ok(!ddSucceeded('report_progress', ddResult([])));
});

test('workMissing: a fresh claim or a waiver passes; no claim or a lapsed one does not', () => {
  const now = Date.parse('2026-12-06T18:00:00Z');
  assert.deepEqual(workMissing({}, now), { lapsed: false });
  assert.deepEqual(workMissing(null, now), { lapsed: false });
  assert.equal(workMissing({ item: ITEM, lastCall: '2026-12-06T15:00:00Z' }, now), null);
  assert.deepEqual(workMissing({ item: ITEM, lastCall: '2026-12-06T13:00:00Z' }, now), { lapsed: true, item: ITEM });
  assert.equal(workMissing({ waiver: { reason: 'x' } }, now), null);
});

async function writeState(homeDir, extra = {}, copy = 'async function runWorkHook() {}\n') {
  await fs.mkdir(path.join(homeDir, '.claude/skill-forge'), { recursive: true });
  if (copy !== null) await fs.writeFile(path.join(homeDir, '.claude/skill-forge/skf-cloud.mjs'), copy);
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/state.json'), JSON.stringify({ version: 2, ref: 'a'.repeat(40), skills: [], files: {}, versions: {}, failed: [], ...extra }));
}
const settingsOf = async (homeDir) => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/settings.json'), 'utf8').catch(() => '{}'));
const WORK_ENTRY = (matcher) => ({ matcher, hooks: [{ type: 'command', command: 'node "$HOME/.claude/skill-forge/skf-cloud.mjs" work --hook', timeout: 5 }] });
const PRE = WORK_ENTRY('^(Edit|Write|MultiEdit|NotebookEdit|Bash)$|^mcp__.+__(create_pull_request|merge_pull_request)$');
const POST = WORK_ENTRY('^mcp__[Dd]efect[_-]?[Dd]rainer__.+$');

test('install --refresh writes both work hooks only with a gate and a DD project, keeps other hooks, and removes them when off', async () => {
  const env = { ...process.env, SKF_REFRESH_FAILED: 'offline test' };
  const homeDir = await tempDir('skf-work-home-');
  await writeState(homeDir, { work: { gate: 'warn', ddProject: PROJECT } });
  const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  await fs.writeFile(path.join(homeDir, '.claude/settings.json'), JSON.stringify({ model: 'x', hooks: { PreToolUse: [other] } }));
  await run('node', [CLOUD, 'install', '--refresh'], { env: { ...env, HOME: homeDir } });
  assert.deepEqual(await settingsOf(homeDir), { model: 'x', hooks: { PreToolUse: [other, PRE], PostToolUse: [POST] } });
  await run('node', [CLOUD, 'install', '--refresh'], { env: { ...env, HOME: homeDir } });
  assert.deepEqual((await settingsOf(homeDir)).hooks.PreToolUse, [other, PRE], 'a second refresh adds no second hook');

  // The environment's SKF_WORK_GATE=off wins over the recorded choice.
  await run('node', [CLOUD, 'install', '--refresh'], { env: { ...env, HOME: homeDir, SKF_WORK_GATE: 'off' } });
  assert.deepEqual(await settingsOf(homeDir), { model: 'x', hooks: { PreToolUse: [other] } });

  // An older kept copy would exit 2 on `work --hook` and block every edit: no hooks.
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/skf-cloud.mjs'), '// an older skf-cloud\n');
  await run('node', [CLOUD, 'install', '--refresh'], { env: { ...env, HOME: homeDir } });
  assert.deepEqual(await settingsOf(homeDir), { model: 'x', hooks: { PreToolUse: [other] } });
  assert.match(await fs.readFile(path.join(homeDir, 'skf-setup.log'), 'utf8'), /work hooks not written: .* has no work mode yet/);

  // A gate with no DD project, or no choice at all (a state from before this release): nothing.
  for (const extra of [{ work: { gate: 'block' } }, {}]) {
    const fresh = await tempDir('skf-work-home-');
    await writeState(fresh, extra);
    await run('node', [CLOUD, 'install', '--refresh'], { env: { ...env, HOME: fresh } });
    assert.deepEqual(await settingsOf(fresh), {}, JSON.stringify(extra));
  }
});

/** Runs `work --hook` with one event; returns { code, answer, stdout }. */
function hook(homeDir, event, env = {}) {
  return new Promise((resolve) => {
    const child = spawn('node', [CLOUD, 'work', '--hook'], { env: { ...process.env, HOME: homeDir, CLAUDE_CODE_ENTRYPOINT: 'remote_projects', ...env } });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('close', (code) => resolve({ code, stdout, answer: stdout ? JSON.parse(stdout).hookSpecificOutput : null }));
    child.stdin.end(typeof event === 'string' ? event : JSON.stringify({ session_id: SESSION, permission_mode: 'auto', ...event }));
  });
}
const pre = (tool_name, tool_input) => ({ hook_event_name: 'PreToolUse', tool_name, tool_input });
const post = (tool, tool_input, text) => ({ hook_event_name: 'PostToolUse', tool_name: DD(tool), tool_input, tool_response: [{ type: 'text', text }] });
const logLines = async (homeDir) => (await fs.readFile(path.join(homeDir, '.claude/skill-forge/work.log'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line));

test('warn: an unclaimed change goes through with context and a log line; a claim clears it; release brings it back', async () => {
  const homeDir = await tempDir('skf-work-home-');
  await writeState(homeDir, { work: { gate: 'warn', ddProject: PROJECT } });
  const push = pre('Bash', { command: 'git push -u origin b' });

  const warned = await hook(homeDir, push);
  assert.equal(warned.code, 0);
  assert.equal(warned.answer.permissionDecision, undefined, 'warn never decides');
  assert.match(warned.answer.additionalContext, /^Skill Forge work gate \(warn\): git push ran with no active Defect Drainer item and stage/);
  assert.match(warned.answer.additionalContext, new RegExp(`project ${PROJECT}\\) and claim it with its stage now\\. Tell the owner`));
  assert.deepEqual((await logLines(homeDir)).map(({ session, kind, detail }) => ({ session, kind, detail })), [{ session: SESSION, kind: 'ungated', detail: 'git push' }]);

  assert.equal((await hook(homeDir, pre('Bash', { command: 'git status' }))).stdout, '', 'reads are free');
  assert.equal((await hook(homeDir, pre(DD('list_defects'), {}))).stdout, '');

  // A refused claim changes nothing; a claim that went through does.
  assert.equal((await hook(homeDir, post('claim_defect', { defect_id: ITEM }, '{"error":"requirement_needs_direction"}'))).stdout, '');
  assert.ok((await hook(homeDir, push)).answer);
  assert.equal((await hook(homeDir, post('claim_defect', { defect_id: ITEM }, '{"claim_id":"clm_1","claim_token":"dct_secret"}'))).stdout, '');
  const kept = await fs.readFile(path.join(homeDir, `.claude/skill-forge/work/${SESSION}.json`), 'utf8');
  assert.equal(JSON.parse(kept).item, ITEM);
  assert.doesNotMatch(kept, /dct_secret/, 'the claim token is never kept');
  assert.equal((await hook(homeDir, push)).stdout, '', 'claimed: no warning');

  await hook(homeDir, post('release_defect', { defect_id: ITEM }, '{"ok":true}'));
  assert.ok((await hook(homeDir, push)).answer, 'released: warned again');
});

test('block: an unclaimed change is denied with the way out; a claim, a waiver or a lapsed claim decide the next call', async () => {
  const homeDir = await tempDir('skf-work-home-');
  await writeState(homeDir, { work: { gate: 'block', ddProject: PROJECT } });
  const repo = await tempDir('skf-work-repo-');
  await fs.mkdir(path.join(repo, '.git'));
  const edit = pre('Edit', { file_path: path.join(repo, 'a.js'), old_string: 'a', new_string: 'b' });

  const denied = await hook(homeDir, edit);
  assert.equal(denied.answer.permissionDecision, 'deny');
  assert.match(denied.answer.permissionDecisionReason, /^No active Defect Drainer item and stage in this session, so Edit in a repository is stopped\. Find or file the item \(list_defects, report_defect, project prj_04cbc9005cfa7d06\)/);
  assert.match(denied.answer.permissionDecisionReason, /work --waive "<reason>"/);
  assert.equal((await logLines(homeDir)).at(-1).kind, 'blocked');
  assert.equal((await hook(homeDir, pre('Read', { file_path: path.join(repo, 'a.js') }))).stdout, '');

  // A claim from more than 4 hours ago may have lapsed.
  await fs.writeFile(path.join(homeDir, `.claude/skill-forge/work/${SESSION}.json`), JSON.stringify({ item: ITEM, stage: 'fix', claimedAt: '2026-12-01T00:00:00Z', lastCall: '2026-12-01T00:00:00Z' }));
  assert.match((await hook(homeDir, edit)).answer.permissionDecisionReason, /Your claim on DEF-20261206-item-aaaa had no Defect Drainer call for 4 hours and may have lapsed: call get_claim_status/);
  await hook(homeDir, post('get_claim_status', { defect_id: ITEM }, '{"state":"live"}'));
  assert.equal((await hook(homeDir, edit)).stdout, '', 'a DD call on the item keeps it fresh');

  // A waiver for this session lets changes through and is logged.
  await fs.rm(path.join(homeDir, `.claude/skill-forge/work/${SESSION}.json`));
  const waived = await run('node', [CLOUD, 'work', '--waive', 'Defect Drainer unreachable'], { env: { ...process.env, HOME: homeDir, CLAUDE_CODE_SESSION_ID: SESSION } });
  assert.match(waived.stdout, /waived for this session \(Defect Drainer unreachable\)/);
  assert.equal((await hook(homeDir, edit)).stdout, '');
  assert.equal((await hook(homeDir, { ...edit, session_id: 'another-session' })).answer.permissionDecision, 'deny', 'only that session');
  const status = JSON.parse((await run('node', [CLOUD, 'work', '--status', '--json'], { env: { ...process.env, HOME: homeDir, CLAUDE_CODE_SESSION_ID: SESSION } })).stdout);
  assert.equal(status.gate, 'block');
  assert.equal(status.work.waiver.reason, 'Defect Drainer unreachable');
  await assert.rejects(run('node', [CLOUD, 'work', '--waive'], { env: { ...process.env, HOME: homeDir, CLAUDE_CODE_SESSION_ID: SESSION } }), (error) => error.code === 2 && /a reason is required/.test(error.stderr));
  await assert.rejects(run('node', [CLOUD, 'work', '--waive', 'x'], { env: { ...process.env, HOME: homeDir } }), (error) => error.code === 2 && /no session/.test(error.stderr));
});

test('the work file is rebuilt from the transcript when missing, and subagent calls share the parent session', async () => {
  const homeDir = await tempDir('skf-work-home-');
  await writeState(homeDir, { work: { gate: 'block', ddProject: PROJECT } });
  const transcript = path.join(await tempDir('skf-work-tx-'), `${SESSION}.jsonl`);
  const at = new Date().toISOString();
  const lines = [
    { type: 'assistant', timestamp: at, message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: DD('claim_defect'), input: { defect_id: OTHER } }] } },
    { type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'refused' }] } },
    { type: 'assistant', timestamp: at, message: { id: 'm2', content: [{ type: 'tool_use', id: 't2', name: DD('claim_defect'), input: { defect_id: ITEM } }] } },
    { type: 'assistant', timestamp: at, message: { id: 'm3', content: [{ type: 'tool_use', id: 't3', name: DD('report_progress'), input: { defect_id: ITEM, stage: 'test' } }] } }
  ];
  await fs.writeFile(transcript, lines.map((line) => JSON.stringify(line)).join('\n'));
  const commit = { ...pre('Bash', { command: 'git commit -m x' }), transcript_path: transcript, agent_id: 'a1', agent_type: 'validator' };
  assert.equal((await hook(homeDir, commit)).stdout, '');
  const work = JSON.parse(await fs.readFile(path.join(homeDir, `.claude/skill-forge/work/${SESSION}.json`), 'utf8'));
  assert.equal(work.item, ITEM);
  assert.equal(work.stage, 'test');
});

test('never in the way: off, no DD project, headless runs, bad input and unreadable state all pass silently', async () => {
  const homeDir = await tempDir('skf-work-home-');
  const push = pre('Bash', { command: 'git push' });
  await writeState(homeDir, { work: { gate: 'block', ddProject: PROJECT } });
  for (const entrypoint of ['sdk-cli', 'sdk-ts', '']) {
    assert.deepEqual(await hook(homeDir, push, { CLAUDE_CODE_ENTRYPOINT: entrypoint }), { code: 0, stdout: '', answer: null }, entrypoint);
  }
  assert.equal((await hook(homeDir, push, { SKF_WORK_GATE: 'off' })).stdout, '');
  assert.equal((await hook(homeDir, 'not json')).stdout, '');
  assert.equal((await hook(homeDir, { ...push, session_id: '../escape' })).stdout, '');

  // A work file that is not JSON is rebuilt; a work folder that cannot be written fails open and logs.
  await fs.mkdir(path.join(homeDir, '.claude/skill-forge/work'), { recursive: true });
  await fs.writeFile(path.join(homeDir, `.claude/skill-forge/work/${SESSION}.json`), '{oops');
  assert.equal((await hook(homeDir, push)).answer.permissionDecision, 'deny');
  const stuck = await tempDir('skf-work-home-');
  await writeState(stuck, { work: { gate: 'block', ddProject: PROJECT } });
  await fs.writeFile(path.join(stuck, '.claude/skill-forge/work'), 'a file where the folder goes');
  const failed = await hook(stuck, push);
  assert.deepEqual({ code: failed.code, stdout: failed.stdout }, { code: 0, stdout: '' });
  assert.equal((await logLines(stuck)).at(-1).kind, 'error');

  const none = await tempDir('skf-work-home-');
  await writeState(none, { work: { gate: 'block' } });
  assert.equal((await hook(none, push)).stdout, '', 'no DD project: off');
  assert.equal((await hook(none, push, { SKF_DD_PROJECT: PROJECT })).answer.permissionDecision, 'deny', 'the environment can name it');
  const older = await tempDir('skf-work-home-');
  await writeState(older);
  assert.equal((await hook(older, push)).stdout, '', 'a state.json from before this release: off');
});

test('doctor reports missing work hooks in a thread while on, and ungated changes and waivers from work.log', async () => {
  const homeDir = await tempDir('skf-work-home-');
  const reposDir = await tempDir('skf-work-repos-');
  await writeState(homeDir, { work: { gate: 'warn', ddProject: PROJECT } });
  const doctor = async (env = {}) => JSON.parse((await run('node', [CLOUD, 'doctor', '--repos-dir', reposDir, '--json', '--offline'], { env: { ...process.env, HOME: homeDir, ...env } })).stdout);
  const ids = (report) => report.findings.map((entry) => entry.id);
  assert.ok(ids(await doctor({ CLAUDE_CODE_REMOTE: 'true' })).includes('D-work-hook-missing'));
  assert.ok(!ids(await doctor()).includes('D-work-hook-missing'), 'thread-only');
  assert.ok(!ids(await doctor({ CLAUDE_CODE_REMOTE: 'true', SKF_WORK_GATE: 'off' })).includes('D-work-hook-missing'));

  const log = [
    { at: '2026-12-06T10:00:00Z', session: SESSION, kind: 'ungated', detail: 'git push' },
    { at: '2026-12-06T10:05:00Z', session: SESSION, kind: 'blocked', detail: 'PR create' },
    { at: '2026-12-06T10:06:00Z', session: SESSION, kind: 'waived', detail: 'DD down' },
    { at: '2026-12-06T10:07:00Z', session: SESSION, kind: 'error', detail: 'EACCES' }
  ];
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/work.log'), `${log.map((line) => JSON.stringify(line)).join('\n')}\n`);
  const report = await doctor();
  const ungated = report.findings.find((entry) => entry.id === 'D-work-ungated');
  assert.match(ungated.evidence, /^2 change\(s\) with no active Defect Drainer item and stage in work\.log; last at 2026-12-06T10:05:00Z: PR create$/);
  assert.match(report.findings.find((entry) => entry.id === 'D-work-waived').evidence, /1 work-gate waiver\(s\) in work\.log; last at .*: DD down/);
  assert.equal(report.version, 1, 'doctor JSON stays version 1 (additive findings)');
});
