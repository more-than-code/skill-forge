#!/usr/bin/env node
// Check each imported skill's files against its upstream's latest commit.
//
//   node upstream-check.mjs <registry.json> [--json]
//
// Reads skills whose `upstream.source` is `github:<owner>/<repo>` and listed in the registry's
// `trustedSources`. For each source it asks GitHub for HEAD (`git ls-remote`), fetches the pinned
// and latest commits without file contents into a scratch repository, and compares each skill's
// `upstream.path` between its pinned commit and HEAD: one comparison per skill, not commit by
// commit. A skill is `current` when its folder is identical, `changed` (with the changed files)
// when it differs, and `removed` when the path is gone upstream. A new upstream commit that leaves
// the skill's folder alone is current.
// Installed-copy sources (`plugin:...`) have no remote to ask, and sources missing from
// `trustedSources` are not contacted; both are listed as unchecked.
// Exit codes: 0 every skill current, 1 a skill changed or was removed, 2 bad input or a source
// could not be checked.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;
const SHA = /^[0-9a-f]{40}$/;
// A repository-relative path: no leading slash or dash, no `..` segment.
const SAFE_PATH = /^(?!-)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9_.\-/]+$/;

export function git(args, cwd, input) {
  const result = spawnSync('git', args, { cwd, input, encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${(result.stderr || result.error?.message || '').trim()}`);
  }
  return result.stdout;
}

export const githubUrl = (repo) => `https://github.com/${repo}.git`;

export function lsRemoteHead(url) {
  const sha = (git(['ls-remote', url, 'HEAD']).match(/^([0-9a-f]{40})\s+HEAD$/m) || [])[1];
  if (!sha) throw new Error(`git ls-remote found no HEAD for ${url}`);
  return sha;
}

// Fetch commits by id, one level deep. Without blobs only commits and trees arrive, which is all
// a file-level comparison needs.
export function fetchCommits(url, shas, gitDir, { blobs = false } = {}) {
  const args = ['fetch', '--quiet', '--no-tags', '--depth=1'];
  if (!blobs) args.push('--filter=blob:none');
  git([...args, url, ...new Set(shas)], gitDir);
}

function treeOf(gitDir, commit, dir) {
  const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${commit}:${dir}`], { cwd: gitDir, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

// Compare one skill folder between two fetched commits. File paths are relative to the folder.
export function compareSkill(gitDir, pinned, latest, dir) {
  const before = treeOf(gitDir, pinned, dir);
  if (!before) throw new Error(`${dir} not found at pinned commit ${pinned}`);
  const after = treeOf(gitDir, latest, dir);
  if (!after) return { status: 'removed', files: [] };
  if (before === after) return { status: 'current', files: [] };
  const out = git(['diff', '--name-status', '--no-renames', `--relative=${dir}`, pinned, latest, '--', dir], gitDir);
  const files = out.split('\n').filter(Boolean).map((line) => {
    const [change, file] = line.split('\t');
    return { change, file };
  });
  return { status: 'changed', files };
}

export function trustedRepos(registry) {
  const repos = new Set();
  for (const entry of registry.trustedSources || []) {
    const match = REPO.exec(entry.source || '');
    if (match) repos.add(match[1]);
  }
  return repos;
}

export function checkUpstream(registry, { urlOf = githubUrl, headOf = lsRemoteHead, workDir } = {}) {
  const trusted = trustedRepos(registry);
  const bySource = new Map();
  const unchecked = [];
  for (const skill of registry.skills || []) {
    const upstream = skill.upstream;
    if (!upstream) continue;
    const match = REPO.exec(upstream.source || '');
    if (!match) {
      unchecked.push({ skill: skill.name, source: upstream.source, reason: 'installed copy or unsupported source' });
      continue;
    }
    if (!trusted.has(match[1])) {
      unchecked.push({ skill: skill.name, source: upstream.source, reason: 'not in trustedSources' });
      continue;
    }
    const dir = String(upstream.path || '').replace(/\/+$/, '');
    if (!SHA.test(upstream.commit || '') || !SAFE_PATH.test(dir)) {
      unchecked.push({ skill: skill.name, source: upstream.source, reason: 'upstream commit or path is malformed' });
      continue;
    }
    if (!bySource.has(match[1])) bySource.set(match[1], []);
    bySource.get(match[1]).push({ skill: skill.name, path: dir, pinned: upstream.commit, modified: Boolean(upstream.modified) });
  }

  const scratch = workDir || fs.mkdtempSync(path.join(os.tmpdir(), 'skf-upstream-'));
  const sources = [];
  try {
    for (const [repo, skills] of bySource) {
      const entry = { source: `github:${repo}`, latest: undefined, error: undefined, skills, changed: [], removed: [] };
      sources.push(entry);
      try {
        const url = urlOf(repo);
        entry.latest = headOf(url);
        const pending = skills.filter((s) => s.pinned !== entry.latest);
        for (const s of skills) if (s.pinned === entry.latest) Object.assign(s, { status: 'current', files: [] });
        if (pending.length === 0) continue;
        const gitDir = path.join(scratch, repo.replace('/', '__'));
        if (!fs.existsSync(gitDir)) git(['init', '--quiet', '--bare', gitDir]);
        fetchCommits(url, [entry.latest, ...pending.map((s) => s.pinned)], gitDir);
        for (const s of pending) {
          try {
            Object.assign(s, compareSkill(gitDir, s.pinned, entry.latest, s.path));
          } catch (e) {
            Object.assign(s, { status: 'error', files: [], error: e.message });
          }
        }
      } catch (e) {
        entry.error = e.message;
        for (const s of skills) if (!s.status) Object.assign(s, { status: 'error', files: [] });
      }
      entry.changed = skills.filter((s) => s.status === 'changed').map((s) => s.skill);
      entry.removed = skills.filter((s) => s.status === 'removed').map((s) => s.skill);
    }
  } finally {
    if (!workDir) fs.rmSync(scratch, { recursive: true, force: true });
  }
  return { sources, unchecked };
}

export function exitCode(report) {
  if (report.sources.some((s) => s.error || s.skills.some((k) => k.status === 'error'))) return 2;
  return report.sources.some((s) => s.changed.length || s.removed.length) ? 1 : 0;
}

function main(argv) {
  const json = argv.includes('--json');
  const file = argv.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('usage: upstream-check.mjs <registry.json> [--json]');
    return 2;
  }
  let registry;
  try {
    registry = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`cannot read ${file}: ${e.message}`);
    return 2;
  }
  const report = checkUpstream(registry);
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const s of report.sources) {
      if (s.error) {
        console.log(`${s.source}: not checked (${s.error})`);
        continue;
      }
      const current = s.skills.filter((k) => k.status === 'current').length;
      console.log(`${s.source} at ${s.latest}: ${current} of ${s.skills.length} skills current`);
      for (const k of s.skills) {
        if (k.status === 'changed') console.log(`  ${k.skill}: changed since ${k.pinned.slice(0, 7)}: ${k.files.map((f) => `${f.change} ${f.file}`).join(', ')}`);
        else if (k.status === 'removed') console.log(`  ${k.skill}: ${k.path} no longer exists upstream`);
        else if (k.status === 'error') console.log(`  ${k.skill}: not checked (${k.error})`);
      }
    }
    for (const u of report.unchecked) console.log(`${u.skill}: not checked, ${u.reason} (${u.source})`);
  }
  return exitCode(report);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
