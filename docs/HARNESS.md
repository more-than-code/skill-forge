# How the Skill Forge harness works

Skills are what an agent reads. The **harness** is everything around them: the parts that put
rules and skills into a Claude cloud thread, keep them current, notice when something is wrong,
suggest what is missing, hold the agent to the workflow and record what was used. This page
starts with the approach behind it, then explains each part by the job it does, what problem it
solves, when it runs, what it changes on its own and what waits for the owner, and where it stops.
For the skills alone, every way one reaches a thread and how it is counted, read [CLOUD-SKILLS.md](CLOUD-SKILLS.md).

It covers Claude Project threads and cloud sessions on a configured environment, as of main
`ac1b824` (2026-12-07). On a workstation, `skf sync` and a repo's `ensure` hook do the install
job instead ([REPO-SKILL-INSTALL.md](REPO-SKILL-INSTALL.md)), and `setup` does all of it for a
person's own computer ([LOCAL-SETUP.md](LOCAL-SETUP.md)).

## The approach: one source, one path

**A project's skills and instructions are chosen in one place, SKF Cloud, and every session gets them at its start, in the
same way wherever it runs.** No machine, environment or agent tool should need a list of its own that someone has to keep
up to date.

This works today for Claude Code, in cloud threads and on your own computer. Other agent tools are planned: see
[what works today](#what-works-today-and-what-is-planned).

```mermaid
flowchart LR
  subgraph choose["Choose, once"]
    P["SKF Cloud: the project's skills and rules"]
    F["A repository's skill-forge.json:<br/>what its own work needs"]
  end
  subgraph first["First step, one per kind of place"]
    C["Cloud thread:<br/>the environment's setup script"]
    L["Your computer:<br/>one command, run once"]
    O["Other agent tools:<br/>a small starter (planned)"]
  end
  H["Start hook, at every new session:<br/>read the choices, install, update, remove"]
  C --> H
  L --> H
  O -.-> H
  P --> H
  F --> H
  H --> S["The session starts with<br/>current skills and rules"]
```

### Why it works this way

- **An environment's setup is not portable.** Each agent tool prepares its machines in its own way, and your own computer
  has no environment setup script at all. A list kept in one tool's setup is lost in the next tool.
- **A change should not need a visit to every place.** Change the project's list once, and each place picks it up at its
  next session.
- **One path can be tested once.** Cloud threads and computers run the same script, `bin/skf-cloud.mjs`, from Skill
  Forge's `main`, so a fix reaches both.

So only the first step belongs to a tool or a place, and its one job is to put the start hook there. In a cloud
environment it also saves a first copy of the skills and rules, so a thread can still start with them when Skill Forge
can't be reached.

### What works today, and what is planned

| Part | Today | Planned |
|---|---|---|
| Choosing a project's skills | In SKF Cloud: the project's list, and skills removed for the project. An organization can give one of its own skills to every project. A repository's own skills are listed in its `skill-forge.json` | |
| Choosing a project's thread settings | In SKF Cloud, on the project's page: the work item reminder and hidden connectors. They apply in cloud threads | |
| Choosing a project's instructions | Skill Forge's public rules, on or off per project in SKF Cloud, and rules an organization writes for itself, picked per project or given to every project ([RULES.md](RULES.md#organization-rules)). A repository can set the public ones in its `skill-forge.json` too; the project's setting wins | |
| Private skills of an organization | In SKF Cloud, for each environment or computer an owner or admin allows ([PROJECT-SKILLS.md](PROJECT-SKILLS.md#organization-skills)) | |
| When SKF Cloud is down | A cloud thread starts with the project's skills, rules and settings from a signed copy in the project's shared folder, 7 days old at most unless the project sets another limit ([PROJECT-SKILLS.md](PROJECT-SKILLS.md#when-skf-cloud-is-down)). A computer keeps what it already installed | The same copy on a computer |
| Claude Project threads | One short setup script, the same for every project, installs the hook; the hook updates every new thread ([CLOUD-THREADS.md](CLOUD-THREADS.md#the-setup-script)). Older, longer scripts keep working | |
| Claude Code on your own computer | One command installs the hook, for repositories that have a `skill-forge.json`. Tested on a real Mac, not yet on a real Windows computer ([LOCAL-SETUP.md](LOCAL-SETUP.md)) | |
| Codex, Copilot CLI, Grok Build | No start hook. `skf sync`, run by a person or CI, copies the skills in `skill-forge.json` into the repository. It reads neither the project's list nor private skills ([CLI.md](CLI.md)) | A small starter for each. What each tool can run at a session's start is not checked yet |
| Antigravity and other tools | Nothing is installed or tested | The same check first |
| Any agent connected to the Skill Forge connector (MCP) | It can read a skill's text when it asks, without installing it. It can't read the text of a rule | |

A cloud thread and a computer still differ in a few parts, such as subagents and the work gate:
[Compared with a cloud thread](LOCAL-SETUP.md#compared-with-a-cloud-thread).

SKF Cloud is what makes the choice shared. Without it, `skill-forge.json` and `skf sync` still work, one repository at a time.

### Each line in one place

The texts have one source each as well, never a copy pasted somewhere else (Joe, 2026-12-07). Shared rules and subagents
come from this registry's `main`. Skill Forge's own skills and an organization's private ones come from SKF Cloud, and a
third-party skill from its author's repository at the commit SKF Cloud approved. Every file is checked against its hash
before it is installed. So:

- **Workflow rules** live only in `inventory/agents/` and reach threads as
  `~/.claude/rules/skill-forge.md`, with only the rules that are on for the Project
  ([RULES.md](RULES.md)).
- **Project instructions** hold only what is specific to that Project (its repos, branches,
  people, products and tools), plus one block the steward owns, the **Coordinator block**,
  copied word for word (see [Enforce](#enforce)).
- **Repo instructions** (`CLAUDE.md` = `@AGENTS.md`) hold only that repo's facts and gates.
- **Skills** are declared per repo in `skill-forge.json`; no repo commits a copy of a registry skill.

Every line belongs in exactly one place. A line that repeats or contradicts the registry is
drift, and the steward reports it.

## The jobs at a glance

| Job | Problem it solves | Parts |
|---|---|---|
| **Remediate** (install and update) | A thread would otherwise start with no rules or skills, or with the stale ones its environment snapshot was built with days ago | Setup installer, thread-start refresh hook, `install --top-up` |
| **Detect** | Nobody notices a missing skill, a failed refresh, a repo file that threads cannot follow, or Project text that has drifted from the rules | Skills line at thread start, doctor, steward diagnose |
| **Recommend** | A task outside the repos' usual work starts on general knowledge when a skill for it exists | No-match rule, steward task check and gap report, skill-forge-import discovery, session install |
| **Enforce** | An agent forgets the workflow (tiers, gates, review, work items) or the coordinator never sees it | Core rules, Coordinator block, work gate |
| **Record** | Nobody can see which skills are used, at which version, or what a change did in real use | `state.json`, usage push and install report, `work.log` |

```mermaid
flowchart LR
  subgraph build["Environment build (setup script)"]
    I[Setup installer<br/>install]
  end
  subgraph start["Every thread start"]
    R[Refresh hook<br/>install --refresh]
    L[Skills line<br/>in the agent's context]
  end
  subgraph thread["In the thread"]
    A[Agent<br/>core rules + skills]
    G[Work gate hooks<br/>PreToolUse / PostToolUse]
    U[Usage push hooks<br/>Stop / SessionEnd]
  end
  subgraph ask["When someone asks"]
    S[Steward<br/>diagnose, task check, bootstrap]
    D[Doctor<br/>read-only]
    M[skill-forge-import<br/>discovery, session install]
  end
  REG[(Registry main)] --> I --> R
  REG --> R --> L --> A
  A --> G
  A --> U --> CLOUD[(SKF Cloud)]
  A --> S --> D
  S --> M
  S -. "PRs, setup card,<br/>text to paste" .-> OWNER([Owner decides])
```

## Remediate

### Setup installer (`skf-cloud.mjs bootstrap`, `install`)

- **Problem:** a fresh cloud environment has no rules, subagents or skills, and copying them by
  hand drifts.
- **When:** each time the environment's snapshot is built: after the setup script is saved, and
  when the platform's copy expires (roughly two days). Threads do not run the setup script; they start from that snapshot.
- **On its own:** downloads `skf-cloud.mjs` at main's commit and installs the cloud rules variant
  (`~/.claude/rules/skill-forge.md`, the rules that are on), any Project rules file, the subagents, the steward (a
  default skill), `SKF_SKILLS` extras and every skill a cloned repo declares in
  `skill-forge.json` (once each, at a version every declaring range accepts). Every file must match its SHA-256 in
  the registry lock. It records what it wrote in `~/.claude/skill-forge/state.json`, and writes the
  user-level hooks below into `~/.claude/settings.json`, keeping every other hook there.
- **Needs the owner:** the setup script itself. The steward proposes it with `update_environment`
  and the owner approves the card.
- **Limits:** the platform sets the environment's variables only after the setup script, so the build has no SKF
  Cloud token: the Project skills arrive at the thread start instead ([CLOUD-SKILLS.md](CLOUD-SKILLS.md)). It never
  adds a skill nobody declared. A skill out of range or not in the registry
  is skipped and recorded, not failed. Setup exits non-zero only when nothing could be installed,
  so a partial failure never stops threads from starting.

### Thread-start refresh hook (`install --refresh --hook`)

- **Problem:** the snapshot can be days behind main, so threads ran old rules and skills and
  nobody noticed ([THREAD-REFRESH.md](THREAD-REFRESH.md)).
- **When:** a SessionStart hook (matcher `startup`) at the start of every new thread, 30 s budget.
- **On its own:** reads main's commit with `git ls-remote`. Same as `state.json`: stops. New:
  runs main's own script, which replaces every file nobody edited, keeps an edited skill whole at
  its old version, installs a skill a repo newly declares, and records the result. A package that
  fails keeps its old copy; the thread always starts.
- **Needs the owner:** nothing. Only a change to the hook's own text needs a snapshot rebuild
  (the owner re-saves the setup script).
- **Limits:** it never removes a repo skill and never suggests one; a Project skill dropped from
  the SKF Cloud list goes ([PROJECT-SKILLS.md](PROJECT-SKILLS.md)). A rules or subagent change may
  apply only from the next thread; skills reload at once. When main has not moved, a skill a repo
  declared after the build waits for `install --top-up`.

### `install --top-up`

- **Problem:** a repo declared a skill after the snapshot was built.
- **When:** run in a thread, by the agent or the steward (doctor's `D-skill-missing`).
- **On its own:** adds only missing skills, and opt-in rules a repo switched on, at the recorded
  commit; replaces nothing.

## Detect

### Skills line at thread start

- **Problem:** a hook's notice is invisible in a Project thread, so failures went unseen
  ([THREAD-SKILLS-LINE.md](THREAD-SKILLS-LINE.md)).
- **When:** every thread start, from the refresh hook, from local files only.
- **On its own:** adds a short summary to the agent's context: skills in use, `Not updated`,
  `Declared but not installed`, `Removed for this project`, `Retired`, `Opt-in rules on`, a `Snapshot` rebuild hint and a
  `Usage` failure. The
  agent tells the user in its first reply only what needs them, and says nothing about skills
  that are fine.
- **Limits:** the agent is the messenger; the hook cannot speak to the user (see
  [Limits](#limits-that-shaped-the-design)).

### Doctor (`skf-cloud.mjs doctor`)

- **Problem:** setup problems hide across layers: the install, every cloned repo, the Project
  instructions and the setup script.
- **When:** only when run, usually by the steward. It is read-only.
- **What it checks:** the install against `state.json` (missing, out-of-range, retired or edited
  skills; a failed setup or refresh; a missing refresh or work hook), every repo under
  `/home/user` (no `CLAUDE.md`, a managed block, restated rules, personal or workstation-only
  lines, size, shadowed skills or agents), the Project instructions given with `--context`, the
  setup script's Skill Forge block given with `--setup-script`, usage push failures, unclaimed
  changes and waivers from the work gate, opt-in rules a repo switches on that the registry
  lacks or that also sit in a committed `AGENTS.md` block, and registry skills nothing declares
  (`D-skill-suggest`).
- **Output:** findings as text or JSON (`version: 1`), each naming who fixes it: the owner
  pasting text, a PR, or the thread. A clean report still says what it does not cover: other
  machines and environments.

### Steward diagnose (`claude-project-steward` section 1)

- **Problem:** doctor checks text mechanically; it cannot judge meaning, and three layers are not
  on disk (Project instructions, setup script, the thread's own tools).
- **When:** the owner asks to check the Project's setup, or a thread notices rules or skills
  missing or loaded twice.
- **On its own:** runs doctor with the Project instructions and the setup script's Skill Forge
  block, then works `diagnose.md`: personal preferences in shared files, rules that try to
  outrank others, repo rules that clash with the Project, kit-first setup, the Defect Drainer
  pieces, and, since #118 and #119:
  - **Project instructions drift** (`SD-project-rule`): lines that repeat, clash with or lag
    behind Skill Forge's rules;
  - **Coordinator block drift** (`SD-coordinator-block`): the block missing, an older block
    number, or a line whose wording differs from the template;
  - **Project memory** (`SD-memory-rule`): memory notes that clash with the rules or a later
    decision, restate a rule as the Project's own, or were superseded without saying so.
  It fixes thread-owned findings now (`install --top-up`) and opens repo PRs (the owner merges).
- **Needs the owner:** Project instructions and the Coordinator block (the steward drafts the
  text, the owner pastes it), the setup script (approval card), memory edits (only on the
  owner's yes, never a delete), merges.

## Recommend

### No-match rule (core rules section 12)

- **Problem:** a thread doing work outside its repos (competitor research, a deck) never looks for
  a skill that fits ([NO-MATCH-SKILL-PROMPT.md](NO-MATCH-SKILL-PROMPT.md)).
- **When:** a thread starts a task that none of its listed skills covers.
- **On its own:** asks the user once whether to check the Skill Forge catalog, and carries on
  with the work that does not depend on the answer. The coordinator asks the same question before
  it starts a thread (Coordinator block), and its spawn note `skill check first` or
  `session install: <skill>` saves the thread from asking again.

### Steward task check and gap report (sections 6 and diagnose item 4)

- **Task check:** matches one task to skills: installed ones to load now (no approval needed),
  catalog skills to suggest with a confidence, and needs the registry does not cover. It installs
  nothing on its own.
- **Gap report:** per repo, the skills to add and the declared ones to drop, with evidence (stack,
  recent PRs, defect items, review feedback) and SKF Cloud usage where available. It only proposes;
  a declaration changes by PR on the owner's yes.

### skill-forge-import: discovery and session install

- **Discovery** (its section 5): when no registry skill fits, searches the registry's trusted
  sources only, never the open web; the owner picks what to import (with source, commit, licence
  and NOTICE).
- **Session install** (its section 9): puts one SKF catalog skill, or one of the organization's own, into
  this thread alone (`skf-cloud.mjs session-install`), declared nowhere, for a one-off task.
  Only when the owner or the spawn note asks for it; nothing from anywhere else. The refresh leaves it alone, and usage records it with `source: session`.

## Enforce

### Core rules

- **Problem:** without written rules, an agent picks its own process (no tiers, no gates, no
  review, unsafe git).
- **What:** the workflow rules (priorities, risk tiers, explore-spec-implement, gates, review,
  git and PRs, work items, security, docs, tools, reporting), written once in
  `inventory/agents/core.md` with a shorter cloud variant for threads.
- **When:** loaded by every thread and cloud session at start, as its own instructions.
- **Limits:** instructions can be forgotten; what must happen reliably becomes a hook (the work
  gate). The Project's **coordinator does not load them** (checked 2026-12-01).

### Coordinator block

- **Problem:** the coordinator starts threads and picks their model, but sees only the Project
  instructions, not the workflow rules.
- **What:** a short block, owned by the steward (`claude-project-steward` section 2), copied word
  for word at the end of the Project instructions: ask once about a skill before starting a
  thread for unusual work; find or file the Defect Drainer item before a fix or feature thread,
  and let the thread claim it; the model rule. Its heading carries a block number, so the steward
  can tell an old copy from an edited one.
- **Changes:** only through the steward's draft, pasted by the owner.

### Work gate

- **Problem:** "every fix or feature starts from a work item" was an instruction agents forgot
  ([THREAD-WORK-GATE.md](THREAD-WORK-GATE.md)).
- **When:** `PreToolUse` on edits inside a git checkout, commits, pushes, merges, tags and PR
  create or merge; `PostToolUse` on Defect Drainer calls to track the active item. Interactive
  sessions only; off by default, then `warn`, then `block`, set on the project's page in SKF Cloud or in the environment.
- **On its own:** in `warn`, lets the change through and tells the agent to claim an item and tell
  the owner; in `block`, denies it with the reason. Reads and research are never gated. Any hook
  error lets the call through.
- **Limits:** a guard against forgetting, not a security boundary; a shell write that is not a
  commit is not caught. `work --waive "<reason>"` lifts it for one session, logged.

## Record

- **`state.json`:** what install, top-up and refresh wrote, at which commit, what was kept, skipped
  or failed. Doctor and the skills line read it.
- **Usage push** (`SKF_CLOUD_URL` and `SKF_CLOUD_TOKEN`): `Stop` and `SessionEnd` hooks start a
  background push of turn and skill-load metadata (model, token counts, skill and version, load
  source) to SKF Cloud. Prompts, responses, tool text and file paths are never sent. Off without
  both variables ([CLOUD-USAGE.md](CLOUD-USAGE.md)).
- **Study sink** (`TUTORED_STUDY_URL` and `TUTORED_STUDY_TOKEN`): not a record of the work but a service to the owner. The
  model queues the owner's cleaned message; `Stop` and `SessionEnd` hooks send it to their study store with the
  session's reply, read from the transcript and cleaned by pattern. This sink does send text, so it is off without
  both variables ([STUDY-SINK.md](STUDY-SINK.md)).
- **Install report:** after setup and each refresh, the installed skills, their versions and
  whether each is current, edited or missing.
- **`work.log`:** each unclaimed change, block, waiver and hook error from the work gate (no
  content). Doctor reports it.

These feed the steward's gap report and SKF Cloud's real-use comparison of skill versions.

## Limits that shaped the design

- **Hooks cannot prompt.** A hook cannot ask the user or pause a thread. Its `systemMessage`
  reaches neither the user nor the agent in a Project thread; only `additionalContext` reaches
  the agent. So hooks tell the agent, and the agent tells the user.
- **Repo hooks do not fire in threads.** A thread starts above the clones and skips a repo's
  `.claude/settings.json`. Everything a thread must run is a user-level hook written by setup.
- **The coordinator does not load the core rules.** Hence the Coordinator block.
- **Hooks do mechanical jobs only** (Joe, 2026-11-30): check staleness, install what is declared,
  report what is in use. Adding a new skill, matching a task to skills, or changing anything the
  owner owns happens only from a prompt.
- **Little reaches the current thread.** Pasted settings, a changed setup script and merged PRs
  reach new threads. In a running thread only `install --top-up`, `install --refresh` and a
  session install change what is installed.
- **One environment, one machine.** Doctor and the steward check the environment they run in.
  Other environments and local machines rely on their own refresh or `ensure` hooks.

## Who changes what

| Layer | Changed by |
|---|---|
| Registry (rules, skills, subagents) | PR into skill-forge `dev`, released to `main` |
| Setup script | Steward proposes, owner approves the `update_environment` card |
| Project instructions and Coordinator block | Steward drafts, owner pastes |
| A repo's `CLAUDE.md`, `AGENTS.md`, `skill-forge.json` | Thread opens a PR, owner (or the named reviewer thread) merges |
| Project memory | Any session adds notes; the steward changes a conflicting one only on the owner's yes |
| This thread's skills | `install --top-up`, `install --refresh`, session install |
