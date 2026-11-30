# MCP servers per Project (spec)

Status: proposed, spec only. Joe asked on 2026-11-30 for "MCP connector per project", with
the spec written now and the build left for later. Tier 3: it adds a declaration variable to
`bin/skf-cloud.mjs`, writes entries into the user-level `~/.claude/settings.json` and adds a
`state.json` field. Nothing here is built until Joe approves this spec.

## Problem

claude.ai connectors belong to the account, so every Project and every thread sees all of
them. Joe's example: one Project's threads need an AWS MCP server to run operations, and
the others never should. Skills are already scoped per Project and per repo (setup
variables and `skill-forge.json`), but MCP servers are not scoped at all.

## What was tested (2026-11-30, multi-repo thread, cwd `/home/user`)

| Question | Result |
|---|---|
| Where do account connectors come from? | The host sends them over http at thread start (an `mcp_set_servers` control request). They are not in any config file, and `~/.claude.json` has no `mcpServers`. |
| Does a repo's `.mcp.json` load? | No. Project scope is read only from the folder the session starts in, which is `/home/user` here, not from repo subfolders. Even in that folder the server shows "Pending approval", and a repo's own `.claude/settings.json` (`enableAllProjectMcpServers`) does not approve it. Only the user-level `~/.claude/settings.json` (`enableAllProjectMcpServers` or `enabledMcpjsonServers`) does. |
| Does a user-scope server (`mcpServers` in `~/.claude.json`) connect? | Yes, at CLI level (`claude mcp list`). Whether a new thread loads it at start is **not yet proven** (see Verification). |
| Does a user-scope server added mid-thread load? | No. Only the config present when the thread starts counts. |
| Can a thread hide an account connector? | Yes. `"permissions": {"deny": ["mcp__<Server>"]}` in `~/.claude/settings.json` removed every tool of that connector at once, mid-thread, and removing the rule brought them back. |

The deny rule only keeps a thread's tool list clean. It is not a security boundary: the agent
can edit `~/.claude/settings.json`. Protection for a server like AWS comes from its
credentials: scoped IAM credentials that exist only in that Project's environment secrets.

An allowlist ("only these connectors") cannot be built on this: deny always wins over
allow, and the setup script cannot see the account's connector list.

## Overlap check (done before filing)

| Existing | What it does | Relation |
|---|---|---|
| doctor `D-connectors-unchecked` (`CONNECTORS_PROMPT`) | Asks the thread's agent to report failed and unused connectors as account settings only the owner can change. | Kept. Its fix text gains the per-Project option (change 2). |
| `D-skill-suggest` / unused-skill prompt | Prompt-based suggestions from the session's own lists. | Same pattern: the agent judges use, a script only writes what the owner declared. No change. |
| Decision 2026-11-26 (setup = static bootstrap, MCP server = dynamic use) | Setup runs before a thread starts. | This spec stays in setup: what a Project's threads see is decided before they start. |
| Thread refresh (`docs/THREAD-REFRESH.md`) | `install --refresh` rebuilds the declaration from `state.json`. | It reads the new `mcpHide` field like `skills`, so refreshed threads keep the rules. |

## Changes

### 1. `SKF_MCP_HIDE` (new, optional declaration variable)

A comma-separated list of MCP server names, spelled as in tool names (`mcp__<Name>__…`),
for example `SKF_MCP_HIDE=Vercel,Supabase,Gmail`. Each name must match
`^[A-Za-z0-9_-]{1,64}$`; anything else stops the install with a clear message.

`install` (and `install --refresh`) then:

- adds `mcp__<Name>` to `permissions.deny` in `~/.claude/settings.json` for each name,
  keeping every other key and every deny entry it did not write;
- removes a deny entry it wrote earlier when that name is no longer listed;
- records the list as `mcpHide` in `state.json`. A `state.json` without `mcpHide` reads as an
  empty list, so older states keep working.

The variable is per environment, and each Project has its own environment, so this is the
per-Project scope Joe asked for.

### 2. Adding a server to one Project (docs only, no new code)

A server that is not an account connector, such as an AWS MCP server, is added by that
Project's setup script with Claude Code's own command, at user scope, with credentials
taken from the environment's secrets:

```bash
claude mcp add --scope user aws -- <server command> # credentials come from env vars, never literals
```

Only Projects whose setup script has the line get the server, which makes it opt-in without
any Skill Forge code. The steward's setup-script section and `CONNECTORS_PROMPT` gain one line
each: "To hide an account connector in this Project, add it to `SKF_MCP_HIDE`; to give only
this Project a server, add a `claude mcp add --scope user` line to its setup script."

### 3. Doctor

- `D-mcp-hide-unknown` (note, `owner-paste`): a `mcpHide` name matches no server the thread's
  agent lists. Part of `CONNECTORS_PROMPT`, since only the agent sees the list.
- Doctor JSON stays `version: 1`: one new id, same shape.

## Contract diff

| Interface | Before | After |
|---|---|---|
| Declaration variables | `SKF_REF`, `SKF_BASE`, `SKF_RULES`, `SKF_AGENTS`, `SKF_SKILLS`, `SKF_PROJECT_RULES_FILE`, `SKF_FROM_REPOS`, `SKF_REPOS_DIR`, `SKF_DEADLINE_MS`, `SKF_DEFAULT_SKILLS`, `SKF_REFRESH` | same, plus optional `SKF_MCP_HIDE` |
| `~/.claude/settings.json` | refresh hook only | plus `permissions.deny` entries `mcp__<Name>` that Skill Forge owns |
| `state.json` | `ref`, `rules`, `agents`, `skills`, `fromRepos`, … | plus optional `mcpHide` (array of names) |
| Doctor JSON | `version: 1` | `version: 1`, new note id `D-mcp-hide-unknown` |

All additions are optional. A setup script without `SKF_MCP_HIDE` behaves as today.

## Rollback

Remove `SKF_MCP_HIDE` from the setup script and rebuild the environment: the next install
removes the deny entries it wrote. Reverting the code leaves the entries in old snapshots
until the environment is rebuilt; they are harmless deny rules.

## Verification before build

1. Live test that a user-scope server written by the setup script loads in a new thread: add
   a harmless stdio server with `claude mcp add --scope user` to a test environment's setup
   script, start a thread and check that its tools are listed. If the host ignores user scope,
   change 2 is dropped and the spec is revised.
2. Live test that a deny entry written by setup (not mid-thread) hides an account connector at
   thread start.

## Acceptance criteria

- With `SKF_MCP_HIDE=Tutored`, a new thread lists no `mcp__Tutored__*` tool. Without it, it does.
- Removing a name and re-running install removes only that deny entry. Deny entries the owner
  wrote by hand are never touched.
- `install --refresh` with an old `state.json` (no `mcpHide`) succeeds and writes no deny entry.
- An invalid name (`mcp__*`, a space, a path) stops install with a message and no write.
- Unit tests cover parsing, merging into an existing `settings.json`, removal and the old-state
  read; `npm test`, `node bin/cli.js lock` and `validate` pass.

## Open questions for Joe

- Is the AWS server a claude.ai connector or a server the setup script would add? The first
  needs change 1 in every other Project; the second needs only change 2 in its own Project.
- Should a thread be able to switch a hidden server back on for itself (a small
  `skf-cloud mcp show <Name>` that removes the deny entry, which works mid-thread)? Left out
  until a real need shows up.
