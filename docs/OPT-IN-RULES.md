# Opt-in rules

An opt-in rule is a few lines of agent instructions that Skill Forge offers but
never installs by default. No instruction variant includes one, and `skf agent
install` never writes one. A repository switches a rule on in its own
`skill-forge.json`, and every path that reads that file applies it.

Spec: [issue #142](https://github.com/more-than-code/skill-forge/issues/142).

## Rules in the registry

| Rule | What it says |
|---|---|
| `mcp-first` | Operate products only through their MCP tools, CLI or API; when a tool is missing, file the gap instead of using a browser. |

Each rule is an `optInRules` entry in `registry.json`:

```json
"optInRules": [
  {
    "name": "mcp-first",
    "version": "0.1.0",
    "description": "One line: what the rule asks of the agent.",
    "file": "inventory/agents/opt-in/mcp-first.md"
  }
]
```

`validate` checks the name (lowercase letters, digits and hyphens), the version,
a one-line description, that the file exists under `inventory/`, and that the
text is at most 15 lines: anything longer is a skill. `lock` records each rule
as `rule:<name>`. Bump the version when the text changes.

A rule is not a skill: a skill loads only when its description matches the
task, and an opt-in rule is for moments a skill cannot rely on, such as an agent
operating a product that meets a missing tool.

## The switch

```json
"instructions": {
  "variant": "cloud",
  "version": "^0.1.0",
  "rules": { "mcp-first": true }
}
```

- `true` switches the rule on for this repository. `false` and absent both mean
  off; write `false` to record that the repo declines the rule.
- A rule has no version range: it is installed at the version of the registry
  that reads the manifest.
- A rule works with any variant and with none (`variant` can be left out).
- A name the registry does not have: `skf sync` refuses it before writing.

## With the `skf` CLI

`skf project rules` lists every rule and whether it is on, below the variant in
use; `skf project rules on <name>` and `off <name>` edit the manifest and run
`sync`, which writes each rule that is on into `AGENTS.md` as its own marked
block. See "Opt-in rules" in [CLI.md](CLI.md) for the block format and the
checks. `skf project status` shows the variant and the rules that are on beside
the skills.

## In cloud threads (`skf-cloud`, with or without SKF Cloud)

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

Set the switch to `false` or remove it: the next `sync` removes the block, and
the next thread start removes the rule file. An older `skf` ignores
`instructions.rules` and leaves an existing rule block in `AGENTS.md` as it is:
after a revert, remove the block by hand, or with `skf project rules off <name>`
on a current `skf`. An older `skf-cloud` ignores the field and `optIn`, and
removes the rule files as no longer declared at its next refresh to a new ref.
For Project rules, empty the Project's list: the next thread start removes the
files.
