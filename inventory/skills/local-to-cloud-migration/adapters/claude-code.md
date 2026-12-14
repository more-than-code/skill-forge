# Adapter: Claude Code with Claude Projects

Fills two roles in the core: the **agent harness** (Claude Code on the machine, with the Claude
app) and the **cloud workspace** (a Claude Project: its threads, Project files, Project memory,
Project instructions and environment setup). Read it with the core [SKILL.md](../SKILL.md); the
steps and rules there still apply.

## Sessions and confirmation

| Session | Notes |
|---|---|
| Local Claude Code session on the machine | Steps 1, 2, 3, 5; the owner opens a Project thread for step 4 |
| Project thread plus a Remote Control session (a Claude Code session the thread starts on the owner's machine, which runs with the owner's tools and credentials and reports back) | Every step. In a thread that hosts a Remote Control session, the owner's own message in that thread reaches the Remote Control session and counts as given directly; an answer relayed or quoted by another session (the Project's coordinator, another thread) does not, and the machine's permission check refuses it even for a reversible step |
| Project thread with folder access only (it reads and writes files in folders the owner shared, but runs no commands there) | Step 1 by reading files, and step 4. Folder access is the "shared folder access" path in step 3: the thread reads staged files with its device staging tool |
| Project thread with folder access and a device shell (`device_bash`) | The shell runs in a Linux VM on the owner's machine with the shared folders mounted, not on the machine itself: the core's "mounted in a shell that is not the machine" row. `git` and file audits work against the mounted clones. `lsof`, `ss`, `ps` and `docker ps` list only the VM's own processes and proxies, and its network goes through its own proxy, so it reaches neither the machine's `127.0.0.1` (a local database, `pg_dump`) nor every destination. Report running things, local databases, containers, the Claude app's sessions and scheduled tasks, and every network move as **not run** and start a Remote Control session for them |

**The secrets scanner on a Remote Control session.** The skill, and its fallback scanner
`scripts/secret-scan.mjs`, sit in the thread's container, not on the machine, and the machine
session rightly refuses to download and run code that a relayed brief names. So before step 3
reaches a machine without `gitleaks`, the thread asks the owner to pick one, in their own
message in the thread (which the Remote Control session receives as given directly):

1. **Fetch the fallback at a pinned commit.** The thread shows the exact command and the
   file's SHA-256 from its own copy (`shasum -a 256`, on Linux `sha256sum`). The commit is the
   one its copy came from: `ref` in the `.skf-session-install` file in the skill's folder (where
   the thread loaded it) for a session install, otherwise `ref` in
   `~/.claude/skill-forge/state.json` (the registry commit the thread installed from).

   ```bash
   d=$(mktemp -d) && curl -fsSL -o "$d/secret-scan.mjs" \
     https://raw.githubusercontent.com/more-than-code/skill-forge/<commit>/inventory/skills/local-to-cloud-migration/scripts/secret-scan.mjs \
     && shasum -a 256 "$d/secret-scan.mjs"
   ```

   The machine session runs it only if the hash matches the one the owner saw; on a mismatch it
   stops and reports. Then `node "$d/secret-scan.mjs" ...` as the core says, and the scan report
   names this scanner and the commit.
2. **Install `gitleaks`** once, the core's setup step (`brew install gitleaks` on a Mac), and
   scan with it.

Until one of them runs, the scan is **not run** and the line is not cleared. The machine
session's own grep or ripgrep pattern scan is never a stand-in (core step 3), however close
its patterns look.

## Where things live

- **Session data**: `~/.claude/projects/` (on Windows `%USERPROFILE%\.claude\projects\`, or under
  `CLAUDE_CONFIG_DIR` when set) has one folder per working directory, named after the path with
  every non-alphanumeric character turned into `-`. Folder names can collide, so take a folder
  only when the `cwd` recorded in its `*.jsonl` lines is inside the scope. Each folder holds
  session transcripts and may hold `memory/`. A folder whose recorded `cwd` no longer exists (a
  removed worktree), or an empty one, is regenerable.
- **App sessions**: list them from the Claude app's session list (or its sessions tool, where the
  session has one), not only from `lsof` or `ps`: every session whose folder is in the scope,
  active or archived, with any Remote Control client attached. They keep listing after the
  delete with their history gone, so the plan archives them (step 5).
- **Scheduled tasks**: the Claude app's local scheduled tasks (its scheduled-tasks list, or
  `~/.claude/scheduled-tasks/`).
- **Machine-level setup** (read-only, never deleted): `~/.claude/CLAUDE.md`, `skills/`,
  `agents/`, settings and hooks. Never read values from `settings*.json`, `.mcp.json` or `env`
  blocks; name them only.
- **Working-folder delete refusal**: Claude Code refuses `rm -rf` on any folder the session has
  used as its working directory, and no permission rule can approve it. Hence the core's "never
  `cd` into a scoped folder".
- **Generated skill copies** left out of the WIP snapshot: Skill Forge's `.agents/skills/` and
  `.claude/skills/` copies, and any other folder the repo's `skill-forge.json` marks
  `"generated"`; a skill the profile lists under `skills.local` is the repo's own, keep it. Add
  `':(exclude).agents/skills' ':(exclude).claude/skills'` to the snapshot's `excl` list.

## The cloud workspace: a Claude Project

- **Files**: Project files. **Memory**: Project memory; propose each entry with its source.
- **Instructions and setup**: `claude-project-steward` drafts the Project instructions and the
  environment setup the owner applies, from what step 2 hands it. Sort docs the way the steward
  sorts Project instructions (its shared versus project-specific split, `D-context-sort`). A
  rule or skill for many projects becomes a Skill Forge item for the home rules.
- **Archiving sessions** (step 5): where the app lets the session archive sessions, it may
  archive the product's sessions on the owner's word. Auto mode may refuse that call, and a
  session with a Remote Control client attached will not archive: then ask the owner to archive
  it from the sidebar.

## Afterwards

Run `node ~/.claude/skill-forge/skf-cloud.mjs doctor` in a Project thread on each repo from the
audit: it reports lines in a repo's instructions that only the old machine can follow.

**Installing this skill on the machine**: when the machine's `skf` is linked to a local Skill
Forge checkout (`npm link`), fast-forward that checkout first, or the install gets the old
version.
