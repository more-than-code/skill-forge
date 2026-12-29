# Hiding account connectors per Project (spec)

Status: approved by Joe 2026-12-08 ("Approve and build"), built in PR #129 (DD `1bae`). Tier 3: it adds an optional
declaration variable to `bin/skf-cloud.mjs` and an optional `state.json` field. Trimmed on
2026-12-08 from the parked spec in PR #50 to the hide part only.

## Problem

claude.ai connectors belong to the account, so every Project's threads load all of them. The
Skill Forge Project never uses Vercel, Gmail or Google Calendar (steward check, 2026-12-08),
yet every thread carries their tool lists: Vercel alone has about 200 tools. Other Projects
(Tutored, Briefed) do use Vercel, so removing it from the account is not an option. Skills are
already scoped per Project; connectors are not.

## What was tested

| Question | Result |
|---|---|
| Where do account connectors come from? | The host sends them at thread start; they are in no config file (2026-11-30). |
| Can a thread hide one? | Yes. `"permissions": {"deny": ["mcp__<Server>"]}` in the user-level `~/.claude/settings.json` removes every tool of that connector at once, mid-thread, and removing the entry brings them back (2026-11-30; checked again 2026-12-08 with `mcp__Gmail`: all 31 Gmail tools left the thread's list at once). |
| Does `install --refresh` keep other keys of `settings.json`? | Yes: the hook writers (`syncHook`) change only their own hook entries. |

The deny entry keeps a thread's tool list clean. It is not a security boundary: the agent can
edit `~/.claude/settings.json`. An allowlist ("only these connectors") cannot be built on it,
because the setup script cannot see the account's connector list.

## Overlap check

| Existing | Relation |
|---|---|
| doctor `D-connectors-unchecked` (`CONNECTORS_PROMPT`) | Kept. It already asks the agent to report connected servers the Project has no use for; its advice gains one clause: "or, to hide it from this Project only, add it to `SKF_MCP_HIDE`". |
| Decision 2026-11-26 (setup = static bootstrap) | Fits: what a Project's threads see is decided by its setup script. |
| Thread refresh (`docs/THREAD-REFRESH.md`) | Unchanged behaviour. The deny entries live in the snapshot's `settings.json`, which refresh keeps; refresh carries `mcpHide` over in `state.json` like other fields. |

## Change

### `SKF_MCP_HIDE` (new, optional declaration variable)

**Since issue #264** the list lives in SKF Cloud: **Hidden connectors**, under Thread settings on the project's page, or
`update_project` with `hidden_connectors`. It wins over the variable, an empty list hides nothing, and a project that has
not set it keeps what the variable or the last setup said (`state.json` `mcpHideSetup`). Each thread start applies it to
that same thread, with the ownership rules below. SKF Cloud can only add `mcp__<Name>` deny entries, never an allow
entry or any other setting. The variable stays for a Project without SKF Cloud.

A comma- or space-separated list of MCP server names as they appear in tool names
(`mcp__<Name>__…`), for example `SKF_MCP_HIDE=Vercel,Gmail,Google_Calendar`. Each name must match
`^[A-Za-z0-9_-]{1,64}$`; a bad name is logged and skipped, the rest still apply (install never
fails over it).

`install` then:

- adds `mcp__<Name>` to `permissions.deny` in `~/.claude/settings.json` for each name, keeping
  every other key and every deny entry it did not write;
- removes an entry it wrote earlier (listed in the previous `state.json` `mcpHide`) when that
  name is no longer listed;
- records the names whose entries it owns as `mcpHide` in `state.json`. A name whose entry the
  owner had already written by hand is not recorded, so dropping it never removes the owner's
  entry. A `state.json` without the field reads as an empty list.

`install --refresh` and `install --top-up` apply the project's list the same way (since issue #264; before it they left
the entries alone).

### Steward

`claude-project-steward` (0.22.0) names the variable in its setup-script section (one line, like
`SKF_WORK_GATE`), and its connector check offers it for connected servers the Project never uses.
The change to a Project's setup script goes to the owner as an `update_environment` approval
card, as every setup-script change does.

### Left out until a real need shows up

From PR #50: adding a server for one Project only (`claude mcp add --scope user`), the doctor
note `D-mcp-hide-unknown`, and a per-thread command to show a hidden server again.

## Alternatives

- **A raw line in the setup script** that edits `settings.json` itself. No Skill Forge change,
  but every Project copies a JSON-editing one-liner, the steward cannot read or check it, and
  removing a name means hand-editing it out again.
- **Remove the connector from the account.** Breaks the Projects that use it.

## Contract diff

| Interface | Before | After |
|---|---|---|
| Declaration variables | `SKF_REF`, `SKF_RULES`, `SKF_AGENTS`, `SKF_SKILLS`, … | same, plus optional `SKF_MCP_HIDE` |
| `~/.claude/settings.json` | Skill Forge hooks | plus `permissions.deny` entries `mcp__<Name>` that Skill Forge owns |
| `state.json` | `ref`, `rules`, `agents`, `skills`, … | plus optional `mcpHide` (array of names) |
| Doctor JSON | `version: 1` | unchanged (only the `D-connectors-unchecked` fix text gains a clause) |

All additions are optional: a setup script without `SKF_MCP_HIDE` behaves as today, and older
`state.json` files keep working.

## Rollback

Clear the list in SKF Cloud; the next thread start removes the entries it wrote. Without SKF Cloud, remove
`SKF_MCP_HIDE` (or a name from it) from the setup script and rebuild the environment; the next install does the same. Reverting the code leaves the entries in
existing snapshots until they are rebuilt; they are harmless deny rules.

## Acceptance criteria

- Unit: names parsed and validated; entries merged into an existing `settings.json` without
  touching other keys, hooks or hand-written deny entries; a dropped name's entry removed;
  re-running install is idempotent; an old `state.json` (no `mcpHide`) installs and writes no
  deny entry; refresh keeps `mcpHide`.
- `npm test`, `node bin/cli.js lock` and `validate` pass.
- Live: with `SKF_MCP_HIDE=Vercel,Gmail,Google_Calendar` in the Skill Forge environment, a new
  thread lists no `mcp__Vercel__*`, `mcp__Gmail__*` or `mcp__Google_Calendar__*` tool, and the
  Tutored and Briefed Projects still list Vercel.
