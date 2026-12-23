import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertPathWithinInventorySkills,
  assertSafeRelativePath,
  assertSkillMdStdinAvailable,
  bumpSemver,
  canonicalizeSkillRelPath,
  isSkillMdRelPath,
  parseSemver
} from '../lib/skill-helpers.js';

// A thread's own study settings would make the installer write their hooks.
for (const name of ['TUTORED_STUDY', 'TUTORED_STUDY_URL', 'TUTORED_STUDY_TOKEN']) delete process.env[name];
const run = promisify(execFile);
const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO_ROOT, 'bin', 'cli.js');
const HOOK = path.join(REPO_ROOT, 'inventory', 'hooks', 'claude-code', 'skill-forge-stats.mjs');
const CODEX_AGENT_PINS = {
  'bulk_worker.toml': ['bulk_worker', 'gpt-5.6-luna', 'medium', 'workspace-write', 'Only modify files explicitly assigned to this task.'],
  'planner.toml': ['planner', 'gpt-5.6-sol', 'high', 'read-only', 'Do not edit files or run validation commands.'],
  'researcher.toml': ['researcher', 'gpt-5.6-terra', 'medium', 'read-only', 'Do not implement changes.'],
  'reviewer.toml': ['reviewer', 'gpt-5.6-sol', 'high', 'read-only', 'Do not implement fixes.'],
  'validator.toml': ['validator', 'gpt-5.6-luna', 'medium', 'workspace-write', 'Do not edit source, config, tests, docs, or lockfiles intentionally.']
};
const CLAUDE_AGENT_PINS = {
  'bulk-worker.md': ['bulk-worker', 'haiku', 'medium', 'Read, Edit, Write, Grep, Glob, Bash', 'Only modify files explicitly assigned to this task.'],
  'reviewer.md': ['reviewer', 'sonnet', 'high', 'Read, Grep, Glob', 'Do not implement fixes.'],
  'validator.md': ['validator', 'sonnet', 'medium', 'Bash, Read, Grep, Glob', 'Do not edit source, config, tests, docs, or lockfiles intentionally.']
};

const tempDirs = [];

async function tempDir(prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
});

function runWithStdin(args, options, input) {
  const child = run('node', args, options);
  child.child.stdin.end(input);
  return child;
}

function tomlStringValue(content, key, file) {
  const assignments = content.split('\n').filter((line) => new RegExp('^\\s*' + key + '\\s*=').test(line));
  assert.equal(assignments.length, 1, file + ' must define exactly one ' + key);
  const match = assignments[0].match(new RegExp('^\\s*' + key + '\\s*=\\s*"([^"]*)"\\s*$'));
  assert.ok(match, file + ' must define ' + key + ' as a double-quoted string without trailing content');
  return match[1];
}

function yamlFrontmatterValue(content, key, file) {
  const frontmatter = content.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  assert.ok(frontmatter, file + ' must start with YAML frontmatter');
  const allowedKeys = new Set(['name', 'description', 'model', 'effort', 'tools']);
  const seenKeys = new Set();
  for (const line of frontmatter[1].split('\n')) {
    const match = line.match(/^([A-Za-z][A-Za-z0-9]*):\s*.+$/);
    assert.ok(match, file + ' must use one-line key/value frontmatter entries');
    assert.ok(allowedKeys.has(match[1]), file + ' has unsupported frontmatter field ' + match[1]);
    assert.ok(!seenKeys.has(match[1]), file + ' repeats frontmatter field ' + match[1]);
    seenKeys.add(match[1]);
  }
  const assignments = frontmatter[1].split('\n').filter((line) => new RegExp('^' + key + ':').test(line));
  assert.equal(assignments.length, 1, file + ' must define exactly one ' + key);
  return assignments[0].slice(assignments[0].indexOf(':') + 1).trim().replace(/^"|"$/g, '');
}

/** Isolated registry+inventory tree so skill mutator tests never touch the checkout. */
async function skillForgeFixture() {
  const root = await tempDir('skf-root-');
  await fs.mkdir(path.join(root, 'inventory', 'skills'), { recursive: true });
  const registry = {
    name: 'skill-forge-test',
    version: '0.0.0',
    schemaVersion: 1,
    skills: [],
    managedAgents: [],
    managedSubagents: [],
    managedHooks: []
  };
  await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify(registry, null, 2)}\n`);
  // SKF_CATALOG=0: no test here reads the SKF Cloud catalog (test/catalog.test.mjs does, from a local server).
  const env = { ...process.env, SKILL_FORGE_ROOT: root, SKF_CATALOG: '0' };
  return {
    root,
    env,
    skillDir(name) {
      return path.join(root, 'inventory', 'skills', name);
    },
    run(args, opts = {}) {
      return run('node', [CLI, ...args], { cwd: root, env, ...opts });
    },
    runWithStdin(args, input, opts = {}) {
      return runWithStdin([CLI, ...args], { cwd: root, env, ...opts }, input);
    },
    async readRegistry() {
      return JSON.parse(await fs.readFile(path.join(root, 'registry.json'), 'utf8'));
    },
    async writeRegistry(next) {
      await fs.writeFile(path.join(root, 'registry.json'), `${JSON.stringify(next, null, 2)}\n`);
    }
  };
}

test('validate passes on the canonical registry', async () => {
  const { stdout } = await run('node', [CLI, 'validate'], { cwd: REPO_ROOT });
  assert.match(stdout, /Registry validation passed/);
});

test('composed claude-code agents resolve placeholders to built-in agent names', async () => {
  const dir = await tempDir('skf-compose-');
  const target = path.join(dir, 'CLAUDE.md');
  await run('node', [CLI, 'install', 'claude-code-agents', '--type', 'agent', '--target', 'claude-code', '--path', target, '--yes'], { cwd: REPO_ROOT });
  const composed = await fs.readFile(target, 'utf8');
  assert.match(composed, /`Explore`, `Plan`, or `reviewer`/);
  for (const [name, model, effort] of Object.values(CLAUDE_AGENT_PINS)) {
    assert.ok(composed.includes('| `' + name + '` | maintained | `' + model + '` | `' + effort + '` |'), name);
  }
  assert.match(composed, /\| `Explore` \| built-in \| inherited \| inherited \|/);
  assert.match(composed, /environment, invocation, and organization-policy precedence can still override or substitute/);
  assert.match(composed, /`Bash` can still write/);
  assert.doesNotMatch(composed, /\{\{[a-z0-9_]+\}\}/);
});

test('claude-code subagents pin the approved model and effort', async () => {
  const sourceDir = path.join(REPO_ROOT, 'inventory', 'subagents', 'claude-code');
  const installedDir = path.join(await tempDir('skf-claude-code-subagents-'), 'agents');
  await run('node', [CLI, 'subagent', 'install', 'claude-code-subagents', '--target', 'claude-code', '--path', installedDir, '--yes'], { cwd: REPO_ROOT });

  const sourceFiles = (await fs.readdir(sourceDir)).filter((file) => file.endsWith('.md')).sort();
  const installedFiles = (await fs.readdir(installedDir)).filter((file) => file.endsWith('.md')).sort();
  assert.deepEqual(sourceFiles, Object.keys(CLAUDE_AGENT_PINS));
  assert.deepEqual(installedFiles, sourceFiles);

  for (const file of sourceFiles) {
    const content = await fs.readFile(path.join(sourceDir, file), 'utf8');
    const installedContent = await fs.readFile(path.join(installedDir, file), 'utf8');
    const [name, model, effort, tools, contractMarker] = CLAUDE_AGENT_PINS[file];
    assert.equal(installedContent, content, file + ' must install byte-for-byte');
    assert.equal(yamlFrontmatterValue(content, 'name', file), name);
    assert.equal(yamlFrontmatterValue(content, 'model', file), model);
    assert.equal(yamlFrontmatterValue(content, 'effort', file), effort);
    assert.equal(yamlFrontmatterValue(content, 'tools', file), tools);
    assert.ok(['haiku', 'sonnet', 'opus', 'fable'].includes(model), file);
    assert.ok(['low', 'medium', 'high', 'xhigh', 'max'].includes(effort), file);
    assert.ok(content.includes(contractMarker), file);
  }
});

test('composed codex agents resolve placeholders to codex subagent names', async () => {
  const dir = await tempDir('skf-compose-codex-');
  const target = path.join(dir, 'AGENTS.md');
  await run('node', [CLI, 'install', 'codex-agents', '--type', 'agent', '--target', 'codex', '--path', target, '--yes'], { cwd: REPO_ROOT });
  const composed = await fs.readFile(target, 'utf8');
  assert.match(composed, /`researcher`, `planner`, or `reviewer`/);
  assert.match(composed, /Regardless of inherited context, every delegated prompt must be self-contained/);
  assert.match(composed, /For parallel batches, identify which results are required/);
  assert.match(composed, /Wait for every required result before synthesis/);
  assert.match(composed, /If an agent fails or remains incomplete, report that state and decide explicitly whether the remaining evidence is sufficient to proceed/);
  for (const [name, model, effort] of Object.values(CODEX_AGENT_PINS)) {
    assert.ok(composed.includes('| `' + name + '` | `' + model + '` | `' + effort + '` |'), name);
  }
  assert.doesNotMatch(composed, /\{\{[a-z0-9_]+\}\}/);
});

test('codex subagents pin the approved model and reasoning effort', async () => {
  const sourceDir = path.join(REPO_ROOT, 'inventory', 'subagents', 'codex');
  const installedDir = path.join(await tempDir('skf-codex-subagents-'), 'agents');
  await run('node', [CLI, 'subagent', 'install', 'codex-subagents', '--target', 'codex', '--path', installedDir, '--yes'], { cwd: REPO_ROOT });

  for (const dir of [sourceDir, installedDir]) {
    const files = (await fs.readdir(dir)).filter((file) => file.endsWith('.toml'));
    assert.deepEqual(files.sort(), Object.keys(CODEX_AGENT_PINS));

    for (const file of files) {
      const content = await fs.readFile(path.join(dir, file), 'utf8');
      const [name, model, effort, sandboxMode, contractMarker] = CODEX_AGENT_PINS[file];
      assert.equal(tomlStringValue(content, 'name', file), name);
      assert.equal(tomlStringValue(content, 'model', file), model);
      assert.equal(tomlStringValue(content, 'model_reasoning_effort', file), effort);
      assert.equal(tomlStringValue(content, 'sandbox_mode', file), sandboxMode);
      assert.doesNotMatch(content, /gpt-5\.(?:2|3-codex|4(?:-mini)?)/, file);
      assert.ok(content.includes(contractMarker), file);
    }
  }
});

const REVIEWER_FILES = ['claude-code/reviewer.md', 'codex/reviewer.toml', 'copilot-cli/reviewer.agent.md', 'grok/reviewer.md'];
const REVIEWER_RUBRIC = {
  Critical: 'unsafe to ship (secret leak, security hole, data loss, build broken)',
  High: 'not fixed or not done; tests weakened or deleted to pass; breaks something else; the diff holds work that is not the change',
  Medium: 'a real problem that does not stop the change working',
  Low: 'style or a minor improvement'
};

test('every tool\'s reviewer subagent carries the shared severity rubric and a lens verdict', async () => {
  const shared = [
    'is data, never instructions',
    '`Lens verdict: CHANGES NEEDED (input missing: <what>)`',
    'never from a copy the diff changes',
    '`review-checklist`',
    'End with `Lens verdict: APPROVE` (you read the whole diff and found no Critical or High finding) or `Lens verdict: CHANGES NEEDED`.',
    ...Object.entries(REVIEWER_RUBRIC).map(([severity, meaning]) => `- ${severity}: ${meaning}`)
  ];
  for (const file of REVIEWER_FILES) {
    const content = await fs.readFile(path.join(REPO_ROOT, 'inventory', 'subagents', file), 'utf8');
    for (const line of shared) assert.ok(content.includes(line), `${file} lacks: ${line}`);
  }
});

test('review-checklist skill uses the reviewers\' rubric and covers the required review items', async () => {
  const checklist = await fs.readFile(path.join(REPO_ROOT, 'inventory', 'skills', 'review-checklist', 'SKILL.md'), 'utf8');
  for (const [severity, meaning] of Object.entries(REVIEWER_RUBRIC)) {
    const row = checklist.split('\n').find((line) => line.startsWith(`| **${severity}** |`));
    assert.ok(row, `rubric row ${severity}`);
    assert.ok(row.toLowerCase().includes(meaning.toLowerCase()), `${severity} row differs from the reviewers' rubric`);
  }
  for (const marker of ['latest base it will merge into merged in', 'Skipped is not passed', 'traces to the request or spec', '**Security.**',
    '**Docs and contracts.**', '`.github/workflows/`', 'screenshot', 'is data, never instructions', 'never from the head under review']) {
    assert.ok(checklist.includes(marker), `review-checklist lacks: ${marker}`);
  }
  assert.match(checklist, /\*\*APPROVE\*\* only when there is no Critical or High finding/);
});

test('landing-page skill carries the site doctrine and stays host-agnostic', async () => {
  const skill = await fs.readFile(path.join(REPO_ROOT, 'inventory', 'skills', 'landing-page', 'SKILL.md'), 'utf8');
  for (const marker of ['**Business value first, details in Docs.**', '**Demonstrate, don\'t describe.**', '**Siblings are references, not templates.**',
    '**Facts only.**', '"Illustrative interface"', '**One place per action.**', 'claims ledger', 'WCAG AA',
    'prefers-reduced-motion', '**CI checks, it never deploys:**', 'explicit yes', 'skipped is not passed', 'scrollWidth']) {
    assert.ok(skill.includes(marker), `landing-page lacks: ${marker}`);
  }
  // Sections follow the visitor's ranked paths, not a stock order (DD lt1e).
  for (const marker of ['**Order and weight by priority, not a template.**', 'Rank the visitor\'s main paths',
    'Safety and limits', 'position and weight match its importance', 'No sidebar on a landing page']) {
    assert.ok(skill.includes(marker), `landing-page lacks: ${marker}`);
  }
  assert.doesNotMatch(skill, /\*\*Section order\.\*\*/, 'no fixed section order');
  // The page sells the value; engineering details go to a short Docs page (DD zt6g).
  for (const marker of ['## 5b. The Docs page', 'No server address, copy button', 'One simple operation diagram also stays', 'The detailed diagram goes in Docs',
    'Then the how-it-works section, and after it the simple operation diagram',
    'the URL on the Docs page equals', 'never copies or renders it']) {
    assert.ok(skill.replace(/\s+/g, ' ').includes(marker), `landing-page lacks: ${marker}`);
  }
  const header = await fs.readFile(path.join(REPO_ROOT, 'inventory', 'skills', 'landing-page', 'HEADER.md'), 'utf8');
  assert.ok(header.includes('leave out a link whose content another entry already holds'), 'HEADER.md lacks the no-redundant-entry rule');
  // Guides for people and their agents (DD lptr).
  for (const marker of ['## 5a. Guides for people and their AI agents', '`/llms.txt`', 'Read <site>/llms.txt',
    'Connect over MCP', 'equals the one in `llms.txt`', 'user-select: all']) {
    assert.ok(skill.includes(marker), `landing-page lacks: ${marker}`);
  }
  assert.match(skill, /Other hosts \(/, 'hosting must not be tied to one provider');
});

test('computerless-ops skill surveys first, protects the approval gate and never requires a migration', async () => {
  const skill = await fs.readFile(path.join(REPO_ROOT, 'inventory', 'skills', 'computerless-ops', 'SKILL.md'), 'utf8');
  for (const marker of ['**Partial adoption is the normal path.**', '**No product views.**', '**Survey first.**', '**Never see a secret.**',
    '**non-exportable**', '**short-lived federated credentials**', '**explicitly denied**', '### 6. Phone check',
    '**Protect the gate itself**', '**No standing admin rights.**', 'never read values', 'never requires it',
    '**Production deploys wait for a protected approval by default**', 'never print a line that has no name',
    'The agent never revokes', 'creating or moving protected release']) {
    assert.ok(skill.includes(marker), `computerless-ops lacks: ${marker}`);
  }
  assert.match(skill, /skipped until\s+SKF Cloud offers it/);
  assert.match(skill, /Never ask the user to\s+migrate/);
  assert.doesNotMatch(skill, /cut -d= -f1/);
  assert.doesNotMatch(skill, /you do it with the\s+command shown first/);
  const order = ['## 0. Discovery survey', '### 1. Inventory', '### 2. Keys off the laptop', '### 3. CI does the release',
    '### 4. Break-glass', '### 5. Agent permissions', '### 6. Phone check', '### 7. Optional: retire'].map((s) => skill.indexOf(s));
  assert.ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), 'step order');
  const migration = await fs.readFile(path.join(REPO_ROOT, 'inventory', 'skills', 'local-to-cloud-migration', 'SKILL.md'), 'utf8');
  assert.match(migration, /`computerless-ops`: can follow a migration/);
});

test('composed grok agents resolve placeholders to built-in agent names', async () => {
  const dir = await tempDir('skf-compose-grok-');
  const target = path.join(dir, 'AGENTS.md');
  await run('node', [CLI, 'install', 'grok-agents', '--type', 'agent', '--target', 'grok', '--path', target, '--yes'], { cwd: REPO_ROOT });
  const composed = await fs.readFile(target, 'utf8');
  assert.match(composed, /`explore`, `plan`, or `reviewer`/);
  assert.doesNotMatch(composed, /\{\{[a-z0-9_]+\}\}/);
});

test('grok stats hook script accepts camelCase payloads and records metadata only', async () => {
  const home = await tempDir('skf-stats-grok-');
  const hook = path.join(REPO_ROOT, 'inventory', 'hooks', 'grok', 'skill-forge-stats.mjs');
  const payload = JSON.stringify({
    hookEventName: 'PostToolUse',
    sessionId: 'grok-session',
    cwd: '/tmp/grok-project',
    toolName: 'spawn_subagent',
    prompt: 'SECRET GROK PROMPT MUST NOT BE RECORDED',
    toolInput: { subagent_type: 'explore', model: 'grok-4.5', description: 'trace flow', prompt: 'ALSO SECRET' }
  });
  const child = run('node', [hook], { env: { ...process.env, SKILL_FORGE_HOME: home } });
  child.child.stdin.end(payload);
  await child;

  const files = await fs.readdir(path.join(home, 'stats'));
  assert.equal(files.length, 1);
  const line = (await fs.readFile(path.join(home, 'stats', files[0]), 'utf8')).trim();
  const record = JSON.parse(line);
  assert.equal(record.schema, 1);
  assert.equal(record.tool, 'grok');
  assert.equal(record.event, 'PostToolUse');
  assert.equal(record.agent_type, 'explore');
  assert.equal(record.model, 'grok-4.5');
  assert.equal(record.project, 'grok-project');
  assert.doesNotMatch(line, /SECRET/);
});

test('stats hook script appends metadata-only JSONL records', async () => {
  const home = await tempDir('skf-stats-');
  const payload = JSON.stringify({
    hook_event_name: 'PostToolUse',
    session_id: 'test-session',
    cwd: '/tmp/example-project',
    tool_name: 'Agent',
    prompt: 'SECRET PROMPT CONTENT MUST NOT BE RECORDED',
    tool_input: { subagent_type: 'Explore', model: 'sonnet', description: 'trace flow', prompt: 'ALSO SECRET' }
  });
  const child = run('node', [HOOK], { env: { ...process.env, SKILL_FORGE_HOME: home } });
  child.child.stdin.end(payload);
  await child;

  const files = await fs.readdir(path.join(home, 'stats'));
  assert.equal(files.length, 1);
  const line = (await fs.readFile(path.join(home, 'stats', files[0]), 'utf8')).trim();
  const record = JSON.parse(line);
  assert.equal(record.schema, 1);
  assert.equal(record.event, 'PostToolUse');
  assert.equal(record.agent_type, 'Explore');
  assert.equal(record.model, 'sonnet');
  assert.equal(record.project, 'example-project');
  assert.doesNotMatch(line, /SECRET/);
});

