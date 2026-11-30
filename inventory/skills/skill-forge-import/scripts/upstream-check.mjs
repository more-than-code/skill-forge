#!/usr/bin/env node
// Compare each imported skill's pinned upstream commit with the source's latest commit.
//
//   node upstream-check.mjs <registry.json> [--json]
//
// Reads only skills whose `upstream.source` is `github:<owner>/<repo>`, asks GitHub for that
// repository's HEAD with `git ls-remote`, and lists the skills whose pinned commit differs.
// Installed-copy sources (`plugin:...`) have no remote to ask and are listed as unchecked.
// Exit codes: 0 every source current, 1 an update is available, 2 bad input or a source
// could not be reached.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;

export function lsRemoteHead(repo) {
  const result = spawnSync('git', ['ls-remote', `https://github.com/${repo}.git`, 'HEAD'], {
    encoding: 'utf8',
    timeout: 60000
  });
  const sha = result.status === 0 ? (result.stdout.match(/^([0-9a-f]{40})\s+HEAD$/m) || [])[1] : undefined;
  if (!sha) throw new Error(`git ls-remote failed for ${repo}: ${(result.stderr || result.error?.message || '').trim()}`);
  return sha;
}

export function checkUpstream(registry, headOf = lsRemoteHead) {
  const bySource = new Map();
  const unchecked = [];
  for (const skill of registry.skills || []) {
    const upstream = skill.upstream;
    if (!upstream) continue;
    const match = REPO.exec(upstream.source || '');
    if (!match) {
      unchecked.push({ skill: skill.name, source: upstream.source });
      continue;
    }
    const repo = match[1];
    if (!bySource.has(repo)) bySource.set(repo, []);
    bySource.get(repo).push({ skill: skill.name, path: upstream.path, pinned: upstream.commit, modified: Boolean(upstream.modified) });
  }

  const sources = [];
  for (const [repo, skills] of bySource) {
    let latest;
    let error;
    try {
      latest = headOf(repo);
    } catch (e) {
      error = e.message;
    }
    const behind = latest ? skills.filter((s) => s.pinned !== latest) : [];
    sources.push({ source: `github:${repo}`, latest, error, skills, behind: behind.map((s) => s.skill) });
  }
  return { sources, unchecked };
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
      if (s.error) console.log(`${s.source}: not checked (${s.error})`);
      else if (s.behind.length) console.log(`${s.source}: update available, latest ${s.latest}; behind: ${s.behind.join(', ')}`);
      else console.log(`${s.source}: current at ${s.latest} (${s.skills.length} skills)`);
    }
    for (const u of report.unchecked) console.log(`${u.skill}: not checked, installed-copy source ${u.source}`);
  }
  if (report.sources.some((s) => s.error)) return 2;
  return report.sources.some((s) => s.behind.length) ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
