# Rules

A rule is a named piece of agent instructions that a project has on or off.
There are two kinds, switched the same way:

- A **core rule** is a marked section of an instruction variant's text (today
  the `cloud` variant's tiers, gates, review, git, security and the rest).
- An **opt-in rule** has its own file of at most 15 lines (today `mcp-first`)
  and its own block in `AGENTS.md`.

No rule has a default that fits every project. Each says what kind of project
it fits and when to leave it off; a project's owner picks, usually with the
steward's suggestion. Until a project's rules are chosen it gets what it has
always had: every core rule of its variant, and no opt-in rule.

Specs: [issue #157](https://github.com/more-than-code/skill-forge/issues/157)
(revision 2, this model) and [issue #142](https://github.com/more-than-code/skill-forge/issues/142)
(opt-in rules). The SKF Cloud half is skill-forge-platform issue #61.

## Rules in the registry

`registry.json` `rules` lists every rule:

```json
"rules": [
  {
    "name": "gates",
    "version": "0.1.0",
    "description": "One line: what the rule asks of the agent.",
    "fits": "has tests, a linter or a build an agent can run",
    "skip": "there is nothing to run, or another provider's verification rules apply",
    "needs": ["risk-tiers"],
    "in": ["cloud"]
  },
  {
    "name": "mcp-first",
    "version": "0.1.0",
    "description": "…",
    "fits": "operates products that have MCP tools, a CLI or an API",
    "skip": "the products have none",
    "coordinator": true,
    "file": "inventory/agents/opt-in/mcp-first.md"
  }
]
```

- `fits` completes "fits a project that …" and `skip` completes "leave it off
  when …": one line each, at most 200 characters. The steward and the Console
  show them.
- `needs` names rules this one leans on (`gates`, `bug-fix` and
  `independent-review` lean on `risk-tiers`). Turning off a rule that others
  need is allowed: every surface warns and names them, and none refuses.
- `coordinator: true` marks a rule that has a line in the steward's coordinator
  block, which is pasted into the Project instructions by hand.
- Exactly one of `file` (an opt-in rule) or `in` (the variants that mark it, a
  core rule).
- `optInRules` stays as it was, so a script or `skf` from before `rules` keeps
  reading it; `validate` checks that it lists exactly the rules with a `file`.

### Marking a core rule

A core rule's text is marked in the variant's source, each marker on a line of
its own:

```markdown
<!-- rule gates -->
## 5) Gates (mandatory, automatic)
…
<!-- /rule -->
```

The variant files stay the one source of the text. What a consumer receives is
that text with the marker lines removed and each rule that is off cut out. A
`## ` heading outside the markers (a section cut into several rules, such as
"4) Execution" or "12) Tools in this environment") goes when every rule under
it is off; the opening lines go when no rule is on. Cross-references name the
rule ("rule `git-prs`"), never a section number, so a rule reads sensibly when
another is off.

`lock` records every rule as `rule:<name>`: an opt-in rule by its file, a core
rule by its marked text in each variant that holds it. The variant itself is
still locked by its whole source, markers included, so an older installer
checks and installs it as before. `validate` checks that every marked name has
an entry and every core entry is marked, that markers close and do not nest,
the `needs` names, the one-line `fits` and `skip`, and the variant's `maxLines`
counted without marker lines. Bump a rule's `version` when its text changes.

### The cloud variant's rules

| Rule | Covers |
|---|---|
| `priorities` | §1 |
| `risk-tiers` | §2, §3 |
| `execution` | §4, except the kit line |
| `kit-first` | §4, the shared-kit line |
| `gates` | §5 |
| `bug-fix` | §6 |
| `independent-review` | §7 |
| `git-prs` | §8 |
| `work-items-first` | §9, first paragraph |
| `project-memory` | §9, second paragraph |
| `task-state` | §9, third paragraph |
| `closing-threads` | §9, closing list |
| `security` | §10 |
| `docs-with-code` | §11 |
| `cloud-environment` | §12, first four lines |
| `no-match-skill` | §12, the no-skill line |
| `model-choice` | §12, the model line |
| `one-task-per-session` | §12, last line |
| `reporting` | §13 |
| `claude-code-agents` | the Claude Code part (`CLAUDE.md`) |

Each entry's `fits` and `skip` lines are in `registry.json`. The `full`
variant and the global installs (`skf agent install`) are not cut into rules:
they keep their whole text.

## The switch (`skill-forge.json`)

```json
"instructions": {
  "variant": "cloud",
  "version": "^0.1.0",
  "rules": { "gates": true, "security": true, "work-items-first": false },
  "rulesChosen": true
}
```

- `rules`: `true` switches a rule on for this repository, `false` off. No
  entry means no setting. A rule has no version range: it is written at the
  version of the registry that reads the manifest.
- `rulesChosen` (optional): with `true`, the owner has picked, so this repo's
  rules are exactly those set to `true`. A rule with no setting, including one
  the registry adds later, is **new** and off until someone decides.
- Without `rulesChosen`, the repo is **not chosen yet**: a core rule with no
  setting is on and an opt-in rule with no setting is off, which is what the
  variant always gave. A single rule can still be set either way.
- A core rule acts only in a repo whose variant marks it; elsewhere its setting
  changes nothing (the listing says so).
- A name the registry does not have: `skf sync` refuses it before writing.

## With the `skf` CLI

`skf project rules` lists every rule with its state (on, off or new), whether
this repo sets it, the `fits` and `skip` lines, and whether the repo's rules are
chosen (`--json` for the fields). `on <name>`, `off <name>` and `unset <name>`
edit `instructions.rules` and run `sync`; `chosen on` and `chosen off` set or
remove `rulesChosen` and run `sync`. `sync` writes the variant block with only
the rules that are on, without marker lines, and each opt-in rule that is on as
its own block; `skill-forge.lock.json` records the block as written, each core
rule's setting (`instructions.rules.<name>: {version, state}`) and
`rulesChosen`. `sync --check` and `project doctor` report a block that does not
match the settings, as they report a stale block. See "Rules" in
[CLI.md](CLI.md) for the block format and the checks.

## In cloud threads (`skf-cloud`, with or without SKF Cloud)

This section describes `skf-cloud` for opt-in rules as released. Core-rule
settings, `rulesChosen` and the SKF Cloud fields of issue #157 reach cloud
threads in a later change.

`install`, `install --refresh` and `install --top-up` read `instructions.rules`
from the `skill-forge.json` of every cloned repository, in the same pass that
reads `skills.dependencies` (`SKF_FROM_REPOS=0` turns both off). No new
declaration variable.

- Each rule that any cloned repo switches on is written once to
  `~/.claude/rules/skill-forge-<name>.md`, from the registry at the script's ref.
  It applies to the whole thread, as a repo-declared skill does: a rule file
  cannot follow which repo a step touches.
- At thread start the refresh follows the repos' switches, also when main has
  not moved: a rule switched on after the snapshot was built is added, and one
  no repo switches on any more is removed (an edited copy is kept). With no repo
  cloned at all, the recorded rules stay. `install --top-up` adds a rule
  switched on mid-thread and removes nothing.
- `state.json` gains optional `optIn`: every rule the registry had at the
  install's ref, `{ "<name>": { "version": "0.1.0", "repos": ["repo"] } }`, where
  `repos` lists the repos that switch it on (empty: available, off). A name the
  registry lacks is recorded with `version: null` and skipped. Older states
  without the field read as none.
- The thread-start skills line gains `Opt-in rules on: mcp-first 0.1.0
  (<repos>)` when any is on, and nothing when none is
  ([THREAD-SKILLS-LINE.md](THREAD-SKILLS-LINE.md)).
- `node ~/.claude/skill-forge/skf-cloud.mjs installed [--json]` answers "what is
  installed here" from local files only: the rules variant and version, the
  opt-in rules on (with their repos), available and unknown, the subagents, and
  the skills with their source.
- Doctor: `D-rule-unknown` (issue: a manifest names a rule the registry lacks)
  and `D-rule-twice` (note: a repo also carries the rule's block in a committed
  `AGENTS.md`, so threads load it twice). The doctor JSON gains `optIn` (`on`,
  `available`, `unknown`; null when none was recorded); `version` stays 1.

## Project rules (SKF Cloud)

Spec: skill-forge-platform issue #50, approved by Joe on 2026-12-14. With SKF
Cloud, a Project holds its own list of opt-in rules, **Project rules**: an
owner or admin switches one on or off on the Console Project page or with the
`update_project_rules` MCP tool. SKF Cloud holds names only, never rule text.

- The thread-start read of Project skills ([PROJECT-SKILLS.md](PROJECT-SKILLS.md))
  carries the list as `rules: [{ "name" }]` beside `skills`, at most 20 names.
  `SKF_PROJECT_SKILLS=0` turns the whole read off, rules included; no new
  variable.
- A rule is on in a thread when the Project's list has it or any cloned repo
  switches it on. A repo's `false` does not switch a Project rule off, since a
  rule file is thread-wide. Project rules apply with `SKF_FROM_REPOS=0` too.
- `state.json` `project` gains optional `rules` (the cached list, used when the
  read fails; a `404` or an answer without the field reads as none), and an
  `optIn` entry gains `project: true` when the Project's list has the rule.
  Both are additive: an older script ignores them.
- The thread-start line and `installed` name each rule's source: `project`,
  then the repo names (`Opt-in rules on: mcp-first 0.1.0 (project)`).
  `installed --json` marks such an entry `project: true` beside `repos`.
- Doctor: `D-project-rule-unknown` (issue: the Project's list names a rule the
  registry lacks at the recorded ref). The doctor JSON `project` block gains
  `rules`.

## Rollback

For core rules: remove the settings and `rulesChosen` (`skf project rules
unset <name>`, `chosen off`); the next `sync` writes the whole variant block
again. An older `skf` refuses a manifest that names a core rule, with a clear
message.

For opt-in rules: set the switch to `false` or remove it: the next `sync` removes the block, and
the next thread start removes the rule file. An older `skf` ignores
`instructions.rules` and leaves an existing rule block in `AGENTS.md` as it is:
after a revert, remove the block by hand, or with `skf project rules off <name>`
on a current `skf`. An older `skf-cloud` ignores the field and `optIn`, and
removes the rule files as no longer declared at its next refresh to a new ref.
For Project rules, empty the Project's list: the next thread start removes the
files.