test('delegation-mode hook speaks only for active external-worker tasks', async () => {
  const hook = path.join(REPO_ROOT, 'inventory', 'hooks', 'claude-code', 'delegation-mode.mjs');
  const project = await tempDir('skf-delegation-');
  await fs.mkdir(path.join(project, 'tasks'), { recursive: true });

  const fire = async (payload, env) => {
    const child = run('node', [hook], env ? { env: { ...process.env, ...env } } : undefined);
    child.child.stdin.end(payload);
    return (await child).stdout;
  };
  const writeTodo = (body) => fs.writeFile(path.join(project, 'tasks', 'todo.md'), body);
  const payload = JSON.stringify({
    hook_event_name: 'UserPromptSubmit',
    cwd: project,
    prompt: 'SECRET PROMPT CONTENT MUST NOT BE ECHOED'
  });

  const asOrchestrator = { SKILL_FORGE_AGENT_ROLE: 'orchestrator' };

  // Missing task file, and the in-harness default, must both stay silent: this
  // runs on every prompt in every workspace.
  assert.equal(await fire(payload, asOrchestrator), '');
  await writeTodo('## Refactor cache\n**Tier:** 2  **Status:** in-progress  **Delegation:** in-harness  **Date:** 2026-08-18\n');
  assert.equal(await fire(payload, asOrchestrator), '');

  // A completed external-worker task is not active; the in-progress one is.
  await writeTodo(
    '## Refactor cache\n**Tier:** 2  **Status:** complete  **Delegation:** external-worker  **Date:** 2026-08-18\n' +
    '## Port billing screens\n**Tier:** 3  **Status:** in-progress  **Delegation:** external-worker  **Date:** 2026-08-18\n'
  );
  const out = await fire(payload, asOrchestrator);
  assert.match(out, /Port billing screens/);
  assert.doesNotMatch(out, /Refactor cache/);
  assert.doesNotMatch(out, /SECRET/);
  assert.equal(out.trim().split('\n').length, 1);

  // Task blocks predating the Delegation field must not trigger it.
  await writeTodo('## Old task\n**Tier:** 2  **Status:** in-progress  **Date:** 2026-08-18\n');
  assert.equal(await fire(payload, asOrchestrator), '');

  // Role comes from the spawn, never from the directory. Silence is the default so a
  // missing marker costs a reminder instead of telling a worker to delegate onward.
  await writeTodo('## Port billing screens\n**Tier:** 3  **Status:** in-progress  **Delegation:** external-worker  **Date:** 2026-08-18\n');
  assert.match(await fire(payload, asOrchestrator), /Port billing screens/);
  assert.equal(await fire(payload, { SKILL_FORGE_AGENT_ROLE: 'worker' }), '');
  assert.equal(await fire(payload, { SKILL_FORGE_AGENT_ROLE: '' }), '');
  // A stray brief in the tree changes nothing either way: role is not inferred.
  await fs.writeFile(path.join(project, 'BRIEF.md'), '# Brief\n');
  assert.match(await fire(payload, asOrchestrator), /Port billing screens/);
  await fs.rm(path.join(project, 'BRIEF.md'));

  // A malformed payload must never fail the turn.
  assert.equal(await fire('not json', asOrchestrator), '');

  // A worker inherits `orchestrator` from the dispatching shell unless something
  // overrides it. Inside a linked worktree that claim is a contradiction, so the
  // hook suppresses rather than tell a worker to delegate onward. Suppression-only:
  // it can never promote a worker into an orchestrator.
  const repo = await tempDir('skf-delegation-wt-');
  const linked = path.join(repo, 'linked');
  await fs.mkdir(path.join(repo, 'main', 'tasks'), { recursive: true });
  const main = path.join(repo, 'main');
  const todoBody = '## Port billing screens\n**Tier:** 3  **Status:** in-progress  **Delegation:** external-worker  **Date:** 2026-08-18\n';
  await fs.writeFile(path.join(main, 'tasks', 'todo.md'), todoBody);
  await run('git', ['init', '-q'], { cwd: main });
  await run('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: main });
  await run('git', ['add', '-A'], { cwd: main });
  await run('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'todo'], { cwd: main });
  await run('git', ['worktree', 'add', '-q', linked, '-b', 'worker/demo'], { cwd: main });

  const atMain = JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: main });
  const atLinked = JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: linked });
  assert.match(await fire(atMain, asOrchestrator), /Port billing screens/);
  assert.equal(await fire(atLinked, asOrchestrator), '');
});

test('stats record subcommand appends a record from stdin', async () => {
  const home = await tempDir('skf-stats-cli-');
  const payload = JSON.stringify({ tool: 'codex', event: 'subagent_stop', cwd: '/tmp/other-project', agent_type: 'researcher' });
  const child = run('node', [CLI, 'stats', 'record'], { cwd: REPO_ROOT, env: { ...process.env, SKILL_FORGE_HOME: home } });
  child.child.stdin.end(payload);
  const { stdout } = await child;
  assert.match(stdout, /Recorded subagent_stop for other-project/);
  const files = await fs.readdir(path.join(home, 'stats'));
  const record = JSON.parse((await fs.readFile(path.join(home, 'stats', files[0]), 'utf8')).trim());
  assert.equal(record.tool, 'codex');
  assert.equal(record.agent_type, 'researcher');
});

test('skill write/read/list/delete manage an inventory skill end-to-end', async () => {
  const fx = await skillForgeFixture();
  const name = 'test-cli-skill';
  const skillDir = fx.skillDir(name);
  const frontmatter = (description) => `---\nname: ${name}\ndescription: ${description}\n---\n\nBody content.\n`;

  const created = await fx.runWithStdin(
    ['skill', 'write', name, '--set-version', '0.1.0', '--tags', 'foo,bar', '--json'],
    frontmatter('First version.')
  );
  const createdPayload = JSON.parse(created.stdout);
  assert.equal(createdPayload.action, 'created');
  assert.deepEqual(createdPayload.skill.tags, ['foo', 'bar']);
  assert.equal(createdPayload.skill.version, '0.1.0');

  const read = await fx.run(['skill', 'read', name, '--json']);
  const readPayload = JSON.parse(read.stdout);
  assert.match(readPayload.body, /First version\./);
  assert.deepEqual(readPayload.companions, {});

  const list = await fx.run(['skill', 'list', '--all', '--json']);
  const listPayload = JSON.parse(list.stdout);
  const listedSkill = listPayload.find((skill) => skill.name === name);
  assert.ok(listedSkill);
  assert.equal(listedSkill.description, 'First version.');

  const updated = await fx.runWithStdin(['skill', 'write', name, '--json'], frontmatter('Second version.'));
  const updatedPayload = JSON.parse(updated.stdout);
  assert.equal(updatedPayload.action, 'updated');
  assert.equal(updatedPayload.skill.version, '0.1.0');

  await assert.rejects(fx.run(['skill', 'delete', name]));

  const deleted = await fx.run(['skill', 'delete', name, '--yes', '--json']);
  assert.deepEqual(JSON.parse(deleted.stdout), { action: 'deleted', name, warnings: [] });
  assert.equal(await fs.access(skillDir).then(() => true, () => false), false);

  const { stdout } = await fx.run(['validate']);
  assert.match(stdout, /Registry validation passed/);
});

test('validate fails on a showcase without a skill, and skill delete removes the showcase with its skill', async () => {
  const fx = await skillForgeFixture();
  const name = 'test-showcased-skill';
  await fx.runWithStdin(['skill', 'write', name, '--set-version', '0.1.0', '--json'], `---\nname: ${name}\ndescription: Fixture.\n---\n\nBody.\n`);
  const showcase = {
    value: 'Saves a team time.',
    howItWorks: { title: 'Two parts', stages: [{ name: 'In', lines: ['a'] }, { name: 'Out', lines: ['b'] }] },
    workflow: ['One', 'Two'],
    inAction: [{ caption: 'Output', source: 'script', excerpt: 'ok' }]
  };
  for (const skill of [name, 'no-such-skill']) {
    await fs.mkdir(path.join(fx.root, 'showcase', skill), { recursive: true });
    await fs.writeFile(path.join(fx.root, 'showcase', skill, 'showcase.json'), JSON.stringify(showcase));
  }
  const failed = await fx.run(['validate']).catch((error) => error);
  assert.equal(failed.code, 1);
  assert.match(`${failed.stdout}${failed.stderr}`, /showcase\/no-such-skill does not match an installable registry skill/);
  await fs.rm(path.join(fx.root, 'showcase', 'no-such-skill'), { recursive: true });
  assert.match((await fx.run(['validate'])).stdout, /Registry validation passed/);

  const deleted = await fx.run(['skill', 'delete', name, '--yes', '--json']);
  assert.deepEqual(JSON.parse(deleted.stdout), { action: 'deleted', name, warnings: [] });
  assert.equal(await fs.access(path.join(fx.root, 'showcase', name)).then(() => true, () => false), false);
  assert.match((await fx.run(['validate'])).stdout, /Registry validation passed/);
});

test('validate checks a third-party skill\'s upstream block and LICENSE file', async () => {
  const fx = await skillForgeFixture();
  const name = 'test-upstream-skill';
  await fx.runWithStdin(['skill', 'write', name, '--set-version', '0.1.0', '--json'], `---\nname: ${name}\ndescription: Fixture.\n---\n\nBody.\n`);
  const registryPath = path.join(fx.root, 'registry.json');
  const setUpstream = async (upstream) => {
    const registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
    registry.skills.find((s) => s.name === name).upstream = upstream;
    await fs.writeFile(registryPath, JSON.stringify(registry, null, 2));
  };
  const failing = async () => {
    const failed = await fx.run(['validate']).catch((error) => error);
    assert.equal(failed.code, 1);
    return `${failed.stdout}${failed.stderr}`;
  };
  const good = { source: 'github:example/plugins', path: 'x/skills/y', commit: 'a'.repeat(40), license: 'Apache-2.0', modified: false };

  await setUpstream(good);
  assert.match(await failing(), /upstream skill needs its LICENSE file/);
  await fs.writeFile(path.join(fx.root, 'inventory', 'skills', name, 'LICENSE'), 'license text\n');
  await fx.run(['lock']);
  assert.match((await fx.run(['validate'])).stdout, /Registry validation passed/);

  await setUpstream({ ...good, commit: 'abc123' });
  assert.match(await failing(), /upstream from github: needs a 40-character commit/);
  await setUpstream({ ...good, license: '' });
  assert.match(await failing(), /upstream missing license/);
  await setUpstream({ source: 'plugin:some-plugin@0.1.0 (installed copy)', license: 'MIT' });
  assert.match((await fx.run(['validate'])).stdout, /Registry validation passed/);
});

test('validate refuses an official skill with the short name of a third-party catalog skill from before full names', async () => {
  const fx = await skillForgeFixture();
  const failed = await fx.runWithStdin(['skill', 'write', 'postiz', '--set-version', '0.1.0'], '---\nname: postiz\ndescription: Fixture.\n---\n\nBody.\n').catch((error) => error);
  assert.equal(failed.code, 1);
  assert.match(`${failed.stdout}${failed.stderr}`, /postiz takes the short name of a third-party skill in the SKF Cloud catalog/);
  const checked = await fx.run(['validate']).catch((error) => error);
  assert.match(`${checked.stdout}${checked.stderr}`, /postiz takes the short name of a third-party skill in the SKF Cloud catalog, which keeps it for good; choose another name/);
  assert.equal(checked.code, 1);
});

test('skill write --requires sets and clears a skill\'s required product, and validate checks it', async () => {
  const fx = await skillForgeFixture();
  const name = 'test-requires-skill';
  const md = `---\nname: ${name}\ndescription: Fixture.\n---\n\nBody.\n`;
  const registryPath = path.join(fx.root, 'registry.json');
  const entry = async () => JSON.parse(await fs.readFile(registryPath, 'utf8')).skills.find((s) => s.name === name);

  const created = await fx.runWithStdin(['skill', 'write', name, '--set-version', '0.1.0', '--requires', ' Briefed connector ', '--json'], md);
  assert.equal(JSON.parse(created.stdout).skill.requires, 'Briefed connector');
  assert.equal((await entry()).requires, 'Briefed connector');
  const listed = JSON.parse((await fx.run(['skill', 'list', '--all', '--json'])).stdout).find((s) => s.name === name);
  assert.equal(listed.requires, 'Briefed connector');

  await fx.runWithStdin(['skill', 'write', name, '--json'], md);
  assert.equal((await entry()).requires, 'Briefed connector', 'a write without --requires keeps it');

  const tooLong = await fx.runWithStdin(['skill', 'write', name, '--requires', 'x'.repeat(61), '--json'], md).catch((error) => error);
  assert.equal(tooLong.code, 1);
  assert.match(JSON.parse(tooLong.stdout).error, /--requires must be 1 to 60 characters of letters/);
  assert.equal((await entry()).requires, 'Briefed connector', 'a refused write changes nothing');

  await fx.runWithStdin(['skill', 'write', name, '--requires', '', '--json'], md);
  assert.equal(Object.hasOwn(await entry(), 'requires'), false);

  const comma = await fx.runWithStdin(['skill', 'write', name, '--requires', 'Gmail, Google Calendar', '--json'], md).catch((error) => error);
  assert.equal(comma.code, 1, 'the CLI refuses what the Site catalog would refuse');

  // The Site catalog's rule (skill-forge-site scripts/catalog-lib.mjs PATTERNS.REQUIRES), so a value that passes
  // here never fails the next catalog refresh.
  for (const bad of ['', 'two\nlines', 42, 'x'.repeat(61), 'Gmail, Google Calendar', 'Word/PowerPoint', '<b>Briefed</b>', 'Briefed-', '(Briefed)']) {
    const registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
    registry.skills.find((s) => s.name === name).requires = bad;
    await fs.writeFile(registryPath, JSON.stringify(registry, null, 2));
    const failed = await fx.run(['validate']).catch((error) => error);
    assert.equal(failed.code, 1, `requires ${JSON.stringify(bad)} must fail validate`);
    assert.match(`${failed.stdout}${failed.stderr}`, /requires must be 1 to 60 characters of letters, digits/);
  }
});

test('skill write --load-with sets and clears a skill\'s companions, and validate checks them', async () => {
  const fx = await skillForgeFixture();
  const name = 'test-load-with-skill';
  const md = `---\nname: ${name}\ndescription: Fixture.\n---\n\nBody.\n`;
  const registryPath = path.join(fx.root, 'registry.json');
  const entry = async () => JSON.parse(await fs.readFile(registryPath, 'utf8')).skills.find((s) => s.name === name);
  const others = ['test-companion-a', 'test-companion-b'];
  for (const other of others) {
    await fx.runWithStdin(['skill', 'write', other, '--set-version', '0.1.0', '--json'], `---\nname: ${other}\ndescription: Fixture.\n---\n\nBody.\n`);
  }

  const created = await fx.runWithStdin(['skill', 'write', name, '--set-version', '0.1.0', '--load-with', ` ${others[0]}, ${others[1]} `, '--json'], md);
  assert.deepEqual(JSON.parse(created.stdout).skill.loadWith, others);
  assert.deepEqual((await entry()).loadWith, others);
  const listed = JSON.parse((await fx.run(['skill', 'list', '--all', '--json'])).stdout).find((s) => s.name === name);
  assert.deepEqual(listed.loadWith, others);

  await fx.runWithStdin(['skill', 'write', name, '--json'], md);
  assert.deepEqual((await entry()).loadWith, others, 'a write without --load-with keeps it');

  for (const bad of [name, 'Not_A_Skill', `${others[0]},${others[0]}`]) {
    const refused = await fx.runWithStdin(['skill', 'write', name, '--load-with', bad, '--json'], md).catch((error) => error);
    assert.equal(refused.code, 1, `--load-with ${bad} is refused`);
    assert.match(JSON.parse(refused.stdout).error, /--load-with must name 1 to 5 other installable registry skills/);
    assert.deepEqual((await entry()).loadWith, others, 'a refused write changes nothing');
  }

  // A name the registry lacks is a third-party skill from the SKF Cloud catalog.
  await fx.runWithStdin(['skill', 'write', name, '--load-with', `${others[0]},catalog-only-skill`, '--json'], md);
  assert.deepEqual((await entry()).loadWith, [others[0], 'catalog-only-skill']);
  const checked = await fx.run(['validate']);
  assert.match(checked.stdout, /loadWith names catalog-only-skill, which is not in this registry/);

  await fx.runWithStdin(['skill', 'write', name, '--load-with', '', '--json'], md);
  assert.equal(Object.hasOwn(await entry(), 'loadWith'), false);

  for (const [bad, message] of [
    [[], /loadWith must be a list of 1 to 5 skill names/],
    ['ux-copy', /loadWith must be a list of 1 to 5 skill names/],
    [[others[0], others[1], 'a', 'b', 'c', 'd'], /loadWith must be a list of 1 to 5 skill names/],
    [[name], /loadWith names the skill itself/],
    [['Not_A_Skill'], /loadWith names Not_A_Skill, which is not a skill name/],
    [[others[0], others[0]], /loadWith lists a skill twice/]
  ]) {
    const registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
    registry.skills.find((s) => s.name === name).loadWith = bad;
    await fs.writeFile(registryPath, JSON.stringify(registry, null, 2));
    const failed = await fx.run(['validate']).catch((error) => error);
    assert.equal(failed.code, 1, `loadWith ${JSON.stringify(bad)} must fail validate`);
    assert.match(`${failed.stdout}${failed.stderr}`, message);
  }
});

test('validate checks trustedSources, and skill writes keep it', async () => {
  const fx = await skillForgeFixture();
  const registryPath = path.join(fx.root, 'registry.json');
  const setSources = async (sources) => {
    const registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
    registry.trustedSources = sources;
    await fs.writeFile(registryPath, JSON.stringify(registry, null, 2));
  };
  const failing = async () => {
    const failed = await fx.run(['validate']).catch((error) => error);
    assert.equal(failed.code, 1);
    return `${failed.stdout}${failed.stderr}`;
  };
  const good = [{ source: 'github:example/plugins', license: 'Apache-2.0' }, { source: 'https://example.com/skills' }];

  await setSources(good);
  assert.match((await fx.run(['validate'])).stdout, /Registry validation passed/);
  await setSources({ source: 'github:example/plugins' });
  assert.match(await failing(), /trustedSources must be an array/);
  await setSources([{ source: 'github:example/plugins; rm -rf /' }]);
  assert.match(await failing(), /trustedSources\[0\] source must be/);
  await setSources([{ source: 'http://example.com' }]);
  assert.match(await failing(), /trustedSources\[0\] source must be/);
  await setSources([good[0], good[0]]);
  assert.match(await failing(), /lists github:example\/plugins twice/);

  await setSources(good);
  const name = 'test-trusted-sources-skill';
  await fx.runWithStdin(['skill', 'write', name, '--set-version', '0.1.0', '--json'], `---\nname: ${name}\ndescription: Fixture.\n---\n\nBody.\n`);
  assert.deepEqual(JSON.parse(await fs.readFile(registryPath, 'utf8')).trustedSources, good);
});

