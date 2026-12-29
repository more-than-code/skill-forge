# Hide unneeded skills from a Project's threads (spec)

Status: PARKED by Joe 2026-11-30 (not a priority: the account is down to 9 built-in skills, about 1,900 tokens; revisit if skills pile up again). Tracked as DD DEF-20261130-hide-unneeded-skills-per-project-skillov-sgu5 (P3). Tier 3: it adds a setup-script declaration variable, makes
`bin/skf-cloud.mjs` write a new key in `~/.claude/settings.json`, and adds a `state.json` field.
No code yet.

## Problem

Every skill a session can use puts its name and description into the context of every
session up front. A Project thread lists account skills (synced from claude.ai into
`~/.claude/skills/synced/<bucket>/`, shown as `anthropic-skills:<name>`), plugin skills and the
skills bundled with Claude Code, next to the ones Skill Forge installs from repo declarations.
In this Project on 2026-11-30 the 14 synced account skills alone cost about 2,450 tokens per
session (description characters / 4); bundled skills such as `claude-api` and `dataviz` add more.
Doctor's `D-connectors-unchecked` note (PR #45) already reports unused account and plugin skills,
but nothing can act on the report except the owner switching skills off for the whole account.

## What was tested (2026-11-30, Claude Code 2.1.332, Project thread)

Each case ran a fresh headless `claude -p` session in the thread's container and read its
`system/init` skill list and the model's own view of its listing. All changes were reverted
and the original listing (50 skills) confirmed afterwards.

| Method | Removed from listing? | Blocks invoking? | Notes |
|---|---|---|---|
| `skillOverrides` in `~/.claude/settings.json`, value `"off"` | Yes | Yes | Works for synced account skills (key `anthropic-skills:pdf` or bare `xlsx` both work), `~/.claude/skills` skills and bundled skills. |
| `skillOverrides` value `"name-only"` | Name stays, description gone | No | Cheap middle ground (a few tokens). |
| `skillOverrides` value `"user-invocable-only"` | Yes (hidden from the model) | Model: yes | Keeps `/name` for a person typing it. |
| `permissions.deny: ["Skill(<name>)"]` | No | Yes | Saves no context; the agent still sees and may try the skill. |
| Moving a synced skill folder out of `~/.claude/skills/synced/` | Yes | — | Edits the account cache. The host re-syncs that folder at every thread start, so it would have to be redone each thread; it did not come back within a few minutes mid-session. |
| `disableBundledSkills` | Bundled only | — | All or nothing; not per skill. |

Timing:

- Mid-session, a new `skillOverrides` entry blocks invoking at once (the live Skill tool refused
  with "disabled for model invocation in skillOverrides settings"), but the listing already in the
  session's context stays. The context saving starts with the next session.
- A SessionStart hook that writes `skillOverrides` takes effect for that same session's listing
  (tested in headless mode; still to confirm at a real thread start).
- `~/.claude/settings.json` is part of the environment snapshot, so an entry written by setup
  survives into every thread; nothing re-syncs it.

`skillOverrides` is scoping, not a boundary: the agent can edit the file.

## Goal

A Project hides the account, plugin and bundled skills its threads never use, from every thread,
without the owner changing account-wide settings and without touching the account skills.

## Ownership

- **Doctor reports.** `CONNECTORS_PROMPT` already asks the agent for unused account and plugin
  skills with a token estimate. Its fix text adds: "or hide them in this Project only with an
  `SKF_SKILLS_HIDE` line (the steward drafts it)". Doctor itself cannot see the listing (bundled
  and plugin skills are not on disk), so judging "unused" stays with the agent.
- **Steward recommends.** When doctor's note lists unused skills, the steward drafts the
  `SKF_SKILLS_HIDE` line for the setup script and the owner pastes it, like every other
  setup-script line. It never hides a skill the Project's repos declare or the steward itself.
- **skf-cloud applies.** `install` (setup) and `install --refresh` (thread start) write one
  `skillOverrides` entry `"off"` per listed name, and remove entries it wrote earlier that are no
  longer listed.

## Changes

1. Setup-script declaration `SKF_SKILLS_HIDE`: space-separated skill names as the listing shows
   them (`anthropic-skills:morning claude-api`). Unset or empty means hide nothing. Names are
   checked against `^[A-Za-z0-9:_.-]{1,128}$`; others are reported and skipped.
2. `install` and `install --refresh` merge `skillOverrides` into `~/.claude/settings.json`,
   keeping every other key and any override the owner wrote by hand. A name that a repo declares,
   that `SKF_SKILLS` installs, or that is `claude-project-steward` is skipped and recorded in
   `skipped` with reason `declared`.
3. `state.json` gains optional `hiddenSkills: [names]`, the entries skf-cloud wrote. Refresh
   removes only those. An older `state.json` without it means nothing was hidden.
4. Doctor JSON gains `hiddenSkills` (additive, no `version` bump) and a note
   `D-skill-hide-declared` when a hidden name is also declared (fix: drop it from the line).
   `CONNECTORS_PROMPT` gets the extra fix text above.
5. Steward: one paragraph on drafting the line from doctor's note.

## Contract diff

| Interface | Before | After |
|---|---|---|
| Declaration variables | `SKF_SKILLS`, `SKF_DEFAULT_SKILLS`, … | adds optional `SKF_SKILLS_HIDE` |
| `~/.claude/settings.json` | skf-cloud writes the refresh hook only | also writes `skillOverrides` entries it owns |
| `state.json` | no `hiddenSkills` | optional `hiddenSkills` |
| Doctor JSON | no `hiddenSkills` | optional `hiddenSkills`; new note id `D-skill-hide-declared` |

Backward compatible: without the variable nothing changes, and older scripts ignore the new field.

## Alternatives rejected

- `permissions.deny` Skill rules: no context saving.
- Deleting or moving synced folders: edits the account cache and is undone at every thread start.
- Hiding every skill not declared, automatically: "unused" needs judgment (harness skills such as
  `docs` or `artifact-design` are used by the system itself), so a person approves the list.
- Per-repo declaration in `skill-forge.json`: hiding is about the Project's threads, which span
  repos; a multi-repo thread would need a union rule. The setup script is already per Project.

## Tests

- Unit: merge keeps other settings keys and owner-written overrides; refresh removes only
  `hiddenSkills`; declared names skipped; bad names rejected; empty variable removes all owned
  entries; old `state.json` without the field.
- Doctor: `hiddenSkills` in JSON; `D-skill-hide-declared`.
- Live: a new thread with `SKF_SKILLS_HIDE="anthropic-skills:morning"` does not list it; removing
  the line and starting another thread lists it again.

## Rollback

Delete the `SKF_SKILLS_HIDE` line (or set it empty) and start a thread: refresh removes the
entries it owns. By hand: delete the `skillOverrides` key from `~/.claude/settings.json`.

## Later, not in this spec

- A thread switching a hidden skill back on for itself (removing the entry lets it invoke by
  name at once, but the listing only returns next session).
- `"name-only"` as a per-name mode, if some skills should stay discoverable.
