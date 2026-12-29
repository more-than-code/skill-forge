# Rules

A rule is a named piece of agent instructions that a project has on or off.
There are two public kinds, switched the same way:

- A **core rule** is a marked section of an instruction variant's text (today
  the `cloud` variant's tiers, gates, review, git, security and the rest).
- An **opt-in rule** has its own file of at most 15 lines (today `mcp-first` and `release-only-ci`)
  and its own block in `AGENTS.md`.

An organization can also keep rules of its own in SKF Cloud, private to it (see
"[Organization rules](#organization-rules)").

No rule has a default that fits every project. Each says what kind of project
it fits and when to leave it off; a project's owner picks, usually with the
steward's suggestion. Until a project's rules are chosen it gets what it has
always had: every core rule of its variant, and no opt-in rule.

Specs: [issue #157](https://github.com/more-than-code/skill-forge/issues/157)
(revision 2, this model) and [issue #142](https://github.com/more-than-code/skill-forge/issues/142)
(opt-in rules). The SKF Cloud half is skill-forge-cloud issue #61.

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
rule's setting and `rulesChosen`. `instructions.rules` in the lock holds two
entry shapes, both part of the contract: `{version, sha256}` for an opt-in rule
that is on (its block as written) and `{version, state}` for a core rule this
repo sets on or off. An opt-in rule set `false` has no block and no lock
entry; the manifest holds that setting. `sync --check` and `project doctor` report a block that does not
match the settings, as they report a stale block. See "Rules" in
[CLI.md](CLI.md) for the block format and the checks.

## In cloud threads (`skf-cloud`, with or without SKF Cloud)

`install`, `install --refresh` and `install --top-up` read `instructions.rules`
and `instructions.rulesChosen` from the `skill-forge.json` of every cloned
repository, in the same pass that reads `skills.dependencies`
(`SKF_FROM_REPOS=0` turns both off). With SKF Cloud, the Project-skills read
also carries the Project's settings (below). No new declaration variable.

**Which setting wins**, per rule, thread-wide: the Project's setting in SKF
Cloud, then the cloned repos' (on when any repo says `true`; off when one says
`false` and none `true`), then, with no setting, **new** (off) when the rules
are chosen, else the variant's own answer: a core rule on, an opt-in rule off.
The rules are chosen when the Project is marked so, or any cloned repo's
manifest has `rulesChosen: true`. A setting is always a
project's or a repository's; an organization has rules of its own, below, but sets none for its projects.

- **Composing.** `install` and `install --refresh` check the whole variant
  against the lock as before, then write `~/.claude/rules/skill-forge.md` with
  only the core rules that are on and no marker lines; with no core rule on,
  the file is removed. Each opt-in rule that is on is still its own file,
  `~/.claude/rules/skill-forge-<name>.md`. `install --top-up` composes nothing
  and adds no opt-in rule the Project set off.
- **When.** At setup and at every thread start, also when main has not moved:
  a setting changed since the snapshot (in SKF Cloud or a cloned repo)
  refreshes. A failed read keeps the cached Project settings; with no repo
  cloned yet, the recorded repo settings stay.
- **`state.json`** gains optional `ruleStates`, `{ "<name>": { "version",
  "kind": "core"|"opt-in", "state": "on"|"off"|"new", "source", "needs",
  "description", "fits", "skip", "coordinator" } }` (`source`: `"variant"`,
  `"project"` or a list of repo names), and `rulesChosen` (`"project"`, a list
  of repo names, or absent). `optIn` is written as before. A state without
  `ruleStates` reads as "not chosen, every core rule on", and its first thread
  start composes the file.
- **Thread-start line** ([THREAD-SKILLS-LINE.md](THREAD-SKILLS-LINE.md)):
  `Rules off: gates (project)` when a core rule is off, `New rules to consider
  (off until set; rules chosen by <the Project or repos>): <names>` when the
  rules are chosen and a rule has no setting, beside
  `Opt-in rules on:`. Nothing when none applies.
- **`installed [--json]`** lists every rule with its state and what set it
  (`ruleStates` in the JSON: `chosen`, and per rule `name`, `version`, `kind`,
  `state`, `source`), beside the opt-in report.
- **Doctor** (notes): `D-rules-unchosen` (the rules were never chosen and a
  core rule is recorded; the steward can suggest a fit), `D-rule-new` (rules
  with no setting, and who chose), `D-rule-kept` (a hand-edited rules file
  kept while a core rule is off or new),
  `D-rule-off` (rules set off and who set each), `D-rule-needs` (a rule on that
  leans on one that is not). Also `D-rule-unknown` (issue: a manifest names a
  rule the registry lacks) and `D-rule-twice` (note: a repo also carries an
  opt-in rule's block in a committed `AGENTS.md`). The doctor JSON gains
  `rules` (the same shape as `installed`'s `ruleStates`); `version` stays 1.
  `D-rule-unadopted` (note): an adoption check applies to a repo that has not
  adopted it (see "Adoption checks").
- **Install report.** With SKF Cloud, the install report gains `rules`: per
  rule its `name`, `version`, `kind`, `state`, `source` (`variant`, `project`
  or the repo names joined), `description`, `fits`, `skip`, `needs` and
  `coordinator`. That is how the Console and `list_rules` can list every rule:
  SKF Cloud holds no rule text.
- **Work gate.** With `work-items-first` off, `work --hook` stays quiet and the
  work hooks are removed ([THREAD-WORK-GATE.md](THREAD-WORK-GATE.md)), even with
  `SKF_WORK_GATE=block`. This is the one switch that removes a mechanical control,
  and a single repo can flip it (`false`, or `rulesChosen: true` with no setting
  for it): the gate enforces the rule, so it goes with the rule (spec #157,
  decision 8). The refresh log names the cause, and `work --status` shows
  `ruleOff`.
- **Hand-edited rules file.** A `rules/skill-forge.md` edited by hand is kept,
  not rewritten, so it can still hold rules the states call off or new; doctor
  reports `D-rule-kept`. Change rules with the switches, not in the file.

**Release together.** An `skf-cloud` from before this change reads a core rule
set `true` in a manifest as an unknown opt-in rule (`D-rule-unknown`) and
installs the whole variant, markers included. Release the CLI side (part 1)
and `skf-cloud` (part 2) to `main` together, after SKF Cloud (platform issue
#61) is deployed.

## Project rules (SKF Cloud)

Specs: skill-forge-cloud issue #50 (opt-in rules) and #61 (every rule,
revision 2), approved by Joe on 2026-12-14. With SKF Cloud, a Project holds a
setting, on or off with an optional reason, for any rule, core rules included,
and a mark that its owner chose its rules. An owner or admin changes them on
the Console Project page or with the `update_project_rules` MCP tool (the
steward saves an onboarding's confirmed picks this way); `list_rules` lists
every rule. SKF Cloud holds names and settings only, never rule text.

- The thread-start read of Project skills ([PROJECT-SKILLS.md](PROJECT-SKILLS.md))
  carries `rule_states: [{ "name", "state": "on"|"off" }]` and `rules_chosen`.
  It still carries `rules: [{ "name" }]`, the opt-in rules set on, for older
  scripts; an SKF Cloud from before #61 sends only `rules`, which read as on.
  `SKF_PROJECT_SKILLS=0` turns the whole read off; no new variable.
- A Project setting wins over every repo, both ways, and applies with
  `SKF_FROM_REPOS=0` too.
- `state.json` `project` gains `ruleStates` and `rulesChosen` beside `rules`
  (the cached settings, used when the read fails). An `optIn` entry gains
  `project: true` when the Project sets the rule on. All additive.
- The thread-start line and `installed` name each rule's source: `project`,
  then the repo names.
- Doctor: `D-project-rule-unknown` (issue: the Project sets a rule the registry
  lacks at the recorded ref). The doctor JSON `project` block gains `rules`.

## Organization rules

Specs: [issue #259](https://github.com/more-than-code/skill-forge/issues/259) (this side) and
skill-forge-cloud issue #244, approved by Joe on 2026-12-28.

An organization writes its own rules in SKF Cloud, where only its members see them, and each version goes
live once an owner or admin approves it. A project turns one on by its full name, `<organization>/<rule>`,
beside the public rules or in place of one (`replaces`). They are never in this repository, a
`skill-forge.json` or a lock. An owner or admin can also give one to every project, also those made later; a
project that turns it off keeps it off.

- **In threads.** At every thread start the Project read names the ones that are on; a new or changed text is
  fetched with the environment's token, checked against its hash and written to
  `~/.claude/rules/skill-forge-org-<rule>.md`. How it reads and what it does when something is wrong:
  [PROJECT-SKILLS.md](PROJECT-SKILLS.md#organization-rules).
- **Replacing.** The public rule is left out only once the organization's copy is on disk, so a thread never has
  neither. Its `ruleStates` entry is then `state: "off"` with `replacedBy: "<organization>/<rule>"`; the
  thread-start line and doctor do not list it as set off.
- **A public rule set off stays off**, also when an organization rule names it.
- **The work gate** stays when `work-items-first` is replaced; only turning the rule off removes it.
- **Adoption checks** may come with an organization rule too, in the same shape as below.
- **The main chat** loads no rule files: a rule's `main_chat` line goes into the Project instructions through the
  steward's second block.
- `validate` refuses a public rule name starting with `org-`, which these files use.

## Adoption checks

Spec: [issue #198](https://github.com/more-than-code/skill-forge/issues/198)
(the SKF Cloud half: skill-forge-cloud issue #95). A rule can say when it
applies to a repo and when the repo has adopted it, so a new or widened rule
finds the repos that still need a change, with no steward check written for
it. The checks only report: nothing is changed or switched on by them.

```json
{
  "name": "gates",
  "adoption": [
    {
      "name": "path-map",
      "applies": [{ "files": [".github/workflows/*.yml", ".github/workflows/*.yaml"], "contains": "pull_request" }],
      "adopted": [{ "files": ["AGENTS.md", "CLAUDE.md"], "contains": "path map|path-gates" }],
      "fix": "Add a path map and name it in AGENTS.md (the ci-gates skill)."
    }
  ]
}
```

- `applies` and `adopted` are each 1 to 5 conditions; a test holds when every
  condition holds. A condition holds when a file tracked in git matches one of
  its `files` (1 to 10 globs relative to the repo root: `*` within a segment,
  `**` across, `?` one character) and, with `contains` (a regular expression of
  at most 200 characters, case ignored), one such regular file's text matches.
  No commands, network or GitHub API: a file test cannot see whether a CI check
  is required in a ruleset, so `gates/path-map` applies to any repo whose
  workflows run on pull requests, and every gap is a note.
- `fix`: one line, at most 200 characters, naming the skill or doc that says how.
- A check is addressed as `<rule>/<check>`; names are unique within the rule.
- Checks are not rule text: adding or changing one needs no rule or variant
  version bump. `validate` checks the shape, the globs, that each pattern
  compiles, and the `fix` line.

Today's checks: `gates/path-map` and `kit-first/kit-named` (a repo whose
`go.mod` or `package.json` names `more-than-code/product-kit`, and whose
`AGENTS.md` or `CLAUDE.md` names `product-kit`), and the three checks of the opt-in rule
`release-only-ci` ([issue #206](https://github.com/more-than-code/skill-forge/issues/206)), each
applying to a repo whose workflows run on pull requests: `merge-section` (`AGENTS.md` or
`CLAUDE.md` has a "Merging into dev" heading), `release-triggers` (a workflow limits
`pull_request` to `branches: [main]`, and one has `workflow_dispatch`) and `path-selected-gates`
(`AGENTS.md` or `CLAUDE.md` runs the kit's `run` command, or the older block with `INPUT_BASE=origin/dev`). A file test cannot
see a ruleset, so a required check left on `dev` is the owner's step.

**In cloud threads.** `install` records each rule's checks in `state.json`
(`ruleStates.<name>.checks`, optional, as the registry gave them). Doctor,
`installed` and the install report run them live on the cloned repos (with
`SKF_FROM_REPOS=0`, not at all), only for rules that are on, so the result
follows the repos as they are, also when a refresh did not reinstall. Each repo
a check applies to is `adopted`, `missing` or `unknown` (more than 200 files
match a condition with `contains`, the repo's file list cannot be read, the check
was stopped after half a second, as a slow pattern is, or the 2-second budget ran
out); `unknown` is never reported as missing.

- Doctor: `D-rule-unadopted` (note, owner `thread-pr`) per missing result, with
  the check's `fix`; the doctor JSON `rules` entries gain `adoption: [{ check,
  repo, state }]`. `version` stays 1.
- `installed [--json]`: the same `adoption` in `ruleStates`, and a line
  "Rules not adopted where they apply".
- Install report: each rule entry gains `adoption` (at most 20), which SKF Cloud
  shows on the Project page as "applies, not adopted".
- No thread-start line: a thread fixing something else is not told.
- The steward's diagnose item 10 (`SD-rule-adopt`) drafts each fix; with no
  results from doctor it runs the checks itself.

An older `skf-cloud` ignores `adoption`; an older SKF Cloud ignores it in the
report. Rollback: remove `adoption` from the registry entries; the next install
records no checks, and the next install report sends none.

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
For Project rules, clear the Project's settings and its chosen mark: the next
thread start composes the whole variant again. An older `skf-cloud` ignores
`ruleStates` and `rulesChosen` and installs the whole variant. For organization rules, turn them off;
an older `skf-cloud` removes their files and installs the public rules they replaced.