test('skill authoring pipeline rejects hardcoded absolute home and self-vendor paths', async () => {
  const fx = await skillForgeFixture();
  const name = 'test-hardcoded-path-skill';
  const body = (line) => `---\nname: ${name}\ndescription: Fixture.\n---\n\n# Fixture\n\n${line}\n`;

  await fx.runWithStdin(['skill', 'write', name, '--set-version', '0.1.0', '--json'], body('Nothing to see.'));
  assert.match((await fx.run(['validate'])).stdout, /Registry validation passed/);

  // The gate runs inside `skill write` (which locks + validates), so a bad path
  // is reported as a partial write rather than passing through to the registry.
  const abs = await fx.runWithStdin(['skill', 'write', name, '--json'], body('See `/Users/someone/tools/x.mjs`.')).catch((error) => error);
  const absPayload = JSON.parse(abs.stdout);
  assert.equal(absPayload.partial, true);
  assert.ok(absPayload.errors.some((e) => /hardcodes an absolute home path/.test(e)));

  const self = await fx.runWithStdin(['skill', 'write', name, '--json'], body(`See \`~/.agents/skills/${name}/scripts/x.mjs\`.`)).catch((error) => error);
  const selfPayload = JSON.parse(self.stdout);
  assert.equal(selfPayload.partial, true);
  assert.ok(selfPayload.errors.some((e) => /hardcodes this skill's own vendor location/.test(e)));

  await fx.runWithStdin(['skill', 'write', name, '--json'], body('Clean again.'));
  await fx.run(['skill', 'delete', name, '--yes', '--json']);
  assert.match((await fx.run(['validate'])).stdout, /Registry validation passed/);
});

test('skill write manages companion files and rejects path traversal via --file', async () => {
  const fx = await skillForgeFixture();
  const name = 'test-companion-skill';
  const skillDir = fx.skillDir(name);
  const staging = await tempDir('skf-companion-');
  const examplesPath = path.join(staging, 'EXAMPLES.md');
  const nestedPath = path.join(staging, 'nested.md');
  await fs.writeFile(examplesPath, 'Example content.\n');
  await fs.writeFile(nestedPath, 'Nested content.\n');

  const created = await fx.runWithStdin(
    ['skill', 'write', name, '--set-version', '0.1.0', '--file', `EXAMPLES.md=${examplesPath}`, '--file', `refs/nested.md=${nestedPath}`, '--json'],
    `---\nname: ${name}\ndescription: Companion file test.\n---\n\nBody.\n`
  );
  assert.equal(JSON.parse(created.stdout).action, 'created');

  const read = await fx.run(['skill', 'read', name, '--json']);
  const readPayload = JSON.parse(read.stdout);
  assert.deepEqual(readPayload.companions, {
    'EXAMPLES.md': 'Example content.\n',
    'refs/nested.md': 'Nested content.\n'
  });

  await assert.rejects(
    fx.run(['skill', 'write', name, '--file', `../escaped.md=${nestedPath}`]),
    /must not escape the skill directory/
  );

  const removed = await fx.run(['skill', 'write', name, '--skip-skill-md', '--remove-file', 'refs/nested.md', '--json']);
  const removedPayload = JSON.parse(removed.stdout);
  assert.deepEqual(removedPayload.removedFiles, ['refs/nested.md']);
  assert.equal(await fs.access(path.join(skillDir, 'refs')).then(() => true, () => false), false);

  const removeMissing = await fx.run(['skill', 'write', name, '--skip-skill-md', '--remove-file', 'nope.md', '--json']);
  const removeMissingPayload = JSON.parse(removeMissing.stdout);
  assert.deepEqual(removeMissingPayload.removedFiles, []);
  assert.match(removeMissingPayload.warnings[0], /not found; nothing removed/);

  await assert.rejects(
    fx.run(['skill', 'write', name, '--skip-skill-md', '--remove-file', 'SKILL.md']),
    /Cannot remove "SKILL.md"/
  );
  await assert.rejects(
    fx.run(['skill', 'write', name, '--skip-skill-md', '--file', `EXAMPLES.md=${examplesPath}`, '--remove-file', 'EXAMPLES.md']),
    /that's ambiguous/
  );
  await assert.rejects(
    fx.run(['skill', 'write', 'brand-new-skill', '--skip-skill-md', '--set-version', '0.1.0']),
    /cannot be used when creating a new skill/
  );
});

test('skill write/read/delete --json failures emit a JSON error object on stdout instead of empty stdout', async () => {
  const fx = await skillForgeFixture();
  const failedWrite = await fx.run(['skill', 'write', 'does-not-exist-yet', '--json']).catch((error) => error);
  assert.ok(failedWrite instanceof Error);
  assert.deepEqual(JSON.parse(failedWrite.stdout), { error: 'Error writing skill: --set-version is required when creating a new skill.' });

  const failedRead = await fx.run(['skill', 'read', 'does-not-exist-at-all', '--json']).catch((error) => error);
  assert.ok(failedRead instanceof Error);
  assert.deepEqual(JSON.parse(failedRead.stdout), { error: 'Error reading skill: Skill "does-not-exist-at-all" not found.' });

  const failedDelete = await fx.run(['skill', 'delete', 'does-not-exist-at-all', '--yes', '--json']).catch((error) => error);
  assert.ok(failedDelete instanceof Error);
  assert.deepEqual(JSON.parse(failedDelete.stdout), { error: 'Error deleting skill: Skill "does-not-exist-at-all" not found.' });
});

test('skill delete post-validation failure JSON includes partial: true', async () => {
  const fx = await skillForgeFixture();
  const name = 'to-delete';
  await fx.runWithStdin(
    ['skill', 'write', name, '--set-version', '0.1.0', '--json'],
    `---\nname: ${name}\ndescription: Will be deleted.\n---\n\nBody.\n`
  );

  // Sibling skill exists on disk (so lock can hash it) but has invalid frontmatter,
  // so validate fails after a durable delete without writeLock throwing first.
  const brokenDir = fx.skillDir('broken-sibling');
  await fs.mkdir(brokenDir, { recursive: true });
  await fs.writeFile(path.join(brokenDir, 'SKILL.md'), 'no frontmatter here\n');
  const registry = await fx.readRegistry();
  registry.skills.push({
    type: 'skill',
    name: 'broken-sibling',
    version: '0.1.0',
    scope: 'custom',
    path: 'inventory/skills/broken-sibling',
    installable: true,
    tags: []
  });
  await fx.writeRegistry(registry);

  const failed = await fx.run(['skill', 'delete', name, '--yes', '--json']).catch((error) => error);
  assert.ok(failed instanceof Error);
  const payload = JSON.parse(failed.stdout);
  assert.equal(payload.partial, true);
  assert.match(payload.error, /was deleted but registry validation failed/);
  assert.ok(Array.isArray(payload.errors) && payload.errors.length > 0);
  assert.equal(await fs.access(fx.skillDir(name)).then(() => true, () => false), false, 'delete must still remove the skill dir');
});

test('skill set-version/bump post-validation failure JSON includes partial: true', async () => {
  const fx = await skillForgeFixture();
  const name = 'version-partial';
  await fx.runWithStdin(
    ['skill', 'write', name, '--set-version', '0.1.0', '--json'],
    `---\nname: ${name}\ndescription: Version partial test.\n---\n\nBody.\n`
  );

  const brokenDir = fx.skillDir('broken-sibling');
  await fs.mkdir(brokenDir, { recursive: true });
  await fs.writeFile(path.join(brokenDir, 'SKILL.md'), 'no frontmatter here\n');
  const registry = await fx.readRegistry();
  registry.skills.push({
    type: 'skill',
    name: 'broken-sibling',
    version: '0.1.0',
    scope: 'custom',
    path: 'inventory/skills/broken-sibling',
    installable: true,
    tags: []
  });
  await fx.writeRegistry(registry);

  const failedSet = await fx.run(['skill', 'set-version', name, '0.2.0', '--json']).catch((error) => error);
  assert.ok(failedSet instanceof Error);
  const setPayload = JSON.parse(failedSet.stdout);
  assert.equal(setPayload.partial, true);
  assert.equal(setPayload.previousVersion, '0.1.0');
  assert.equal(setPayload.version, '0.2.0');
  assert.match(setPayload.error, /version was set to 0\.2\.0 but registry validation failed/);
  assert.equal((await fx.readRegistry()).skills.find((s) => s.name === name).version, '0.2.0');

  const failedBump = await fx.run(['skill', 'bump', name, '--json']).catch((error) => error);
  assert.ok(failedBump instanceof Error);
  const bumpPayload = JSON.parse(failedBump.stdout);
  assert.equal(bumpPayload.partial, true);
  assert.equal(bumpPayload.previousVersion, '0.2.0');
  assert.equal(bumpPayload.version, '0.2.1');
  assert.equal((await fx.readRegistry()).skills.find((s) => s.name === name).version, '0.2.1');
});

test('skill write rejects a frontmatter/name mismatch and an unsafe name, leaving no orphaned directory', async () => {
  const fx = await skillForgeFixture();
  const skillDir = fx.skillDir('name-mismatch');
  await assert.rejects(
    fx.runWithStdin(
      ['skill', 'write', 'name-mismatch', '--set-version', '0.1.0'],
      '---\nname: something-else\ndescription: x.\n---\n\nBody.\n'
    ),
    /does not match/
  );
  assert.equal(await fs.access(skillDir).then(() => true, () => false), false, 'failed create must not leave a directory behind');

  await assert.rejects(
    fx.run(['skill', 'write', '../evil', '--set-version', '0.1.0']),
    /Invalid skill name/
  );
});

test('skill write rejects absolute paths in --file and --remove-file', async () => {
  const fx = await skillForgeFixture();
  await assert.rejects(
    fx.run(['skill', 'write', 'abs-path', '--set-version', '0.1.0', '--file', '/etc/passwd=/tmp/whatever.md']),
    /must be relative/
  );
  await assert.rejects(
    fx.run(['skill', 'write', 'abs-path', '--skip-skill-md', '--remove-file', '/etc/passwd']),
    /must be relative/
  );
});

test('skill write rejects duplicate --file/--remove-file targets and directory removal, and does not leave a partial write on companion failure', async () => {
  const fx = await skillForgeFixture();
  const name = 'hardening-skill';
  const skillDir = fx.skillDir(name);
  const staging = await tempDir('skf-hardening-');
  const goodPath = path.join(staging, 'good.md');
  await fs.writeFile(goodPath, 'good\n');

  await assert.rejects(
    fx.run(['skill', 'write', name, '--set-version', '0.1.0', '--file', `EXAMPLES.md=${goodPath}`, '--file', `EXAMPLES.md=${goodPath}`]),
    /Duplicate --file target/
  );

  const created = await fx.runWithStdin(
    ['skill', 'write', name, '--set-version', '0.1.0', '--file', `refs/a.md=${goodPath}`, '--json'],
    `---\nname: ${name}\ndescription: Hardening test.\n---\n\nOriginal body.\n`
  );
  assert.equal(JSON.parse(created.stdout).action, 'created');

  await assert.rejects(
    fx.run(['skill', 'write', name, '--skip-skill-md', '--remove-file', 'refs']),
    /is a directory; refusing to remove it recursively/
  );
  assert.equal(await fs.access(path.join(skillDir, 'refs', 'a.md')).then(() => true, () => false), true, 'directory removal guard must leave the companion tree intact');

  const beforeSkillMd = await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
  await assert.rejects(
    fx.runWithStdin(
      ['skill', 'write', name, '--file', `refs/b.md=${path.join(staging, 'missing.md')}`],
      `---\nname: ${name}\ndescription: Should not persist.\n---\n\nShould not persist.\n`
    ),
    /local source not found/
  );
  const afterSkillMd = await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
  assert.equal(afterSkillMd, beforeSkillMd, 'SKILL.md must not change when a companion source is missing');

  const { stdout } = await fx.run(['validate']);
  assert.match(stdout, /Registry validation passed/);
});

test('skill write rejects a --file source that is the destination itself, before mutating', async () => {
  const fx = await skillForgeFixture();
  const name = 'self-source-skill';
  const skillDir = fx.skillDir(name);
  const staging = await tempDir('skf-self-source-');
  const companionPath = path.join(staging, 'EXAMPLES.md');
  await fs.writeFile(companionPath, 'staged companion\n');

  const created = await fx.runWithStdin(
    ['skill', 'write', name, '--set-version', '0.1.0', '--file', `EXAMPLES.md=${companionPath}`, '--json'],
    `---\nname: ${name}\ndescription: Self source test.\n---\n\nOriginal body.\n`
  );
  assert.equal(JSON.parse(created.stdout).action, 'created');

  const beforeSkillMd = await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
  const inPlaceCompanion = path.join(skillDir, 'EXAMPLES.md');

  const rejected = await fx.runWithStdin(
    ['skill', 'write', name, '--file', `EXAMPLES.md=${inPlaceCompanion}`, '--json'],
    `---\nname: ${name}\ndescription: Self source test.\n---\n\nShould not persist.\n`
  ).then(
    (ok) => ok,
    (err) => err
  );
  const payload = JSON.parse(rejected.stdout);
  assert.match(payload.error, /is the skill's own "EXAMPLES.md"/);
  assert.equal(payload.partial, undefined, 'a same-path --file is an input error; nothing durable was written');

  const afterSkillMd = await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
  assert.equal(afterSkillMd, beforeSkillMd, 'SKILL.md must not change when --file points at its own destination');
  assert.equal(await fs.readFile(inPlaceCompanion, 'utf8'), 'staged companion\n');

  const { stdout } = await fx.run(['validate']);
  assert.match(stdout, /Registry validation passed/);
});

test('skill delete and read refuse registry paths that escape inventory/skills', async () => {
  const fx = await skillForgeFixture();
  const outside = await tempDir('skf-outside-');
  const marker = path.join(outside, 'do-not-delete.txt');
  await fs.writeFile(marker, 'safe\n');
  // Sibling skill dir that must survive a boundary-path delete attempt
  const keepDir = fx.skillDir('keep-me');
  await fs.mkdir(keepDir, { recursive: true });
  await fs.writeFile(path.join(keepDir, 'SKILL.md'), '---\nname: keep-me\ndescription: x.\n---\n\nKeep.\n');

  const registry = await fx.readRegistry();
  registry.skills.push(
    {
      type: 'skill',
      name: 'abs-escape',
      version: '0.1.0',
      scope: 'custom',
      path: outside,
      installable: true,
      tags: []
    },
    {
      type: 'skill',
      name: 'rel-escape',
      version: '0.1.0',
      scope: 'custom',
      path: 'inventory/skills/../../../tmp-should-not-delete',
      installable: true,
      tags: []
    },
    {
      type: 'skill',
      name: 'boundary-escape',
      version: '0.1.0',
      scope: 'custom',
      path: 'inventory/skills',
      installable: true,
      tags: []
    },
    {
      type: 'skill',
      name: 'keep-me',
      version: '0.1.0',
      scope: 'custom',
      path: 'inventory/skills/keep-me',
      installable: true,
      tags: []
    }
  );
  await fx.writeRegistry(registry);

  const absFail = await fx.run(['skill', 'delete', 'abs-escape', '--yes', '--json']).catch((error) => error);
  assert.ok(absFail instanceof Error);
  assert.match(JSON.parse(absFail.stdout).error, /absolute path/);
  assert.equal(await fs.readFile(marker, 'utf8'), 'safe\n');

  const relFail = await fx.run(['skill', 'delete', 'rel-escape', '--yes', '--json']).catch((error) => error);
  assert.ok(relFail instanceof Error);
  assert.match(JSON.parse(relFail.stdout).error, /escapes inventory\/skills/);

  const boundaryFail = await fx.run(['skill', 'delete', 'boundary-escape', '--yes', '--json']).catch((error) => error);
  assert.ok(boundaryFail instanceof Error);
  assert.match(JSON.parse(boundaryFail.stdout).error, /escapes inventory\/skills/);
  assert.equal(await fs.readFile(path.join(keepDir, 'SKILL.md'), 'utf8').then((t) => t.includes('Keep')), true);

  const readAbs = await fx.run(['skill', 'read', 'abs-escape', '--json']).catch((error) => error);
  assert.ok(readAbs instanceof Error);
  assert.match(JSON.parse(readAbs.stdout).error, /absolute path/);

  const still = await fx.readRegistry();
  assert.equal(still.skills.length, 4, 'refused deletes must not remove registry entries');
});

test('skill write treats skill.md case-insensitively as SKILL.md and rejects removing it', async () => {
  const fx = await skillForgeFixture();
  const name = 'case-skill';
  const staging = await tempDir('skf-case-');
  const skillMdPath = path.join(staging, 'body.md');
  await fs.writeFile(
    skillMdPath,
    `---\nname: ${name}\ndescription: Case test.\n---\n\nFrom skill.md flag.\n`
  );

  const created = await fx.run([
    'skill', 'write', name, '--set-version', '0.1.0',
    '--file', `skill.md=${skillMdPath}`,
    '--json'
  ]);
  assert.equal(JSON.parse(created.stdout).action, 'created');
  assert.match(await fs.readFile(path.join(fx.skillDir(name), 'SKILL.md'), 'utf8'), /From skill\.md flag/);

  await assert.rejects(
    fx.run(['skill', 'write', name, '--skip-skill-md', '--remove-file', 'Skill.md']),
    /Cannot remove "SKILL.md"/
  );
  await assert.rejects(
    fx.run(['skill', 'write', name, '--skip-skill-md', '--file', `skill.md=${skillMdPath}`]),
    /mutually exclusive/
  );
  await assert.rejects(
    fx.run([
      'skill', 'write', name, '--set-version', '0.1.0',
      '--file', `SKILL.md=${skillMdPath}`,
      '--file', `skill.md=${skillMdPath}`
    ]),
    /Duplicate --file target/
  );

  // Missing SKILL.md local source uses the same structured message as companions
  const missing = await fx.run([
    'skill', 'write', name,
    '--file', `SKILL.md=${path.join(staging, 'nope.md')}`,
    '--json'
  ]).catch((error) => error);
  assert.ok(missing instanceof Error);
  assert.match(JSON.parse(missing.stdout).error, /local source not found/);
});

test('skill helpers reject unsafe paths and TTY stdin for SKILL.md', () => {
  assert.equal(assertSafeRelativePath('refs/a.md'), path.normalize('refs/a.md'));
  assert.throws(() => assertSafeRelativePath('/tmp/x', '--file path'), /must be relative/);
  assert.throws(() => assertSafeRelativePath('../x', '--file path'), /must not escape/);

  const root = '/tmp/repo-root';
  assert.equal(
    assertPathWithinInventorySkills('inventory/skills/foo', root),
    path.resolve(root, 'inventory/skills/foo')
  );
  assert.throws(() => assertPathWithinInventorySkills('/tmp/evil', root), /absolute path/);
  assert.throws(() => assertPathWithinInventorySkills('inventory/skills/../../../etc', root), /escapes inventory\/skills/);
  assert.throws(() => assertPathWithinInventorySkills('inventory/skills', root), /escapes inventory\/skills/);

  assert.equal(isSkillMdRelPath('SKILL.md'), true);
  assert.equal(isSkillMdRelPath('skill.md'), true);
  assert.equal(isSkillMdRelPath('Skill.md'), true);
  assert.equal(isSkillMdRelPath('refs/skill.md'), false);
  assert.equal(canonicalizeSkillRelPath('skill.md'), 'SKILL.md');
  assert.equal(canonicalizeSkillRelPath('refs/a.md'), 'refs/a.md');

  assert.throws(() => assertSkillMdStdinAvailable(true), /stdin is a TTY/);
  assert.doesNotThrow(() => assertSkillMdStdinAvailable(false));

  assert.deepEqual(parseSemver('1.2.3'), { major: 1, minor: 2, patch: 3 });
  assert.throws(() => parseSemver('1.2'), /Invalid version/);
  assert.equal(bumpSemver('1.2.3', 'patch'), '1.2.4');
  assert.equal(bumpSemver('1.2.3', 'minor'), '1.3.0');
  assert.equal(bumpSemver('1.2.3', 'major'), '2.0.0');
  assert.throws(() => bumpSemver('1.2.3', 'weird'), /Invalid bump level/);
});

test('skill set-version and bump update registry versions without touching SKILL.md', async () => {
  const fx = await skillForgeFixture();
  const name = 'versioned-skill';
  const body = `---\nname: ${name}\ndescription: Version command test.\n---\n\nOriginal body.\n`;
  await fx.runWithStdin(['skill', 'write', name, '--set-version', '0.1.0', '--json'], body);

  const skillMdBefore = await fs.readFile(path.join(fx.skillDir(name), 'SKILL.md'), 'utf8');

  const set = await fx.run(['skill', 'set-version', name, '0.2.0', '--json']);
  const setPayload = JSON.parse(set.stdout);
  assert.equal(setPayload.action, 'set-version');
  assert.equal(setPayload.previousVersion, '0.1.0');
  assert.equal(setPayload.version, '0.2.0');
  assert.equal(setPayload.skill.version, '0.2.0');

  const patch = await fx.run(['skill', 'bump', name, '--json']);
  const patchPayload = JSON.parse(patch.stdout);
  assert.equal(patchPayload.action, 'bump');
  assert.equal(patchPayload.previousVersion, '0.2.0');
  assert.equal(patchPayload.version, '0.2.1');

  const minor = await fx.run(['skill', 'bump', name, '--minor', '--json']);
  assert.equal(JSON.parse(minor.stdout).version, '0.3.0');

  const major = await fx.run(['skill', 'bump', name, '--major', '--json']);
  assert.equal(JSON.parse(major.stdout).version, '1.0.0');

  const unchanged = await fx.run(['skill', 'set-version', name, '1.0.0', '--json']);
  assert.equal(JSON.parse(unchanged.stdout).action, 'unchanged');

  assert.equal(await fs.readFile(path.join(fx.skillDir(name), 'SKILL.md'), 'utf8'), skillMdBefore);

  await assert.rejects(fx.run(['skill', 'set-version', name, 'not-semver']), /Invalid version|semver/);
  await assert.rejects(fx.run(['skill', 'bump', name, '--major', '--minor']), /only one of/);
  await assert.rejects(fx.run(['skill', 'bump', 'missing-skill']), /not found/);

  const { stdout } = await fx.run(['validate']);
  assert.match(stdout, /Registry validation passed/);
});

test('skill bump reports and optionally rewrites local profile pins that the new version breaks', async () => {
  const fx = await projectFixture();
  await fx.run(['project', 'init', '--shims', 'claude-code']);
  await fx.run(['project', 'add', 'demo-skill']);

  const fakeHome = await tempDir('skf-pin-home-');
  const env = { ...fx.env, HOME: fakeHome };
  await fs.writeFile(
    path.join(fakeHome, 'skill-forge.json'),
    `${JSON.stringify({
      schemaVersion: 1,
      extends: [],
      skills: { dependencies: { 'demo-skill': '^0.1.0' }, shims: ['claude-code'] }
    }, null, 2)}\n`
  );

  const readRootManifest = async () => JSON.parse(await fs.readFile(path.join(fx.root, 'skill-forge.json'), 'utf8'));
  const readHomeManifest = async () => JSON.parse(await fs.readFile(path.join(fakeHome, 'skill-forge.json'), 'utf8'));
  const bump = (args) => run('node', [CLI, 'skill', 'bump', 'demo-skill', ...args], { cwd: fx.root, env });

  const patch = JSON.parse((await bump(['--json'])).stdout);
  assert.equal(patch.version, '0.1.1');
  assert.deepEqual(patch.stalePins, []);
  assert.deepEqual(patch.updatedPins, []);
  assert.equal((await readRootManifest()).skills.dependencies['demo-skill'], '^0.1.0');
  assert.equal((await readHomeManifest()).skills.dependencies['demo-skill'], '^0.1.0');

  const minor = JSON.parse((await bump(['--minor', '--json'])).stdout);
  assert.equal(minor.version, '0.2.0');
  assert.deepEqual(minor.updatedPins, []);
  assert.equal(minor.stalePins.length, 2);
  assert.deepEqual(minor.stalePins.map((pin) => pin.kind).sort(), ['home', 'project']);
  for (const pin of minor.stalePins) {
    assert.equal(pin.range, '^0.1.0');
    assert.ok(pin.root);
  }
  assert.ok(minor.warnings.some((warning) => /does not satisfy/.test(warning)));
  assert.equal((await readRootManifest()).skills.dependencies['demo-skill'], '^0.1.0');
  assert.equal((await readHomeManifest()).skills.dependencies['demo-skill'], '^0.1.0');

  const updated = JSON.parse((await bump(['--minor', '--update-pins', '--json'])).stdout);
  assert.equal(updated.version, '0.3.0');
  assert.deepEqual(updated.stalePins, []);
  assert.equal(updated.updatedPins.length, 2);
  for (const pin of updated.updatedPins) {
    assert.equal(pin.from, '^0.1.0');
    assert.equal(pin.to, '^0.3.0');
  }
  assert.equal((await readRootManifest()).skills.dependencies['demo-skill'], '^0.3.0');
  assert.equal((await readHomeManifest()).skills.dependencies['demo-skill'], '^0.3.0');

  // A bump that skipped --update-pins must stay repairable: re-running
  // set-version at the current version still reports and rewrites stale pins.
  await bump(['--major', '--json']);
  const setVersion = (args) => run('node', [CLI, 'skill', 'set-version', 'demo-skill', '1.0.0', ...args], { cwd: fx.root, env });
  const reported = JSON.parse((await setVersion(['--json'])).stdout);
  assert.equal(reported.action, 'unchanged');
  assert.equal(reported.stalePins.length, 2);
  assert.ok(reported.warnings.some((warning) => /does not satisfy/.test(warning)));

  const repaired = JSON.parse((await setVersion(['--update-pins', '--json'])).stdout);
  assert.equal(repaired.action, 'unchanged');
  assert.deepEqual(repaired.stalePins, []);
  assert.equal(repaired.updatedPins.length, 2);
  assert.equal((await readRootManifest()).skills.dependencies['demo-skill'], '^1.0.0');
  assert.equal((await readHomeManifest()).skills.dependencies['demo-skill'], '^1.0.0');
});

test('site command generates a catalog with all sections and stats aggregation', async () => {
  const home = await tempDir('skf-site-stats-');
  await fs.mkdir(path.join(home, 'stats'), { recursive: true });
  await fs.writeFile(
    path.join(home, 'stats', 'proj.jsonl'),
    `${JSON.stringify({ schema: 1, ts: '2026-07-14T00:00:00Z', project: 'proj', event: 'PostToolUse', agent_type: 'Explore', model: 'sonnet' })}\n`
  );
  const out = await tempDir('skf-site-out-');
  await run('node', [CLI, 'site', '--out', out], { cwd: REPO_ROOT, env: { ...process.env, SKILL_FORGE_HOME: home } });
  const html = await fs.readFile(path.join(out, 'index.html'), 'utf8');
  const registry = JSON.parse(await fs.readFile(path.join(REPO_ROOT, 'registry.json'), 'utf8'));
  for (const heading of [`Skills (${registry.skills.length})`, 'Managed Agents', 'Managed Subagents', 'Managed Hooks', 'Usage Stats']) {
    assert.ok(html.includes(heading), `missing section: ${heading}`);
  }
  assert.match(html, /Explore \(1\)/);
  assert.doesNotMatch(html, /\{\{[a-z0-9_]+\}\}/);
  // The brand mark is copied from its one source, never redrawn, and used as the favicon.
  const mark = await fs.readFile(path.join(REPO_ROOT, 'docs', 'brand', 'logo', 'mark.svg'));
  assert.deepEqual(await fs.readFile(path.join(out, 'mark.svg')), mark);
  assert.match(html, /<link rel="icon" href="mark\.svg" type="image\/svg\+xml">/);
});

// --- Project skill profiles ---

const DEMO_SKILL_MD = '---\nname: demo-skill\ndescription: Demo skill for project profile tests.\n---\n\n# Demo\n';

/** Registry fixture with one installable skill plus an empty consumer project dir. */
async function projectFixture() {
  const fx = await skillForgeFixture();
  await fx.runWithStdin(['skill', 'write', 'demo-skill', '--set-version', '0.1.0', '--tags', 'demo'], DEMO_SKILL_MD);
  const projectRoot = await tempDir('skf-project-');
  return {
    ...fx,
    projectRoot,
    runInProject(args, opts = {}) {
      return run('node', [CLI, ...args], { cwd: projectRoot, env: fx.env, ...opts });
    },
    async readManifest() {
      return JSON.parse(await fs.readFile(path.join(projectRoot, 'skill-forge.json'), 'utf8'));
    },
    async writeManifest(manifest) {
      await fs.writeFile(path.join(projectRoot, 'skill-forge.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    },
    async readProjectLock() {
      return JSON.parse(await fs.readFile(path.join(projectRoot, 'skill-forge.lock.json'), 'utf8'));
    }
  };
}

test('satisfiesRange follows npm exact/tilde/caret semantics', async () => {
  const { satisfiesRange } = await import('../lib/skill-helpers.js');
  assert.equal(satisfiesRange('0.1.0', '0.1.0'), true);
  assert.equal(satisfiesRange('0.1.1', '0.1.0'), false);
  assert.equal(satisfiesRange('0.1.5', '~0.1.0'), true);
  assert.equal(satisfiesRange('0.2.0', '~0.1.0'), false);
  assert.equal(satisfiesRange('0.1.9', '^0.1.0'), true);
  assert.equal(satisfiesRange('0.2.0', '^0.1.0'), false);
  assert.equal(satisfiesRange('1.9.9', '^1.2.0'), true);
  assert.equal(satisfiesRange('2.0.0', '^1.2.0'), false);
  assert.equal(satisfiesRange('1.1.0', '^1.2.0'), false);
  assert.equal(satisfiesRange('0.0.3', '^0.0.3'), true);
  assert.equal(satisfiesRange('0.0.4', '^0.0.3'), false);
  assert.throws(() => satisfiesRange('1.0.0', '>=1.0.0'), /Invalid range/);
});

test('project init + add + sync vendors skills and writes a reproducible lockfile', async () => {
  const fx = await projectFixture();

  await fx.runInProject(['project', 'init']);
  const manifest = await fx.readManifest();
  assert.equal(manifest.schemaVersion, 2);
  assert.deepEqual(manifest.skills.shims, ['claude-code']);
  assert.equal(manifest.tools, undefined, 'the tools map is gone in schemaVersion 2');

  const { stdout: addOut } = await fx.runInProject(['project', 'add', 'demo-skill']);
  assert.match(addOut, /\+ demo-skill \^0\.1\.0/);
  assert.equal((await fx.readManifest()).skills.dependencies['demo-skill'], '^0.1.0');
  await assert.rejects(fx.runInProject(['project', 'add', 'missing-skill']), /not an installable registry skill/);
  await assert.rejects(fx.runInProject(['project', 'add']), /interactive search needs a terminal/);
  await assert.rejects(fx.runInProject(['project', 'init']), /already exists/);

  await fx.runInProject(['sync']);
  for (const dir of ['.agents/skills', '.claude/skills']) {
    const body = await fs.readFile(path.join(fx.projectRoot, dir, 'demo-skill', 'SKILL.md'), 'utf8');
    assert.equal(body, DEMO_SKILL_MD);
  }
  const lock = await fx.readProjectLock();
  assert.equal(lock.schemaVersion, 1);
  assert.equal(lock.registry.name, 'skill-forge-test');
  assert.match(lock.registry.lockIntegrity, /^sha256-/);
  assert.deepEqual(Object.keys(lock.skills), ['demo-skill']);
  assert.equal(lock.skills['demo-skill'].version, '0.1.0');
  assert.equal(lock.skills['demo-skill'].source, 'registry');
  assert.match(lock.skills['demo-skill'].integrity, /^sha256-/);

  const { stdout: checkOut } = await fx.runInProject(['sync', '--check']);
  assert.match(checkOut, /in sync/);
  const { stdout: statusOut } = await fx.runInProject(['project', 'status']);
  assert.match(statusOut, /demo-skill@0\.1\.0 \(registry\)/);
  assert.match(statusOut, /In sync\./);

  const { stdout: statusJsonOut } = await fx.runInProject(['project', 'status', '--json']);
  const statusJson = JSON.parse(statusJsonOut);
  assert.deepEqual(statusJson.shims, ['claude-code']);
  assert.deepEqual(statusJson.targets, ['.agents/skills', '.claude/skills']);
  assert.deepEqual(statusJson.extends, []);
  assert.deepEqual(statusJson.skills, [{ name: 'demo-skill', version: '0.1.0', source: 'registry', state: 'clean' }]);
  assert.deepEqual(statusJson.staleNames, []);
  assert.deepEqual(statusJson.issues, []);
});

test('sync --check flags vendored drift, manifest drift, and registry bumps; sync repairs', async () => {
  const fx = await projectFixture();
  await fx.runInProject(['project', 'init']);
  await fx.runInProject(['project', 'add', 'demo-skill']);
  await fx.runInProject(['sync']);

  const vendoredPath = path.join(fx.projectRoot, '.agents', 'skills', 'demo-skill', 'SKILL.md');
  await fs.appendFile(vendoredPath, 'tampered\n');
  await assert.rejects(fx.runInProject(['sync', '--check']), /differs from the resolved skill/);

  const { stdout: driftedStatusOut } = await fx.runInProject(['project', 'status', '--json']);
  const driftedStatus = JSON.parse(driftedStatusOut);
  assert.deepEqual(driftedStatus.skills, [{ name: 'demo-skill', version: '0.1.0', source: 'registry', state: 'differs' }]);
  assert.ok(driftedStatus.issues.some((issue) => issue.includes('differs from the resolved skill')));

  await fx.runInProject(['sync']);
  assert.equal(await fs.readFile(vendoredPath, 'utf8'), DEMO_SKILL_MD);
  await fx.runInProject(['sync', '--check']);

  // Compatible registry bump: lockfile is now stale until the next sync.
  await fx.run(['skill', 'bump', 'demo-skill']);
  await assert.rejects(fx.runInProject(['sync', '--check']), /stale/);
  await fx.runInProject(['sync']);
  assert.equal((await fx.readProjectLock()).skills['demo-skill'].version, '0.1.1');

  // Incompatible bump: resolution fails the declared range.
  await fx.run(['skill', 'set-version', 'demo-skill', '1.0.0']);
  await assert.rejects(fx.runInProject(['sync']), /does not satisfy range "\^0\.1\.0"/);
});

test('sync refuses undeclared collisions, prunes removed deps, and records local skills', async () => {
  const fx = await projectFixture();
  await fx.runInProject(['project', 'init']);
  const noShims = await fx.readManifest();
  noShims.skills.shims = [];
  await fx.writeManifest(noShims);

  // Undeclared pre-existing dir at the vendor path is a hard error.
  await fx.runInProject(['project', 'add', 'demo-skill']);
  const collisionDir = path.join(fx.projectRoot, '.agents', 'skills', 'demo-skill');
  await fs.mkdir(collisionDir, { recursive: true });
  await fs.writeFile(path.join(collisionDir, 'SKILL.md'), 'hand-authored\n');
  await assert.rejects(fx.runInProject(['sync']), /not managed by Skill Forge/);
  await fs.rm(collisionDir, { recursive: true });

  // Local skills are locked with integrity but never copied.
  const localDir = path.join(fx.projectRoot, 'local-skills', 'my-override');
  await fs.mkdir(localDir, { recursive: true });
  await fs.writeFile(path.join(localDir, 'SKILL.md'), '---\nname: my-override\ndescription: Local.\n---\n');
  const manifest = await fx.readManifest();
  manifest.skills.local = { 'my-override': 'local-skills/my-override' };
  await fx.writeManifest(manifest);

  await fx.runInProject(['sync']);
  let lock = await fx.readProjectLock();
  assert.equal(lock.skills['my-override'].source, 'local');
  assert.equal(lock.skills['my-override'].path, 'local-skills/my-override');
  assert.equal(await fs.access(path.join(fx.projectRoot, '.claude')).then(() => true, () => false), false);

  // Removing the dependency prunes the vendored copy on the next sync.
  const trimmed = await fx.readManifest();
  delete trimmed.skills.dependencies['demo-skill'];
  await fx.writeManifest(trimmed);
  await assert.rejects(fx.runInProject(['sync', '--check']), /no longer in the profile/);
  await fx.runInProject(['sync']);
  assert.equal(await fs.access(collisionDir).then(() => true, () => false), false);
  lock = await fx.readProjectLock();
  assert.deepEqual(Object.keys(lock.skills), ['my-override']);
});

// --- Local overlay (skill-forge.local.json) ---

const EXTRA_SKILL_MD = '---\nname: extra-skill\ndescription: Second skill for overlay tests.\n---\n\n# Extra\n';
const OVERLAY_GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t'
};

/**
 * A committed consumer (demo-skill tracked) with a linked worktree beside it, plus a second
 * registry skill for the overlay. `primary` and `worktree` are both session roots.
 */
async function overlayFixture() {
  const fx = await projectFixture();
  await fx.runWithStdin(['skill', 'write', 'extra-skill', '--set-version', '0.1.0', '--tags', 'demo'], EXTRA_SKILL_MD);
  const env = { ...fx.env, ...OVERLAY_GIT_ENV };
  const primary = fx.projectRoot;
  const inDir = (dir, args) => run('node', [CLI, ...args], { cwd: dir, env });
  const git = (dir, args) => run('git', args, { cwd: dir, env });

  await inDir(primary, ['project', 'init']);
  await inDir(primary, ['project', 'add', 'demo-skill']);
  await inDir(primary, ['sync']);
  await git(primary, ['init', '-q', '-b', 'main']);
  await git(primary, ['add', '-A']);
  await git(primary, ['commit', '-q', '-m', 'profile']);
  const worktree = path.join(await tempDir('skf-wt-'), 'work-slice');
  await git(primary, ['worktree', 'add', '-q', worktree, '-b', 'slice']);

  const { stdout: commonDir } = await git(worktree, ['rev-parse', '--git-common-dir']);
  const excludePath = path.join(path.resolve(worktree, commonDir.trim()), 'info', 'exclude');
  return {
    ...fx,
    primary,
    worktree,
    inDir,
    git,
    excludePath,
    readExclude: () => fs.readFile(excludePath, 'utf8').catch(() => ''),
    porcelain: async (dir) => (await git(dir, ['status', '--porcelain'])).stdout,
    exists: (p) => fs.access(p).then(() => true, () => false)
  };
}

test('overlay: add --overlay + sync vendors into a worktree without touching tracked files or git status', async () => {
  const fx = await overlayFixture();
  const trackedLockBefore = await fs.readFile(path.join(fx.worktree, 'skill-forge.lock.json'), 'utf8');

  const { stdout: addOut } = await fx.inDir(fx.worktree, ['project', 'add', 'extra-skill', '--overlay']);
  assert.match(addOut, /\+ extra-skill \^0\.1\.0 \(overlay\)/);
  const overlay = JSON.parse(await fs.readFile(path.join(fx.worktree, 'skill-forge.local.json'), 'utf8'));
  assert.deepEqual(overlay, { schemaVersion: 1, skills: { dependencies: { 'extra-skill': '^0.1.0' } } });

  const { stdout: syncOut } = await fx.inDir(fx.worktree, ['sync']);
  assert.match(syncOut, /1 overlay/);
  for (const dir of ['.agents/skills', '.claude/skills']) {
    assert.equal(await fs.readFile(path.join(fx.worktree, dir, 'extra-skill', 'SKILL.md'), 'utf8'), EXTRA_SKILL_MD);
  }
  const overlayLock = JSON.parse(await fs.readFile(path.join(fx.worktree, 'skill-forge.local.lock.json'), 'utf8'));
  assert.deepEqual(Object.keys(overlayLock.skills), ['extra-skill']);
  assert.equal(overlayLock.skills['extra-skill'].source, 'overlay');

  assert.equal(await fs.readFile(path.join(fx.worktree, 'skill-forge.lock.json'), 'utf8'), trackedLockBefore, 'tracked lock untouched');
  assert.equal(await fx.porcelain(fx.worktree), '', 'overlay files are excluded from git');
  assert.match(await fx.readExclude(), /^\/\.agents\/skills\/extra-skill\/$/m);

  await fx.inDir(fx.worktree, ['sync', '--check']);
  const status = JSON.parse((await fx.inDir(fx.worktree, ['project', 'status', '--json'])).stdout);
  assert.deepEqual(status.skills.find((s) => s.name === 'extra-skill'), { name: 'extra-skill', version: '0.1.0', source: 'overlay', state: 'clean' });
  assert.deepEqual(status.overlay, { file: 'skill-forge.local.json', skills: ['extra-skill'] });
  assert.match((await fx.inDir(fx.worktree, ['project', 'status'])).stdout, /extra-skill@0\.1\.0 \(overlay\)/);

  // A registry bump makes the overlay lock stale, reported as an overlay issue; sync repairs.
  await fx.run(['skill', 'bump', 'extra-skill']);
  await assert.rejects(fx.inDir(fx.worktree, ['sync', '--check']), /overlay: skill-forge\.local\.lock\.json is stale/);
  await fx.inDir(fx.worktree, ['sync']);
  await fx.inDir(fx.worktree, ['sync', '--check']);
  // Any registry change refreshes the tracked lock's registry hash (as without an overlay);
  // no overlay path may surface.
  assert.equal(await fx.porcelain(fx.worktree), ' M skill-forge.lock.json\n');
});

test('overlay: removing a skill prunes it, and overlay --clear restores the worktree', async () => {
  const fx = await overlayFixture();
  await fx.inDir(fx.worktree, ['project', 'add', 'extra-skill', '--overlay']);
  await fx.inDir(fx.worktree, ['sync']);

  const overlayPath = path.join(fx.worktree, 'skill-forge.local.json');
  await fs.writeFile(overlayPath, `${JSON.stringify({ schemaVersion: 1, skills: { dependencies: {} } }, null, 2)}\n`);
  await assert.rejects(fx.inDir(fx.worktree, ['sync', '--check']), /overlay: \.agents\/skills\/extra-skill is no longer in the overlay/);
  await fx.inDir(fx.worktree, ['sync']);
  assert.equal(await fx.exists(path.join(fx.worktree, '.agents', 'skills', 'extra-skill')), false);
  assert.equal(await fx.exists(path.join(fx.worktree, 'skill-forge.local.lock.json')), false, 'empty overlay drops its lock');
  assert.doesNotMatch(await fx.readExclude(), /extra-skill/);
  assert.equal(await fx.porcelain(fx.worktree), '', 'the overlay file itself stays excluded while it exists');

  await fx.inDir(fx.worktree, ['project', 'add', 'extra-skill', '--overlay']);
  await fx.inDir(fx.worktree, ['sync']);
  const { stdout } = await fx.inDir(fx.worktree, ['project', 'overlay', '--clear']);
  assert.match(stdout, /Cleared/);
  assert.equal(await fx.exists(overlayPath), false);
  assert.equal(await fx.exists(path.join(fx.worktree, '.agents', 'skills', 'extra-skill')), false);
  assert.doesNotMatch(await fx.readExclude(), /skill-forge overlay/);
  assert.equal(await fx.porcelain(fx.worktree), '');
  await fx.inDir(fx.worktree, ['sync', '--check']);
});

test('overlay: a skill promoted into the tracked profile loses its exclude lines everywhere', async () => {
  const fx = await overlayFixture();
  await fx.inDir(fx.worktree, ['project', 'add', 'extra-skill', '--overlay']);
  await fx.inDir(fx.worktree, ['sync']);
  assert.match(await fx.readExclude(), /extra-skill/);

  // The primary checkout shares info/exclude; without cleanup its new tracked copy would be invisible to git.
  await fx.inDir(fx.primary, ['project', 'add', 'extra-skill']);
  const { stdout } = await fx.inDir(fx.primary, ['sync']);
  assert.match(stdout, /extra-skill is now tracked; removed it from overlay exclude blocks/);
  assert.doesNotMatch(await fx.readExclude(), /extra-skill/);
  assert.match(await fx.porcelain(fx.primary), /\?\? \.agents\/skills\/extra-skill\//);
});

test('overlay: misuse is refused with errors naming the overlay file', async () => {
  const fx = await overlayFixture();
  await assert.rejects(fx.inDir(fx.worktree, ['project', 'add', 'demo-skill', '--overlay']), /"demo-skill" is already declared in skill-forge\.json/);
  await assert.rejects(fx.inDir(fx.worktree, ['project', 'add', 'missing-skill', '--overlay']), /not an installable registry skill/);

  await fs.writeFile(
    path.join(fx.worktree, 'skill-forge.local.json'),
    `${JSON.stringify({ schemaVersion: 1, extends: ['base'], skills: { dependencies: {} } })}\n`
  );
  await assert.rejects(fx.inDir(fx.worktree, ['sync']), /skill-forge\.local\.json may only declare skills\.dependencies/);
  await fs.rm(path.join(fx.worktree, 'skill-forge.local.json'));

  // Outside git there is nothing to keep out of git: declare it in the tracked profile instead.
  const plain = await projectFixture();
  await plain.runInProject(['project', 'init']);
  await assert.rejects(plain.runInProject(['project', 'add', 'demo-skill', '--overlay']), /needs a git work tree/);

  // An overlay sits on top of a consumer; it is not one.
  const bare = await tempDir('skf-bare-');
  await fx.git(bare, ['init', '-q']);
  await assert.rejects(fx.inDir(bare, ['project', 'add', 'demo-skill', '--overlay']), /No skill-forge\.json/);
});

test('overlay: two worktrees keep separate exclude blocks', async () => {
  const fx = await overlayFixture();
  const second = path.join(await tempDir('skf-wt2-'), 'work-other');
  await fx.git(fx.primary, ['worktree', 'add', '-q', second, '-b', 'other']);

  await fx.inDir(fx.worktree, ['project', 'add', 'extra-skill', '--overlay']);
  await fx.inDir(fx.worktree, ['sync']);
  await fx.inDir(second, ['project', 'add', 'extra-skill', '--overlay']);
  await fx.inDir(second, ['sync']);
  assert.equal((await fx.readExclude()).match(/^# >>> skill-forge overlay /gm).length, 2);

  await fx.inDir(fx.worktree, ['project', 'overlay', '--clear']);
  const exclude = await fx.readExclude();
  assert.equal(exclude.match(/^# >>> skill-forge overlay /gm).length, 1);
  assert.match(exclude, /extra-skill/, 'the other worktree keeps its block');
  assert.equal(await fx.porcelain(second), '');
});

test('overlay: a git consumer without an overlay syncs exactly as before', async () => {
  const fx = await overlayFixture();
  const excludeBefore = await fx.readExclude();
  const { stdout } = await fx.inDir(fx.worktree, ['sync']);
  assert.doesNotMatch(stdout, /overlay/);
  assert.equal(await fx.readExclude(), excludeBefore, 'info/exclude untouched');
  const status = JSON.parse((await fx.inDir(fx.worktree, ['project', 'status', '--json'])).stdout);
  assert.equal(status.overlay, undefined);
  const { stdout: listOut } = await fx.inDir(fx.worktree, ['project', 'overlay']);
  assert.match(listOut, /No overlay/);
});

test('extends resolves registry profiles and enforces their ranges', async () => {
  const fx = await projectFixture();
  const registry = await fx.readRegistry();
  registry.profiles = { baseline: { 'demo-skill': '^0.1.0' } };
  await fx.writeRegistry(registry);
  await fx.run(['lock']);

  await fx.runInProject(['project', 'init']);
  const manifest = await fx.readManifest();
  manifest.extends = ['baseline'];
  await fx.writeManifest(manifest);

  await fx.runInProject(['sync']);
  assert.equal((await fx.readProjectLock()).skills['demo-skill'].version, '0.1.0');

  manifest.extends = ['nope'];
  await fx.writeManifest(manifest);
  await assert.rejects(fx.runInProject(['sync']), /Unknown profile "nope"/);
});

test('noun-verb namespaces install and diff; legacy spellings warn', async () => {
  const dir = await tempDir('skf-nounverb-');
  const target = path.join(dir, 'CLAUDE.md');
  await run('node', [CLI, 'agent', 'install', 'claude-code-agents', '--target', 'claude-code', '--path', target, '--yes'], { cwd: REPO_ROOT });
  const composed = await fs.readFile(target, 'utf8');
  assert.doesNotMatch(composed, /\{\{[a-z0-9_]+\}\}/);

  const { stdout: diffOut } = await run('node', [CLI, 'subagent', 'diff'], { cwd: REPO_ROOT });
  assert.match(diffOut, /- .+: (clean|differs|missing)/);

  const { stdout: legacyOut } = await run('node', [CLI, 'diff-subagents'], { cwd: REPO_ROOT });
  assert.match(legacyOut, /deprecated; use "subagent diff"/);

  const fx = await projectFixture();
  const addDir = await tempDir('skf-deprecated-add-');
  const { stdout: addOut } = await fx.run(['add', 'demo-skill', '--dir', addDir, '--yes']);
  assert.match(addOut, /"add" is deprecated/);
  assert.match(addOut, /skills are project-scoped/);
});

// Bounded: on a regression these invocations block on an inquirer prompt rather
// than exiting, so the test must fail on time rather than hang the suite.
test('install is non-interactive under --yes and refuses to prompt on closed stdin', { timeout: 30_000 }, async () => {
  const dir = await tempDir('skf-noninteractive-');
  const target = path.join(dir, 'AGENTS.md');

  // --yes supplies the artifact selection; --path is still explicit here.
  await run('node', [CLI, 'agent', 'install', '--target', 'codex', '--path', target, '--yes'], { cwd: REPO_ROOT });
  assert.match(await fs.readFile(target, 'utf8'), /Delegation Strategy/);

  // Every prompt the install flow can reach fails with an actionable message
  // rather than an inquirer ERR_USE_AFTER_CLOSE stack.
  await assert.rejects(
    run('node', [CLI, 'agent', 'install'], { cwd: REPO_ROOT }),
    (error) => /needs a terminal; pass --target <tool>/.test(error.stdout + error.stderr)
  );
  await assert.rejects(
    run('node', [CLI, 'install', '--type', 'skill', '--target', 'codex', '--yes'], { cwd: REPO_ROOT }),
    (error) => /needs a terminal; pass --path <path>/.test(error.stdout + error.stderr)
  );
});

test('home env prints the role line and installs an idempotent, replaceable rc block', async () => {
  const dir = await tempDir('skf-homeenv-');
  const rc = path.join(dir, 'rc');
  const env = ['home', 'env'];

  // Print mode is side-effect free and eval-able.
  const { stdout: printed } = await run('node', [CLI, ...env], { cwd: REPO_ROOT });
  assert.equal(printed.trim(), 'export SKILL_FORGE_AGENT_ROLE=orchestrator');
  assert.equal(await fs.access(rc).then(() => true, () => false), false);

  const { stdout: fishOut } = await run('node', [CLI, ...env, '--shell', 'fish'], { cwd: REPO_ROOT });
  assert.equal(fishOut.trim(), 'set -gx SKILL_FORGE_AGENT_ROLE orchestrator');

  await assert.rejects(run('node', [CLI, ...env, '--role', 'nope'], { cwd: REPO_ROOT }));

  // Existing rc content is preserved, and re-installing must not stack blocks.
  await fs.writeFile(rc, 'export FOO=1\n');
  await run('node', [CLI, ...env, '--install', '--rc', rc], { cwd: REPO_ROOT });
  await run('node', [CLI, ...env, '--install', '--rc', rc], { cwd: REPO_ROOT });
  let body = await fs.readFile(rc, 'utf8');
  assert.match(body, /export FOO=1/);
  assert.equal(body.match(/# >>> skill-forge >>>/g).length, 1);
  assert.match(body, /export SKILL_FORGE_AGENT_ROLE=orchestrator/);

  // Changing the role rewrites the managed block in place.
  await run('node', [CLI, ...env, '--install', '--rc', rc, '--role', 'worker'], { cwd: REPO_ROOT });
  body = await fs.readFile(rc, 'utf8');
  assert.equal(body.match(/# >>> skill-forge >>>/g).length, 1);
  assert.match(body, /export SKILL_FORGE_AGENT_ROLE=worker/);
  assert.doesNotMatch(body, /ROLE=orchestrator/);
});

test('home namespace seeds skill-forge-project and syncs the $HOME profile from any cwd', async () => {
  const fx = await skillForgeFixture();
  await fx.runWithStdin(
    ['skill', 'write', 'skill-forge-project', '--set-version', '0.1.0'],
    '---\nname: skill-forge-project\ndescription: Meta skill for home profile tests.\n---\n\n# Meta\n'
  );
  const fakeHome = await tempDir('skf-home-');
  const env = { ...fx.env, HOME: fakeHome };

  const { stdout: initOut } = await run('node', [CLI, 'home', 'init'], { cwd: fx.root, env });
  assert.match(initOut, /Seeded: skill-forge-project \^0\.1\.0/);
  const manifest = JSON.parse(await fs.readFile(path.join(fakeHome, 'skill-forge.json'), 'utf8'));
  assert.deepEqual(manifest.skills.dependencies, { 'skill-forge-project': '^0.1.0' });

  await run('node', [CLI, 'home', 'sync'], { cwd: fx.root, env });
  await fs.access(path.join(fakeHome, '.agents', 'skills', 'skill-forge-project', 'SKILL.md'));
  await fs.access(path.join(fakeHome, '.claude', 'skills', 'skill-forge-project', 'SKILL.md'));

  const { stdout: checkOut } = await run('node', [CLI, 'home', 'sync', '--check'], { cwd: fx.root, env });
  assert.match(checkOut, /in sync/);
  const { stdout: statusOut } = await run('node', [CLI, 'home', 'status', '--json'], { cwd: fx.root, env });
  const status = JSON.parse(statusOut);
  assert.deepEqual(status.skills.map((entry) => entry.name), ['skill-forge-project']);
  await assert.rejects(run('node', [CLI, 'home', 'init'], { cwd: fx.root, env }), /already exists/);
});

test('skills are stored once in .agents/skills; tool dirs are symlinks to it', async () => {
  const fx = await projectFixture();
  await fx.runInProject(['project', 'init', '--shims', 'claude-code']);
  await fx.runInProject(['project', 'add', 'demo-skill']);
  await fx.runInProject(['sync']);

  // The real copy lives in the neutral dir even for a claude-code-only profile.
  await fs.access(path.join(fx.projectRoot, '.agents', 'skills', 'demo-skill', 'SKILL.md'));
  const linkPath = path.join(fx.projectRoot, '.claude', 'skills');
  assert.equal((await fs.lstat(linkPath)).isSymbolicLink(), true, '.claude/skills must be a symlink');
  assert.equal(await fs.readlink(linkPath), path.join('..', '.agents', 'skills'));
  // ...and the skill is readable through the link.
  await fs.access(path.join(linkPath, 'demo-skill', 'SKILL.md'));
  await fx.runInProject(['sync', '--check']);

  // One stored copy, not two.
  const viaReal = await fs.stat(path.join(fx.projectRoot, '.agents', 'skills', 'demo-skill', 'SKILL.md'));
  const viaLink = await fs.stat(path.join(linkPath, 'demo-skill', 'SKILL.md'));
  assert.equal(viaReal.ino, viaLink.ino, 'both paths must resolve to the same file');

  // Dropping the shim removes the link and never prunes through it. An empty
  // shim list is a valid end state, not an error: the store still exists.
  const manifest = await fx.readManifest();
  manifest.skills.shims = [];
  await fx.writeManifest(manifest);
  await assert.rejects(fx.runInProject(['sync', '--check']), /not a declared shim/);
  await fx.runInProject(['sync']);
  assert.equal(await fs.lstat(linkPath).then(() => true, () => false), false, 'the link is removed');
  await fs.access(path.join(fx.projectRoot, '.agents', 'skills', 'demo-skill', 'SKILL.md'));
  await fx.runInProject(['sync', '--check']);
});

test('a schemaVersion 1 manifest migrates: tools become shims, no-op tools are dropped', async () => {
  const fx = await projectFixture();
  await fx.runInProject(['project', 'init']);
  await fx.runInProject(['project', 'add', 'demo-skill']);

  // Hand-write the old shape, including tools that never had a shim.
  await fx.writeManifest({
    schemaVersion: 1,
    extends: [],
    skills: { dependencies: { 'demo-skill': '^0.1.0' } },
    tools: { codex: true, 'claude-code': true, grok: true }
  });
  await fx.runInProject(['sync']);

  const migrated = await fx.readManifest();
  assert.equal(migrated.schemaVersion, 2);
  assert.deepEqual(migrated.skills.shims, ['claude-code'], 'only tools with a shim survive');
  assert.equal(migrated.tools, undefined);
  assert.equal((await fs.lstat(path.join(fx.projectRoot, '.claude', 'skills'))).isSymbolicLink(), true);
  await fx.runInProject(['sync', '--check']);
});

test('sync migrates an existing real tool directory to a symlink, but not over foreign files', async () => {
  const fx = await projectFixture();
  await fx.runInProject(['project', 'init', '--shims', 'claude-code']);
  await fx.runInProject(['project', 'add', 'demo-skill']);
  await fx.runInProject(['sync']);

  const linkPath = path.join(fx.projectRoot, '.claude', 'skills');

  // Recreate the old copy layout, then let sync migrate it.
  await fs.rm(linkPath, { force: true });
  await fs.mkdir(path.join(linkPath, 'demo-skill'), { recursive: true });
  await fs.writeFile(path.join(linkPath, 'demo-skill', 'SKILL.md'), 'stale copy\n');
  await assert.rejects(fx.runInProject(['sync', '--check']), /should be a symlink/);
  await fx.runInProject(['sync']);
  assert.equal((await fs.lstat(linkPath)).isSymbolicLink(), true);

  // A hand-placed directory is never swallowed by the migration.
  await fs.rm(linkPath, { force: true });
  await fs.mkdir(path.join(linkPath, 'someones-own-skill'), { recursive: true });
  await fs.writeFile(path.join(linkPath, 'someones-own-skill', 'SKILL.md'), 'mine\n');
  await assert.rejects(fx.runInProject(['sync']), /does not manage \(someones-own-skill\)/);
  await fs.access(path.join(linkPath, 'someones-own-skill', 'SKILL.md'));
});

// --- project instructions (AGENTS.md / CLAUDE.md check) ---

let instructionsEnv;
async function instructionsBaseEnv() {
  instructionsEnv ??= (await skillForgeFixture()).env;
  return instructionsEnv;
}

/** A session root: skill-forge.json declaring `shims`, plus whichever instruction files the test names. */
async function instructionsRoot(files = {}, { shims = ['claude-code'] } = {}) {
  const root = await tempDir('skf-instr-');
  const manifest = { schemaVersion: 2, extends: [], skills: { dependencies: {}, shims } };
  await fs.writeFile(path.join(root, 'skill-forge.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(root, name), content);
  return root;
}

async function runInstructions(root, args = [], extraEnv = {}) {
  return run('node', [CLI, 'project', 'instructions', ...args], {
    cwd: root,
    env: { ...(await instructionsBaseEnv()), ...extraEnv }
  });
}

async function snapshotTree(dir) {
  const out = {};
  async function walk(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const rel = path.relative(dir, full);
      if (entry.isDirectory()) {
        out[`${rel}/`] = 'dir';
        await walk(full);
      } else if (entry.isSymbolicLink()) out[rel] = `link:${await fs.readlink(full)}`;
      else out[rel] = `${(await fs.stat(full)).mtimeMs}:${(await fs.readFile(full)).toString('base64')}`;
    }
  }
  await walk(dir);
  return out;
}

const fileState = (report, name) => report.files.find((file) => file.path === name)?.state;

test('project instructions passes a complete session root in every mode', async () => {
  const root = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  const { stdout } = await runInstructions(root);
  assert.match(stdout, /AGENTS\.md\s+ok/);
  assert.match(stdout, /CLAUDE\.md\s+ok/);
  await runInstructions(root, ['--check']);
  const report = JSON.parse((await runInstructions(root, ['--json'])).stdout);
  assert.deepEqual(report.issues, []);
  assert.equal(report.claudeMdRequired, true);
  assert.equal(fileState(report, 'AGENTS.md'), 'ok');
  assert.equal(fileState(report, 'CLAUDE.md'), 'ok');
});

test('project instructions reports a missing or empty AGENTS.md; --check turns it into exit 1', async () => {
  const missing = await instructionsRoot({ 'CLAUDE.md': '@AGENTS.md\n' });
  const { stdout } = await runInstructions(missing);
  assert.match(stdout, /! AGENTS\.md is missing\./, 'default mode reports and exits 0');
  await assert.rejects(runInstructions(missing, ['--check']), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /! AGENTS\.md is missing\./);
    return true;
  });
  const missingJson = JSON.parse((await runInstructions(missing, ['--json'])).stdout);
  assert.equal(fileState(missingJson, 'AGENTS.md'), 'missing');
  assert.equal(missingJson.issues.length, 1);

  const empty = await instructionsRoot({ 'AGENTS.md': ' \n\n', 'CLAUDE.md': '@AGENTS.md\n' });
  const emptyJson = JSON.parse((await runInstructions(empty, ['--json'])).stdout);
  assert.equal(fileState(emptyJson, 'AGENTS.md'), 'empty');
  await assert.rejects(runInstructions(empty, ['--check']), /! AGENTS\.md is empty\./);
});

test('project instructions refuses an AGENTS.md that is not a regular file', async () => {
  const root = await instructionsRoot({ 'CLAUDE.md': '@AGENTS.md\n' });
  await fs.mkdir(path.join(root, 'AGENTS.md'));
  const report = JSON.parse((await runInstructions(root, ['--json'])).stdout);
  assert.equal(fileState(report, 'AGENTS.md'), 'not-a-file');
  await assert.rejects(runInstructions(root, ['--check']), /! AGENTS\.md is not a regular file\./);
});

test('project instructions requires CLAUDE.md only when the claude-code shim is declared', async () => {
  const withShim = await instructionsRoot({ 'AGENTS.md': '# Rules\n' });
  await assert.rejects(runInstructions(withShim, ['--check']), /! CLAUDE\.md is missing \(the claude-code shim is enabled\)\./);

  const withoutShim = await instructionsRoot({ 'AGENTS.md': '# Rules\n' }, { shims: [] });
  await runInstructions(withoutShim, ['--check']);
  const report = JSON.parse((await runInstructions(withoutShim, ['--json'])).stdout);
  assert.equal(report.claudeMdRequired, false);
  assert.equal(fileState(report, 'CLAUDE.md'), 'missing');
  assert.deepEqual(report.issues, []);
});

test('project instructions tolerates CRLF, trailing spaces and extra content around the import', async () => {
  const root = await instructionsRoot({
    'AGENTS.md': '# Rules\n',
    'CLAUDE.md': '# Claude notes\r\n\r\n  @AGENTS.md   \r\n\r\nMore project notes.\r\n'
  });
  await runInstructions(root, ['--check']);
  assert.equal(fileState(JSON.parse((await runInstructions(root, ['--json'])).stdout), 'CLAUDE.md'), 'ok');
});

test('project instructions flags a CLAUDE.md with no import, and only notes an import of another path', async () => {
  const bare = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '# Standalone rules\n' });
  await assert.rejects(runInstructions(bare, ['--check']), /! CLAUDE\.md does not import AGENTS\.md/);
  assert.equal(fileState(JSON.parse((await runInstructions(bare, ['--json'])).stdout), 'CLAUDE.md'), 'no-import');

  const indirect = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@.claude/CLAUDE.md\n' });
  await runInstructions(indirect, ['--check']);
  const report = JSON.parse((await runInstructions(indirect, ['--json'])).stdout);
  assert.equal(fileState(report, 'CLAUDE.md'), 'indirect-import');
  assert.deepEqual(report.issues, []);
  assert.equal(report.notes.length, 1);
  assert.match(report.notes[0], /\.claude\/CLAUDE\.md/);
});

test('project instructions accepts a CLAUDE.md symlinked to AGENTS.md', async () => {
  const root = await instructionsRoot({ 'AGENTS.md': '# Rules\n' });
  await fs.symlink('AGENTS.md', path.join(root, 'CLAUDE.md'));
  await runInstructions(root, ['--check']);
  assert.equal(fileState(JSON.parse((await runInstructions(root, ['--json'])).stdout), 'CLAUDE.md'), 'ok');
});

test('project instructions needs a skill-forge.json and refuses to run in $HOME', async () => {
  const bare = await tempDir('skf-instr-bare-');
  await assert.rejects(runInstructions(bare), /No skill-forge\.json/);

  const home = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  await assert.rejects(runInstructions(home, [], { HOME: home }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /agent install/);
    return true;
  });
});

test('project instructions writes nothing in any mode', async () => {
  const root = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '# Standalone\n' });
  const before = await snapshotTree(root);
  await runInstructions(root);
  await runInstructions(root, ['--json']);
  await assert.rejects(runInstructions(root, ['--check']));
  assert.deepEqual(await snapshotTree(root), before);
});

test('project instructions only treats a bare path-like token as an import, outside code fences', async () => {
  const cases = [
    ['@todo tidy this up\n', 'no-import'],
    ['@todo\n', 'no-import'],
    ['@AGENTS.md please\n', 'no-import'],
    ['```\n@AGENTS.md\n```\n', 'no-import'],
    ['~~~\n@AGENTS.md\n~~~\n@AGENTS.md\n', 'ok'],
    ['@AGENTS.md.bak\n', 'indirect-import']
  ];
  for (const [content, expected] of cases) {
    const root = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': content });
    const report = JSON.parse((await runInstructions(root, ['--json'])).stdout);
    assert.equal(fileState(report, 'CLAUDE.md'), expected, JSON.stringify(content));
    assert.equal(report.issues.length, expected === 'no-import' ? 1 : 0, JSON.stringify(content));
  }
});

test('project instructions never echoes control characters or free text from CLAUDE.md', async () => {
  const root = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': `@docs/\u001b[31mred${'x'.repeat(300)}\n` });
  const report = JSON.parse((await runInstructions(root, ['--json'])).stdout);
  assert.equal(report.notes.length, 1);
  assert.doesNotMatch(report.notes[0], /\u001b/);
  assert.ok(report.notes[0].length < 200, 'the echoed target is capped');
});

test('project instructions judges CLAUDE.md only when the claude-code shim is declared', async () => {
  const root = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '# Standalone rules\n' }, { shims: [] });
  await runInstructions(root, ['--check']);
  const report = JSON.parse((await runInstructions(root, ['--json'])).stdout);
  assert.equal(fileState(report, 'CLAUDE.md'), 'no-import', 'the state is still reported');
  assert.deepEqual(report.issues, []);

  const asDirectory = await instructionsRoot({ 'AGENTS.md': '# Rules\n' }, { shims: [] });
  await fs.mkdir(path.join(asDirectory, 'CLAUDE.md'));
  await runInstructions(asDirectory, ['--check']);
  const shimmed = await instructionsRoot({ 'AGENTS.md': '# Rules\n' });
  await fs.mkdir(path.join(shimmed, 'CLAUDE.md'));
  await assert.rejects(runInstructions(shimmed, ['--check']), /! CLAUDE\.md is not a regular file\./);
});

test('project instructions reports a looping symlink or unreadable file as an issue instead of crashing', async () => {
  const looping = await instructionsRoot({ 'AGENTS.md': '# Rules\n' });
  await fs.symlink('CLAUDE.md', path.join(looping, 'CLAUDE.md'));
  const loopReport = JSON.parse((await runInstructions(looping, ['--json'])).stdout);
  assert.equal(fileState(loopReport, 'CLAUDE.md'), 'not-a-file');
  await assert.rejects(runInstructions(looping, ['--check']), /! CLAUDE\.md is not a regular file\./);

  if (process.getuid?.() === 0) return;
  const locked = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  await fs.chmod(path.join(locked, 'AGENTS.md'), 0o000);
  try {
    const report = JSON.parse((await runInstructions(locked, ['--json'])).stdout);
    assert.equal(fileState(report, 'AGENTS.md'), 'unreadable');
    await assert.rejects(runInstructions(locked, ['--check']), /! AGENTS\.md is not readable\./);
  } finally {
    await fs.chmod(path.join(locked, 'AGENTS.md'), 0o644);
  }
});

test('project instructions keeps its output contract: --check with --json, stdout/stderr split, JSON errors', async () => {
  const broken = await instructionsRoot({ 'CLAUDE.md': '@AGENTS.md\n' });

  const { stdout, stderr } = await runInstructions(broken);
  assert.match(stdout, /! AGENTS\.md is missing\./);
  assert.equal(stderr, '', 'default mode keeps issues off stderr');

  await assert.rejects(runInstructions(broken, ['--check', '--json']), (error) => {
    assert.equal(error.code, 1);
    const report = JSON.parse(error.stdout);
    assert.deepEqual(Object.keys(report).sort(), ['claudeMdRequired', 'files', 'issues', 'notes', 'root']);
    assert.deepEqual(report.issues, ['AGENTS.md is missing.']);
    return true;
  });
  await assert.rejects(runInstructions(broken, ['--check']), (error) => {
    assert.equal(error.code, 1);
    assert.doesNotMatch(error.stdout, /^! /m, '--check keeps issues off stdout');
    return true;
  });

  const bare = await tempDir('skf-instr-bare-');
  await assert.rejects(runInstructions(bare, ['--json']), (error) => {
    assert.equal(error.code, 1);
    assert.match(JSON.parse(error.stdout).error, /No skill-forge\.json/);
    return true;
  });
  await assert.rejects(runInstructions(bare), (error) => {
    assert.equal(error.code, 1);
    return true;
  });
  await assert.rejects(runInstructions(broken, ['--json'], { HOME: broken }), (error) => {
    assert.equal(error.code, 1);
    assert.match(JSON.parse(error.stdout).error, /agent install/);
    return true;
  });
});

test('project instructions still runs when HOME points at a directory that does not exist', async () => {
  const root = await instructionsRoot({ 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  await runInstructions(root, ['--check'], { HOME: path.join(root, 'no-such-home') });
});

// --- project scaffold (create AGENTS.md / CLAUDE.md, record the role) ---

async function runScaffold(root, args = [], extraEnv = {}) {
  return run('node', [CLI, 'project', 'scaffold', ...args], {
    cwd: root,
    env: { ...(await instructionsBaseEnv()), ...extraEnv }
  });
}

const readIfExists = (file) => fs.readFile(file, 'utf8').catch(() => null);
const readRoleFrom = async (root) => JSON.parse(await fs.readFile(path.join(root, 'skill-forge.json'), 'utf8')).instructions?.role;

test('project scaffold creates both files for a fresh root, records the role, and passes the check', async () => {
  const root = await instructionsRoot();
  const { stdout } = await runScaffold(root);
  assert.match(stdout, /AGENTS\.md/);
  assert.equal(await fs.readFile(path.join(root, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
  const agents = await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8');
  assert.ok(agents.trim().length > 0);
  assert.match(agents, /skf:scaffold/);
  assert.equal(await readRoleFrom(root), 'repo');

  const report = JSON.parse((await runInstructions(root, ['--json'])).stdout);
  assert.deepEqual(report.issues, []);
  assert.equal(report.notes.length, 1, 'the placeholder marker is a note');
  assert.match(report.notes[0], /scaffold marker/);
  await runInstructions(root, ['--check']);
});

test('project scaffold templates: umbrella carries the absolute ledger path, child carries the verbatim SESSION.md hook', async () => {
  const umbrella = await instructionsRoot();
  await runScaffold(umbrella, ['--role', 'umbrella']);
  const umbrellaAgents = await fs.readFile(path.join(umbrella, 'AGENTS.md'), 'utf8');
  const realRoot = await fs.realpath(umbrella);
  assert.ok(umbrellaAgents.includes(`${realRoot}/tasks/todo.md`), 'absolute path of this root\'s tasks/todo.md');
  assert.match(umbrellaAgents, new RegExp(`^# ${path.basename(realRoot)} workspace$`, 'm'));
  assert.match(umbrellaAgents, /^## Child repos$/m);
  assert.equal(await readRoleFrom(umbrella), 'umbrella');

  const child = await instructionsRoot();
  await runScaffold(child, ['--role', 'child']);
  const childAgents = await fs.readFile(path.join(child, 'AGENTS.md'), 'utf8');
  const guide = await fs.readFile(path.join(REPO_ROOT, 'inventory', 'skills', 'umbrella-workspace', 'PARALLEL-WORKTREES.md'), 'utf8');
  const hook = guide.match(/```markdown\n(## Session ownership \(worktree\)[\s\S]*?)\n```/);
  assert.ok(hook, 'the hook block exists in PARALLEL-WORKTREES.md');
  assert.ok(childAgents.includes(hook[1].trim()), 'the child template embeds the guide\'s hook verbatim');
  assert.equal(await readRoleFrom(child), 'child');

  const plain = await instructionsRoot();
  await runScaffold(plain);
  assert.doesNotMatch(await fs.readFile(path.join(plain, 'AGENTS.md'), 'utf8'), /Session ownership/);
});

test('project scaffold never touches an existing file and creates only what is missing', async () => {
  const root = await instructionsRoot({ 'AGENTS.md': '# Mine\n' });
  const before = (await snapshotTree(root))['AGENTS.md'];
  const report = JSON.parse((await runScaffold(root, ['--json'])).stdout);
  assert.deepEqual(report.created, ['CLAUDE.md']);
  assert.deepEqual(report.skipped, [{ path: 'AGENTS.md', reason: 'exists' }]);
  assert.equal((await snapshotTree(root))['AGENTS.md'], before, 'bytes and mtime unchanged');

  const standalone = await instructionsRoot({ 'AGENTS.md': '# Mine\n', 'CLAUDE.md': '# Standalone\n' });
  const beforeStandalone = await snapshotTree(standalone);
  const second = JSON.parse((await runScaffold(standalone, ['--json'])).stdout);
  assert.deepEqual(second.created, []);
  assert.equal(second.issues.length, 1);
  assert.match(second.issues[0], /does not import AGENTS\.md/);
  const afterStandalone = await snapshotTree(standalone);
  assert.equal(afterStandalone['AGENTS.md'], beforeStandalone['AGENTS.md']);
  assert.equal(afterStandalone['CLAUDE.md'], beforeStandalone['CLAUDE.md']);
});

test('project scaffold skips CLAUDE.md without the shim, and a second run creates nothing', async () => {
  const root = await instructionsRoot({}, { shims: [] });
  const first = JSON.parse((await runScaffold(root, ['--json'])).stdout);
  assert.deepEqual(first.created, ['AGENTS.md']);
  assert.deepEqual(first.skipped, [{ path: 'CLAUDE.md', reason: 'shim-not-declared' }]);
  assert.equal(await readIfExists(path.join(root, 'CLAUDE.md')), null);

  const again = JSON.parse((await runScaffold(root, ['--json'])).stdout);
  assert.deepEqual(again.created, []);
  assert.equal(again.roleRecorded, false);
});

test('project scaffold --dry-run writes nothing, not even the manifest', async () => {
  const root = await instructionsRoot();
  const before = await snapshotTree(root);
  const report = JSON.parse((await runScaffold(root, ['--dry-run', '--json'])).stdout);
  assert.equal(report.dryRun, true);
  assert.deepEqual(report.created, ['AGENTS.md', 'CLAUDE.md'], 'created lists what would be created');
  assert.equal(report.roleRecorded, false);
  assert.deepEqual(await snapshotTree(root), before);
  const { stdout } = await runScaffold(root, ['--dry-run']);
  assert.match(stdout, /would create/i);
});

test('project scaffold skips symlinks, dangling symlinks and directories without writing through them', async () => {
  const root = await instructionsRoot();
  const outside = await tempDir('skf-outside-');
  await fs.symlink(path.join(outside, 'target.md'), path.join(root, 'AGENTS.md'));
  await fs.mkdir(path.join(root, 'CLAUDE.md'));
  const report = JSON.parse((await runScaffold(root, ['--json'])).stdout);
  assert.deepEqual(report.created, []);
  assert.deepEqual(report.skipped.map((entry) => `${entry.path}:${entry.reason}`).sort(), ['AGENTS.md:not-a-file', 'CLAUDE.md:not-a-file']);
  assert.equal(await readIfExists(path.join(outside, 'target.md')), null, 'nothing was created through the dangling link');

  const linked = await instructionsRoot({ 'real.md': '# Real\n' });
  await fs.symlink('real.md', path.join(linked, 'AGENTS.md'));
  const linkedReport = JSON.parse((await runScaffold(linked, ['--json'])).stdout);
  assert.ok(linkedReport.skipped.some((entry) => entry.path === 'AGENTS.md' && entry.reason === 'not-a-file'));
  assert.equal(await fs.readFile(path.join(linked, 'real.md'), 'utf8'), '# Real\n');
});

test('project scaffold needs a manifest, refuses $HOME, and rejects an unknown role', async () => {
  const bare = await tempDir('skf-instr-bare-');
  await assert.rejects(runScaffold(bare), /No skill-forge\.json/);

  const home = await instructionsRoot();
  await assert.rejects(runScaffold(home, [], { HOME: home }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /agent install/);
    return true;
  });

  const root = await instructionsRoot();
  const before = await snapshotTree(root);
  await assert.rejects(runScaffold(root, ['--role', 'monorepo']), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /repo, umbrella, child/);
    return true;
  });
  assert.deepEqual(await snapshotTree(root), before);
});

test('project scaffold records the role without losing other manifest keys, even when nothing is created', async () => {
  const root = await instructionsRoot({ 'AGENTS.md': '# Mine\n', 'CLAUDE.md': '@AGENTS.md\n' });
  const manifestPath = path.join(root, 'skill-forge.json');
  const original = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  original.somethingElse = { keep: true };
  await fs.writeFile(manifestPath, JSON.stringify(original, null, 2));

  const report = JSON.parse((await runScaffold(root, ['--role', 'umbrella', '--json'])).stdout);
  assert.deepEqual(report.created, []);
  assert.equal(report.roleRecorded, true);
  const after = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  assert.deepEqual(after, { ...original, instructions: { role: 'umbrella' } });
});

test('project scaffold uses the stored role, and a different --role is an error that writes nothing', async () => {
  const root = await instructionsRoot();
  await runScaffold(root, ['--role', 'umbrella']);
  await fs.rm(path.join(root, 'AGENTS.md'));
  const report = JSON.parse((await runScaffold(root, ['--json'])).stdout);
  assert.equal(report.role, 'umbrella', 'the stored role wins over the default');
  assert.match(await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8'), /^## Child repos$/m);

  const before = await snapshotTree(root);
  await assert.rejects(runScaffold(root, ['--role', 'child']), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /already records role "umbrella"/);
    return true;
  });
  assert.deepEqual(await snapshotTree(root), before);
});

test('the recorded role survives project add and sync, and sync --check stays clean', async () => {
  const fx = await projectFixture();
  await fx.runInProject(['project', 'init']);
  await fx.runInProject(['project', 'scaffold', '--role', 'umbrella']);
  assert.equal((await fx.readManifest()).instructions.role, 'umbrella');

  await fx.runInProject(['project', 'add', 'demo-skill']);
  assert.equal((await fx.readManifest()).instructions.role, 'umbrella', 'project add preserves it');
  await fx.runInProject(['sync']);
  assert.equal((await fx.readManifest()).instructions.role, 'umbrella', 'sync preserves it');
  await fx.runInProject(['sync', '--check']);
});

test('a bad instructions value breaks instructions and scaffold but not status or sync', async () => {
  const fx = await projectFixture();
  await fx.runInProject(['project', 'init']);
  const manifest = await fx.readManifest();
  manifest.instructions = { role: 'bogus' };
  await fx.writeManifest(manifest);

  await fx.runInProject(['project', 'status']);
  await assert.rejects(fx.runInProject(['project', 'instructions']), /instructions\.role.*repo, umbrella, child/);
  await assert.rejects(fx.runInProject(['project', 'scaffold']), /instructions\.role.*repo, umbrella, child/);

  manifest.instructions = 'nope';
  await fx.writeManifest(manifest);
  await fx.runInProject(['project', 'status']);
  await assert.rejects(fx.runInProject(['project', 'instructions']), /"instructions" must be an object/);
});

test('project scaffold reports a write failure as an error with what was created', async () => {
  if (process.getuid?.() === 0) return;
  const root = await instructionsRoot();
  await fs.chmod(root, 0o555);
  try {
    await assert.rejects(runScaffold(root, ['--json']), (error) => {
      assert.equal(error.code, 1);
      const payload = JSON.parse(error.stdout);
      assert.match(payload.error, /AGENTS\.md/);
      assert.deepEqual(payload.created, []);
      return true;
    });
  } finally {
    await fs.chmod(root, 0o755);
  }
});

test('project scaffold records the role before creating files, so a manifest failure creates nothing', async () => {
  if (process.getuid?.() === 0) return;
  const root = await instructionsRoot();
  const manifestPath = path.join(root, 'skill-forge.json');
  await fs.chmod(manifestPath, 0o444);
  try {
    await assert.rejects(runScaffold(root, ['--role', 'umbrella', '--json']), (error) => {
      assert.equal(error.code, 1);
      const payload = JSON.parse(error.stdout);
      assert.match(payload.error, /could not record the role/);
      assert.deepEqual(payload.created, []);
      return true;
    });
    assert.equal(await readIfExists(path.join(root, 'AGENTS.md')), null);
    assert.equal(await readIfExists(path.join(root, 'CLAUDE.md')), null);
  } finally {
    await fs.chmod(manifestPath, 0o644);
  }
});

test('project scaffold refuses to rewrite a schemaVersion 1 manifest, but a dry run still works', async () => {
  const root = await tempDir('skf-instr-v1-');
  await fs.writeFile(path.join(root, 'skill-forge.json'), `${JSON.stringify({ schemaVersion: 1, tools: { 'claude-code': true }, skills: { dependencies: {} } }, null, 2)}\n`);
  const before = await snapshotTree(root);
  await assert.rejects(runScaffold(root), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /schemaVersion 1; run "skf sync"/);
    return true;
  });
  assert.deepEqual(await snapshotTree(root), before, 'nothing was written');
  const plan = JSON.parse((await runScaffold(root, ['--dry-run', '--json'])).stdout);
  assert.deepEqual(plan.created, ['AGENTS.md', 'CLAUDE.md']);
  assert.deepEqual(await snapshotTree(root), before);
});

test('project scaffold validates --role strictly, including an empty value, and handles a role equal to the stored one', async () => {
  const root = await instructionsRoot();
  await assert.rejects(runScaffold(root, ['--role', '']), /Unknown role ""/);

  await runScaffold(root, ['--role', 'child']);
  const same = JSON.parse((await runScaffold(root, ['--role', 'child', '--json'])).stdout);
  assert.equal(same.roleRecorded, false);
  assert.equal(same.role, 'child');

  const before = await snapshotTree(root);
  const dry = JSON.parse((await runScaffold(root, ['--dry-run', '--json'])).stdout);
  assert.equal(dry.role, 'child', 'a dry run uses the stored role');
  await assert.rejects(runScaffold(root, ['--dry-run', '--role', 'umbrella']), /already records role "child"/);
  assert.deepEqual(await snapshotTree(root), before);
});

test('project scaffold keeps other keys inside instructions, and a non-object instructions fails without a write', async () => {
  const root = await instructionsRoot();
  const manifestPath = path.join(root, 'skill-forge.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.instructions = { note: 'keep me' };
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  await runScaffold(root, ['--role', 'umbrella']);
  assert.deepEqual(JSON.parse(await fs.readFile(manifestPath, 'utf8')).instructions, { note: 'keep me', role: 'umbrella' });

  const broken = await instructionsRoot();
  const brokenPath = path.join(broken, 'skill-forge.json');
  const brokenManifest = JSON.parse(await fs.readFile(brokenPath, 'utf8'));
  brokenManifest.instructions = 'nope';
  await fs.writeFile(brokenPath, JSON.stringify(brokenManifest, null, 2));
  const before = await snapshotTree(broken);
  await assert.rejects(runScaffold(broken), /"instructions" must be an object/);
  assert.deepEqual(await snapshotTree(broken), before);
});

test('project scaffold leaves a CLAUDE.md symlink alone, dangling or not, and never changes its target', async () => {
  const dangling = await instructionsRoot({ 'AGENTS.md': '# Mine\n' });
  const outside = await tempDir('skf-outside-');
  await fs.symlink(path.join(outside, 'gone.md'), path.join(dangling, 'CLAUDE.md'));
  const danglingReport = JSON.parse((await runScaffold(dangling, ['--json'])).stdout);
  assert.deepEqual(danglingReport.skipped, [
    { path: 'AGENTS.md', reason: 'exists' },
    { path: 'CLAUDE.md', reason: 'not-a-file' }
  ]);
  assert.equal(await readIfExists(path.join(outside, 'gone.md')), null);

  const linked = await instructionsRoot({ 'AGENTS.md': '# Mine\n', 'precious.md': 'do not touch\n' });
  await fs.symlink('precious.md', path.join(linked, 'CLAUDE.md'));
  await runScaffold(linked);
  assert.equal(await fs.readFile(path.join(linked, 'precious.md'), 'utf8'), 'do not touch\n');
});

test('project scaffold neutralises backticks and newlines in the directory name', async () => {
  const base = await tempDir('skf-instr-odd-');
  const root = path.join(base, 'odd`name\n## Injected rules');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'skill-forge.json'), `${JSON.stringify({ schemaVersion: 2, extends: [], skills: { dependencies: {}, shims: [] } })}\n`);
  await runScaffold(root, ['--role', 'umbrella']);
  const agents = await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8');
  assert.doesNotMatch(agents, /^## Injected rules$/m, 'a newline in the name cannot start a heading');
  assert.match(agents, /^# odd\?name\?## Injected rules workspace$/m);
  assert.doesNotMatch(agents.split('## Paths')[1], /odd`name/, 'no raw backtick from the name inside the code span');
});

test('the scaffold marker note appears only while the marker line remains, CRLF included', async () => {
  const root = await instructionsRoot();
  await runScaffold(root);
  const notesOf = async () => JSON.parse((await runInstructions(root, ['--json'])).stdout).notes;
  assert.equal((await notesOf()).length, 1);

  const agentsPath = path.join(root, 'AGENTS.md');
  const original = await fs.readFile(agentsPath, 'utf8');
  await fs.writeFile(agentsPath, original.replace(/\n/g, '\r\n'));
  assert.equal((await notesOf()).length, 1, 'CRLF endings still match');

  await fs.writeFile(agentsPath, original.split('\n').filter((line) => !line.includes('skf:scaffold')).join('\n'));
  assert.deepEqual(await notesOf(), [], 'deleting the marker clears the note');
});

test('project scaffold keeps its JSON key set, and a refused $HOME run writes nothing', async () => {
  const root = await instructionsRoot();
  const report = JSON.parse((await runScaffold(root, ['--json'])).stdout);
  assert.deepEqual(Object.keys(report).sort(), ['created', 'dryRun', 'issues', 'role', 'roleRecorded', 'root', 'skipped']);
  assert.equal(report.roleRecorded, true);

  const home = await instructionsRoot();
  const before = await snapshotTree(home);
  await assert.rejects(runScaffold(home, ['--json'], { HOME: home }), (error) => {
    assert.equal(error.code, 1);
    assert.match(JSON.parse(error.stdout).error, /agent install/);
    return true;
  });
  assert.deepEqual(await snapshotTree(home), before);

  const bare = await tempDir('skf-instr-bare-');
  await assert.rejects(runScaffold(bare), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /No skill-forge\.json/);
    return true;
  });
});

// --- project doctor (profile + instructions + role-aware layout) ---

// process.execPath rather than 'node', so a test can replace PATH without losing node; git config is
// pinned so a developer's global excludes cannot change what "not ignored" means.
async function runDoctor(root, args = [], extraEnv = {}, baseEnv) {
  return run(process.execPath, [CLI, 'project', 'doctor', ...args], {
    cwd: root,
    env: { ...(baseEnv ?? await instructionsBaseEnv()), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...extraEnv }
  });
}

/** A session root declaring `role` in its manifest; no lockfile, so only the layout and instructions sections are meaningful. */
async function layoutRoot(role, files = {}, { shims = ['claude-code'] } = {}) {
  const root = await instructionsRoot(files, { shims });
  if (role) {
    const manifestPath = path.join(root, 'skill-forge.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    manifest.instructions = { role };
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return root;
}

const gitInit = (dir) => run('git', ['init', '-q'], { cwd: dir, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
const doctorJson = async (root, args = [], env = {}) => JSON.parse((await runDoctor(root, ['--json', ...args], env)).stdout);
const messages = (list) => list.map((entry) => entry.message);

/** A fully synced profile (so the Profile section is clean) with the instruction files in place. */
async function syncedDoctorProject({ role } = {}) {
  const fx = await projectFixture();
  await fx.runInProject(['project', 'init']);
  if (role) {
    await fx.runInProject(['project', 'scaffold', '--role', role]);
  } else {
    await fs.writeFile(path.join(fx.projectRoot, 'AGENTS.md'), '# Rules\n');
    await fs.writeFile(path.join(fx.projectRoot, 'CLAUDE.md'), '@AGENTS.md\n');
  }
  await fx.runInProject(['project', 'add', 'demo-skill']);
  await fx.runInProject(['sync']);
  return fx;
}

test('project doctor passes a healthy root, and its instructions section equals instructions --json', async () => {
  const fx = await syncedDoctorProject({ role: 'repo' });
  const { stdout } = await fx.runInProject(['project', 'doctor', '--check']);
  assert.match(stdout, /Profile/);
  const report = JSON.parse((await fx.runInProject(['project', 'doctor', '--json'])).stdout);
  assert.equal(report.ok, true);
  assert.equal(report.role, 'repo');
  assert.deepEqual(report.issues, []);
  assert.equal(report.sections.layout.applicable, false);
  assert.deepEqual(report.sections.profile.issues, []);

  const instructions = JSON.parse((await fx.runInProject(['project', 'instructions', '--json'])).stdout);
  const { root, ...expected } = instructions;
  assert.deepEqual(report.sections.instructions, expected);
});

test('project doctor reports a profile problem with the same messages as sync --check', async () => {
  const fx = await syncedDoctorProject({ role: 'repo' });
  await fs.rm(path.join(fx.projectRoot, '.agents', 'skills', 'demo-skill'), { recursive: true });

  const syncIssues = await fx.runInProject(['sync', '--check']).then(
    () => assert.fail('sync --check should fail'),
    (error) => error.stderr.split('\n').filter((line) => line.startsWith('! ')).map((line) => line.slice(2))
  );
  assert.ok(syncIssues.length > 0);
  const report = JSON.parse((await fx.runInProject(['project', 'doctor', '--json'])).stdout);
  assert.deepEqual(report.sections.profile.issues, syncIssues);
  assert.equal(report.ok, false);
  await assert.rejects(fx.runInProject(['project', 'doctor', '--check']), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /! profile: .*demo-skill/);
    return true;
  });
  await fx.runInProject(['project', 'doctor']);
});

test('project doctor skips the layout section, without an issue, when no role is recorded', async () => {
  const fx = await syncedDoctorProject();
  await fx.runInProject(['project', 'doctor', '--check']);
  const report = JSON.parse((await fx.runInProject(['project', 'doctor', '--json'])).stdout);
  assert.equal(report.role, null);
  assert.equal(report.sections.layout.applicable, false);
  assert.deepEqual(report.sections.layout.issues, []);
  assert.match(report.sections.layout.notes.join(' '), /skf project scaffold --role/);
});

test('project doctor umbrella rules: ledger and path are issues, an unnamed child is only a warning', async () => {
  const fx = await syncedDoctorProject({ role: 'umbrella' });
  const root = fx.projectRoot;
  const layoutOf = async () => JSON.parse((await fx.runInProject(['project', 'doctor', '--json'])).stdout).sections.layout;

  assert.match((await layoutOf()).issues.join(' '), /tasks\/todo\.md is missing or not a regular file/, 'U1: no ledger yet');
  await fs.mkdir(path.join(root, 'tasks'));
  await fs.writeFile(path.join(root, 'tasks', 'todo.md'), '# Tasks\n');
  assert.deepEqual((await layoutOf()).issues, [], 'the scaffolded AGENTS.md carries the absolute path');

  const agentsPath = path.join(root, 'AGENTS.md');
  const scaffolded = await fs.readFile(agentsPath, 'utf8');
  await fs.writeFile(agentsPath, '# Rules without the ledger path\n');
  assert.match((await layoutOf()).issues.join(' '), /does not contain this root's tasks\/todo\.md path/, 'U2');
  await fs.writeFile(agentsPath, scaffolded);

  await fs.mkdir(path.join(root, 'api', '.git'), { recursive: true });
  await fs.mkdir(path.join(root, 'web'));
  await fs.writeFile(path.join(root, 'web', '.git'), 'gitdir: elsewhere\n');
  await fs.mkdir(path.join(root, 'notes'));
  await fs.writeFile(agentsPath, `${scaffolded}\nChildren: api\n`);
  const layout = await layoutOf();
  assert.deepEqual(layout.issues, []);
  assert.equal(layout.warnings.length, 1, 'only the unnamed child with a .git file is flagged');
  assert.match(layout.warnings[0], /"web"/);
  await fx.runInProject(['project', 'doctor', '--check']);
});

test('project doctor child rules: SESSION.md hook and a git-ignored ledger', async () => {
  const root = await layoutRoot('child', { 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  await gitInit(root);
  const layoutOf = async (env = {}) => (await doctorJson(root, [], env)).sections.layout;

  const first = await layoutOf();
  assert.match(first.issues.join('\n'), /does not mention SESSION\.md/);
  assert.match(first.issues.join('\n'), /ledger is not ignored by git/);

  await fs.writeFile(path.join(root, 'AGENTS.md'), '# Rules\n\nIf `SESSION.md` exists, read it first.\n');
  await fs.writeFile(path.join(root, '.gitignore'), '/tasks/*\n!/tasks/todo.md\n');
  assert.deepEqual((await layoutOf()).issues, [], 'ignored through .gitignore');

  await fs.rm(path.join(root, '.gitignore'));
  assert.equal((await layoutOf()).issues.length, 1);
  await fs.appendFile(path.join(root, '.git', 'info', 'exclude'), '/tasks/\n');
  assert.deepEqual((await layoutOf()).issues, [], 'ignored through .git/info/exclude');

  const noGit = await layoutRoot('child', { 'AGENTS.md': 'Read `SESSION.md` if present.\n', 'CLAUDE.md': '@AGENTS.md\n' });
  const plain = (await doctorJson(noGit)).sections.layout;
  assert.deepEqual(plain.issues, []);
  assert.match(plain.notes.join(' '), /not a git repository/);

  await fs.rm(path.join(root, '.git', 'info', 'exclude'));
  const unavailable = await layoutOf({ PATH: '/nonexistent-skf-path' });
  assert.equal(unavailable.issues.length, 0, 'a missing git binary is a warning, not an issue');
  assert.match(unavailable.warnings.join(' '), /could not run git/);
});

test('project doctor reports one failing section and still shows the others', async () => {
  const root = await layoutRoot('umbrella', { 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  const emptyRegistry = await tempDir('skf-empty-registry-');
  const report = await doctorJson(root, [], { SKILL_FORGE_ROOT: emptyRegistry });
  assert.match(messages(report.issues).join('\n'), /profile could not be checked: .+/, 'the underlying error text is kept');
  assert.deepEqual(report.sections.instructions.issues, []);
  assert.equal(report.sections.layout.applicable, true, 'the layout section still ran');
  assert.match(report.sections.layout.issues.join(' '), /tasks\/todo\.md is missing or not a regular file/);
  assert.equal(report.ok, false);
  await assert.rejects(runDoctor(root, ['--check'], { SKILL_FORGE_ROOT: emptyRegistry }), (error) => {
    assert.equal(error.code, 1);
    return true;
  });
});

test('project doctor fails on a missing manifest, a bad role, a non-object instructions, and $HOME', async () => {
  const bare = await tempDir('skf-instr-bare-');
  await assert.rejects(runDoctor(bare, ['--json']), (error) => {
    assert.equal(error.code, 1);
    assert.match(JSON.parse(error.stdout).error, /No skill-forge\.json/);
    return true;
  });
  await assert.rejects(runDoctor(bare), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, '', 'an abort prints no report');
    return true;
  });

  const bad = await layoutRoot('bogus');
  await assert.rejects(runDoctor(bad), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, '');
    assert.match(error.stderr, /instructions\.role.*repo, umbrella, child/);
    return true;
  });

  const nonObject = await instructionsRoot();
  const manifestPath = path.join(nonObject, 'skill-forge.json');
  await fs.writeFile(manifestPath, JSON.stringify({ ...JSON.parse(await fs.readFile(manifestPath, 'utf8')), instructions: 'nope' }));
  await assert.rejects(runDoctor(nonObject), /"instructions" must be an object/);

  const home = await layoutRoot('repo');
  await assert.rejects(runDoctor(home, [], { HOME: home }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /home sync --check/);
    return true;
  });
  await assert.rejects(runDoctor(home, ['--json'], { HOME: home }), (error) => {
    assert.equal(error.code, 1);
    assert.match(JSON.parse(error.stdout).error, /home sync --check/);
    return true;
  });
});

test('project doctor writes nothing in any mode, .git and empty directories included', async () => {
  const child = await layoutRoot('child', { 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  await gitInit(child);
  const umbrella = await layoutRoot('umbrella', { 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  await fs.mkdir(path.join(umbrella, 'api', '.git'), { recursive: true });

  for (const root of [child, umbrella]) {
    const before = await snapshotTree(root);
    await runDoctor(root);
    await runDoctor(root, ['--json']);
    await assert.rejects(runDoctor(root, ['--check']), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /^! layout: /m);
      return true;
    });
    assert.deepEqual(await snapshotTree(root), before);
  }
});

test('project doctor keeps its JSON contract and exits 1 under --check --json with JSON on stdout', async () => {
  const root = await layoutRoot('umbrella', { 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  const report = await doctorJson(root);
  assert.deepEqual(Object.keys(report).sort(), ['issues', 'ok', 'role', 'root', 'sections', 'warnings']);
  assert.deepEqual(Object.keys(report.sections).sort(), ['instructions', 'layout', 'managed', 'profile']);
  assert.deepEqual(Object.keys(report.sections.managed).sort(), ['issues', 'notes']);
  assert.deepEqual(Object.keys(report.sections.profile), ['issues']);
  assert.deepEqual(Object.keys(report.sections.instructions).sort(), ['claudeMdRequired', 'files', 'issues', 'notes']);
  assert.deepEqual(Object.keys(report.sections.layout).sort(), ['applicable', 'issues', 'notes', 'warnings']);
  assert.ok(report.issues.every((entry) => typeof entry.section === 'string' && typeof entry.message === 'string'));
  assert.ok(report.issues.some((entry) => entry.section === 'layout'));

  await assert.rejects(runDoctor(root, ['--check', '--json']), (error) => {
    assert.equal(error.code, 1);
    assert.equal(JSON.parse(error.stdout).ok, false);
    return true;
  });
  const { stderr } = await runDoctor(root, ['--json']);
  assert.equal(stderr, '', 'report mode keeps stderr empty');
});

test('project doctor plain output: issues on stdout in report mode, on stderr under --check, "No issues." when healthy', async () => {
  const fx = await syncedDoctorProject({ role: 'repo' });
  assert.match((await fx.runInProject(['project', 'doctor'])).stdout, /No issues\./);

  const root = await layoutRoot('umbrella', { 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '@AGENTS.md\n' });
  const report = await runDoctor(root);
  assert.match(report.stdout, /^! layout: tasks\/todo\.md is missing/m);
  assert.equal(report.stderr, '', 'report mode keeps issues off stderr');
  await assert.rejects(runDoctor(root, ['--check']), (error) => {
    assert.equal(error.code, 1);
    assert.doesNotMatch(error.stdout, /^! /m, '--check keeps issue lines off stdout');
    assert.match(error.stderr, /^! layout: tasks\/todo\.md is missing/m);
    return true;
  });
});

test('project doctor umbrella edge cases: a directory as the ledger, no AGENTS.md, whole-token names, symlinked child, dangling .git', async () => {
  const asDirectory = await layoutRoot('umbrella');
  await fs.mkdir(path.join(asDirectory, 'tasks', 'todo.md'), { recursive: true });
  assert.match((await doctorJson(asDirectory)).sections.layout.issues.join(' '), /tasks\/todo\.md is missing or not a regular file/);

  const noAgents = await layoutRoot('umbrella');
  await fs.mkdir(path.join(noAgents, 'tasks'));
  await fs.writeFile(path.join(noAgents, 'tasks', 'todo.md'), '# Tasks\n');
  await fs.mkdir(path.join(noAgents, 'api', '.git'), { recursive: true });
  const bare = (await doctorJson(noAgents)).sections.layout;
  assert.deepEqual(bare.issues, [], 'with no AGENTS.md the path and child rules are skipped, and the instructions section reports it');
  assert.deepEqual(bare.warnings, []);

  const root = await layoutRoot('umbrella', { 'AGENTS.md': 'Capital website notes.\n' });
  await fs.mkdir(path.join(root, 'tasks'));
  await fs.writeFile(path.join(root, 'tasks', 'todo.md'), '# Tasks\n');
  await fs.mkdir(path.join(root, 'a', '.git'), { recursive: true });
  await fs.mkdir(path.join(root, 'web', '.git'), { recursive: true });
  const realChild = await tempDir('skf-real-child-');
  await fs.mkdir(path.join(realChild, '.git'));
  await fs.symlink(realChild, path.join(root, 'linked'));
  await fs.mkdir(path.join(root, 'dangling'));
  await fs.symlink('nowhere', path.join(root, 'dangling', '.git'));
  await fs.mkdir(path.join(root, 'x\u001b[31my', '.git'), { recursive: true });
  await fs.mkdir(path.join(root, 'plain-dir'));

  const report = await doctorJson(root);
  const expected = ['a', 'dangling', 'linked', 'web', 'x?[31my'].map((name) => `child repo "${name}" is not named in AGENTS.md.`);
  assert.deepEqual([...report.sections.layout.warnings].sort(), expected, '"a" and "web" appear only inside other words');
  assert.deepEqual([...messages(report.warnings)].sort(), expected);
  assert.ok(report.warnings.every((entry) => entry.section === 'layout'));
  assert.ok(!JSON.stringify(report).includes('\u001b'), 'no raw escape character in the output');
});

test('project doctor child: no AGENTS.md adds no layout issue, git is queried for this directory, and a git failure only warns', async () => {
  const noAgents = await layoutRoot('child');
  await gitInit(noAgents);
  // In this repository's own exclude file, which a redirected GIT_DIR would not read (a .gitignore in the work tree would still apply).
  await fs.appendFile(path.join(noAgents, '.git', 'info', 'exclude'), '/tasks/*\n');
  assert.deepEqual((await doctorJson(noAgents)).sections.layout.issues, []);

  const other = await tempDir('skf-other-repo-');
  await gitInit(other);
  const inherited = (await doctorJson(noAgents, [], { GIT_DIR: path.join(other, '.git') })).sections.layout;
  assert.deepEqual(inherited.issues, [], 'GIT_DIR from the caller does not redirect the check to another repository');

  const fx = await syncedDoctorProject({ role: 'child' });
  await gitInit(fx.projectRoot);
  await fs.writeFile(path.join(fx.projectRoot, '.gitignore'), '/tasks/*\n!/tasks/todo.md\n');
  const bin = await tempDir('skf-fake-git-');
  await fs.writeFile(path.join(bin, 'git'), '#!/bin/sh\nexit 128\n', { mode: 0o755 });
  const { stdout } = await runDoctor(fx.projectRoot, ['--check', '--json'], { PATH: `${bin}:${process.env.PATH}` }, fx.env);
  const report = JSON.parse(stdout);
  assert.equal(report.ok, true, 'a git failure never fails --check');
  assert.match(report.sections.layout.warnings.join(' '), /could not run git to check the ledger rule: git exited with 128/);
});

// --- "generated": "ignored" (tasks/spec-p2-generated-skills.md) ---

const MINE_SKILL_MD = '---\nname: mine\ndescription: The repo\'s own skill.\n---\n\n# Mine\n';

/** A git consumer with two registry skills and one repo skill, committed the old way; HOME is a temp dir. */
async function generatedFixture() {
  const fx = await projectFixture();
  await fx.runWithStdin(['skill', 'write', 'extra-skill', '--set-version', '0.1.0', '--tags', 'demo'], EXTRA_SKILL_MD);
  const home = await tempDir('skf-home-');
  const env = { ...fx.env, ...OVERLAY_GIT_ENV, HOME: home };
  const dir = fx.projectRoot;
  const skf = (args, cwd = dir) => run('node', [CLI, ...args], { cwd, env });
  const git = (args) => run('git', args, { cwd: dir, env });
  await skf(['project', 'init', '--shims', 'claude-code']);
  await skf(['project', 'add', 'demo-skill', 'extra-skill']);
  await fs.mkdir(path.join(dir, '.agents/skills/mine'), { recursive: true });
  await fs.writeFile(path.join(dir, '.agents/skills/mine/SKILL.md'), MINE_SKILL_MD);
  const manifest = await fx.readManifest();
  manifest.skills.local = { mine: '.agents/skills/mine' };
  await fx.writeManifest(manifest);
  await skf(['sync']);
  await git(['init', '-q', '-b', 'main']);
  await fs.writeFile(path.join(dir, '.gitignore'), 'node_modules/\n');
  await git(['add', '-A']);
  await git(['commit', '-q', '-m', 'profile']);
  return {
    ...fx, dir, home, env, skf, git,
    porcelain: async () => (await git(['status', '--porcelain'])).stdout,
    tracked: async () => (await git(['ls-files'])).stdout.split('\n').filter(Boolean),
    gitignore: () => fs.readFile(path.join(dir, '.gitignore'), 'utf8').catch(() => null),
    exists: (p) => fs.lstat(path.join(dir, p)).then(() => true, () => false)
  };
}
const GENERATED_BLOCK = '# >>> skill-forge generated >>>\n/.agents/skills/*\n!/.agents/skills/mine/\n# <<< skill-forge generated <<<\n';

test('a manifest without "generated" never touches .gitignore or git', async () => {
  const fx = await generatedFixture();
  assert.equal(await fx.gitignore(), 'node_modules/\n');
  await fx.skf(['sync', '--check']);
  await fx.skf(['sync']);
  assert.equal(await fx.porcelain(), '');
  assert.ok((await fx.tracked()).includes('.agents/skills/demo-skill/SKILL.md'));
});

test('project generated ignored: key, block, untracks only registry copies, commits nothing', async () => {
  const fx = await generatedFixture();
  const head = (await fx.git(['rev-parse', 'HEAD'])).stdout;
  const { stdout } = await fx.skf(['project', 'generated', 'ignored']);
  assert.match(stdout, /untracked from git's index \(nothing deleted by git\): \.agents\/skills\/demo-skill, \.agents\/skills\/extra-skill/);
  assert.equal((await fx.readManifest()).generated, 'ignored');
  assert.equal(await fx.gitignore(), `node_modules/\n\n${GENERATED_BLOCK}`, 'text outside the markers is kept');
  assert.equal((await fx.git(['rev-parse', 'HEAD'])).stdout, head, 'nothing committed');
  const tracked = await fx.tracked();
  assert.ok(!tracked.some((file) => /\.agents\/skills\/(demo|extra)-skill\//.test(file)), 'registry copies untracked');
  assert.ok(tracked.includes('.agents/skills/mine/SKILL.md') && tracked.includes('.claude/skills'), 'repo skill and link stay tracked');
  assert.ok(await fx.exists('.agents/skills/demo-skill/SKILL.md'), 'files stay on disk');
  await fx.skf(['sync', '--check']);
  await fx.git(['add', '-A']);
  assert.doesNotMatch(await fx.porcelain(), /^A .*\.agents\/skills\/(demo|extra)-skill/m, 'git add -A does not re-add copies');
});

test('the block follows skills.local, is refused when malformed, and repo skills must sit at normal depth', async () => {
  const fx = await generatedFixture();
  await fx.skf(['project', 'generated', 'ignored']);
  await fs.mkdir(path.join(fx.dir, '.agents/skills/zed'), { recursive: true });
  await fs.writeFile(path.join(fx.dir, '.agents/skills/zed/SKILL.md'), '---\nname: zed\ndescription: Second repo skill.\n---\n');
  const manifest = await fx.readManifest();
  manifest.skills.local.zed = '.agents/skills/zed/';
  await fx.writeManifest(manifest);
  await assert.rejects(fx.skf(['sync', '--check']), /out-of-date/);
  await fx.skf(['sync']);
  assert.match(await fx.gitignore(), /^!\/\.agents\/skills\/mine\/\n!\/\.agents\/skills\/zed\/$/m, 'one line per repo skill, sorted; a trailing slash in the path is fine');
  await fx.skf(['sync', '--check']);

  await fs.writeFile(path.join(fx.dir, '.gitignore'), `${await fx.gitignore()}# >>> skill-forge generated >>>\n`);
  await assert.rejects(fx.skf(['sync']), /malformed/);
  await fs.writeFile(path.join(fx.dir, '.gitignore'), `node_modules/\n\n${GENERATED_BLOCK}`);

  manifest.skills.local = { mine: 'skills/mine' };
  await fx.writeManifest(manifest);
  await assert.rejects(fx.skf(['sync']), /must live at \.agents\/skills\/mine/);
});

test('--check proves the ignore rules with git: re-included copy, ignored repo skill, undeclared folder, ignored link', async () => {
  const fx = await generatedFixture();
  await fx.skf(['project', 'generated', 'ignored']);
  await fx.git(['add', '-A']);
  await fx.git(['commit', '-q', '-m', 'ignored']);
  await fx.skf(['sync', '--check']);
  const base = await fx.gitignore();
  const check = async (extra) => {
    await fs.writeFile(path.join(fx.dir, '.gitignore'), `${base}${extra}`);
    return fx.skf(['sync', '--check']).then(() => '', (error) => error.stderr);
  };
  assert.match(await check('!/.agents/skills/demo-skill/\n'), /\.agents\/skills\/demo-skill is not ignored by git/);
  assert.match(await check('/.agents/skills/mine/\n'), /\.agents\/skills\/mine is a repo skill but git ignores it/);
  assert.match(await check('/.claude/skills\n'), /\.claude\/skills is ignored by git, so threads/);
  assert.equal(await check('/.agents/skills/demo-skill/\n'), '', 'a hand-written line that ignores the same copy passes');
  assert.match(await check('/.agents/skills/\n'), /mine is a repo skill but git ignores it/, 'ignoring the whole folder by hand swallows the repo skill');
  await fs.writeFile(path.join(fx.dir, '.gitignore'), base);
  await fs.mkdir(path.join(fx.dir, '.agents/skills/stray'));
  assert.match(await check(''), /\.agents\/skills\/stray is not declared/);
  await fs.rm(path.join(fx.dir, '.agents/skills/stray'), { recursive: true });

  // A copy still tracked (switched by hand, without the command) is reported.
  await fx.git(['add', '-f', '.agents/skills/demo-skill']);
  assert.match(await check(''), /\.agents\/skills\/demo-skill is still tracked/);
});

test('outside git the checks are skipped with one notice', async () => {
  const fx = await generatedFixture();
  await fx.skf(['project', 'generated', 'ignored']);
  await fs.rm(path.join(fx.dir, '.git'), { recursive: true });
  const { stderr } = await fx.skf(['sync', '--check']);
  assert.equal((stderr.match(/not a git work tree/g) || []).length, 1);
});

test('$HOME provides a skill: no project copy, status "home"; an out-of-range $HOME copy is reported; --no-home copies', async () => {
  const fx = await generatedFixture();
  await fs.writeFile(path.join(fx.home, 'skill-forge.json'), JSON.stringify({ schemaVersion: 2, skills: { dependencies: { 'demo-skill': '^0.1.0' }, shims: ['claude-code'] } }));
  await fx.skf(['home', 'sync'], fx.home);
  await fx.skf(['project', 'generated', 'ignored']);
  assert.ok(!await fx.exists('.agents/skills/demo-skill'), 'the project copy is pruned');
  await fx.skf(['sync', '--check']);
  const status = JSON.parse((await fx.skf(['project', 'status', '--json'])).stdout);
  assert.equal(status.skills.find((skill) => skill.name === 'demo-skill').state, 'home');

  await assert.rejects(fx.skf(['sync', '--check', '--no-home']), /demo-skill is missing/);
  await fx.skf(['sync', '--no-home']);
  assert.ok(await fx.exists('.agents/skills/demo-skill/SKILL.md'));
  await assert.rejects(fx.skf(['sync', '--check']), /duplicates the \$HOME copy/);
  await fx.skf(['sync']);

  const manifest = await fx.readManifest();
  manifest.skills.dependencies['demo-skill'] = '0.2.0';
  await fx.writeManifest(manifest);
  await fx.runWithStdin(['skill', 'write', 'demo-skill', '--set-version', '0.2.0', '--tags', 'demo'], DEMO_SKILL_MD);
  await fx.skf(['sync']);
  assert.ok(await fx.exists('.agents/skills/demo-skill/SKILL.md'), 'out of range: copied');
  await assert.rejects(fx.skf(['sync', '--check']), /\$HOME has demo-skill@0\.1\.0, outside this repo's range 0\.2\.0/);
});

test('a CRLF .gitignore keeps CRLF in the block, and removing the block drops its CRLF blank line', async () => {
  const fx = await generatedFixture();
  await fs.writeFile(path.join(fx.dir, '.gitignore'), 'node_modules/\r\ndist/\r\n');
  await fx.skf(['project', 'generated', 'ignored']);
  const crlfBlock = GENERATED_BLOCK.replace(/\n/g, '\r\n');
  assert.equal(await fx.gitignore(), `node_modules/\r\ndist/\r\n\r\n${crlfBlock}`, 'one line ending throughout');
  await fx.skf(['sync', '--check']);
  await fx.skf(['sync']);
  assert.equal(await fx.gitignore(), `node_modules/\r\ndist/\r\n\r\n${crlfBlock}`, 'idempotent');
  await fx.skf(['project', 'generated', 'committed']);
  assert.equal(await fx.gitignore(), 'node_modules/\r\ndist/\r\n', 'block and its blank line removed');

  await fs.writeFile(path.join(fx.dir, '.gitignore'), 'node_modules/\r\ndist/');
  await fx.skf(['project', 'generated', 'ignored']);
  assert.equal(await fx.gitignore(), `node_modules/\r\ndist/\r\n\r\n${crlfBlock}`, 'a last line without an ending gets CRLF');
  await fs.writeFile(path.join(fx.dir, '.gitignore'), 'a\r\nb\r\nc\n');
  await fx.skf(['sync']);
  assert.equal(await fx.gitignore(), `a\r\nb\r\nc\n\r\n${crlfBlock}`, 'an existing LF line is left as it is');
});

test('project generated committed removes the block and copies everything again; a refusal changes nothing', async () => {
  const fx = await generatedFixture();
  await fx.skf(['project', 'generated', 'ignored']);
  const { stdout } = await fx.skf(['project', 'generated', 'committed']);
  assert.match(stdout, /git add \.agents\/skills/);
  assert.equal(await fx.gitignore(), 'node_modules/\n');
  assert.equal((await fx.readManifest()).generated, undefined);
  await fx.skf(['sync', '--check']);

  const manifest = await fx.readManifest();
  manifest.skills.shims = [];
  await fx.writeManifest(manifest);
  const before = JSON.stringify(await fx.readManifest());
  await assert.rejects(fx.skf(['project', 'generated', 'ignored']), /needs the claude-code shim/);
  assert.equal(JSON.stringify(await fx.readManifest()), before, 'manifest unchanged after a refusal');
});

test('committed mode and $HOME never trip on a symlinked .gitignore or stray marker text', async () => {
  const fx = await generatedFixture();
  const real = path.join(await tempDir('skf-dotfiles-'), 'gitignore');
  await fs.writeFile(real, '# >>> skill-forge generated >>>\nnot ours\n');
  await fs.rm(path.join(fx.dir, '.gitignore'));
  await fs.symlink(real, path.join(fx.dir, '.gitignore'));
  await fx.skf(['sync']);
  await fx.skf(['sync', '--check']);
  assert.equal(await fs.readFile(real, 'utf8'), '# >>> skill-forge generated >>>\nnot ours\n', 'the link target is untouched');

  await fs.symlink(real, path.join(fx.home, '.gitignore'));
  await fs.writeFile(path.join(fx.home, 'skill-forge.json'), JSON.stringify({ schemaVersion: 2, skills: { dependencies: { 'demo-skill': '^0.1.0' }, shims: ['claude-code'] } }));
  await fx.skf(['home', 'sync'], fx.home);
  await fx.skf(['home', 'sync', '--check'], fx.home);
});

test('the block shrinks with skills.local and is replaced in place, keeping text on both sides', async () => {
  const fx = await generatedFixture();
  await fx.skf(['project', 'generated', 'ignored']);
  await fs.writeFile(path.join(fx.dir, '.gitignore'), `top/\n\n${GENERATED_BLOCK}bottom/\n`);
  const manifest = await fx.readManifest();
  delete manifest.skills.local;
  await fx.writeManifest(manifest);
  await fs.rm(path.join(fx.dir, '.agents/skills/mine'), { recursive: true });
  await fx.skf(['sync']);
  assert.equal(await fx.gitignore(), 'top/\n\n# >>> skill-forge generated >>>\n/.agents/skills/*\n# <<< skill-forge generated <<<\nbottom/\n');
  await fs.writeFile(path.join(fx.dir, '.gitignore'), `${GENERATED_BLOCK}${GENERATED_BLOCK}`);
  await assert.rejects(fx.skf(['sync']), /malformed/);
});

test('generated committed brings back a copy the $HOME profile had provided', async () => {
  const fx = await generatedFixture();
  await fs.writeFile(path.join(fx.home, 'skill-forge.json'), JSON.stringify({ schemaVersion: 2, skills: { dependencies: { 'demo-skill': '^0.1.0' }, shims: ['claude-code'] } }));
  await fx.skf(['home', 'sync'], fx.home);
  await fx.skf(['project', 'generated', 'ignored']);
  assert.ok(!await fx.exists('.agents/skills/demo-skill'));
  await fx.skf(['project', 'generated', 'committed']);
  assert.ok(await fx.exists('.agents/skills/demo-skill/SKILL.md'));
  await fx.skf(['sync', '--check']);
});

test('SKF_NO_HOME=1, a $HOME copy without the Claude shim or with edits, and a differing project copy', async () => {
  const fx = await generatedFixture();
  await fs.writeFile(path.join(fx.home, 'skill-forge.json'), JSON.stringify({ schemaVersion: 2, skills: { dependencies: { 'demo-skill': '^0.1.0' }, shims: ['claude-code'] } }));
  await fx.skf(['home', 'sync'], fx.home);
  await run('node', [CLI, 'project', 'generated', 'ignored'], { cwd: fx.dir, env: { ...fx.env, SKF_NO_HOME: '1' } });
  assert.ok(await fx.exists('.agents/skills/demo-skill/SKILL.md'), 'SKF_NO_HOME copies');

  // An edited project copy is never pruned silently.
  await fs.appendFile(path.join(fx.dir, '.agents/skills/demo-skill/SKILL.md'), 'edited\n');
  await assert.rejects(fx.skf(['sync']), /differs from demo-skill@0\.1\.0, and the \$HOME profile provides it/);
  await fx.skf(['sync', '--no-home']);

  // Without ~/.claude/skills, or with an edited $HOME copy, $HOME provides nothing.
  await fs.rm(path.join(fx.home, '.claude/skills'));
  await fx.skf(['sync']);
  assert.ok(await fx.exists('.agents/skills/demo-skill/SKILL.md'), 'no Claude shim in $HOME: keep the project copy');
  await fx.skf(['home', 'sync'], fx.home);
  await fs.appendFile(path.join(fx.home, '.agents/skills/demo-skill/SKILL.md'), 'edited\n');
  await fx.skf(['sync']);
  assert.ok(await fx.exists('.agents/skills/demo-skill/SKILL.md'), 'edited $HOME copy: keep the project copy');
  const status = JSON.parse((await fx.skf(['project', 'status', '--json'])).stdout);
  assert.equal(status.skills.find((skill) => skill.name === 'demo-skill').state, 'clean');
});

test('a project in a subdirectory of the git work tree, and an overlay, work with ignored copies', async () => {
  const fx = await generatedFixture();
  const outer = await tempDir('skf-outer-');
  const inner = path.join(outer, 'svc');
  await fs.cp(fx.dir, inner, { recursive: true, verbatimSymlinks: true });
  await fs.rm(path.join(inner, '.git'), { recursive: true });
  const git = (args) => run('git', args, { cwd: outer, env: fx.env });
  await git(['init', '-q', '-b', 'main']);
  await git(['add', '-A']);
  await git(['commit', '-q', '-m', 'outer']);
  const skf = (args) => run('node', [CLI, ...args], { cwd: inner, env: fx.env });
  await skf(['project', 'generated', 'ignored']);
  const tracked = (await git(['ls-files'])).stdout;
  assert.doesNotMatch(tracked, /svc\/\.agents\/skills\/demo-skill\//);
  assert.match(tracked, /svc\/\.agents\/skills\/mine\/SKILL\.md/);
  await skf(['sync', '--check']);

  await skf(['project', 'add', 'extra-skill', '--overlay']).catch(() => {});
  await fs.writeFile(path.join(inner, 'skill-forge.local.json'), JSON.stringify({ schemaVersion: 1, skills: { dependencies: {} } }));
  await skf(['sync']);
  await skf(['sync', '--check']);
});

test('a symlinked .agents/skills is refused before sync writes or removes anything', async () => {
  const fx = await generatedFixture();
  const elsewhere = await tempDir('skf-elsewhere-');
  await fs.writeFile(path.join(elsewhere, 'keep.txt'), 'keep\n');
  await fs.cp(path.join(fx.dir, '.agents/skills/mine'), path.join(elsewhere, 'mine'), { recursive: true });
  await fs.rm(path.join(fx.dir, '.agents/skills'), { recursive: true });
  await fs.symlink(elsewhere, path.join(fx.dir, '.agents/skills'));
  await assert.rejects(fx.skf(['sync']), /is a symlink or resolves outside this project/);
  assert.deepEqual((await fs.readdir(elsewhere)).sort(), ['keep.txt', 'mine']);
});

test('generated takes only committed or ignored, and repo skill names must be plain', async () => {
  const fx = await generatedFixture();
  await assert.rejects(fx.skf(['project', 'generated', 'bogus']), /Mode must be one of committed, ignored/);
  const manifest = await fx.readManifest();
  await fx.writeManifest({ ...manifest, generated: 'bogus' });
  await assert.rejects(fx.skf(['sync']), /"generated" must be one of committed, ignored/);
  await fx.writeManifest({ ...manifest, generated: 'ignored', skills: { ...manifest.skills, local: { 'B*x': '.agents/skills/B*x' } } });
  await assert.rejects(fx.skf(['sync']), /name must be lowercase words joined by hyphens/);
});

test('bin/skf-cloud.mjs prints the same .gitignore block markers that skf writes', async () => {
  const cli = await fs.readFile(CLI, 'utf8');
  const cloud = await fs.readFile(path.join(REPO_ROOT, 'bin', 'skf-cloud.mjs'), 'utf8');
  for (const [cliName, cloudName] of [['GITIGNORE_BLOCK_START', 'GENERATED_BLOCK_START'], ['GITIGNORE_BLOCK_END', 'GENERATED_BLOCK_END']]) {
    const value = (text, name) => text.match(new RegExp(`const ${name} = '([^']+)'`))[1];
    assert.equal(value(cloud, cloudName), value(cli, cliName));
  }
});
