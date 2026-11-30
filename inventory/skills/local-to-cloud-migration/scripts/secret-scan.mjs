#!/usr/bin/env node
// Fallback secrets and personal-data scan for local-to-cloud-migration, for machines without gitleaks.
//
//   node secret-scan.mjs --git <repo-path> <range>   every added and deleted line of `git log -p <range>`
//   node secret-scan.mjs <file-or-folder> [...]      files headed for a PR, the Project files or memory
//   add --json for machine-readable output
//
// Reports file, line or commit, and the kind of finding, with the value's length only: it never
// prints a matched value. Exit 0 when nothing is found, 1 on findings, 2 on bad input.
// Dependency-free; Node 18+. Runs git with an argument list, never through a shell.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCANNER = 'local-to-cloud-migration/scripts/secret-scan.mjs';

// Content rules: [kind, regex]. Each regex matches the value itself, so only its length is reported.
export const RULES = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['API key (sk-)', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/],
  ['Stripe key', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['connection string with password', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]{3,}@[^\s]+/i],
  ['Authorization header', /\bAuthorization\s*[:=]\s*["']?(?:Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{12,}/i],
  ['secret-like assignment', /\b[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIALS?)[A-Za-z0-9_]*\s*[:=]\s*["']?[^\s"'#]{16,}/i],
  ['email address', /\b[A-Za-z0-9._%+-]+@(?!example\.(?:com|org|net)\b)(?!users\.noreply\.github\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
  ['phone number', /(?<![\w.])\+\d{1,3}[ .-]?\(?\d{1,4}\)?(?:[ .-]?\d{2,4}){2,4}(?![\w.])/],
];

// File-name rules: database dumps and backups hold user data, whatever their content looks like.
export const NAME_RULES = [
  ['database dump or backup (personal data)', /\.(?:sql|dump|bak|sqlite3?|db|pgdump|bson)(?:\.gz|\.zip|\.xz)?$/i],
  ['database dump or backup (personal data)', /(?:^|\/)(?:backups?|dumps?)\//i],
  ['env file', /(?:^|\/)\.env(?:\.[^/]*)?$/],
];

const SKIP_DIRS = new Set(['.git', 'node_modules']);
const MAX_BYTES = 5 * 1024 * 1024;

export function scanLine(text) {
  const hits = [];
  for (const [kind, re] of RULES) {
    const m = re.exec(text);
    if (m) hits.push({ kind, length: m[0].length });
  }
  return hits;
}

export function scanName(file) {
  const p = file.split(path.sep).join('/');
  const kinds = new Set();
  for (const [kind, re] of NAME_RULES) if (re.test(p)) kinds.add(kind);
  return [...kinds].map((kind) => ({ kind }));
}

function isBinary(buf) {
  return buf.subarray(0, 8192).includes(0);
}

export function scanFiles(paths) {
  const findings = [];
  const skipped = [];
  const visit = (p) => {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) { skipped.push({ file: p, reason: 'link, not followed' }); return; }
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(path.basename(p))) return;
      for (const name of fs.readdirSync(p).sort()) visit(path.join(p, name));
      return;
    }
    if (!st.isFile()) return;
    for (const h of scanName(p)) findings.push({ file: p, ...h });
    if (st.size > MAX_BYTES) { skipped.push({ file: p, reason: 'larger than 5 MB' }); return; }
    const buf = fs.readFileSync(p);
    if (isBinary(buf)) { skipped.push({ file: p, reason: 'binary: check its metadata by hand' }); return; }
    buf.toString('utf8').split(/\r?\n/).forEach((line, i) => {
      for (const h of scanLine(line)) findings.push({ file: p, line: i + 1, ...h });
    });
  };
  for (const p of paths) visit(p);
  return { findings, skipped };
}

// Parses `git log -p` output: scans every added and deleted line, so a secret removed later still counts.
export function scanGitLog(text) {
  const findings = [];
  const names = new Set();
  let commit = '';
  let file = '';
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('commit ')) { commit = line.slice(7, 19); continue; }
    if (line.startsWith('+++ ') || line.startsWith('--- ')) {
      const p = line.slice(4).replace(/^[ab]\//, '');
      if (p !== '/dev/null') {
        file = p;
        if (!names.has(`${commit} ${p}`)) {
          names.add(`${commit} ${p}`);
          for (const h of scanName(p)) findings.push({ commit, file: p, ...h });
        }
      }
      continue;
    }
    if ((line.startsWith('+') || line.startsWith('-')) && file) {
      for (const h of scanLine(line.slice(1))) {
        findings.push({ commit, file, change: line[0] === '+' ? 'added' : 'deleted', ...h });
      }
    }
  }
  return { findings, skipped: [] };
}

export function scanGit(repo, range) {
  if (range.startsWith('-')) throw new Error('the range must not start with "-"');
  const r = spawnSync('git', ['-C', repo, 'log', '-p', '--no-color', '--no-ext-diff', range], {
    encoding: 'utf8', maxBuffer: 512 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`git log failed: ${(r.stderr || '').trim().split('\n')[0]}`);
  return scanGitLog(r.stdout);
}

function format({ findings, skipped }) {
  const out = [`scanner: ${SCANNER} (fallback, no gitleaks)`];
  for (const f of findings) {
    const where = [f.commit && `commit ${f.commit}`, f.file, f.line && `line ${f.line}`, f.change].filter(Boolean).join(', ');
    out.push(`finding: ${f.kind} at ${where}${f.length ? ` (value length ${f.length})` : ''}`);
  }
  for (const s of skipped) out.push(`not scanned: ${s.file} (${s.reason})`);
  out.push(`${findings.length} finding(s), ${skipped.length} not scanned`);
  return out.join('\n');
}

function main(argv) {
  const json = argv.includes('--json');
  const args = argv.filter((a) => a !== '--json');
  let result;
  try {
    if (args[0] === '--git') {
      if (args.length !== 3) throw new Error('usage: --git <repo-path> <range>');
      result = scanGit(args[1], args[2]);
    } else {
      if (args.length === 0) throw new Error('give files or folders to scan, or --git <repo-path> <range>');
      result = scanFiles(args);
    }
  } catch (error) {
    console.error(`secret-scan: ${error.message}`);
    return 2;
  }
  console.log(json ? JSON.stringify({ scanner: SCANNER, ...result }, null, 2) : format(result));
  return result.findings.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
