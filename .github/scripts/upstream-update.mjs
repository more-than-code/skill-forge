#!/usr/bin/env node
// Weekly upstream update for imported skills (.github/workflows/upstream-update.yml).
//
//   node .github/scripts/upstream-update.mjs [--dry-run]
//
// Run from a skill-forge checkout of the base branch. Runs the skill-forge-import upstream check
// and, for each skill whose upstream folder changed, opens one PR into the base branch that
// applies upstream's change to the inventory copy (a three-way apply, so Skill Forge's own edits
// survive), moves `upstream.commit` to the latest commit, updates the "Modified by Skill Forge"
// markers, bumps the skill's patch version and relocks. A conflict or a failed validate opens
// the PR as a draft with the reason. A skill that already has an open update PR is skipped.
// Only `trustedSources` are contacted. --dry-run prints the PR bodies and pushes nothing.
//
// Environment: GITHUB_REPOSITORY and GH_TOKEN (for `gh api`), BASE_BRANCH (default dev),
// GITHUB_STEP_SUMMARY (optional).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkUpstream, fetchCommits, git, githubUrl } from '../../inventory/skills/skill-forge-import/scripts/upstream-check.mjs';

const MARKER = /(Modified by Skill Forge from [^@\s]+@)[0-9a-f]{7,40}/;
const DIFF_LIMIT = 40000;

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath ?? e.path, e.name));
}

// Apply one skill's upstream change to its inventory folder in repoDir (the working tree).
// Returns the upstream diff and what a reviewer needs to look at.
export function updateSkill({ repoDir, url, skill, dest, latest, noticeText = '' }) {
  const { pinned, path: src } = skill;
  fetchCommits(url, [pinned, latest], repoDir, { blobs: true });

  const range = [pinned, latest, '--', src];
  const rel = `--relative=${src}`;
  const patch = git(['diff', '--binary', '--full-index', '--no-renames', rel, ...range], repoDir);
  const shown = git(['diff', '--no-renames', rel, ...range], repoDir);
  const stat = git(['diff', '--stat', '--no-renames', rel, ...range], repoDir);

  const applied = spawnSync('git', ['apply', '--3way', `--directory=${dest}`], { cwd: repoDir, input: patch, encoding: 'utf8' });
  const conflicts = git(['diff', '--name-only', '--diff-filter=U'], repoDir).split('\n').filter(Boolean);
  if (applied.status !== 0 && conflicts.length === 0) {
    throw new Error(`git apply failed for ${skill.skill}: ${applied.stderr.trim()}`);
  }

  const notes = [];
  if (conflicts.length) notes.push(`Upstream changed lines Skill Forge also changed. Resolve the conflict markers in: ${conflicts.map((f) => `\`${f}\``).join(', ')}.`);

  let markers = 0;
  const destDir = path.join(repoDir, dest);
  for (const file of filesUnder(destDir)) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(destDir, file);
    if (MARKER.test(text)) {
      fs.writeFileSync(file, text.replace(new RegExp(MARKER.source, 'g'), `$1${latest.slice(0, 7)}`));
      markers++;
    }
    if (text.split('\n').some((line) => line.includes('CONNECTORS.md') && !line.includes('Modified by Skill Forge'))) notes.push(`\`${rel}\` mentions CONNECTORS.md, which is never copied. Replace the pointer with a one-line note and add a "Modified by Skill Forge" marker.`);
    const frontmatter = rel === 'SKILL.md' ? (text.match(/^---\n([\s\S]*?)\n---/) || [])[1] : undefined;
    if (frontmatter && /^version:/m.test(frontmatter)) {
      notes.push('`SKILL.md` frontmatter now has a `version` line. Remove it: versions live in registry.json.');
    }
  }
  if (skill.modified && markers === 0 && !conflicts.length) notes.push('The skill is marked `modified`, but no "Modified by Skill Forge" marker was found. Check that the Skill Forge edits are still there.');

  const licenseChanged = git(['diff', '--name-only', pinned, latest, '--', 'LICENSE', 'LICENSE.txt', 'LICENSE.md'], repoDir).trim();
  if (licenseChanged) notes.push(`Upstream's root licence file changed (\`${licenseChanged.split('\n').join('`, `')}\`). Check the licence still allows the copy and update the skill's LICENSE and NOTICE.`);
  if (!noticeText.includes(skill.skill)) notes.push(`NOTICE has no entry naming \`${skill.skill}\`. Add it to its source's entry.`);

  return { patch: shown, stat, conflicts, markers, notes };
}

