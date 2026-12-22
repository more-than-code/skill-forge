import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The #79 usage hook is retired (spec #109, amendment 5). Older settings may still hold it: refresh takes it out,
// and until then `usage --hook` answers nothing and exits 0, so it never blocks a call.

const run = promisify(execFile);
delete process.env.CLAUDE_CODE_REMOTE;
// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
delete process.env.SKF_USAGE;
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLOUD = path.join(REPO, 'bin', 'skf-cloud.mjs');

const tempDirs = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
});

const USAGE_ENTRY = {
  matcher: '^mcp__[Dd]efect[_-]?[Dd]rainer__(submit_fix|resolve_defect|update_defect)$',
  hooks: [{ type: 'command', command: 'node "$HOME/.claude/skill-forge/skf-cloud.mjs" usage --hook', timeout: 5 }]
};

async function writeState(homeDir, extra = {}) {
  await fs.mkdir(path.join(homeDir, '.claude/skill-forge'), { recursive: true });
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/skf-cloud.mjs'), '// kept copy\n');
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/state.json'), JSON.stringify({ version: 2, ref: 'a'.repeat(40), skills: [], files: {}, versions: {}, failed: [], ...extra }));
}
const settingsOf = async (homeDir) => JSON.parse(await fs.readFile(path.join(homeDir, '.claude/settings.json'), 'utf8').catch(() => '{}'));

test('install --refresh removes an older usage hook and keeps every other hook, even with SKF_USAGE=1 recorded or set', async () => {
  const homeDir = await tempDir('skf-usage-home-');
  await writeState(homeDir, { usage: true });
  const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  await fs.writeFile(path.join(homeDir, '.claude/settings.json'), JSON.stringify({ model: 'x', hooks: { PreToolUse: [other, USAGE_ENTRY] } }));
  const env = { ...process.env, HOME: homeDir, SKF_REFRESH_FAILED: 'offline test', SKF_USAGE: '1' };
  await run('node', [CLOUD, 'install', '--refresh'], { env });
  assert.deepEqual(await settingsOf(homeDir), { model: 'x', hooks: { PreToolUse: [other] } });
  assert.match(await fs.readFile(path.join(homeDir, 'skf-setup.log'), 'utf8'), /usage hook removed from .* \(retired\)/);
  await run('node', [CLOUD, 'install', '--refresh'], { env });
  assert.deepEqual(await settingsOf(homeDir), { model: 'x', hooks: { PreToolUse: [other] } });
});

test('usage --hook answers nothing and exits 0 for a resolving call; usage --item is gone', async () => {
  const homeDir = await tempDir('skf-usage-home-');
  const answer = await new Promise((resolve) => {
    const child = spawn('node', [CLOUD, 'usage', '--hook'], { env: { ...process.env, HOME: homeDir, CLAUDE_CODE_ENTRYPOINT: 'remote_projects' } });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('close', (code) => resolve({ code, stdout }));
    child.stdin.end(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'mcp__Defect_Drainer__submit_fix', tool_input: { defect_id: 'DEF-1' } }));
  });
  assert.deepEqual(answer, { code: 0, stdout: '' });
  await assert.rejects(run('node', [CLOUD, 'usage', '--item', 'DEF-1'], { env: { ...process.env, HOME: homeDir } }),
    (error) => error.code === 2 && /--item is retired/.test(error.stderr));
});

test('doctor no longer reports usage-hook findings, even with SKF_USAGE=1 and old usage.log lines', async () => {
  const homeDir = await tempDir('skf-usage-home-');
  const reposDir = await tempDir('skf-usage-repos-');
  await writeState(homeDir, { usage: true });
  await fs.writeFile(path.join(homeDir, '.claude/skill-forge/usage.log'), `${JSON.stringify({ at: '2026-11-30T10:00:00Z', item: 'DEF-1', reason: 'no transcript' })}\n`);
  const report = JSON.parse((await run('node', [CLOUD, 'doctor', '--repos-dir', reposDir, '--json', '--offline'], { env: { ...process.env, HOME: homeDir, CLAUDE_CODE_REMOTE: 'true', SKF_USAGE: '1' } })).stdout);
  const ids = report.findings.map((entry) => entry.id);
  assert.ok(!ids.includes('D-usage-hook-missing') && !ids.includes('D-usage-failed'), ids.join(', '));
  assert.equal(report.version, 1);
});
