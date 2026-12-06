# Token usage for the Defect Drainer item a thread resolves

> **Retired 2026-12-06** (spec [#109](https://github.com/more-than-code/skill-forge/issues/109), amendment 5). A
> live probe in a Project thread showed that auto mode denies a Defect Drainer call a hook has changed, so this
> transport cannot work in threads, and Joe then dropped task-level token usage ("token usage could be skipped
> now"). Install and refresh no longer write the hook and remove one an older setup wrote; `usage --hook` answers
> nothing and exits 0 until then; `usage --item`, `SKF_USAGE` and the `D-usage-hook-missing` / `D-usage-failed`
> findings are gone. Defect Drainer keeps recording the skills used per task stage; SKF Cloud keeps its own usage
> stats ([CLOUD-USAGE.md](CLOUD-USAGE.md)). The text below is the design as it was.

Spec: [issue #79](https://github.com/more-than-code/skill-forge/issues/79), approved by Joe on 2026-11-30.
Tracked as Skill Forge DD `9ro0`, with `lm4w` folded in. The Defect Drainer side is DD `dabg` (run records) and `87v3`
(skills-used timeline). Status: built, **off by default** until DD's resolving tools accept the `usage` field.

## What it does

When an interactive session works a Defect Drainer item, the call that resolves the item (`submit_fix`,
`resolve_defect`, or `update_defect` with status `wontfix`) gets an extra `usage` field. That field holds the round's
exact token usage, read from the session transcript. The agent counts and copies nothing. DD stores the field as the
round's run record and works out USD from a price table when it reads the record. USD is never stored.

## How

- **Hook:** `install` and `install --refresh` add one `PreToolUse` entry to `~/.claude/settings.json`. Its matcher is
  `^mcp__[Dd]efect[_-]?[Dd]rainer__(submit_fix|resolve_defect|update_defect)$`, its command is
  `node "$HOME/.claude/skill-forge/skf-cloud.mjs" usage --hook`, and its timeout is 5 s. The refresh adds or removes the
  entry from main's script, so existing Projects follow without a rebuild.
  The entry is written only while `~/.claude/skill-forge/skf-cloud.mjs`, the copy it runs, has the usage mode; after a
  failed refresh an older copy would answer `usage --hook` with exit 2, which blocks the call, so the entry is removed.
- **Interactive sessions only:** the hook acts only when `CLAUDE_CODE_ENTRYPOINT` is on an allowlist, which today is
  `remote_projects` (Claude Project threads, checked live). Headless runs such as `claude -p` and the SDK, and any
  unknown value, are left alone, because the program that started them collects usage itself. Other interactive values
  (cloud sessions, terminal, IDE) are added after a live check.
- **Window:** from this session's latest `claim_defect` of the item to now. The window instead starts at the
  session's first record when no other item was claimed in this session before this one, which covers a thread started
  for this item. Turns inside another item's claim are left out.
- **Turns:** one row per model call, de-duplicated by `message.id`, because the transcript repeats a call's usage on
  each content-block line. Each row has `at`, `model`, `effort` (the per-turn effort, when the transcript has it),
  `sidechain` (for turns from the session's `subagents/*.jsonl`), and token counts: `in`, `out`, `cache_w_5m`,
  `cache_w_1h` and `cache_r`.
- **Stage:** taken from stage marks, which are an explicit `stage` argument on DD calls and the dated
  `- <at> r<n> <stage> ...` entries of the defect-drainer-workflow timeline in their text. A turn belongs to the latest
  mark at or before it. Turns before the first mark are `diagnose`. With no marks at all, a turn's stage is `null`.
- **Skills:** the `Skill` tool calls in the window, with versions from `state.json`. The agent still writes each
  skill's purpose.
- **Payload:** `{ v: 1, source: "transcript", harness: "skf@<sha>", session, window: { start, end, start_rule },
  turns, skills }`. Above 64 KB, the rows become sums per stage, model, effort and sidechain, and the payload carries
  `summarized: true`. The payload is metadata only: it never holds prompt, response or tool-input text.

## Failure handling

The hook never approves, denies or blocks a call, and it changes no field other than adding `usage`. On any error it
prints nothing, so the call goes through unchanged, and it writes one line to `~/.claude/skill-forge/usage.log` with
the time, the item and the reason. In these cases it sends nothing and logs nothing:

- an item claimed elsewhere (for example, resolved after a merge in another thread);
- a call that already carries `usage`.

If an earlier resolving call of the same item in this window failed, the hook sends the retry without usage and logs
it. This avoids a loop when DD or the permission check refuses the field.

Doctor reports two findings:

- `D-usage-hook-missing`: the hook is on but missing from the thread's settings.
- `D-usage-failed`: the log has lines. The finding gives their count and the last reason.

## Switches

| Where | Value | Effect |
|---|---|---|
| Setup script | `export SKF_USAGE=1` | on for this Project (recorded in `state.json` `usage`) |
| Setup script | `export SKF_USAGE=0` | off; removes the hook |
| Thread environment | `SKF_USAGE=0` | off for that environment, even if the setup chose on |
| none | (unset) | the release default: **off** until DD accepts the field |

Run `node ~/.claude/skill-forge/skf-cloud.mjs usage --item <defect id> [--json]` to see what the hook would send now.
It is read-only.

## Before turning it on

1. DD ships `dabg` requirements 1 to 5 (the issue lists them).
2. Run a live probe in a thread with `SKF_USAGE=1`. It checks that the hook fires for the connector tool and that
   `updatedInput` reaches DD. The hooks docs say auto mode may deny a changed call when the hook gives no
   `permissionDecision`. This hook deliberately gives none, so it never widens permissions. If the changed call is
   denied, the retry goes without usage (see above), and the fallback in the spec applies: the hook hands the agent
   the record to send.
3. Flip `USAGE_DEFAULT` in a release.

**Probe result (2026-12-06, Project thread, auto mode):** the hook fires for DD connector tools, but a `PreToolUse`
answer with `updatedInput` on a DD call was denied by the auto-mode classifier (reason: self-modification), so the
call never reached DD. This transport does not work in threads as built, and `USAGE_DEFAULT` stays off until the
owner picks the fallback (spec #109).