function fenced(text) {
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}diff\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}`;
}

export function prBody({ source, skill, latest, files, version, license, result, extraNotes = [] }) {
  const repo = source.replace(/^github:/, '');
  const short = (sha) => sha.slice(0, 7);
  const commit = (sha) => `[\`${short(sha)}\`](https://github.com/${repo}/commit/${sha})`;
  const notes = [...result.notes, ...extraNotes];
  let diff = result.patch;
  let cut = '';
  if (diff.length > DIFF_LIMIT) {
    diff = diff.slice(0, DIFF_LIMIT);
    cut = `\nThe diff is cut at ${DIFF_LIMIT} characters; the compare link has all of it.\n`;
  }
  return [
    `The weekly upstream check found that \`${skill.skill}\` changed upstream. This PR applies the change to \`inventory/skills/${skill.skill}/\`.`,
    '',
    `- Source: \`${source}\`, path \`${skill.path}\``,
    `- Commit: ${commit(skill.pinned)} → ${commit(latest)} ([compare](https://github.com/${repo}/compare/${skill.pinned}...${latest}))`,
    `- Licence: ${license}`,
    `- Version: ${version}. A patch bump by default; if the skill's behaviour changed, run \`node bin/cli.js skill set-version ${skill.skill} <next minor>\` on this branch.`,
    `- "Modified by Skill Forge" markers moved to \`${short(latest)}\`: ${result.markers}`,
    '',
    '## Changed files',
    '',
    '| Change | File |',
    '|---|---|',
    ...files.map((f) => `| ${f.change} | \`${f.file}\` |`),
    '',
    '## Before merging',
    '',
    notes.length ? notes.map((n) => `- [ ] ${n}`).join('\n') : '- Nothing flagged. Read the diff below.',
    '',
    `Merging moves \`upstream.commit\` to \`${short(latest)}\`; the next weekly check compares from there.`,
    '',
    '## Upstream diff',
    '',
    `\`\`\`\n${result.stat.trimEnd()}\n\`\`\``,
    '',
    fenced(diff),
    cut
  ].join('\n');
}

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (result.status !== 0) throw new Error(`${cmd} ${args.slice(0, 2).join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`);
  return result.stdout;
}

function openPrExists(repoSlug, branch) {
  const owner = repoSlug.split('/')[0];
  const out = run('gh', ['api', `repos/${repoSlug}/pulls?state=open&head=${owner}:${branch}`]);
  return JSON.parse(out).length > 0;
}

