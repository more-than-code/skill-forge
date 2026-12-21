# Ask for a skill when no installed skill fits the task (spec)

Status: approved by Joe 2026-12-01 ("yes", confirming it refines the steward-only matching
rule, the reworded thread-start line, and the coordinator line in Project instructions). Tier 3: it changes the composed agent
instructions (the `cloud` and `full` instruction variants) and one line of the thread-start
hook output (`docs/THREAD-SKILLS-LINE.md`).

Update 2026-12-21 (DD 3klt, spec #202, approved by Joe): with the Skill Forge connector (SKF
Cloud MCP) connected, the thread no longer asks first. It calls `suggest_skills` with the task,
loads what fits with `get_skill` (and its `load_with` skills) for this session only, and tells the
user in one line which skills it loaded and why, before the work. Without the connector, the
question below stays. Rule `no-match-skill` 0.2.0; the current text is in the variants' sources.

## Terms

- **Session install:** a skill installed into one thread or cloud session only
  (`~/.claude/skills/` in its own container), declared nowhere. PR #90 called this
  "thread-only".
- **Declared install:** a skill that a repo's `skill-forge.json` (or the environment)
  declares, installed in every thread.
- **SKF catalog:** every registry skill, our own and imported (PR #91).

Joe confirmed the first two names on 2026-12-01. This PR also moves the existing text
(skill-forge-import section 9, the steward) to these terms.

Versions as built: `claude-project-steward` 0.11.0 (minor: new triggers and the coordinator
line), `skill-forge-import` 0.1.5 (patch: terms only; a minor would leave this repo's own
`^0.1.0` declaration behind).

## Problem

A thread asked to do something outside its repos' usual work (competitor research, a deck, a
data analysis, a stack nobody declared) starts on general knowledge. The SKF catalog may hold
a skill that fits, and since PR #90 a thread can do a session install in seconds. Today,
though, a thread looks only when the user thinks to ask "which skills fit this task?" (the
steward's task check). Joe, 2026-12-01: every Project's threads should notice the gap and
promptly ask the user, offering catalog skills or a search for one.

## Decisions this builds on

- **Joe 2026-11-30:** a new (undeclared) skill is installed only from a prompt, never by a
  hook. Hooks stay mechanical. This spec keeps that: the agent asks, the user answers, and
  nothing is installed without the yes.
- **Joe 2026-12-01 (yjoo):** the task-time skill check runs only when the steward runs; the
  thread-start hook checks declared skills mechanically. This spec keeps the matching in one
  place, the steward's task check (`claude-project-steward` section 6). The new rule only adds
  a cheap trigger in front of it: the rule decides whether to *ask*, and the steward does the
  catalog matching after the user's yes.
- **PR #90 (merged into dev):** session installs, `skill-forge-import` section 9.
- **PR #91 (open, sibling thread):** session installs come from the SKF catalog only. An
  outside skill is imported into the catalog first. This spec follows the same path.

## Overlap check

| Existing piece | Relation | Resolution |
|---|---|---|
| Steward section 6, task check | Same matching | Reused, not duplicated. The rule triggers it; section 6 gains one trigger line. |
| skill-forge-import sections 5 and 9 | Discovery and session install | Reused through the steward. Only the terms change. |
| Doctor `D-skill-suggest` (repo-level suggestions) | Different scope: the repo, not the task | Unchanged. |
| Full `core.md` skill activation, step 9 ("missing or stale skill") | About an activated skill that is broken, not a gap | New step next to it. |
| Thread-start line "say nothing about skills unless the user asks" | **Conflicts**: it would silence the question | Reworded (change 3). |
| Coordinator's `this thread only: <skill>` spawn note (PR #90) | How the coordinator hands a skill to a thread | Reused, renamed `session install: <skill>`; the old form still works. |

## How a thread judges "no matching skill" cheaply

Only from what is already in its context: the skills the session lists, by name and one-line
description. No doctor run, no network and no SKILL.md reads before the user says yes.

A skill **fits** when its description covers what the task will actually do: its domain, its
stack or the kind of output. The default coding skills (`coding-discipline`,
`security-baseline`, `code-quality`, and the review and testing skills) count as a fit for
ordinary code changes in a repo's own stack, so normal repo work never triggers the question.

The thread asks only when all of these hold:
1. The task is real work, not a quick question or a status check.
2. No listed skill fits, as above.
3. The user did not already name the skills or say to go without.
4. It has not asked already in this thread about this task, and the user has not said no to
   it earlier in the thread.

When the thread is unsure whether a listed skill fits, it loads that skill and reads it. That
is the existing activation path, and it costs less than a question.

## What the prompt looks like

One question, in the first reply about the task. The thread then carries on with the parts of
the work that do not depend on the answer:

> No installed skill covers competitor research. Shall I check the Skill Forge catalog for one
> and do a session install (this thread only)?

Where the thread can post a decision card, it may use one with two options: "Check the
catalog" and "Go without". It does not list candidates before the user's yes, because listing
them needs the doctor run this rule avoids.

## After the answer

- **Yes:** run the steward's task check (section 6). It suggests catalog skills that fit. On
  the user's pick, do a session install (skill-forge-import section 9) and load it. To keep it
  for the repo, the task check's existing declared-install PR path applies. If no catalog
  skill fits, the task check offers discovery from the trusted sources (skill-forge-import
  section 5). A skill found there is imported into the catalog by PR first (PR #91), and the
  thread then installs it from that PR's branch.
- **No:** go without, and do not ask again in this thread.
- **Local sessions:** same question. On yes, the task check reads the skill's SKILL.md instead
  of installing it (section 9's local rule, unchanged).

## The coordinator

The coordinator does not load the workflow rules. Checked 2026-12-01: its session has no
`~/.claude/rules/` and lists no Skill Forge skills. So the composed rules can't reach it, and
its part goes in each Project's instructions, which it does read. It can't run the steward or
see the catalog, so it only asks and passes the answer on; the matching stays with the
thread's steward.

Draft line for Project instructions. Each Project's steward proposes it for its own Project,
and Joe adds it in Project settings:

> - Skills for a task: before starting a thread for a task outside its repos' usual work, ask
>   the user once whether to check the Skill Forge catalog for a skill. If they name one, put
>   `session install: <skill>` in the spawn note; if they say yes without naming one, put
>   `skill check first`. The thread then handles it and does not ask again.

## Changes

1. **Cloud variant** (`inventory/agents/variants/cloud/core.md`, section 12), one bullet:

   > - **No skill for the task.** Compare a new task with the skills this session lists. If
   >   none covers what it will do (its domain, stack or output; the default coding skills
   >   cover ordinary code changes in the repo's stack), ask the user once, in one question,
   >   whether to check the Skill Forge catalog for a session install, and carry on with the
   >   work that does not depend on it. On yes, or a spawn note saying `skill check first`,
   >   run the `claude-project-steward` task check. On no, or for a quick question, do not
   >   ask again. Never install a skill no one asked for.

2. **Full core** (`inventory/agents/core.md`, Skill Activation Protocol): a new step after
   step 9 with the same text, adapted for local sessions (on yes, the task check reads the
   skill instead of installing it).
3. **Thread-start line** (`bin/skf-cloud.mjs`, `docs/THREAD-SKILLS-LINE.md`): "Every declared
   skill is installed: say nothing about skills unless the user asks." becomes "Every declared
   skill is installed: do not list or report installed skills." The hook stays mechanical; the
   wording just stops contradicting the rule. Tests that assert the old line are updated.
4. **Steward:** section 6's first line also names the triggers (a yes to the no-match
   question, or a `skill check first` spawn note). Its Project-instructions check, and its
   draft for new Projects, gain the coordinator line. The steward and skill-forge-import
   section 9 use the terms session install and declared install, and accept
   `session install: <skill>` in a spawn note as well as the older `this thread only: <skill>`.
5. **Versions:** `cloud` 0.1.6 → 0.1.7, `full` 0.1.11 → 0.1.12, managed agents built from
   `core.md` patch-bumped, `claude-project-steward` minor bump, `skill-forge-import` patch bump.
   Lock and validate.
6. **DESIGN.md** decision log: one entry.

If PR #91 is still open when this is built, this branch builds on it and the PR says so.

## Contract diff

| Interface | Before | After |
|---|---|---|
| Cloud and full rules text | No task-gap rule | One rule (above) |
| Thread-start `additionalContext`, all-installed case | `…: say nothing about skills unless the user asks.` | `…: do not list or report installed skills.` |
| Spawn note forms | `this thread only: <skill>` | Also `session install: <skill>` and `skill check first`; the old form is still accepted |
| Project instructions (per Project, Joe's step) | — | One coordinator line |
| `state.json`, doctor JSON, hook commands, manifests | — | Unchanged |

Older hooks keep working: the line is free text that the agent reads.

## Alternatives considered

- **A hook that matches the prompt to skills.** Rejected: it breaks Joe's 2026-11-30 rule, and
  a hook can't ask the user anything.
- **Put the rule only in the steward.** Rejected: the steward loads by description, so it never
  loads when nobody is thinking about skills. The trigger has to be in rules every thread reads.
- **Run the full task check (doctor) on every task.** Rejected: a doctor run per task costs time
  and tokens on work that the installed skills already cover, and the trigger would no longer
  be cheap.

## Acceptance criteria

1. A thread given an out-of-repo task (for example competitor research) with no fitting
   installed skill asks the one question in its first reply and keeps working.
2. A thread given an ordinary code change in its repo asks nothing.
3. After "no", the thread does not ask again. After "yes", it runs the steward task check and
   installs only what the user picks.
4. With every declared skill installed, the thread-start line no longer forbids the question.
5. A thread spawned with `session install: <skill>` installs it first and asks nothing; one
   spawned with `skill check first` runs the task check first.
6. `npm test`, `lock` and `validate` pass, and the cloud variant stays under its 150-line cap.

## Verification

`npm ci && npm test`, `node bin/cli.js lock`, `node bin/cli.js validate`. Criteria 1–3 and 5
are checked live in new threads after release (one out-of-repo ask, one code change, one of
each spawn note).

## Rollback

Revert the PR and fast-forward main. Threads pick up the old rules and line at their next
start, and nothing persistent changes. The coordinator line is removed from Project
instructions by hand.
