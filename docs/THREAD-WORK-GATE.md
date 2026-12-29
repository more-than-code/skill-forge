# Work gate: changes need a Defect Drainer item and stage

Spec: [issue #109](https://github.com/more-than-code/skill-forge/issues/109), approved by Joe on 2026-12-06 with the
recommended answer to all six decisions. Tracked as Skill Forge DD `e6wm`. The Defect Drainer side (stage-level claims,
usage on every work call, the task total) is DD requirement `ftfc`, built by the Defect Drainer Project.

Status: Phase 3 built, **off by default**. A Project turns it on in SKF Cloud or with its environment; `warn` comes first, then `block`
after a week of `warn` with no false warning left unexplained (Phase 4). Until DD ships stage claims (`ftfc`), today's
item claim counts as an active item with no stage.

## What it does

In an interactive session, a changing action needs an active Defect Drainer item: one the session claimed, with a DD
call on it in the last 4 hours (DD lets a claim lapse after that). One claim at a time: claiming another item makes
that one the active item.

Changing actions:

- `Edit`, `Write`, `MultiEdit` and `NotebookEdit` on a file inside a git checkout (a folder on the way up holds `.git`);
- `Bash` that runs `git commit`, `git push`, `git merge` or `git tag` (not `git tag` alone or `-l`/`--list`, and not
  `git merge-base`, `git merge-tree` or `git merge-file`, which read or work outside the branch);
- `Bash` that runs `gh pr create`, `gh pr merge`, or `gh api` that creates a PR (`.../pulls` with `-f`/`-F`/`--input`
  or `-X POST`) or merges one (`.../pulls/<n>/merge`, `.../pulls/<n>/ccr/auto_merge`);
- `Bash` that changes a repository itself: `gh repo rename`, `delete`, `archive`, `unarchive`, `edit` or `transfer`,
  or `gh api` with `-X PATCH` or `-X DELETE` on `repos/<owner>/<name>` (rename, default branch, visibility, archive,
  delete) or a write to `repos/<owner>/<name>/transfer` (DD `1lsu`);
- an MCP tool named `..._create_pull_request` or `..._merge_pull_request`.

Text a command feeds through a heredoc (`<<EOF` ... `EOF`) is not read as commands, so a report or commit message that
names `git push` does not trigger the gate. A heredoc still counts when its line runs `bash`, `sh`, `zsh`, `dash` or
`ssh` (`bash <<EOF`, `cat <<EOF | sh`, `ssh host <<EOF`), because a shell runs the text.

Everything else is free: reads, searches, questions, research, DD calls, GitHub issues and comments, memory, project
files and the scratchpad. A shell write that is not a commit is not caught; the commit and push are the choke point.
The gate guards against forgetting; it is not a security boundary.

## Where it runs: cloud threads only

`skf-cloud install` writes the hooks into the cloud environment's `~/.claude/settings.json`, so the gate runs only in
Claude Project threads and cloud sessions whose project or environment sets it. A Remote Control
session or a local Claude Code session runs on the owner's machine, where nothing installs the gate: work there is
checked only by the rule text ("work items first", core §13), which local sessions load from `~/.claude/CLAUDE.md` or
the repo's `AGENTS.md`. A coordinator that sends fix or feature work into such a session finds or files the item first
and names it in the message (steward coordinator block, work-items line). A local gate would need its own requirement.

## Modes

| Mode | Unclaimed change |
|---|---|
| `off` (release default) | nothing; the hooks are removed |
| `warn` | goes through; the agent gets added context telling it to claim now and tell the owner; `work.log` gains a line |
| `block` | denied with the reason below; `work.log` gains a line |

The block reason the agent sees:

> No active Defect Drainer item and stage in this session, so `<change>` is stopped. Find or file the item
> (list_defects, report_defect, project `<id>`) and claim it with its stage, then retry. Reads and research need no
> claim. If Defect Drainer is unreachable or the owner waived it: `node ~/.claude/skill-forge/skf-cloud.mjs work
> --waive "<reason>"`, and say so in your reply.

A lapsed claim gets "call get_claim_status, and claim it again if it lapsed" instead.

## Settings

| Where | Setting | Effect |
|---|---|---|
| SKF Cloud Project page, Thread settings | Work item reminder, and the Defect Drainer project id (`update_project` `work_gate`, `dd_project_id`) | each wins over the rows below when it is set, from the next thread start (issue #264); "off" is a setting |
| Setup script | `export SKF_WORK_GATE=warn` (or `block`, `off`) | the mode, recorded in `state.json` `work.gate` |
| Setup script | `export SKF_DD_PROJECT=prj_...` | the Project's DD project, recorded in `state.json` `work.ddProject`; without it the gate is off |
| Thread environment | `SKF_WORK_GATE`, `SKF_DD_PROJECT` | override the recorded values; `SKF_WORK_GATE=off` turns it off there |
| SKF Cloud Project or a repo's `skill-forge.json` | rule `work-items-first` off ([RULES.md](RULES.md)) | the gate is quiet: the rule it enforces does not apply, so the hooks are removed and `work --status` says `quiet (rule work-items-first is off)` (JSON `ruleOff`) |

Rollback: the reminder set to Off in SKF Cloud, `SKF_WORK_GATE=off` in the environment where the project sets nothing, or the release default. The thread-start refresh removes the hooks.

## How

- **Hooks:** `install` and `install --refresh` add a `PreToolUse` entry (matcher
  `^(Edit|Write|MultiEdit|NotebookEdit|Bash)$|^mcp__.+__(create_pull_request|merge_pull_request)$`) and a
  `PostToolUse` entry (matcher `^mcp__[Dd]efect[_-]?[Dd]rainer__.+$`), both running
  `node "$HOME/.claude/skill-forge/skf-cloud.mjs" work --hook` with a 5 s timeout. They are written only while the kept
  copy of the script has the work mode, because an older copy would exit 2 on `work --hook`, which blocks the call.
  Every other hook in the file stays as written.
- **Work state:** `~/.claude/skill-forge/work/<session>.json` holds the active item, its stage, the claim time, the
  last DD call and any waiver. The `PostToolUse` hook updates it after each DD call that went through: `claim_defect`
  sets the item (claiming the same item again keeps its stage and start); `report_progress`, `attach_evidence`,
  `submit_fix`, `request_verify` and `get_claim_status` on it keep it fresh, and a `stage` argument moves it;
  `release_defect`, `resolve_defect` and `update_defect` with `wontfix` end it. A parked fix (`submit_fix`) stays
  active. The claim token is never stored. The file is a cache: when it is missing or unreadable, the transcript's DD
  calls rebuild it.
- **Subagents:** their hook events carry the parent's `session_id` (checked live), so they follow the parent's claim.
- **Interactive sessions only:** the same `CLAUDE_CODE_ENTRYPOINT` allowlist as the usage hook
  ([THREAD-USAGE.md](THREAD-USAGE.md)). Headless runs such as the DD worker are never gated.
- **Fail open:** any error (bad input, an unwritable folder, an unreadable transcript) lets the call through and logs an
  `error` line.

## Commands

- `skf-cloud.mjs work --status [--json]`: the mode, DD project, whether the hooks are present, and this session's
  active item and waiver (`CLAUDE_CODE_SESSION_ID`).
- `skf-cloud.mjs work --waive "<reason>"`: lifts the gate for this session only, logged with its reason. For a DD
  outage, a missing connector, or the owner's own word. The agent says so in its reply.

## Visibility

Hook output never reaches the owner in a thread, so the agent is told to say it. `work.log` keeps one line per
unclaimed change, block, waiver and hook error (time, session, kind, a short reason; no content; capped at 256 KB).
Doctor reports:

- `D-work-hook-missing`: the gate is on but the hooks are missing from the thread's settings.
- `D-work-ungated`: unclaimed changes or blocks in `work.log`, with the count and the last one.
- `D-work-waived`: waivers in `work.log`.

## Live checks (2026-12-06, in a Project thread, auto mode)

- Hooks added to `~/.claude/settings.json` mid-session apply at once.
- `PreToolUse` and `PostToolUse` fire for `Bash`, edits and DD connector tools; a deny reason and added context (from
  either event) reach the agent and its subagents.
- The `PostToolUse` hook read the real `claim_defect` and `report_progress` results, rebuilt the work file from the
  transcript, and in `warn` gave the context line and the log line for an unclaimed `git push`.

## Not yet built

- Rule text (core §13, cloud §9) and defect-drainer-workflow 0.4.0: they ask reviewer and release threads to claim
  their stage, which needs DD `ftfc`.
- The thread-start line naming earlier unclaimed changes: doctor and the in-turn context carry it for now.
- Usage sent as deltas on every DD work call: waits on the usage transport, because the Phase 0 probe found that auto
  mode denies a DD call a hook changed ([THREAD-USAGE.md](THREAD-USAGE.md)).