function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const repoDir = process.cwd();
  const baseBranch = process.env.BASE_BRANCH || 'dev';
  const repoSlug = process.env.GITHUB_REPOSITORY;
  if (!dryRun && !repoSlug) throw new Error('GITHUB_REPOSITORY is not set');
  const base = git(['rev-parse', 'HEAD'], repoDir).trim();
  const registryPath = path.join(repoDir, 'registry.json');
  const readRegistry = () => JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  const noticeText = fs.existsSync(path.join(repoDir, 'NOTICE')) ? fs.readFileSync(path.join(repoDir, 'NOTICE'), 'utf8') : '';

  const report = checkUpstream(readRegistry());
  const summary = ['# Upstream skill check', ''];
  let failed = false;

  for (const source of report.sources) {
    if (source.error) {
      summary.push(`- \`${source.source}\`: not checked (${source.error})`);
      failed = true;
      continue;
    }
    const current = source.skills.filter((s) => s.status === 'current').length;
    summary.push(`- \`${source.source}\` at \`${source.latest.slice(0, 7)}\`: ${current} of ${source.skills.length} skills current`);
    for (const skill of source.skills) {
      if (skill.status === 'error') {
        summary.push(`  - ${skill.skill}: not checked (${skill.error})`);
        failed = true;
      } else if (skill.status === 'removed') {
        summary.push(`  - ${skill.skill}: \`${skill.path}\` no longer exists upstream; no PR, decide by hand`);
      }
      if (skill.status !== 'changed') continue;

      const branch = `skf-upstream/${skill.skill}`;
      try {
        if (!dryRun && openPrExists(repoSlug, branch)) {
          summary.push(`  - ${skill.skill}: changed; an update PR is already open`);
          continue;
        }
        git(['checkout', '--quiet', '-B', branch, base], repoDir);
        const registry = readRegistry();
        const entry = registry.skills.find((s) => s.name === skill.skill && s.upstream);
        const result = updateSkill({ repoDir, url: githubUrl(source.source.replace(/^github:/, '')), skill, dest: entry.path, latest: source.latest, noticeText });

        entry.upstream.commit = source.latest;
        fs.writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`);
        const extraNotes = [];
        const bump = spawnSync(process.execPath, ['bin/cli.js', 'skill', 'bump', skill.skill, '--json'], { cwd: repoDir, encoding: 'utf8' });
        let version = `${entry.version} (bump failed)`;
        try {
          const out = JSON.parse(bump.stdout);
          version = `${out.previousVersion} → ${out.version}`;
          for (const e of out.errors || []) extraNotes.push(`validate: ${e}`);
        } catch {
          extraNotes.push(`\`skf skill bump\` failed: ${(bump.stderr || bump.stdout).trim().slice(0, 500)}`);
        }
        if (bump.status !== 0 && !extraNotes.length) extraNotes.push('`skf skill bump` exited non-zero. Run `node bin/cli.js validate` on this branch.');

        const body = prBody({ source: source.source, skill, latest: source.latest, files: skill.files, version, license: entry.upstream.license, result, extraNotes });
        const draft = result.conflicts.length > 0 || extraNotes.length > 0;
        git(['add', '-A', '--', entry.path, 'registry.json', 'registry-lock.json', 'registry-versions.json'], repoDir);
        git(['commit', '--quiet', '-m', `Update ${skill.skill} from upstream ${source.latest.slice(0, 7)}`], repoDir);

        if (dryRun) {
          console.log(`--- ${branch}${draft ? ' (draft)' : ''}\n${body}`);
        } else {
          git(['push', '--quiet', '--force', 'origin', `HEAD:refs/heads/${branch}`], repoDir);
          const bodyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skf-pr-')), 'body.md');
          fs.writeFileSync(bodyFile, body);
          const pr = JSON.parse(run('gh', ['api', `repos/${repoSlug}/pulls`, '-X', 'POST',
            '-f', `title=Update ${skill.skill} from upstream ${source.latest.slice(0, 7)}`,
            '-f', `head=${branch}`, '-f', `base=${baseBranch}`, '-F', `draft=${draft}`, '-F', `body=@${bodyFile}`]));
          // A PR opened with GITHUB_TOKEN starts no pull_request run, so start the required
          // light check on its branch by hand (ci.yml runs light on workflow_dispatch).
          run('gh', ['api', `repos/${repoSlug}/actions/workflows/ci.yml/dispatches`, '-X', 'POST', '-f', `ref=${branch}`]);
          summary.push(`  - ${skill.skill}: changed; opened ${pr.html_url}${draft ? ' (draft)' : ''}`);
          continue;
        }
        summary.push(`  - ${skill.skill}: changed; PR prepared${draft ? ' (draft)' : ''}`);
      } catch (e) {
        summary.push(`  - ${skill.skill}: changed; update failed (${e.message})`);
        failed = true;
      } finally {
        git(['reset', '--quiet', '--hard'], repoDir);
        git(['checkout', '--quiet', '--detach', base], repoDir);
      }
    }
  }
  for (const u of report.unchecked) summary.push(`- ${u.skill}: not checked, ${u.reason}`);

  const text = `${summary.join('\n')}\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  return failed ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
