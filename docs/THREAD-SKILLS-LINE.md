# Show a thread's skills at start (spec)

Status: approved by Joe 2026-11-30 ("Yes, including the skills which are still and cannot be updated."). It is Tier 3 because it changes what the user-level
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
   - `WARNING: skill <name> not installed: no published version fits (<who wants which range;
     versions available>).`, as the first lines after the heading, for each repo-declared skill
     whose ranges no published version satisfies, and `WARNING: skill <name> not updated; the
     copy loaded is <version>, outside the range (…)` when an older copy stays on disk. The
     closing instruction then asks the agent to tell the user and offer the fix: a PR that moves
     the range, or moving SKF_REF (spec #145, Joe 2026-12-14).
   - `Skills in use: <repo>: name version, …; <repo>: …; environment: name version, …`
     (`project: name version, …` for Project skills, [PROJECT-SKILLS.md](PROJECT-SKILLS.md))
   - `Not updated: <name> (<reason>)`: a declared skill that is installed but stayed at an
     older version: a range main no longer satisfies, a failed fetch or write (old copy kept),
     or an edited copy the refresh keeps whole. A failed refresh gives one line instead: it
     could not refresh, and skills stay at the snapshot's commit. (Joe added this case on
     2026-11-30.)
   - `Older than latest: <name> <version> (<repo> wants <range>; latest <version>)` for a skill
     installed from the version index because a repo's range asks for an older one
     (`state.json` `older`). Information only: it asks nothing of the agent (spec #145).
   - `Declared but not installed: <name> (<reason>)`, using the reasons doctor already
     records in `state.skipped` and `state.failed`. That includes a name from `SKF_SKILLS`
     (or a default skill) with no copy on disk, such as one the registry does not have.
     Workstation-only skips are left out: they are not installed in threads by design.
   - `Removed for this project: <name> (declared by <repos or environment>[; edited copy kept])`
     for each declared skill the project removed in SKF Cloud (`skipped` reason
     `project-excluded`, [PROJECT-SKILLS.md](PROJECT-SKILLS.md), spec issue #178, approved by
     Joe 2026-12-14). Not a problem: it asks the agent to tell the user nothing.
   - `Snapshot: <why>. Ask the user to save the setup script once unchanged (Project settings,
     Environment), which rebuilds the snapshot.` when the refresh failed, or when it had to
     catch up (`updated`) from a snapshot more than 7 days old. The age comes from the install
     line at the top of `~/skf-setup.log`. Every thread repeats the catch-up from the same
     snapshot inside one 10 s deadline, so a rebuild is the fix before that deadline is hit.
     (Issue #71, M2 option 1, approved by Joe 2026-11-30.)
   - `Retired: <name> (declared by <repos or environment>; <first 160 characters of the
     installed stub's description>)` for each declared skill the registry tags `retired`
     (`state.json` `retired`, recorded by install, top-up and refresh from the registry they
     already read). The closing instruction then also asks the agent to tell the user what
     replaces them and to offer the `claude-project-steward` migration, changing nothing until
     the user says yes. A declared name the registry no longer has (the stub deleted) gets the
     same offer. Once per thread, until the declaration changes; cloud threads only.
     (Issue #74, approved by Joe 2026-11-30.)
   - `Opt-in rules on: <name> <version> (<sources>); …` when any cloned repo, or the Project's
     list in SKF Cloud, switches an opt-in rule on and its file is installed (spec issue #142,
     approved by Joe 2026-12-14; Project rules: platform issue #50;
     [RULES.md](RULES.md)). The sources are `project`, then the repo names;
     nothing when none is. It tells the agent where a rule
     came from and asks nothing of it.
   - `Organization rules on: <organization>/<rule> <version> (in place of <public rule>); …` when the Project has
     any of its organization's own rules on and the file is installed (issue #259, approved by Joe 2026-12-28;
     [RULES.md](RULES.md#organization-rules)). A public rule replaced this way is not named under `Rules off`.
   - `Rules off: <name> (<source>); …` when a core rule is off in this thread, and `New rules to
     consider (off until set; rules chosen by <the Project or repo names>): <names>` when the rules are chosen and the registry has a rule with no setting
     (spec issue #157 revision 2, approved by Joe 2026-12-14; [RULES.md](RULES.md)). Sources:
     `project`, or the repo names. Nothing when neither applies; neither asks anything of the agent.
   - `Usage: <reason>. <fix>` when usage cannot reach SKF Cloud (spec issue #107, approved by
     Joe 2026-12-06): one of `SKF_CLOUD_URL` / `SKF_CLOUD_TOKEN` set without the other or
     malformed (`not sent to SKF Cloud`), or the thread-start install report failed (`not
     reaching SKF Cloud`: host not allowed, token refused, or another failure). This is the one
     exception to "no network": the report is awaited, one request with a 5 s cap, only while at
     least 10 s of the hook's 30 s budget are left; otherwise it runs detached and no line is
     added. The closing instruction then also asks the agent to tell the user in one sentence,
     with the fix. Nothing is stored in `state.json`.
   - `Usage: this environment's SKF Cloud ingest token expires on <date> (in <n> days); …` when
     that awaited install report's answer says the token expires within 30 days (`token.state`
     `expiring`, DD chkb). The closing instruction asks the agent to tell the user in one
     sentence, with the fix: a replacement token from the Console's Tokens page, pasted into the
     environment's settings. An expired token is refused (`401`), so it gets the `not reaching`
     line above. Nothing is stored in `state.json`.
   - A closing instruction to the agent: "If a Declared but not installed or Not updated line
     is present, tell the user in your first reply which skills are missing or could not be
     updated, and why. Otherwise do
     not list or report installed skills." Skills that are installed fine, including ones
     updated or newly installed at this start, are never mentioned unprompted.
     (Joe, 2026-11-30: mention only skills still missing or that could not install.)
     Until 2026-12-01 the all-clear said "say nothing about skills unless the user asks";
     it was reworded so it no longer silences the no-match question of the workflow rules
     (`docs/NO-MATCH-SKILL-PROMPT.md`, approved by Joe 2026-12-01).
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
   the agent's context holds one `Skills in use` line and the thread does not list or report
   installed skills.
2. When a declared skill is still missing, couldn't be installed, or is installed but couldn't
   be updated, the agent's first reply names it with the reason.
3. The hook never names a skill that no repo or environment declares.
4. The hook's total time is unchanged within noise (local reads only).

## Tests

Tests through `install --refresh --hook`: every declared skill installed, a declared skill
not in the registry, one declared after setup with no satisfying version, an installed skill
kept at an old version by its range, an edited copy kept, a failed refresh,
and a workstation-only skip left out. Hook-output tests for `current`, `updated` and `failed`.
After release, one live check in a fresh thread.

## Rollback

Revert the commit on main. The next thread start runs the old script, and no state needs
cleaning up.
