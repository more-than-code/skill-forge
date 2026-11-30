# Show a thread's skills at start (spec)

Status: draft, waiting for Joe's approval. It is Tier 3 because it changes what the user-level
SessionStart hook outputs (`install --refresh --hook`). It builds on `docs/THREAD-REFRESH.md`.

## Problem

Users can't see which skills a Project or a thread uses. The refresh hook already installs
missing declared skills at thread start, but nobody ever sees its report. A Project thread
recorded the notice from 2026-11-30 07:02 UTC ("refreshed 658baf1 -> 8870678 …
skill-forge-import new -> 0.1.0") only as a hook `systemMessage`. Neither the user nor the
agent saw it. A thread only shows its agent's own messages, and a `systemMessage` never
reaches the agent's context.

## Design rule (Joe, 2026-11-30)

The hook does mechanical jobs only:

- check installs for staleness;
- install skills the repos already declare but that are missing;
- report what is in use.

Adding a new skill, one that no repo declares yet, happens only from a prompt. The user
asks, and a Skill Forge skill (`claude-project-steward`, `skill-forge-import`) finds it,
proposes it and installs it. The hook never suggests or installs a skill on its own.

## What a hook can do

A SessionStart hook can't ask the user anything or pause the thread. It can do two things:

- show a `systemMessage`, which is a CLI interface line and is invisible in Project threads;
- add `hookSpecificOutput.additionalContext`, which the agent reads.

So the hook tells the agent, and the agent tells the user in its first reply.

## Changes

1. In `install --refresh --hook`, after the refresh, whatever its result (`current`,
   `updated` or `failed`), build a short skills summary from local files only (`state.json`
   and the cloned repos' `skill-forge.json`; no network, no extra time budget):
   - `Skills in use: <repo>: name version, …; <repo>: …; environment: name version, …`
   - `Declared but not installed: <name> (<reason>)`, using the reasons doctor already
     records in `state.skipped` and `state.failed`. Workstation-only skips are left out:
     they are not installed in threads by design.
   - A closing instruction to the agent: "If a Declared but not installed line is present,
     tell the user in your first reply which skills are missing and why. Otherwise say
     nothing about skills unless asked." Skills that are installed fine, including ones
     updated or newly installed at this start, are never mentioned unprompted.
     (Joe, 2026-11-30: mention only skills still missing or that could not install.)
2. Print it as `hookSpecificOutput.additionalContext` (with `hookEventName: "SessionStart"`,
   and `reloadSkills: true` as today when something changed). Keep `systemMessage` too, so
   CLI sessions still show the notice.
3. Never add a suggestion. The summary names only what the manifests declare and what is
   installed.

## Contracts preserved

- Hook text and bootstrap are unchanged. The bootstrap already forwards any JSON with
  `hookSpecificOutput`, so the change reaches existing Projects through main's script.
- `state.json`, the doctor JSON, the declaration variables and the manifests are unchanged.
- The refresh's own behaviour (what it updates and keeps) is unchanged.
- It still always exits 0, and the summary is best effort: if building it throws, the hook
  output stays as it is today.

## Acceptance criteria

1. When every declared skill is installed (including ones updated or added at this start),
   the agent's context holds one `Skills in use` line and the thread shows nothing about
   skills unless the user asks.
2. When a declared skill is still missing or couldn't be installed, the agent's first reply
   names it with the reason.
3. The hook never names a skill that no repo or environment declares.
4. The hook's total time is unchanged within noise (local reads only).

## Tests

Unit tests for the summary builder: nothing changed, something updated, a declared skill
skipped as not in the registry, a workstation-only skip left out, and an unreadable manifest
that doesn't break the output. Hook-output tests for `current`, `updated` and `failed`.
After release, one live check in a fresh thread.

## Rollback

Revert the commit on main. The next thread start runs the old script, and no state needs
cleaning up.
