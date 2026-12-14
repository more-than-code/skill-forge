import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'inventory', 'skills',
  'local-to-cloud-migration', 'scripts', 'secret-scan.mjs');
const { scanLine, scanName, scanGitLog } = await import(SCRIPT);

// Fake values are built from parts so no secret-shaped literal sits in the repo.
const fakeAws = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const fakeGh = 'ghp' + '_' + 'a'.repeat(36);
const fakeSk = 'sk-' + 'ant-' + 'b'.repeat(30);

const kinds = (line) => scanLine(line).map((h) => h.kind);

test('content rules catch common key shapes', () => {
  assert.deepEqual(kinds(`aws = ${fakeAws}`), ['AWS access key']);
  assert.ok(kinds(`token: ${fakeGh}`).includes('GitHub token'));
  assert.ok(kinds(`key ${fakeSk}`).includes('API key (sk-)'));
  assert.deepEqual(kinds('-----BEGIN OPENSSH PRIVATE KEY-----'), ['private key']);
  assert.ok(kinds('DATABASE_URL=postgres://app:' + 'hunter22' + '@db.internal:5432/app').includes('connection string with password'));
  assert.ok(kinds('STRIPE_SECRET=' + 'x'.repeat(24)).includes('secret-like assignment'));
  assert.deepEqual(kinds('reach me at jane.doe@corp.io'), ['email address']);
  assert.deepEqual(kinds('call +44 20 7946 0958'), ['phone number']);
});

test('content rules leave ordinary text and placeholder addresses alone', () => {
  assert.deepEqual(kinds('const x = 42; // version 1.2.3'), []);
  assert.deepEqual(kinds('mail user@example.com'), []);
  assert.deepEqual(kinds('PASSWORD=short'), []);
  assert.deepEqual(kinds('123+456@users.noreply.github.com'), []);
});

test('a finding reports the length, never the value', () => {
  const [hit] = scanLine(`x ${fakeAws}`);
  assert.deepEqual(hit, { kind: 'AWS access key', length: 20 });
});

test('file names flag dumps, backups and env files', () => {
  assert.equal(scanName('backups/prod-2026-11-01.sql.gz')[0].kind, 'database dump or backup (personal data)');
  assert.equal(scanName('data/app.sqlite')[0].kind, 'database dump or backup (personal data)');
  assert.equal(scanName('apps/api/.env.local')[0].kind, 'env file');
  assert.deepEqual(scanName('src/backup.ts'), []);
});

test('git log mode scans deleted lines too and names the commit', () => {
  const log = [
    'commit 0123456789abcdef0123456789abcdef01234567',
    'diff --git a/config.js b/config.js',
    '--- a/config.js',
    '+++ b/config.js',
    `-const key = '${fakeAws}';`,
    "+const key = process.env.KEY;",
  ].join('\n');
  const { findings } = scanGitLog(log);
  assert.equal(findings.length, 1);
  assert.deepEqual(findings[0], { commit: '0123456789ab', file: 'config.js', change: 'deleted', kind: 'AWS access key', length: 20 });
});

test('CLI scans a folder, prints no values and exits 1 on findings', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'secret-scan-'));
  try {
    await fs.writeFile(path.join(dir, 'notes.md'), `todo\nkey ${fakeGh}\n`);
    await fs.writeFile(path.join(dir, 'clean.md'), 'nothing here\n');
    await fs.mkdir(path.join(dir, 'node_modules'));
    await fs.writeFile(path.join(dir, 'node_modules', 'x.js'), `k='${fakeAws}'`);
    const err = await run(process.execPath, [SCRIPT, dir]).then(() => null, (e) => e);
    assert.ok(err, 'expected a non-zero exit');
    assert.equal(err.code, 1);
    assert.match(err.stdout, /^scanner: local-to-cloud-migration\/scripts\/secret-scan\.mjs/);
    assert.match(err.stdout, /GitHub token at .*notes\.md, line 2/);
    assert.ok(!err.stdout.includes(fakeGh));
    assert.ok(!err.stdout.includes(fakeAws), 'node_modules is skipped');
    const ok = await run(process.execPath, [SCRIPT, path.join(dir, 'clean.md')]);
    assert.match(ok.stdout, /0 finding\(s\)/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('CLI exits 2 on bad input, including a range that looks like a git option', async () => {
  const err = await run(process.execPath, [SCRIPT]).then(() => null, (e) => e);
  assert.equal(err.code, 2);
  const opt = await run(process.execPath, [SCRIPT, '--git', '.', '--output=/tmp/x']).then(() => null, (e) => e);
  assert.equal(opt.code, 2);
});

test('skill moves product data to its own private store, checked and cut over before any delete', async () => {
  const skill = await fs.readFile(path.join(path.dirname(SCRIPT), '..', 'SKILL.md'), 'utf8');
  assert.match(skill, /\| Product data the owner asks to move .*\*\*private\*\* bucket/);
  assert.match(skill, /\| Database dumps, exports, user-data backups the owner did not name as product data \| Nowhere/);
  assert.match(skill, /Write a manifest before the upload/);
  assert.match(skill, /\*\*cut over\*\*/);
  assert.match(skill, /A product data set goes on the list only after its step 4 count and cutover/);
});
