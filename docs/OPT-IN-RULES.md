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

## Rollback

Set the switch to `false` or remove it: the next `sync` removes the block. An
older `skf` ignores `instructions.rules` and syncs as before.
