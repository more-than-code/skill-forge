# Skill Forge — Design

Last updated: 2026-08-30

Skill Forge exists for two goals:

1. **Evaluate** — measure how the agent tool and its artifacts (managed
   instructions, skills, subagents) perform *together*, sliced by SDLC lenses:
   work phase (exploration/planning, implementation, verification, review) and
   task type (UI, backend, integration, e2e testing), plus risk tier and cost.
2. **Evolve** — revise those artifacts based on the evaluation evidence, and
   verify that each revision actually improved outcomes.

The registry/installer is the substrate that makes both possible: it versions
every artifact, locks its integrity, and deploys it reproducibly — so a
"configuration under test" is a precise, hashable thing, and performance deltas
can be attributed to specific artifact changes. This document records the current
architecture, the design principles, the target evaluation framework, and the
roadmap.

## Design Principles

1. **The repository is the source of truth.** Runtime files (`~/.claude/CLAUDE.md`,
   `~/.codex/AGENTS.md`, `~/.copilot/instructions/agents.instructions.md`,
   `~/.grok/AGENTS.md`, skill and agent directories) are deployment targets. Edit
   inventory, then reinstall; `diff-*` commands detect drift.
2. **Integrity is locked.** `registry.json` is the human-maintained manifest;
   `registry-lock.json` carries SHA-256 integrity per artifact file. A stale lockfile
   is a validation error.
3. **Minimal always-loaded context.** Shared process lives in `core.md`; tool
   specifics live in overlays; occasional-use material (templates, rubrics) lives in
   skills that load on demand. Registry-repo-only rules live in repo-local
   instruction files, not in the composed output.
4. **Deterministic instrumentation over instructed self-reporting.** Anything that
   must happen reliably (usage stats, monitoring, telemetry) is implemented as
   harness hooks or OTel — never as an instruction the model may forget.
5. **Per-tool asymmetry is intentional.** Role sets and enforcement differ by tool
   capability; definitions are never copied between tool directories.
6. **Privacy by default.** Instrumentation records metadata only — agent names,
   models, token counts, costs, durations. Prompt and response content is never
   captured (OTel content flags stay off; the stats hook strips them).

## Current Architecture

### Artifact types (registry-tracked, installable via CLI)

| Type | Inventory | Runtime target | Notes |
|---|---|---|---|
| Skills (24) | `inventory/skills/<name>/` | Profile-vendored: `.agents/skills`/`.claude/skills` per consumer repo, `~/.agents/skills`/`~/.claude/skills` via the `$HOME` profile | `name`/`description` frontmatter; versions and `tags` in registry only; see Project Skill Profiles below |
| Managed agents | `inventory/agents/core.md` + `<tool>/` overlay | Tool instruction file | Composed at install; `{{placeholder}}` tokens resolved from per-tool `vars` |
| Subagents | `inventory/subagents/<tool>/` | Tool agents dir | Role sets differ per tool (see below) |
| Hooks | `inventory/hooks/claude-code/`, `inventory/hooks/grok/` | `~/.claude/hooks/skill-forge`, `~/.grok/hooks` | Deterministic usage-stats writer and delegation-mode reminder; Claude Code also gets the git guard and the staleness check. Claude uses a settings snippet, Grok loads a hook JSON directly |

### Composed instruction model

`core.md` (shared process: risk tiers, explore→spec→implement, gates, delegation,
review lenses) + tool overlay, joined with a separator at compose time.
Placeholders like `{{explore_agent}}`/`{{plan_agent}}` resolve per tool
(`researcher`/`planner` for Codex and Copilot, `Explore`/`Plan` for Claude Code,
`explore`/`plan` for Grok), so the deployed file names the right agents with no
mapping prose. `validate` fails on unresolved placeholders and warns on unused vars.

### Delegation model

- **Codex / Copilot CLI:** five maintained roles (`bulk_worker`/`bulk-worker`,
  `researcher`, `validator`, `planner`, `reviewer`). Codex pins sandbox modes,
  current role-specific models, and reasoning efforts; its custom-agent files are
  the source of truth because those values take precedence over inherited defaults.
- **Claude Code:** three maintained roles (`bulk-worker`, `reviewer`, `validator`)
  with pinned model-family aliases, effort levels, and explicit tool allowlists.
  `reviewer` is read-only; `validator` excludes direct edit tools but retains
  `Bash`, so its source-write restriction also relies on instructions and active
  permissions. Exploration and planning use built-in `Explore`/`Plan`, which
  inherit model and effort and are harness-enforced read-only.
- **Grok:** three maintained roles (`bulk-worker`, `reviewer`, `validator`);
  exploration and planning use the built-in `explore`/`plan` agents (read-only).
  `reviewer` uses `permission_mode: plan`; parent may pass `capability_mode` on
  `spawn_subagent` for tighter tool filters.

### Observability (current)

- **Stats hook** (`skill-forge-stats.mjs`): Claude Code `PostToolUse`(Agent/Task) and
  `SessionEnd` events, and Grok `PostToolUse`(spawn_subagent), `SubagentStop`, and
  `SessionEnd` events, append schema-versioned JSONL to `~/.skill-forge/stats/` —
  exact agent names (including custom subagents), task descriptions, session IDs.
- **OTel stack** (root `docker-compose.yml`, project `skill-forge-otel`, loopback
  only): collector (4317/4318) → Prometheus (9090) → Grafana (3001) with the
  provisioned "Claude Code Token Economics" dashboard. Claude Code native telemetry
  splits token/cost by `query_source` (main/subagent/auxiliary) and `agent.name`.
  Raw per-request events retained to `otel/data/claude-events.jsonl`.
- **Known limitation:** user-defined subagents report as `agent.name="custom"` in
  OTel; exact attribution comes from joining the stats JSONL on `session.id`.
- **Catalog site** (`skill-forge site`): self-contained static HTML — skills by tag,
  subagents per tool, composed-agent previews, stats aggregates.

### Verification

`npm test` (node:test): registry validation, placeholder resolution
per tool, stats writers (including the no-prompt-content guarantee), site
generation. `validate` + `diff-*` are the standing gates after any inventory change.

**Portability gate (skills).** `validate` rejects two classes of hardcoded path in
any skill file — an absolute home path (`/Users/<name>/…`, `/home/<name>/…`) and a
reference to the skill's *own* vendor location (`.agents/skills/<self>`,
`~/.claude/skills/<self>`, …). Both are wrong the moment the skill is vendored
somewhere else, and a skill is vendored into whichever profile declares it: a repo,
an umbrella, or `$HOME`. The check runs inside `skill write`/`bump` as well, so a
bad path is reported as a partial write rather than reaching the registry.

Observed 2026-09-03: `product-parity` documented its own harness as
`~/.agents/skills/product-parity/scripts/parity-gate.mjs`. Moving the skill from the
`$HOME` profile to a project profile broke all three documented commands, silently,
in the only repo that ran them.

## Project Skill Profiles (shipped 2026-07-19)

Status: implemented — `skf project`/`skf home`/`sync` landed 2026-07-19 (CLI
1.2.0) with the home namespace, minimal home seed, and tool-derived sync
targets following 2026-07-20 (CLI 1.3.0). This section is the design of
record; per-tool global skill installs were removed the same day it shipped.

Skill Forge should support a conventional package-manager-style project workflow:
skills are authored and versioned in the Skill Forge registry, while each
repository declares the subset it depends on and vendors exact copies of those
skills into its own tree. The declaration is positive and physical: a skill is
active for a project because its body sits at a project-local discovery path the
harness and activation protocol already read — not because an instruction asks
agents to ignore globally installed alternatives.

### Scope: skills, and opt-in instruction variants

Skills are project-scoped. Since 2026-11-12, managed agent instructions can be
too, opt-in per session root: `instructions.variant` and `instructions.version`
in `skill-forge.json` make `sync` write the variant into marked blocks in the
root's `AGENTS.md` and `CLAUDE.md`, and exclude skf-managed ancestors'
instruction files from Claude Code (`claudeMdExcludes` in the untracked
`.claude/settings.local.json`). The reasons, which reverse part of the
2026-07-19 decision below: a variant can only be compared (evaluated) per
project if the global file is not loaded alongside it; cloud sessions and fresh
clones read only what the repository carries; and Claude Code stacks every
ancestor's `CLAUDE.md`, so an umbrella and its children must each carry their
own copy and skip the others. Sync edits only the text between its markers, so
the rest of those files stays user prose and `sync --check` never reports it.
The global installs below still exist while consumers migrate.

Since 2026-11-24 the `cloud` variant (`requiresClaude`, `maxLines: 150`) is the
compact core for repositories worked by Claude Code cloud sessions, which read
only the repository (`tasks/spec-cloud-sessions.md`).

The rest of this section is the original reasoning, which still holds for
subagents and hooks. Before 2026-11-12, managed agent instructions, subagents,
and hooks all remained global per-tool installs:

- They are runtime configuration, not task-domain dependencies — the process
  (risk tiers, delegation roles, gates) is the same in every repository.
- They do not have the activation-boundary problem: instructions and hooks load
  wholesale, and subagent role sets are always relevant.
- Tools already offer native project-level overrides (repo
  `CLAUDE.md`/`AGENTS.md`, project agents directories) if a repository ever
  needs a delta; Skill Forge edits them only when a profile opts in (marked
  instruction blocks). It does check two of
  them: `skf project instructions` reports, read-only, whether a session root
  has `AGENTS.md` and, with the `claude-code` shim, a `CLAUDE.md` that imports
  it. `skf project scaffold` only creates a missing one from a placeholder
  template and never overwrites an existing file; it also records the role.

Project-scoped subagent or hook profiles can be proposed later if evaluation
shows per-project role variation matters.

### Naming

- `skill-forge.json` is the project manifest. The full name is clearer than
  `skf.config.json` because the file describes project artifact dependencies, not
  just local CLI preferences.
- `skill-forge.lock.json` is the generated project lockfile: exact resolved
  versions, integrity hashes, and registry provenance.
- There is no `.skill-forge/` project directory. Sync writes only committed
  artifacts (manifest, lockfile, vendored skill bodies, managed instruction
  blocks; a repository with `"generated": "ignored"` commits only its own skills
  and a managed `.gitignore` block instead, see the 2026-11-25 decision rows), plus, where managed instructions exclude skf ancestors, one
  machine-local file: Claude Code's own untracked `.claude/settings.local.json`,
  kept out of git through `info/exclude` and recomputed on every sync rather
  than locked.
- Machine-local, per-user state lives in `~/.skill-forge/` (or `$SKILL_FORGE_HOME`), never in a
  project. `hosts.json` there declares the remote machines this machine may delegate to
  (`skf home hosts`). It is hand-written and per machine on purpose: how a host is reached is a
  fact about one machine's network, and `"dedicated": true` is a trust grant that must stay a
  deliberate act by the user. It holds no secrets, no project data and no probe results, and a
  probe can measure a host but never declare it dedicated.

### Mental model

The model has three layers:

1. **Registry = source and cache.** The skill-forge checkout holds every skill
   body with locked integrity; the CLI resolves from its own inventory. There
   are no per-tool global skill installs to maintain or verify.
2. **Project manifest.** A repository declares the skills it needs, optional
   profile inheritance, and the agent tools whose discovery paths sync writes.
3. **Project sync.** `skf sync` resolves the manifest, vendors the resolved
   skill bodies into the repository, and pins versions and hashes in the
   lockfile.

The activation boundary is physical: in a synced repository, Skill
Forge-managed skills exist only at the project's discovery paths, so the
harness and the activation protocol can only see the declared profile. This is
deterministic in the sense of design principle 4 — no instruction has to tell
agents which globally installed skills to ignore. It also makes skill use
auditable in code review (vendored diffs travel with the change that needed
them) and evaluation runs attributable to the repository tree alone.

### Manifest shape

Minimum useful shape:

```json
{
  "schemaVersion": 1,
  "extends": ["baseline"],
  "skills": {
    "dependencies": {
      "frontend-engineering": "^0.1.0",
      "design-sync-svelte": "^0.1.0"
    },
    "local": {
      "my-override": ".agents/skills/my-override"
    }
  },
  "tools": {
    "codex": true,
    "claude-code": true,
    "copilot-cli": false,
    "grok": false
  }
}
```

Design notes:

- `extends` names profiles defined in a `profiles` section of `registry.json`
  (profile name → skill names/ranges), versioned and integrity-locked like
  every other registry artifact. Merging is a union; if a profile and the
  project declare conflicting ranges, the resolved version must satisfy both or
  sync fails with a diagnostic. `extends: []` gives a fully explicit skill set.
- Semver ranges select among published versions. The inventory holds exactly one
  version per skill, and `registry-versions.json` (written by `lock` from the base
  branch's first-parent history) records each superseded version with the last
  commit that carried it. Sync and `skf-cloud` take the current version when it
  fits every declared range, else the highest indexed version that does, fetched
  at its commit and checked against that commit's lock; with none, sync fails
  and `skf-cloud` skips with a warning that names the versions available. Git
  commits stay the version archive (2026-11-28 and 2026-12-14 decisions).
- `skills.local` declares hand-authored project skills so sync can tell them
  apart from vendored copies, include them in the fingerprint, and refuse name
  collisions instead of overwriting.
- `tools` records the supported tool set (part of the configuration
  fingerprint) and controls which project-local discovery paths sync writes.
  Skills are written once to `.agents/skills/`; a tool-specific dir is a symlink
  to it, never a second copy, so narrowing the tool set can never prune the
  store out from under another tool's reader.
  Today only `claude-code` has a tool-specific dir (`.claude/skills/`); the
  other entries are inert metadata until a tool grows native project-skill
  support. `init` defaults all tools to enabled — narrow with `--tools` or by
  editing the manifest.
- `instructions.role` (`repo`, `umbrella` or `child`) is an optional key written
  by `skf project scaffold` and read only by the `instructions` and `scaffold`
  commands; `sync` and `status` ignore and preserve it. It is not part of the
  lock: the project lock hashes the registry and the resolved skills, never the
  manifest, so recording a role cannot make `sync --check` stale.
- `instructions.variant` and `instructions.version` (written by `skf project
  instructions use`) are different: `sync` acts on them, so a declared variant
  must be well-formed, and the lock records the resolved variant (below). A
  non-object `instructions` still never breaks `sync`.
- Negative controls such as `deny` remain rare compatibility escapes (for
  example, suppressing one inherited home-profile skill) — not the activation
  mechanism.

Generated lockfile shape:

```json
{
  "schemaVersion": 1,
  "registry": {
    "name": "skill-forge",
    "version": "1.1.0",
    "commit": "782fe3b...",
    "lockIntegrity": "sha256-..."
  },
  "skills": {
    "frontend-engineering": {
      "version": "0.1.0",
      "integrity": "sha256-...",
      "source": "registry"
    },
    "postiz": {
      "version": "0.2.0",
      "integrity": "sha256-...",
      "source": "catalog",
      "commit": "2c73901e..."
    },
    "my-override": {
      "path": ".agents/skills/my-override",
      "integrity": "sha256-...",
      "source": "local"
    }
  },
  "instructions": {
    "variant": "full",
    "version": "0.1.0",
    "sha256": { "agents": "sha256-...", "claude": "sha256-..." }
  }
}
```

A `catalog` entry is a third-party skill from the SKF Cloud catalog (spec
#190): a name the registry has no installable skill for. `sync` reads the
public catalog (`SKF_CATALOG_URL`, default `https://ingest.skillforgecloud.com`;
`SKF_CATALOG=0` turns it off), picks the live row, or with ranges the highest
live or superseded row inside them, fetches its files from the author's GitHub
repository at the row's `commit` (cached under `~/.cache/skill-forge/catalog`),
checks each file's SHA-256 and vendors it like a registry skill. The registry
wins a name both have; a retired row or a hash mismatch fails the sync. `skf
project add` takes a catalog name too, at `^<live version>`.

Skill Forge's own skills are in that catalog too, signed and with their text
(skill-forge-cloud issue #163). With the public key it holds
(`OFFICIAL_KEYS` in `lib/catalog.js`; [CLOUD-THREADS.md](CLOUD-THREADS.md)),
`sync` takes an official skill from there when the catalog has a newer version
in range than the checkout, or the checkout lacks the skill; its lock entry then
has `"source": "catalog"`. Otherwise, and whenever SKF Cloud cannot give it, the
checkout does, but never an older version than the lock took from SKF Cloud: the
locked version stays while a copy that matches the lock is on disk (`sync --check`
passes), and without one the sync stops and changes nothing.
`SKF_OFFICIAL_SKILLS=repo` keeps to the checkout.

A dependency may be a full name, `<namespace>/<short name>`
([PROJECT-SKILLS.md](PROJECT-SKILLS.md), "Full names"). Lock entries and folders
stay keyed by the short name; an entry declared by its full name also records
`"namespace"`, and no other entry does, so existing locks do not change. Two
different skills with one short name fail the sync, naming both. A Skill Forge
CLI from before full names stops with an error on one, so a repository declares
a full name only once everyone who runs `skf sync` in it has updated.

`instructions` is present only when the manifest declares a variant; `sha256`
hashes the rendered blocks, which is how `sync --check` tells a hand-edited
block from a stale one.

`registry.commit` anchors provenance to an exact registry state. Registry-side
paths are deliberately absent: the consumer repository never resolves anything
from the registry checkout after sync, so recording its internal layout would
only invite staleness.

### Sync targets

`skf sync` vendors each resolved skill as a plain copy to the dirs the enabled
tool set actually reads:

- `.agents/skills/<name>/` — the tool-neutral path for instruction-protocol
  discovery; written only when a tool *without* native project-skill support
  (codex, copilot-cli, grok) is enabled. A Claude-Code-only profile skips it
  so skills aren't committed twice for a single reader.
- `.claude/skills/<name>/` (when `tools.claude-code` is true) — Claude Code
  surfaces project skills natively from this path, which beats
  instruction-only discovery.

Changing the tool set re-derives the targets: the next `skf sync` prunes
managed copies from dirs that are no longer targets (declared `skills.local`
paths are exempt), and `sync --check` flags them until it runs. A profile with
no tools enabled is an error.

Plain copies over symlinks: relative in-repo symlinks would deduplicate but add
platform caveats, and sync already owns drift detection for every written copy.
All sync outputs are committed, except the untracked `settings.local.json`
exclude entries described under "Scope".

### Revised install flow

The current installer writes selected artifacts directly to a target directory:

```bash
skf install frontend-engineering --type skill --path /tmp/skill-export/frontend-engineering
```

That remains available as a low-level escape hatch for bootstrapping and
debugging (bare `skf install` with explicit type and path — see the CLI
disposition below), but for skills the primary workflow becomes manifest-driven:

```bash
skf project init
skf project add frontend-engineering design-sync-svelte
skf sync
```

Behavior:

- `skf project init` writes `skill-forge.json` non-interactively with all tools
  enabled (`--tools` narrows); a four-way prompt to control one behavioral bit
  would be ceremony.
- `skf project add <skills...>` searches the registry, shows matching names,
  versions, tags, and descriptions, then updates `skill-forge.json`.
- `skf skill bump` / `set-version` offer to retarget the registry repo's own
  profile and the `$HOME` profile when the new version falls outside a
  declared range (a 0.x minor bump vs `^0.x.y`). `--update-pins` is the
  non-interactive form; other consumer repos still update on their next
  `project add` / hand edit + `sync`.
- `skf sync` resolves the manifest, vendors the skills, and writes or updates
  `skill-forge.lock.json`.
- `skf sync --check` is read-only and exits non-zero when the manifest,
  lockfile, or vendored copies disagree. Because the only machine-local state
  sync produces is the untracked Claude settings file, recomputed from the
  checkout's location, this is a complete check in CI, not just on developer
  machines. A repo with `"generated": "ignored"` keeps its registry copies
  machine-local too: CI runs `skf sync` before `--check`, which also consults
  `$HOME` unless `--no-home` or `SKF_NO_HOME=1` is set.
- `skf project status` is the human-facing view: which skills are active, which
  came from which profile, which are local overrides, and what is stale. It
  absorbs what a separate `diff-project` command would report — two commands
  (`sync --check` for machines, `project status` for humans) instead of
  overlapping ones. A `doctor` that only repeated those checks would be
  redundant, so `skf project doctor` exists only as a composition (below).
- `skf project instructions [--check] [--json]` is the one read-only check that
  is not about the skill profile (its `use` action is the exception: it writes
  the manifest and syncs). It stays a separate command because its
  subject is user-owned prose, not vendored skills: folding it into `sync
  --check` would report permanent false drift on files people edit (the managed
  blocks are different: `sync --check` hashes only the text between their
  markers), and into
  `project status` would mix instructions into a profile view that exits 0. It
  runs only where a `skill-forge.json` exists, since that file already marks a
  session root, so children meant to inherit from their umbrella are never
  flagged.
- `skf project doctor [--check] [--json]` composes the read-only checks behind
  one report and one exit code, so a repository needs a single CI gate: the
  skill-profile check (the `sync --check` logic), the instructions check, and
  layout rules keyed on the recorded `instructions.role`, and (since
  2026-11-12) a managed-instructions section that compares this root's variant
  and version with each skf ancestor's. Apart from that section it adds no check
  of its own to those two and keeps them as separate commands, so each stays
  usable alone. Layout rules: an umbrella needs its `tasks/todo.md` ledger and
  that ledger's absolute path in `AGENTS.md` (issues), and names each child
  repo there (a warning, because the match is a heuristic); a child's
  `AGENTS.md` mentions `SESSION.md` and git ignores its `tasks/` ledger
  (issues, the latter asked of `git check-ignore` so `.gitignore`,
  `.git/info/exclude` and global excludes all count). A root with no recorded
  role has its layout section skipped with a pointer to `skf project scaffold
  --role`, which records the role without creating anything when the files
  already exist. Warnings and notes never fail `--check`; a section that cannot
  run is reported as an issue and the others still appear. A missing or invalid
  manifest, a bad role, or `$HOME` abort with exit 1 before any report.

This revises the install concept from "write this artifact to this directory" to
"make this repository match its declared Skill Forge profile."

### Home profile (replacing per-tool global skill installs)

The home profile is the same mechanism as a project profile, rooted at the
home directory: a `skill-forge.json` in `$HOME`, synced to `~/.agents/skills`
and the enabled tools' user-level skill directories. "Global install" stops
being a separate mechanism and becomes the home profile — declared, locked,
and drift-checked. The `skf home init|add|status|sync` namespace is the
ergonomic spelling ("`skf project` at `$HOME`" reads wrong); each subcommand
delegates to the project implementation with the root pinned to `$HOME`, so
there is no second code path.

The home profile is deliberately minimal: `skf home init` seeds only
`skill-forge-project` (the bootstrap skill that lets agents drive skill
selection). Process baselines (`security-baseline`, `coding-discipline`,
`code-quality`) belong in each repo's own profile — that keeps repos
self-contained and attributable from their own tree, and avoids the same
skill being surfaced twice (home + repo) to agents.

### Activation strategy

No `link` or `reference` modes. Vendored copies need no indirection at all:
symlinks would tie repository state to machine-local paths, and generated
pointer files would reintroduce the instructional boundary this design removes.

Known limits, stated honestly:

- The physical boundary covers Skill Forge-managed skills. Unmanaged personal
  skills in user-level tool directories are still surfaced by the harness;
  Skill Forge cannot and does not gate those.
- Home-profile skills are visible in project sessions alongside the project
  profile — intended, since baseline skills should be active everywhere. A
  project that must suppress an inherited home-profile skill is back to an
  instructional `deny`; keep the home profile small so this stays rare.

### Agent discovery and precedence

The activation protocol is unchanged: metadata is discovered first, full skill
bodies load only after activation, and project-local skills take precedence
over global skills with the same name. With profiles, same-name precedence
becomes:

1. Hand-authored project skills declared in `skills.local`.
2. Vendored project skills resolved by `skill-forge.lock.json`.
3. Vendored overlay skills resolved by the untracked `skill-forge.local.lock.json`
   (one checkout only; a name is never in both the profile and the overlay).
4. Home-profile skills.
5. Unmanaged tool-neutral or tool-specific global skills.
6. Platform/system skills when relevant.

`skf sync` never overwrites a path it does not own: a name collision with an
undeclared local skill is a hard error naming the path and the fix (declare it
in `skills.local` or rename).

### Evaluation and drift

The configuration fingerprint for a run becomes derivable from checked-in
state: manifest hash, lockfile hash, and vendored content hashes, plus the home
profile's lockfile hash for the session environment. Each evaluation run
records those alongside the synced tool set and exact skill versions —
attribution no longer depends on what happened to be installed on the machine.

The local overlay (below) is the one exception: it is untracked by design, so a
run in a checkout with an overlay must also record `skill-forge.local.lock.json`,
or its skills are invisible to attribution.

### Local overlay (shipped 2026-11-06)

A session rooted in a linked git worktree reads only that worktree's
`.agents/skills`, which the child repo's tracked profile fills. Skills the slice
needs beyond that (an umbrella-only skill) would otherwise have to be committed
into the child repo and merged with its branch, or hand-copied, which the Skill
Location Policy forbids.

`skf project add <skill> --overlay` writes an untracked `skill-forge.local.json`
(registry `skills.dependencies` only). `sync` resolves it separately from the
tracked profile, vendors into the same store, and writes an untracked
`skill-forge.local.lock.json` with `source: "overlay"` entries; the tracked lock
never contains them. Overlay paths are kept out of git by one marked block per
work tree in the repository's shared `info/exclude` (located via
`git rev-parse --git-common-dir`, as `dispatch.sh` does). Because that file is
shared, `sync` in any checkout removes a skill's line from every overlay block as
soon as a tracked profile declares it — an excluded new folder would otherwise be
left out of `git add -A` while `sync --check` passed.

Rejected: a stateless `sync --add` (no record, no staleness check or prune),
declaring in the tracked profile without committing (one `git add -A` merges it),
and `.gitignore` (tracked). Limits: git work trees only, on top of an existing
`skill-forge.json`; `skill bump --update-pins` does not rewrite overlay ranges;
`git worktree remove` runs no skf code, so `skf project overlay --clear` is a
retire step.

### Existing CLI disposition

Phase P also converges the CLI on noun-verb subcommands: every artifact type is
a namespace (`skf <type> <verb>`), matching the existing `skf skill …` and
proposed `skf project …` shapes. `--type` flags and the hyphenated `diff-*`
variants retire. A namespace holds its type's *primary* operations: for agents,
subagents, and hooks that is global install and diff; for skills it is
authoring only, because skill deployment is project-scoped and lives in
`skf project`/`skf sync`. With no per-tool global skill installs, the current
commands land as follows:

| Command | Today | Under Phase P |
|---|---|---|
| `skf skill …` (authoring verbs), `skf list`, `skf validate`, `skf lock` | Registry authoring and maintenance | Unchanged |
| `skf install --type agent/subagent` (+hooks) | Primary install path | Renamed `skf agent install`, `skf subagent install`, `skf hook install` — these stay global |
| `skf install` (bare) | Interactive install across types | Kept: interactive picker dispatching to the noun-verb commands, and the one low-level escape hatch (explicit type + path) for any artifact, including skills |
| `skf diff-agents` / `diff-subagents` / `diff-hooks` | Drift gates for global artifacts | Renamed `skf agent diff`, `skf subagent diff`, `skf hook diff` |
| `skf add <skill>` | Copies skills to a tool's global dir (default Codex) | Deprecated: repo use → `skf project add` + `skf sync`; everywhere use → home profile. Also avoids `add` vs `project add` meaning opposite things |
| `skf install --type skill` | Per-tool global skill install | Folded into bare `skf install` as a low-level escape hatch that points at the project workflow; `skf skill` stays authoring-only |
| `skf diff-global` | Skill drift vs. Codex runtime | Retired: skill half superseded by `sync --check`; other artifacts have their own `<type> diff` commands |
| `skf project init/add/status`, `skf sync [--check]` | — | Primary skill workflow |

Deprecation sequencing: ship `project`/`sync` first; `skf add` then warns and
delegates; the noun-verb renames land with hidden aliases from the old
spellings; removal comes only after the home profile and the one-shot global
cleanup exist, so no workflow is ever without a working path.

### Migration

- Migration off the per-tool global skill directories is complete: nothing
  writes or reads them, and `$HOME` skills live in `~/.agents/skills` and
  `~/.claude/skills` via the home profile.
- `diff-global`'s skill half is superseded (`sync --check` in `$HOME`); its
  agents, subagents, and hooks drift checks remain, since those stay global
  (instructions are also project-delivered as variants since 2026-11-12).
- The registry repo's change workflow becomes pull-based for skills: after a
  skill edit, the registry-side gates stop at `lock` + `validate`; consumers
  (each project repo and `$HOME`) pick up the new version on their next
  `skf sync`, verified by `sync --check`. Reinstall stays push-style only for
  instructions, subagents, and hooks. AGENTS.md's workflow wording needs the
  matching update when this ships.
- core.md's skill discovery wording shifts from per-tool global directories to
  project paths plus the home profile.

## Evaluation Model

**Unit of evaluation:** (agent tool × artifact configuration × task). The artifact
configuration is identified by the installed artifact versions — ultimately the
registry-lock integrity state — so results attach to exact versions, not to "the
current setup".

**Lenses (slicing dimensions):**

| Lens | Values | Source |
|---|---|---|
| Work phase | explore/plan, implement, verify, review | judge phase, task records |
| Task type | ui, backend, integration, e2e-testing, ... | run metadata; skill `tags` provide the default taxonomy |
| Risk tier | 1 / 2 / 3 | task records (`tasks/todo.md` blocks) |
| Delegation | main vs subagent, per agent name | OTel `query_source`/`agent.name` + stats JSONL |
| Economics | tokens, cost, duration | OTel |
| Configuration | artifact versions / lock hash | install manifest (planned) |

**Metric families:** output quality (Judge layer), runtime behaviour (Monitoring
layer), longitudinal reliability (Efficacy layer), and economics (OTel) — a
configuration is only "better" if quality holds or improves at acceptable cost.

## The Evolution Loop

Evaluation exists to drive artifact revision, closed-loop:

1. **Evaluate** — run real tasks; collect judge verdicts, monitor signals,
   efficacy metrics, and costs, sliced by the lenses above.
2. **Attribute** — findings map to specific artifacts and versions (a low PAR on
   implementation-phase UI tasks implicates the frontend skills or the
   implementing agent's instructions, at the versions recorded for those runs).
3. **Revise** — change **one artifact at a time** where practical; bump its
   version in `registry.json`; re-lock; reinstall. The version bump is the
   experiment boundary.
4. **Re-evaluate** — compare metrics across configuration versions (PAR/DDR/cost
   per version). Keep the change if quality holds or improves at acceptable cost;
   revert otherwise.
5. **Record** — outcomes land in the Key Design Decisions log below and
   `tasks/lessons.md`; systemic findings become new skills or checklist entries.

This loop has run informally already (e.g. the 2026-07-13 subagent consolidation
followed a review-driven evaluation); the framework below makes it measured
instead of judgment-only.

## Target: Three-Layer Evaluation Framework

Evaluates output quality, runtime behaviour, and longitudinal reliability across
the phases of core.md's pipeline (Explore → Spec → Implement → Verify → Review —
one vocabulary; judge phases alias onto these names).

### Layer 1 — Judge (post-phase quality gates)

- A single `phase-judge` skill with per-phase rubric companion files (5 metrics,
  each with WHY / UNIT / HOW), invoked as `/phase-judge <phase> <run-id>`.
- Two-pass protocol mapped onto existing delegation: Pass 1 re-derives the expected
  baseline from sources (built-in `Explore`, read-only); Pass 2 audits output
  against it (`reviewer` subagent, severity-tagged findings). Every deduction cites
  a source file.
- Verdict CLEARED / SOFT PASS / BLOCKED; BLOCKED writes `blocked` status into
  `tasks/todo.md` (reuses §5.1 gate semantics — no new state machine).
- Each run writes `judge-metrics.json` to `~/.skill-forge/judge/<project>/` against
  a schema versioned in this repo.
- **Tier-scaled:** mandatory two-pass for Tier 3; single-pass or opt-in below.

### Layer 2 — Monitoring (real-time, deterministic)

- Design amendment vs. the original framework: **hook-based, not embedded
  self-audit.** A second managed hook tracks per-session reads/writes/searches in
  `~/.skill-forge/monitor/` and fires soft annotations through the hook protocol
  (agent sees the warning, continues).
- **EBM** (Execution Budget Monitor): tool-call volume without progress signals,
  cross-referenced with near-real-time OTel cost.
- **SAG** (Specification Anchor Guard): runtime version is heuristic only
  (same-file edit churn, edits with no spec/test touched); the semantic judgment —
  "correcting output instead of the spec" — belongs to the Judge layer post-hoc.
- Log is JSONL (schema-versioned); `agent-monitor-log.md` is a rendered view, not
  the source format. Claude Code only; other tools degrade honestly (documented).

### Layer 3 — Efficacy (longitudinal)

- `skill-forge efficacy [project]` computes, from the Efficacy Ledger (a join of
  stats JSONL + judge-metrics + OTel session costs, keyed by session and stamped
  with the configuration fingerprint), sliceable by every lens above:
  - **PAR** — first-attempt judge pass rate per agent/phase.
  - **DDR** — do SOFT PASS warnings predict downstream BLOCKED verdicts? Needs a
    small Defect Attribution Map schema linking warnings to later defects.
  - **SFI** — specification fidelity / context drift; advisory only, built last.
- Rendered in the catalog site's Evaluation section; optionally a Grafana panel.
- Run identity: ledger schema defines `run_id` (project slug + timestamp); the
  judge stamps it into every artifact it writes.

## Related Work

See [LANDSCAPE.md](LANDSCAPE.md) for the surveyed open-source neighbors per
pillar, the differentiation thesis, standing build-vs-borrow decision rules, and
the borrow backlog mapped to the roadmap phases below. Check it before building
any new component.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | **Configuration fingerprint**: `install` writes an install manifest (`~/.skill-forge/installed.json`: artifact versions + lock hash); the stats hook stamps it into session records. **Task-type dimension**: `task_type` field in the stats/judge schemas, defaulting from the skill-tag taxonomy | Next — enables attribution for everything below |
| P | **Project skill profiles**: `skill-forge.json` + `skill-forge.lock.json`, `skf project`/`skf home` commands, vendoring `skf sync` + home profile replacing per-tool global skill installs, `sync --check`/`status` drift checks | **Shipped 2026-07-19/20** (CLI 1.3.0) — Phase 0's fingerprint should now derive from profile manifests/lockfiles instead of a separate install manifest |
| A | `phase-judge` skill + rubric companions, judge-metrics schema (phase, tier, task_type, run_id, config fingerprint), verdict wiring into `tasks/todo.md` | After 0 — spec drafted on request |
| B | Monitor hook (EBM + heuristic SAG), monitor JSONL + site rendering | After A |
| C | `efficacy` CLI (PAR, DDR, per-lens and per-configuration comparison), Evaluation site section; SFI stub | After B |

### Other open items

- `diff-global` is retired (hidden, deprecation notice): skills are checked by
  `sync --check`/`home sync --check`; agents, subagents, and hooks have their
  own `<type> diff` commands. Registry `runtimeTarget` has been **dropped from
  skill entries** (it pointed at the retired per-tool global dirs and nothing
  installed skills there); `validate` no longer requires it for skills and
  `skill list/read --json` no longer emit it. Agents, subagents and hooks still
  carry it. `diff-global` filters on that field, so it now lists nothing — it
  remains only to print its deprecation notice, and can be removed outright.
- No registry version archive, by decision (2026-11-28, Key Design Decisions):
  the inventory holds one version per skill and git commits are the archive.
  The version-to-commit lookup is `registry-versions.json` (2026-12-14), which
  also serves the eval job's `previous` baseline.
- `install --yes` still prompts interactively for the target path; `--yes` should
  imply the default path for scripted use.
- Codex/Copilot equivalents for the stats hook (no hook support today — revisit as
  those tools grow event mechanisms). Grok has a first-class stats hook.
- Template extraction follow-ups: §8/§9/§13 are done; audit remaining always-loaded
  content periodically.

## Key Design Decisions

| Date | Decision | Rationale |
|---|---|---|
| 2026-08-30 | Claude maintained subagents pin model-family aliases and effort; built-in `Explore`/`Plan` remain inherited | Preserve role-specific cost/quality without replacing Claude's harness-managed built-ins |
| 2026-07-13 | Claude Code drops `researcher`/`planner` for built-in `Explore`/`Plan`; `reviewer`/`validator` get `tools:` allowlists | Harness enforcement beats prose contracts; less maintenance |
| 2026-07-13 | Dedupe `coding-discipline` (process) vs `code-quality` (artifact) | Both always co-activate; duplicated rules are paid context |
| 2026-07-13 | Bug Fix Report Template moved into `testing-strategy` | §8 already mandates activating that skill — guaranteed load without always-on cost |
| 2026-07-14 | Registry-only rules extracted to repo-local `CLAUDE.md`/`AGENTS.md` | Consumer projects shouldn't carry registry-repo instructions |
| 2026-07-14 | Compose-time `{{placeholder}}` substitution with per-tool `vars` | Deployed files name tool-correct agents; validate enforces resolution |
| 2026-07-14 | Usage stats via deterministic hooks, JSONL, metadata-only | Instructed self-reporting is unreliable; content capture is off-limits |
| 2026-07-14 | OTel (collector/Prometheus/Grafana, loopback) for whole-session economics | Native `query_source`/`agent.name` split answers delegation-cost questions |
| 2026-07-14 | Evaluation framework: one phase vocabulary; hook-based Layer 2; tier-scaled judge | Avoid dual taxonomies, unreliable self-audit, and unbounded judge cost |
| 2026-07-18 | Grok first-class: agents overlay, subagents, hooks | Grok has built-in `explore`/`plan` + hooks JSON discovery; role set mirrors Claude Code asymmetry rather than copying Codex |
| 2026-07-19 | Project skill profiles: skills vendor per-project; home profile replaces per-tool global skill installs | A physical activation boundary beats an instructional one; the repo tree alone carries the pinned content, so fingerprints and reproduction come from checkout |
| 2026-07-19 | Managed instructions, subagents, and hooks stay global (instructions: partly reversed 2026-11-12) | Runtime configuration, not task-domain dependencies; tools already offer native project-level overrides |
| 2026-07-19 | CLI converges on noun-verb subcommands (`skf <type> <verb>`); `skf skill` stays authoring-only | Namespaces hold each type's primary operations — skill deployment is project-scoped (`skf project`/`skf sync`); `--type` flags and hyphenated `diff-*` commands retire behind aliases; bare `skf install` remains the picker and escape hatch |
| 2026-07-20 | `skf home` namespace; home profile seeds only `skill-forge-project` | "project" at `$HOME` reads wrong; a minimal home keeps baselines per-repo, so repos stay self-contained and no skill is surfaced twice (home + repo) |
| 2026-07-20 | Sync targets derive from the manifest `tools` map | `.agents/skills/` only when a non-Claude tool is enabled; `.claude/skills/` for Claude Code; narrowing the tool set prunes orphaned copies and husk dirs |
| 2026-10-04 | `skf project instructions`: a read-only check for `AGENTS.md` and `CLAUDE.md` in a session root | The layout was prose only, and 11 child repos had `AGENTS.md` without the `CLAUDE.md` Claude Code reads. Scoped to roots that declare a profile; `CLAUDE.md` required only with the `claude-code` shim; no scaffold or manifest change yet (Phase 2) |
| 2026-10-04 | `skf project scaffold`, and an optional `instructions.role` in the manifest | The check could report missing files but not fix them. Create-only (exclusive create, so symlinks are never written through), placeholder templates, `CLAUDE.md` only with the `claude-code` shim. The role is stored because role-aware layout checks (a later `project doctor` that composes `sync --check`, `instructions` and those rules) need it; the project lock hashes the registry and resolved skills, never the manifest, so the key cannot make `sync --check` stale, and only the instruction commands validate it, so a bad value cannot break `sync` or `status` |
| 2026-11-06 | Local overlay: untracked `skill-forge.local.json` + its own lock, kept out of git by a per-work-tree block in the shared `info/exclude` | Worktree slices need skills their child repo's profile does not declare, without committing them into that repo. Separate locks keep the tracked lock byte-identical; promotion into a tracked profile clears the exclude lines everywhere, because a shared exclude would otherwise hide the new tracked folder from `git add` |
| 2026-10-05 | `skf project doctor`: one read-only gate composing the profile check, `project instructions`, and role-aware layout rules | A repo needed three commands to be sure it was healthy. Composition only, so it reverses the earlier "doctor is redundant" argument without duplicating anything; the two checks stay separate. Severities came from a read-only scan of seven umbrellas (37 children): umbrella ledger 7/7 and absolute path 6/7 pass (issues), unnamed children 4/37 (warning, heuristic match), child SESSION.md hook and git-ignored ledger fail often enough to be real findings (issues, only where a root opts in with a recorded role). The ledger rule asks git itself, so any failure to run git (no binary, a refusal, a timeout) degrades to a warning |
| 2026-11-12 | Managed instructions ship per project as opt-in variants (`instructionVariants`; `skf project instructions use`); partly reverses 2026-07-19 | Comparing instruction variants needs projects that load only their own copy; cloud sessions and Claude Projects threads read only the repository, never `~/.claude`. Delivered as marked blocks in `AGENTS.md`/`CLAUDE.md`, the precedent being the shell-rc block, so user prose stays outside `sync --check`. Claude Code stacks ancestor `CLAUDE.md` files and sandboxing does not change what loads, so sync excludes skf ancestors with `claudeMdExcludes` in the untracked `settings.local.json`; those absolute paths are recomputed per checkout, never put in the tracked lock. `$HOME` never gets a block (it would load in every project). Phase 1 ships `full` (today's text, global files untouched); slim, the eval and global removal follow (`tasks/spec-project-instructions.md`) |
| 2026-11-07 | Enforcement hooks for Claude Code: `git-guard` (PreToolUse/Bash) and `staleness` (SessionStart) | Principle 4: what must happen reliably is a hook, not an instruction. The guard denies commit/push outside the session's project and answers **ask**, not deny, for main/master and for commands it cannot resolve: the harness's own permission prompt is the one thing a relayed peer message can never satisfy, so the hook does not have to judge who approved what. Grok deferred (not in recent use); its docs confirm the same reply format would work. |
| 2026-11-13 | Every consumer root declares the whole `$HOME` skill set (baseline, `umbrella-workspace`, `session-roles`, `role-*`) on top of its stack skills; extends 2026-07-20 | A repo opened in a Claude Project, cloud session or another machine gets only what it commits. Owner: "whole $HOME set to every root". Cost: project-over-home shadowing, bounded by syncing every root after each registry change and widening pins everywhere together (`umbrella-workspace`, `skill-forge-project`) |
| 2026-11-24 | A compact `cloud` instructions variant (`requiresClaude`, `maxLines`) and "skipped is not passed" in the core gate rules | Deploybot's cloud threads saw none of the workflow rules and merged migrations whose database tests had skipped themselves. `full` is ~650 lines with workstation-only parts (the `tasks/` ledger, external workers, podman); a separate short core is easier to follow and to evaluate than flags in one text. Project-scoped subagent vendoring was built and dropped before release: Project threads get subagents from the cloud environment's setup script instead (`tasks/spec-project-thread-setup.md`) |
| 2026-11-25 | Claude Project threads get Skill Forge from the cloud environment's setup script through `bin/skf-cloud.mjs` (install + read-only doctor) and manage their own setup with the `claude-project-steward` skill | Threads load `~/.claude` written by the setup script (tested: rules, skills and agents all load), but no `~/.claude` of the owner's and no repo branch other than the default. One environment layer gives every thread one copy of the workflow rules, subagents and shared skills, independent of any repo branch; repos keep only their facts. The file is dependency-free and fetched pinned from the public registry because a Project may exist only in claude.ai; the owner pastes what claude.ai has no API for, and threads diagnose and fix repos by PR (`tasks/spec-project-thread-setup.md`) |
| 2026-11-25 | A thread's skills come from the repos' `skill-forge.json`: `skf-cloud install` installs each declared registry skill once into `~/.claude/skills` unless `SKF_SKILLS` (the higher level) provides it, at the `SKF_REF` version when it satisfies every declaring range; repos commit the manifest and lock, not copies; `install --top-up` adds skills declared after the snapshot was built | One list instead of two (the setup script's and the repos'), one copy per name in every thread, no committed copies listed again as `<repo>:<name>`. One registry snapshot plus ranges, not each repo's exact lock, so two repos never need two copies of one name. The resolver is designed to take a target, repo dirs and a higher-level set (built so far: repo dirs and the higher-level set; the target is still `~/.claude`), so repo-rooted sessions (target `<repo>/.claude`, `$HOME` higher) and DD jobs (target `<handoff>/.claude`, no higher level) reuse it later (`tasks/spec-manifest-skill-install.md`) |
| 2026-11-25 | A repo can commit only what it owns: `"generated": "ignored"` keeps registry copies out of git through one `.gitignore` block skf maintains (`/.agents/skills/*` plus a `!` line per `skills.local` name), repo skills stay committed at normal depth, and project sync skips skills the `$HOME` profile provides at a satisfying version | Like npm: the manifest and lock are the record, `skf sync` (or the environment's installer) installs. Normal depth because Claude Code does not discover nested skills (probe) and nothing installs repo skills in threads or DD jobs. A per-name exception list for the repo's own skills, written by skf, instead of ignoring the whole folder, which silently swallows a new repo skill; `--check` proves the rules with `git check-ignore`. Opt-in, because flipping the default would rewrite 36 repos with copies still tracked (`tasks/spec-p2-generated-skills.md`) |
| 2026-11-26 | Approved design (not built): a remote Skill Forge MCP server for consumer agents — registry reads, skill checks with the CLI's own rules, and proposals that land only as draft PRs into `dev` ([MCP.md](MCP.md)) | Consumer threads have no `skf` CLI and no GitHub scope on skill-forge, so a lesson that belongs in a skill waits for the owner to open another thread. A connector reaches every Project with no setup-script change; the server keeps no drafts, runs the CLI (plus a new read-only `skf skill check`) in a sandbox without secrets, commits only `proposal/*` branches and that skill's paths under an App-only ruleset, accepts only patch bumps below 1.0 so no consumer range breaks, and never merges. Instructions, subagents and hooks get feedback issues only. Open questions settled on the proposed answers (MCP.md Decisions): Deploybot container, `server/` in this repo, owner-only proposals, GitHub issues for feedback, a secret-free CI workflow before the propose tools, no local `skf mcp`, no executable companions in v1. The setup script stays the static bootstrap (it runs before a thread starts, a connector only after); the server is for dynamic in-thread use: proposing and editing skills on the fly |
| 2026-11-26 | Proposed (not built): Skill Forge as a multi-tenant platform with a web console (the Console) ([PLATFORM.md](PLATFORM.md), [CONSOLE.md](CONSOLE.md)): tenants keep registries in their own git repos and their maintainers merge; SvelteKit Console and an all-Go platform (API, MCP endpoint, dispatcher, committer), with jobs on the Defect Drainer worker (see the rows below; anything executing registry content runs only in a sandbox), Postgres (Supabase) with row-level security per tenant; usage from observed hook events, metadata only; a sandboxed runner checks, proposes and evaluates skills (eval jobs: model API egress only, the tenant's own key, no GitHub key), feeding the Console's eval history | Owner: "This should be a SaaS platform, which means multi-tenants", and a Console to see the inventory, usage and evaluation history. SQLite fits one owner, not several services and tenants. Keeping registries in git preserves principles 1–2 and each tenant's own review; the platform indexes, serves and proposes but never merges |
| 2026-11-26 | Platform back end language, as it moved during the day (history; the current decision is the next row): Go for everything, then all TypeScript on Node 22, then Go for the API, MCP endpoint and committer with a TypeScript worker on Node, then **all Go** once jobs moved to the Defect Drainer worker and Promptfoo and the `skf` CLI became standalone CLIs. Eval framework: Promptfoo (owner confirmed) | Owner: Go for the serving path (performance, code that is easy for agents to write); Node only where its ecosystem is needed, which ended as a runtime for two CLIs in the job sandbox image. The committer stays the only holder of the GitHub App key throughout |
| 2026-11-26 | Proposed: platform jobs (check, propose, eval) run on the **Defect Drainer worker**, made a general-purpose sandboxed runner with bring-your-own-key, instead of a Skill Forge Node worker ([PLATFORM.md](PLATFORM.md#full-stack), [EVALS.md](EVALS.md), DD draft [DD-WORKER-JOBS.md](DD-WORKER-JOBS.md); filed in DD as `DEF-20261126-worker-general-purpose-job-runner-with-b-o0er`). Promptfoo grades in a check step after the agent, run as a standalone CLI from the Go worker, so the whole platform is Go and Node 22 is only a runtime in the job sandbox image for the `skf` and Promptfoo CLIs; suite format, baselines and metrics are proposals | Owner: the DD worker "is already a sandboxed agent tool integrated implementation"; it "should be a general purposed rather than just for fixed jobs"; users should bring their own key. Owner: Promptfoo "is a thin layer", a "CLI library used standalone. So a Golang program can also call it." One runner to harden; Skill Forge keeps its Go dispatcher and committer, so its App key never reaches DD |
| 2026-11-26 | One `review-checklist` skill for every review (rebased head, rerun gates, scope, security, tests, docs and contracts, CI config, visible fixes, project items), and one severity rubric plus a lens verdict in every tool's `reviewer` subagent | Review threads improvised their reviews and lenses ranked severity differently; repos add their own items in their own skills. Consumers opt in by declaring the skill: `core.md`, the cloud variant and the skf-cloud always-installed list (Tier 3 / public contract) are deliberately unchanged |
| 2026-11-27 | The signed-in web app is the **Console**, not a portal ([CONSOLE.md](CONSOLE.md), renamed from PORTAL.md): besides inventory, usage and eval history it runs operations (start evals and checks, re-run jobs, tokens, model keys, members, settings, reporting opt-in), each under the member's role and audited; registry content still changes only through PRs. The public landing site keeps the name Site | Joe, 2026-11-27: the signed-in app is called the Console (consumer projects' skill usage, evaluations and operations). Owner: "console is a better fit since user can see how their consumer projects using the skills, the evaluations … They can control, do some operations" |
| 2026-11-27 | Approved design (not built): the multi-tenant platform ([PLATFORM.md](PLATFORM.md)), the Console ([CONSOLE.md](CONSOLE.md)) and evaluation ([EVALS.md](EVALS.md)). All open questions settled on the recommended answers; evals use the drafted suite format, baselines `none` and `previous` (`previous` skipped for a new skill with no release), 3 repeats with a per-suite cost cap, first suites `coding-discipline` and `security-baseline`, Promptfoo as grader only. Open core is official: the CLI, `skf-cloud`, formats and public catalog are public here; the back end and Console are private | Owner, 2026-11-27: "I see. I agree. Go ahead." The open-core line keeps the CLI usable on its own while the hosted parts stay closed; the public side keeps the CLI `--json` output and the `eval_runs` and ingest schemas stable for the closed side |
| 2026-11-27 | `skf-cloud doctor` covers what the Marketing OS review found it silent on: repo skills that run unpinned remote code, a repo with instructions but no `skill-forge.json`, ignored `.claude/settings.json`, another machine's setup in repo instructions (remotes, commit identity, home paths), and, in a thread, a prompt for the Project instructions, the thread-limits judgment and the session's connectors | Six "No findings" runs that should have flagged something (DD requirements of 2026-11-27, direction approved by the owner). What a script can match reliably is a finding; what needs the session (its Project instructions, its connector list) or judgment (rules only one person or machine can follow) is a prompt for the thread's agent, as for skill suggestions. Doctor JSON stays `version: 1`: new ids only, same shape (spec in the PR) |
| 2026-11-26 | Cloud sessions and Claude Project threads commit and push their own branch without being asked; repository and Project rules about committing and pushing govern shared branches only (`main`, the default branch, the PR base): an own branch is isolated and reaches them only through a PR someone else merges. The owner merges; a separate reviewer thread the Project instructions name may merge reviewed, gate-green PRs into a base that is not `main` or the default branch (Joe, 2026-11-27, decision card: "Yes, into dev only") | Repo `AGENTS.md` files say "do not commit unless asked, do not push" for workstation sessions, while threads are expected to push a branch and open a PR; the cloud rules let stricter repo text win, so the two clashed (Deploybot harness review). One shared rule in the cloud variant's §8 (plus a scoped note in `full` §15 Git operations, which repos also render), which repos point to instead of carrying their own line (PR #2). `skf-cloud doctor` flags common phrasings of a blanket ban in repo prose, with the pointer as the fix, but not Project instructions, which may restrict threads on purpose |
| 2026-11-27 | `skf-cloud install` installs `claude-project-steward` by default, after `SKF_SKILLS`; `SKF_DEFAULT_SKILLS=0` turns it off ([DEFAULT-SKILLS.md](DEFAULT-SKILLS.md)) | Every Project's setup script repeated `SKF_SKILLS="claude-project-steward"`, and no repo declares the steward because it manages the Project's environment, not a repo. The script every setup runs adds it itself; one name hardcoded beside doctor's `ALWAYS_USEFUL_SKILLS` instead of a registry field. `state.json` and doctor JSON keep their shape |
| 2026-11-27 | Approved and built (PR #14): `skf-cloud.mjs ensure` installs a repo's declared skills on any machine, only when missing, into the ignored `<repo>/.claude/skills/`, with `claude-project-steward` as the agent-facing entry point (one published `AGENTS.md` line that points at it and bootstraps it) and a pinned SessionStart hook in the repo's `.claude/settings.json` as the deterministic trigger ([REPO-SKILL-INSTALL.md](REPO-SKILL-INSTALL.md)) | Local collaborators without `skf` (any OS) got none of the declared skills. Finishes the resolver target planned on 2026-11-25 (target `<repo>/.claude`, `$HOME` higher); Node built-ins, no symlinks, no tracked change (`.git/info/exclude`); an installed copy at or above the declared version is kept, an older one gets a loud warning and is not silently replaced (Joe), and a repo copy cannot override a user-level one because Claude Code ranks personal skills above project ones; repos with the `skf sync` link are left to sync. The steward owns it (Joe): it already finds and suggests what to install, so repo lines point at it, never at another skill or a repo script |
| 2026-11-27 | One `local-to-cloud-migration` skill moves a project's local Claude Code work into cloud sessions and then retires it from the machine: read-only audit, harvest plan, rescue, check from the cloud, delete. The owner confirms the harvest plan before anything moves and the exact delete list before anything is deleted | DD requirement from the Defect Drainer Mac cleanup; owner chose "Yes, one skill as recommended" over a check skill plus a cleanup skill (decision card, 2026-11-27) and asked for confirmation before the migration as well as the delete ("For the migration, user confirm should be invoked"). Any OS; runs in a local session or over Remote Control, since pushes need the owner's git credentials. Rescue pushes go only to `rescue/` branches after a secrets scan of every pushed commit, and no branch is rewritten. Project setup is handed to `claude-project-steward` rather than repeated. Opt-in like every skill: not added to skf-cloud's default list |
| 2026-11-28 | A separate, cloud-installable `landing-page` skill holds the landing-page procedure and the owner's site doctrine (value first, demonstrate, section order, claims ledger, one place per action, semantic palette with WCAG AA, gated wording, a site repo whose CI never deploys); hosting is described host-agnostically, with Cloudflare Pages as one example | Distilled from building a product site and the owner's review of it. `role-product-design` already covers claim honesty and private names in visuals, but it is workstation-only and tied to a role, so cloud threads never load it; the owner chose a new skill rather than a companion file inside it. Where both load, both apply: a claim goes live only in the release that ships the feature (the build flag only holds the wording until then), and a "planned" label is public only with the owner's approval |
| 2026-11-28 | The inventory keeps one version per skill. Older versions are reached by git commit: a Project's `SKF_REF` pins the whole registry, and any version stays readable at `<sha>:inventory/skills/<name>/`. A version-to-commit lookup (release tags such as `skill/<name>@<version>`, or a generated index) is added only when it is needed (revised 2026-12-14: consumer ranges need it now, as a generated index) | Two Projects on two versions are already covered by their own pins. Evals need the old version's commit, not a second copy in the tree. Per-version folders would change the registry and lock formats, turn semver ranges into version selectors (resolver, skf-cloud, doctor, MCP), copy a folder on every bump and leave old copies to drift; the only gain, mixing versions of different skills inside one Project, has no user yet. Version history for people lives in the Console, built from `registry.json` git history (owner approval, 2026-11-28) |
| 2026-11-28 | Revises the 2026-11-27 doctor row: with exactly one repo, empty Project instructions (`D-context-missing`) or instructions naming no PR base (`D-context-pr-base`) are a **note** owned by `thread`, whose fix asks the agent to confirm the repo's own instructions name the base; two or more repos (read-only references included) and no repos keep the issue ([#13](https://github.com/more-than-code/skill-forge/issues/13), Joe approved 2026-11-28) | Workflow rules §8 already accept a base the repository's own instructions name, so a one-repo Project's instructions only repeated its `AGENTS.md` (Marketing OS). The repo text is judged by the agent, not parsed: `prBase()` reads English only and Marketing OS names its base in Chinese. Doctor cannot tell read-only repos apart. Doctor JSON keeps `version: 1`: same ids and shape |
| 2026-11-28 | One `ui-design-tokens` skill holds every UI token value (colour roles for light and dark, type, spacing, radius, motion, shadow) as a DTCG `tokens.json` with a generated `light-dark()` `tokens.css`, a three-state theme switch and its own dependency-free contrast checker (WCAG 2.2 gate, APCA advisory). `quiet-ui-style-guide` holds only the rules for using the tokens, `brand-palette-roles` derives palettes into the same role names, and `landing-page` / `ui-portability-baseline` keep their rules and gain a pointer | The owner's plan for the design-system harvest: values in one place so the three skills never disagree; no dependency on a host's built-in `dataviz` skill, which cloud threads may not have; the harvested preset is corrected where it failed WCAG rather than copied |
| 2026-11-28 | A separate, cloud-installable `computerless-ops` skill moves ops workflows (releases, signing, keys, deploys, host access) to phone-approved paths one workflow at a time: a structured survey first (who, requirements, situation, intent), recommendations only from the answers with products as examples, non-exportable keys and a tested recovery path before anything is retired, CI with short-lived federated credentials and a protected approval whose gate the agent cannot change, an agent identity denied signing and admin rights, and a phone check per workflow. The "what similar users chose" step is left out until SKF Cloud offers it | Owner, 2026-11-28: a generic skill with one anonymised worked example (from Deploybot), not folded into `local-to-cloud-migration`: partial adoption is first-class, so it must not require a migration (the migration skill only points to it). Anonymous comparison needs a platform service that is designed but not built, so it is a separate platform requirement rather than a step the skill cannot run |
| 2026-11-28 | A `brand-palette-roles` skill turns a brand's seeds (primary, secondary, accent, background) and a light or dark look into 11 named roles for decks and reports, with eight style presets, CJK font pairings and PowerPoint theme slots printed as text. It ships its own dependency-free checker: WCAG 2.2 contrast is the gate, APCA the second check, Machado 2009 simulation for colour-blind safety; guards move OKLCH lightness until the contrast targets pass, instead of the prototype's fixed luminance thresholds, and missing seeds come from a named hue harmony | Harvested from a prototype's deck engine; the owner approved the plan on 2026-11-28 (one PR per skill). App token values belong to `ui-design-tokens`, and `landing-page` and `ui-portability-baseline` keep their colour rules, so this skill only points to them. No dependency on claude.ai's built-in `dataviz` skill or on a pptx skill, so it works wherever Skill Forge installs it |
| 2026-11-28 | Skill showcases: an optional `showcase/<skill>/` folder (a `showcase.json` with value, how it works, workflow and see it in action, plus the images it names) beside `inventory/`, rendered on the Site's skill pages; `validate` checks it. Trial on the four design skills first, reusing the landing-page method rather than a new skill (Joe asked for the trial, 2026-11-28) | Joe asked for skills presented like the landing page: value first, then how it works, the workflow and real samples. Outside `inventory/skills/` so `sync` never installs images and the lock never hashes them, mirroring `evals/<skill>/`; no skill, lock or manifest format changes. Authored with the skill so a change to one updates the other in the same PR. Diagrams are data (2 to 4 stages), not SVG, so the Site draws them with its own tokens and no inline styles. Samples come only from our own products; rules in [SHOWCASE.md](SHOWCASE.md) |
| 2026-11-29 | Doctor and the steward say what one run cannot see: every report covers only this machine and environment, lists each repo's local-session `ensure` hook (present, missing or not needed), reports a missing home refresh hook even when nothing is behind, and checks the setup script's fallback `SKF_REF` (658baf1 or newer) with `doctor --setup-script`; `ensure` says when an in-range copy is behind the pin ([INSTALL-COVERAGE.md](INSTALL-COVERAGE.md)) | A steward run on a fully current thread reported nothing while a collaborator's local session lacked the declared skills and another environment's fallback shipped no refresh hook. The repo hook stays opt-in (recommended, written on the owner's yes); a home-level hook for local machines is a separate item |
| 2026-11-30 | Third-party skills live in `inventory/skills/<name>/` like any other skill, with the upstream LICENSE in the folder, an optional `upstream` block in registry.json (`source`, `path`, `commit`, `license`, `modified`; or `copyright` and `homepage` for an installed copy with no public source), a `third-party` tag, a NOTICE entry per source and a "Modified by Skill Forge" note in changed files; `validate` checks the block and the LICENSE file. Only skills are copied, never a plugin's connectors, commands or hooks. First batch: 27 skills from the Marketing, Design, Data and Marketing Psychology plugins and frontend-design | Owner, 2026-11-30 (spec issue #46, DD 9zt3): plugin connectors fail behind the network allowlist and account-wide skills load in every session, so projects declare these per project in skill-forge.json instead. Launch simply and revise when needed; the Site can label official vs other-author skills and licences from `upstream` |
| 2026-11-30 | Third-party imports repeat through the `skill-forge-import` skill, a separate skill that writes through the `skf skill` CLI. It covers import, discovery (called by claude-project-steward), an on-demand upstream check (`scripts/upstream-check.mjs`, pinned commit vs HEAD) and when a plugin is safe to remove. The sources it may search and import from are a top-level `trustedSources` list in registry.json (`source` as `github:<owner>/<repo>` or an https URL, checked by `validate`); a new source joins only with the owner's ok, and the open web is never searched. Installed plugin copies are read from `~/.claude/plugins/synced/` in Project threads | Owner, 2026-11-30 (DD dct9): picked a separate skill over a companion of skill-forge-authoring; update checks run on demand, not on a schedule. Later, SKF Cloud may split trusted sources into official and user-owned ones |
| 2026-11-30 | The upstream check compares each imported skill's folder (`upstream.path`) between its pinned `upstream.commit` and the source's HEAD in one comparison, so a repository that moved without touching the skill counts as current; it contacts only `trustedSources`. A weekly GitHub Action (`.github/workflows/upstream-update.yml`) runs it and opens one PR into `dev` per changed skill: upstream's change applied with a three-way apply (Skill Forge edits stay), `upstream.commit` moved forward, markers moved to the new commit, a patch bump, the changed files and the diff, and a draft when something needs a hand. NOTICE names the commit of the first import and points to `upstream.commit` for the current one | Owner, 2026-11-30 (project chat): replaces the 'on demand, not on a schedule' choice above. Merging the PR is what moves the recorded commit; no PR when nothing changed. Needs the repository setting that lets GitHub Actions create pull requests |
| 2026-11-30 | The steward's skill gap report: per repo, the registry skills to add and the declared ones to drop, each citing its evidence (stack and config, the last 30 merged PRs, Defect Drainer items when connected, review feedback repeated across PRs) with a high, medium or low confidence and its reason; a multi-repo Project lists skills that fit every repo once. It only proposes: a declaration PR follows the owner's yes, and a need the registry lacks goes to skill-forge-import discovery | Doctor's `D-skill-suggest` named candidates but nothing said why they fit or which declared skills went unused, and new skills come only from a prompt, never a hook (owner, 2026-11-30). Built on `D-skill-suggest` and the steward's diagnose checklist (item 4), not a new path; no registry signal map (2026-11-27). Doctor's `D-skill-suggest` prompt says the same (propose, then a PR on the yes); its id, shape and doctor JSON `version: 1` are unchanged |
| 2026-11-30 | One place chooses a repo's skills: the steward's gap report in Project threads and cloud sessions; `skill-forge-project` applies the confirmed set and, only in a local session without a steward run, proposes a minimal stack-matched set. Replaces 2026-11-13: repos no longer declare the whole `$HOME` set (`umbrella-workspace`, `session-roles`, `role-*`) by default | The 2026-11-30 overlap audit found four places proposing skills (skill-forge-project, steward, doctor D-skill-suggest, import discovery) with different rules; work is now cloud-first and account and repo skill sets are kept lean (Joe, 2026-11-30) |
| 2026-12-01 | Retiring a skill takes two steps: a stub release at the next patch version (one-line description pointing at the replacement, so `^` ranges still resolve and `skf sync` keeps working), then deletion once known consumers have switched and the owner says go. First use: `api-contracts` and `migration-deprecation` merged into `contract-change` | `skf sync` and `validate` refuse a profile that names a skill the registry no longer has, and there is no alias mechanism; a patch-level stub reaches every `^0.x.y` pin (issue #62, approved by Joe 2026-12-01) |
| 2026-11-30 | Model choice in the composed rules (cloud variant §12, full core §7): everyday work runs on the session's default model; another model (Fable) only when the owner asks, only for that one-off task (usually a review), never for follow-up work; maintained subagent model pins unaffected ([#75](https://github.com/more-than-code/skill-forge/issues/75)) | Joe: "Fable thread is for one-off code review. We should use Opus model for everyday tasks, or the default." A Fable review thread had been handed follow-up coding. A rule, not a skill: a skill loads by task description, and handing over work is not a task anyone names |
| 2026-11-30 | The `retired` tag is the signal a consumer sees between a skill's stub release and its deletion: install, top-up and refresh record declared retired names in `state.json` `retired`; the thread-start skills line names them with the stub's description and asks the agent to offer the steward's migration (a PR per declaring repo, then top-up); doctor reports `D-skill-retired`. The replacement name comes from the stub's description (no `replacedBy` field); the offer repeats once per thread until the declaration changes; cloud threads only, `skf sync` unchanged | Retirement (issue #62) was silent until deletion. Hooks stay mechanical and can't prompt, so the hook reports a registry fact and the agent asks; the user's yes is the prompt (issue #74, approved by Joe 2026-11-30, "go with your picks") |
| 2026-11-30 | Outside sessions' token usage for DD run records comes from the transcript, attached by a `PreToolUse` hook to the DD resolving call (`usage` field: per-turn model, effort, tokens by type, stage; skills loaded), never from the agent. Interactive sessions only (`CLAUDE_CODE_ENTRYPOINT` allowlist); headless runs are collected by their caller. Off (`SKF_USAGE`) until DD accepts the field; never blocks or alters the call otherwise ([THREAD-USAGE.md](THREAD-USAGE.md), [#79](https://github.com/more-than-code/skill-forge/issues/79)) | Principle 4: instructed self-reporting of tokens and skills is unreliable (DD `9ro0`, `lm4w`). The call DD already authenticates carries the record, so no secret or network call in the hook. Joe 2026-11-30: "go with your picks"; only interactive agent use, not external programs |
| 2026-11-30 | `skf-cloud.mjs install` exits 1 only when nothing could be installed and no earlier install is recorded (no `state.json`), and its last stdout line names the class: network (save the script again or start a new session) or declaration (`SKF_REF`, a name). Every other failure still exits 0 and shows on the skills line. The setup block ends its install line in `\|\| SKF_FAILED=1` and the script ends in `exit ${SKF_FAILED:-0}`; doctor `--setup-script` notes an old `\|\| true` (`D-setup-script-exit`). The steward proposes setup-script changes with `update_environment` (an approval card), never a Settings paste | Tested 2026-11-30: an exit-1 setup still starts the session, keeps its work, shows "Setup script Failed" and tells the agent, and a failed build is not cached, so the next session retries; "always exit 0" kept an empty snapshot for a week (issue #81, approved by Joe 2026-11-30, "Approve as written") |
| 2026-12-01 | A thread's usage records (turns, skill loads, boundaries) and install state go to SKF Cloud's ingest API directly from user-level `Stop`/`SessionEnd` hooks (detached push from the transcript, cursor file), on only when the environment sets `SKF_CLOUD_URL` and an ingest `SKF_CLOUD_TOKEN`; the token stays in the environment and never passes through an agent ([CLOUD-USAGE.md](CLOUD-USAGE.md), issue #83) | The hook can't see a connector's OAuth token, and data must flow whether or not the agent acts; an ingest-only token bound to one environment limits a leak to adding records |
| 2026-12-01 | One `product-family-stack` skill holds only what must match across SKF Cloud, Deploybot and Defect Drainer (pinned versions, organization → project → repo and roles, sessions, tokens, API shape, console build, the per-brand theme contract); shared code follows in stages, a UI package (stage 2) and a Go module (stage 3), each taking only code already identical in two or more products ([PRODUCT-FAMILY.md](PRODUCT-FAMILY.md)). Decided with it: organization roles are `owner` > `admin` > `member` plus project-only access in every product (SKF Cloud aligns in platform #13), and both shared packages will be public under Apache-2.0 | Agents write standard code faster from their own knowledge than by reading a sibling repo, so the skill lists only the product conventions that must match; extracting before code converges would freeze three different designs into one package; Deploybot is public AGPL, so a private shared package would break its builds and source offer, and Apache-2.0 is usable from AGPL code |
| 2026-12-01 | Two install kinds: a **declared install** (a repo's `skill-forge.json`, every thread) and a **session install** (Joe 2026-12-01): a skill for one task in one cloud thread is installed into that thread's `~/.claude/skills/` from the SKF catalog, the registry's own and imported skills only; a skill from outside, even a trusted source, is imported first (Joe 2026-12-01) (skill-forge-import section 9; the steward's task check sends its "this task only" answers there), never declared, reported in one line and left for the container to discard. Local sessions read the `SKILL.md` instead, because their `~/.claude/skills/` is shared. Nothing sets a skill before a thread starts: whoever starts the thread names the skill in its first message and the thread installs it as its first step. No hook and no new skf-cloud command | Tested 2026-12-01 in a Project thread: a folder copied into `~/.claude/skills/` mid-session loads with the Skill tool after a few seconds to about 90 seconds, and removing it unloads it; repo files, `settings.json` and every other thread are untouched, and `install --refresh` leaves a skill it did not install alone. A thread has no way to receive files or settings before it starts, and a hook that installs from the first prompt would break Joe's 2026-11-30 rule that new skills are installed only from a prompt, never by a hook. Complements the parked per-Project skill hiding (#51): hiding narrows what a Project lists; this adds one skill to one thread |
| 2026-12-01 | When none of a session's listed skills covers a new task (its domain, stack or output; the default coding skills cover ordinary code changes), the agent asks the user once, in one question, whether to check the SKF catalog for a session install, and keeps working meanwhile; on yes the steward's task check does the matching, on no it does not ask again. The trigger is a rule in the composed instructions (cloud and full); the coordinator, which does not load them, gets one line in the Project instructions and passes the answer on as `session install: <skill>` or `skill check first` in the spawn note. Terms: a *session install* is that one-thread install, a *declared install* one a `skill-forge.json` or the environment declares ([NO-MATCH-SKILL-PROMPT.md](NO-MATCH-SKILL-PROMPT.md), PR #92, approved by Joe 2026-12-01) | Threads only looked for a skill when the user thought to ask; the steward loads by description, so the trigger must sit in rules every thread reads. Judging the gap from the listed descriptions costs nothing, while matching stays in the steward (Joe's 2026-12-01 rule) and no hook suggests or installs (Joe's 2026-11-30 rule). The thread-start all-clear now says "do not list or report installed skills" instead of "say nothing about skills unless the user asks", which would have silenced the question |
| 2026-12-05 | `landing-page` 0.3.0 drops its fixed section order: sections are ordered by meaning and weighted by the visitor's ranked paths (top path gets a header link and a hero secondary button that jumps down; safety and limits before features), with rules for action styles and icons. Guides for people and their agents (a visible `llms.txt` with a paste-ready prompt, a connect-over-MCP card) go in the same skill as section 5a rather than a companion skill | Joe 2026-12-05, from the deploybot.dev revision (DD lt1e, lptr): a stock order left the most important entry point mid-page. Joe chose to fold the guides into `landing-page`, which already owned `llms.txt` |
| 2026-12-06 | One `phone-usability` skill covers phone-first design and phone usability review as two modes over one rulebook (`RULES.md`: the width boundary, the overlay table, rules for every page, overlays, work tools and reading pages, the numbers, build lessons), with a measuring script (`scripts/phone-measure.mjs`, Playwright) that fails on sideways scroll, targets under 44 px, form text under 16 px, overlays leaving the screen and blocked zoom, lists checks a person decides, and groups findings by component and by how many pages share them. `quiet-ui-style-guide` keeps its 44 px and reflow lines as the floor and points to it (DD cmak) | Joe 2026-12-06 chose one skill with two modes over two skills: skills install separately, so a shared rulebook stays in one place only inside one skill. Hardened on the Site and the Console before release: long seeded names exposed the failures short test data hid, and 155 Console failures came from 6 shared places |
| 2026-12-06 | Work items first: where the Project instructions or the repo's AGENTS.md name a Defect Drainer project, every fix or feature starts from an item there (find or file it without asking, check it for overlap and raise conflicts before claiming, claim, report progress, submit and resolve per `defect-drainer-workflow`), in `core.md` §13 and the cloud variant §9. Questions, read-only research, reviews, releases and setup checks are exempt; with no DD project or connector the work is tracked in the PR or an issue (cloud) or `tasks/todo.md` (local). The cloud variant no longer says there is no shared ledger outside the repository. No Project-instructions line for the coordinator: it only starts threads, and each thread loads the rule and enforces it (Joe, 2026-12-06) ([#97](https://github.com/more-than-code/skill-forge/issues/97), DD jds4, approved by Joe 2026-12-06) | Joe's standing workflow ("file a DD item, claim it, work it") lived only in `defect-drainer-workflow`, which loads once an item is already named, and in some Projects' own instructions, so other projects skipped it. Conditional on a named DD project because `core.md` is public and installs for people without Defect Drainer; a generic tracker rule waits for a second tracker |
| 2026-12-06 | Starting a new Claude Project is a steward mode, not a new skill: run in a Project already set up, the steward writes one bootstrap prompt as a file in the spawning Project's shared files, which the owner pastes into the new Project's chat, (repos to add, Project instructions, a first thread that proposes the Skill Forge environment card and declares the main repo's skills by PR, a Defect Drainer project when used, the first work threads) and lists the owner's own steps (`claude-project-steward` 0.12.0, section 7 and `bootstrap.md`, DD bn6d) | The steward already owns setup scripts, declared skills and Project instructions, so a separate skill would overlap it. A new Project's coordinator can add repos and set instructions itself, and its first thread can read the steward from Skill Forge main, so the new Project needs no skills beforehand: run here, paste there, approve one card (Joe, 2026-12-06). No artifact: tested 2026-12-06, the new Project's coordinator could not open the owner's private artifact link |
| 2026-12-06 | Kit first: shared shell, UI and auth code (primitives, dialogs and sheets, nav, tables, search and filter bars, sign-in, sessions, tokens, MCP plumbing) is never written inside a product repo. It is filed in the Product Kit Defect Drainer project, built in `more-than-code/product-kit` and adopted by tag; code a sibling product already has is lifted into the kit, not reinvented; code a product has adopted from the kit is frozen there. The product's change waits as a draft or ships without the piece. Supersedes the 2026-12-01 trigger "extract only once identical in two products". The how lives in `product-family-stack` 0.2.0 (section 8); `phone-usability` and `quiet-ui-style-guide` send missing shared pieces to the kit ([PRODUCT-FAMILY.md](PRODUCT-FAMILY.md)) | Products kept building their own copies (Console PR 26's confirm sheet, the Skills-page filter bar) that the kit then had to reconcile; with the kit live, building once there is cheaper than building per product and converging later. A skill loads only when its description matches, so the always-on part goes in the instructions separately |
| 2026-12-06 | The steward's Project check covers kit first (`claude-project-steward` 0.13.0, diagnose.md item 6, DD 45ph): a repo whose manifests use product-kit but whose `AGENTS.md` does not name it, drift from its frozen table (versions, `replace` or patches, local copies of adopted pieces), local copies of pieces the latest kit release ships, and `product-family-stack` not declared. It reports and recommends only | The kit-first rule is active only where a repo names the kit, so a repo that adopts the kit without the section silently escapes it. A check on snapshot age was dropped (Joe, 2026-12-06): the thread-start refresh hook rewrites the rules before a thread loads them, and doctor's `D-ref-behind`, `D-refresh-hook-missing` and `D-refresh-failed` already cover a snapshot it cannot refresh |
| 2026-12-06 | A skill's usage window runs from its load to the end of the session, a manual compaction, or the next load of the same skill; new asks and automatic compactions no longer end it, because a compaction keeps an invoked skill in Claude Code. Replaces the 2026-11-30 window rule (to the next ask). The usage push sends `agent` (head), `source` and `sidechain` (loads) and `trigger` (compactions); a session install writes a marker file so its loads are told apart (folds in DD snb6). The core rules gain "one task per session": suggest a new thread or session first, ask the person to compact second; no `PreCompact` hook. Specs: issue #105 and skill-forge-cloud issue #31, approved by Joe 2026-12-06 (DD wkjz) | A compaction is not an unload, and an agent cannot run `/compact`; the transcript already records compactions |
| 2026-12-06 | Work gate (Phase 3 of spec #109): changing actions in an interactive session (repo edits, commit, push, tag, PR create or merge) need an active Defect Drainer item, kept by a `PostToolUse` hook on DD calls in `work/<session>.json` and checked by a `PreToolUse` hook; `off` by default, `warn` then `block` per Project (`SKF_WORK_GATE`, `SKF_DD_PROJECT`); fails open; a logged per-session waiver ([THREAD-WORK-GATE.md](THREAD-WORK-GATE.md), [#109](https://github.com/more-than-code/skill-forge/issues/109)) | Joe 2026-12-06: DD records work per task, the harness enforces the claim, warn first. Phase 0 probe: deny and added context reach the agent and subagents; hooks hot-reload |
| 2026-12-07 | The steward sets up and checks the three pieces that make "work items first" work in a Project that uses Defect Drainer (`claude-project-steward` 0.14.0, DD gqa4): the coordinator's work-items line in the Project instructions (the coordinator finds or files the item and puts its id in the thread's brief; the thread claims it, never the coordinator), the DD project named in each repo's `AGENTS.md`, and `SKF_WORK_GATE=warn` with `SKF_DD_PROJECT` in the environment. Bootstrap writes all three; diagnose.md item 7 reports missing ones only | The Tutored Project found the rule loaded but inert: its instructions read as covering existing bugs only, no repo named the DD project, and the gate was off. Only the claiming session can work a DD item, so the coordinator must not claim. Supersedes the 2026-12-06 call of no coordinator line for this rule (Joe, 2026-12-07) |
| 2026-12-07 | New skill `study-notes` saves a technical concept the user asks to keep as a short, self-contained note (what it is, why it matters, an example, where it came from) in the Briefed Library folder `study-notes` through the Briefed MCP connector, appending to a note on the same topic it wrote before. Technical notes only for now; interview prep may come later as a separate mode. Without the connector it says so and saves nothing elsewhere. It is a default declared skill in the steward's new-Project bootstrap (`claude-project-steward` 0.15.0), not an environment default and not an account skill (DD ij1u) | Notes from different Projects were saved wherever was at hand (artifacts, project memory, repo files) and ended up scattered. Declared per repo, it follows the rule that new skills reach a Project from a prompt, never from a hook, and keeps account skills lean. Not named after the harness, which means the installer and hooks (Joe, 2026-12-07) |
| 2026-12-06 | The #79 DD usage hook is retired: install and refresh remove it, `usage --hook` is a no-op that exits 0, and `usage --item`, `SKF_USAGE` and its doctor findings are gone. Task-level token usage is not recorded anywhere for now ([THREAD-USAGE.md](THREAD-USAGE.md), [#109](https://github.com/more-than-code/skill-forge/issues/109) amendment 5) | Phase 0 probe: auto mode denies a hook-changed DD call. Joe 2026-12-06 14:52 UTC: "token usage could be skipped now, as trivial for users"; DD keeps skills used per stage, SKF Cloud its load and install stats |
| 2026-12-07 | Model choice, revising the 2026-11-30 row (#75), cloud variant §12 and full core §7: everyday work (builds, fixes, tests, specs, reviews, release work) stays on the default model, Opus; Fable may plan, design and review without the owner asking, and never builds; a session may hand a small in-package part with a clear spec (not security or sign-in) to a Sonnet subagent, and mechanical parts to the pinned subagents; a session never switches its own model, and the model a thread starts on is the owner's call ([#115](https://github.com/more-than-code/skill-forge/issues/115)) | Joe asked for a per-task split (Fable plans and reviews, Opus builds across packages and releases, Sonnet small builds; DD 1cy0). A thread cannot switch its own model, so a Sonnet or Fable lane for whole threads would only mean the owner switching by hand. The rule keeps to what a session controls itself: its subagents. Joe: "go as you recommended" |
| 2026-12-07 | Skill Forge's rules are the single source of truth: Project instructions hold only Project-specific lines and never restate a workflow rule. The rules the coordinator must follow (it does not load the workflow rules) go in a steward-owned, numbered "Coordinator" block (skills for a task, work items, models), copied word for word into the Project instructions; the block number changes only when a line's wording changes (`claude-project-steward` 0.16.0, DD 42ca). A steward run (diagnose, never thread start) checks the Project instructions and project memory against the rules: an out-of-date class, `SD-coordinator-block` drift, and `SD-memory-rule` clashes, proposing fixes only (0.17.0, spec [#117](https://github.com/more-than-code/skill-forge/issues/117)). Core §10 now names private host names next to secrets and personal data | Project instructions had drifted into copies of core rules that went stale when a rule changed (the model rule, #116), and the coordinator kept following the old text. A bare pointer to the rules does not work: the coordinator would have to fetch and follow a file every turn. Joe, 2026-12-07: "go as recommended" |
| 2026-12-07 | Project memory keeps one home per fact: the owner's preferences, facts found by test, terms and pointers stay in memory; workflow rules go to Skill Forge's rules, coordinator rules to the Project instructions, product decisions to repo docs, and status of work to the work item and PR. The index holds pointers only under four headings (target 6 KB, note at 8 KB, issue at 12 KB; topic files 4 KB). A steward run (never thread start) reports `SD-memory-size`, `-index`, `-log`, `-dup` and `-home` and proposes a trim plan, applied as one batch only on the owner's yes; retiring a note archives it to the Project's shared files, then deletes it. The bootstrap seeds a new Project's index with the four headings (`claude-project-steward` 0.18.0, DD wp9v). The write rule that stops the growth, in the cloud rules and the coordinator block, is a separate Tier 3 spec | This Project's index had grown to 25 KB, past the roughly 16 KB sure to load, so the newest lines were cut first; most of it was status of finished work and copies of rules. Joe, 2026-12-07: "go ahead" on the Fable design (archive then delete, pointers-only index, the recommended options) |
| 2026-12-07 | Project memory write rule: the cloud rules (section 9) and the steward's coordinator block (block 2) tell sessions to put a note in its subject's file and only a pointer in the index, never status of work or a copy of a rule, and to trim or delete only through the steward's trim plan on the owner's yes (variant `cloud` 0.1.13, `claude-project-steward` 0.19.0, spec [#121](https://github.com/more-than-code/skill-forge/issues/121), DD wp9v) | The steward's memory check (0.18.0) only finds growth when someone runs it; threads and the coordinator both wrote status notes into the index. Joe approved the spec as written, 2026-12-07 |
| 2026-12-07 | Project skills: skills about a Project or its owner (study notes, a language, a harness for the owner's product) live in the SKF Cloud project's own list, which `skf-cloud.mjs` reads at every thread start (`docs/PROJECT-SKILLS.md`); without SKF Cloud the steward keeps them in the harness's Project-level setting (`SKF_SKILLS` for Claude Projects). The steward opts a skill in or out on the owner's ask, and `study-notes` is a Project skill for new Projects with SKF Cloud (`claude-project-steward` 0.20.0, specs [#124](https://github.com/more-than-code/skill-forge/issues/124) and platform #46, DD npcy) | A skill tied to the Project had no home that survives a change of repo or of agent harness. Joe approved both specs, 2026-12-07; workstation `skf sync` does not read the list |
| 2026-12-08 | New skill `tutored-harness` sends the account owner's own chat messages to Tutored (`log_study_messages`) as language-study material: each session logs the messages written to it, just before its reply, with a ~300-character reply excerpt; typed text is sent unchanged, dictated text has only recogniser slips fixed and listed as heard/meant (`t:`/`v:` override); corrections never appear in the chat. A Project's top-level chat is logged by one permanent feed thread, hourly (feed mode, `feed.md`); the coordinator never calls Tutored. Capture is on where a Project-instructions line says so, which the steward drafts at opt-in (`claude-project-steward` 0.21.0). Words, trouble spots and drills only on request (DD sa0q) | Joe, 2026-12-08: correction happens in the chatting agent's model, because the Project is the single source of truth for its own terms. A turn-end hook that sends the full reply from the transcript is a separate Tier 3 spec and waits on a Tutored token and HTTPS endpoint; until it ships every session uses the connector call |
| 2026-12-08 | Account connectors are hidden per Project with the optional setup variable `SKF_MCP_HIDE=<Name>,...`: install writes owned `mcp__<Name>` entries into `permissions.deny` in `~/.claude/settings.json`, removes them when a name is dropped, never touches other settings or hand-written entries, and records them as `state.json` `mcpHide`; refresh keeps them. The steward offers it for connectors a Project never uses (`claude-project-steward` 0.22.0, spec `docs/CONNECTORS.md`, PR [#129](https://github.com/more-than-code/skill-forge/pull/129), DD 1bae). Adding a server for one Project only is left out | Connectors are account-wide: the Skill Forge Project never uses Vercel (about 200 tools), Gmail or Google Calendar, but Tutored and Briefed need Vercel. A deny entry hides a connector's tools at once; it trims context and is not a security boundary. Joe approved the trimmed spec, 2026-12-08 |
| 2026-12-14 | One `operation-coverage` skill: every operation of a product can be finished both in its console and through its MCP tools. One operation list (each operation and waiting state) with a Console part (page or form, every in-between value shown) and an MCP part (do tool, read-back tool, human step, outside step), and a Gap column; Design and Review modes each run both parts, and an operation on one path with no filed gap is CHANGES NEEDED. On the MCP path a person acts only for a secret, access for a machine or the agent itself, money, or a delete a typed confirmation cannot cover, through a deep link a tool returns plus a tool that reads the outcome; everything else, members and settings included, is a tool. That list lives only in this skill; `product-family-stack` section 4, `product-completeness` section 4 and `review-checklist` item 6 point to it (DD 0own) | Joe 2026-12-14 ground rule for every product: every operation via MCP, a deep link only where a person must approve, no browser automation; then, the same day, the console path must be as fully supported as the MCP path, in the same skill, so the name covers both. An agent drove a browser through one product's console and a DNS provider because adding a domain and reading its pending record had no tools; neither existing skill loads when a feature merely adds an operation, and one covers only the Go family. The family skill's old privileged list (members, settings) had drifted from what the products' MCP servers already do |
| 2026-12-14 | A skill that cannot work without a product or connector names it in an optional `requires` string on its registry entry (`"Briefed connector"`, at most 60 characters of letters, digits, spaces and `. & + ' ( ) -`, the Site catalog's rule; `validate` checks it, `skf skill write --requires` sets it). The Site shows it as "Requires" on skill lists and pages; general skills leave it out. Every entry stays a skill | Owner, 2026-12-14 (DD 588y): picked "Requires" over calling product-tied skills plugins, since a Claude plugin is a bundle of skills, commands and connectors; "plugin" only if Skill Forge ever ships a real bundle. "Works with" is kept for agent tools (Claude Code, Codex, Grok), and subjects such as Vercel, Supabase or AWS stay tags, not requirements |
| 2026-12-14 | Opt-in rules: a few lines of instructions in the registry (`optInRules`, text in `inventory/agents/opt-in/`, at most 15 lines) that no variant or global install carries; a repo switches one on in `skill-forge.json` `instructions.rules`. `skf sync` writes it into `AGENTS.md` as its own marked block (`skf project rules on|off`); `skf-cloud` writes `~/.claude/rules/skill-forge-<name>.md` for the whole thread, records `state.json` `optIn`, names it on the skills line and lists it in `skf-cloud installed`; the steward (0.23.0, section 9) reports and switches it by PR, and coordinator block 3 carries the rule's coordinator line only when it is on. First rule `mcp-first` 0.1.0: operate products through their MCP tools, CLI or API, and file the gap instead of using a browser (spec [#142](https://github.com/more-than-code/skill-forge/issues/142), DD xym1) | Joe's ground rule fits his products but not every Skill Forge user; a skill loads only on matching tasks, which is the moment this rule cannot rely on. Joe approved the spec, 2026-12-14 |
| 2026-12-14 | Every rule has a per-project switch: the `cloud` variant is cut into 20 core rules by `<!-- rule <name> -->` markers in its one source, and `registry.json` `rules` lists them with `mcp-first`, each with `fits` and `skip` lines and no default. A repo sets any rule in `instructions.rules`; `rulesChosen` makes its rules exactly those set on (a rule added later is new and off). Not chosen, a repo gets what it always had. `skf project rules on|off|unset <rule>` and `chosen on|off` (spec [#157](https://github.com/more-than-code/skill-forge/issues/157) revision 2, DD ri9g) | No default fits every project (a project with no MCP tools or no tracker), and Skill Forge cannot see what a project has; the owner picks, with the steward's suggestion. Joe approved revision 2, 2026-12-14 |
| 2026-12-14 | A skill version index, `registry-versions.json`: `skf lock` writes every superseded skill version that reached the base branch (`dev`'s first-parent history up to its merge-base with HEAD, since squash merges orphan branch commits), with the last commit carrying it and its package integrity; `validate` checks it and refuses edits to a published version without a bump. On a range miss `skf-cloud` (every install path) and `skf sync` install the highest indexed version that fits every declaring range, fetched at its commit and checked against that commit's lock; the skills line says `Older than latest`, doctor `D-skill-older`, and a pin no version fits becomes a leading `WARNING` line and optional `reason`, `wanted`, `available` fields in the install report. One copy per skill per thread; Project skills, `SKF_SKILLS`, rules and instruction variants stay unpinned (spec [#145](https://github.com/more-than-code/skill-forge/issues/145), DD abfs) | Below 1.0 every minor bump broke every consumer's caret range until a PR widened it (landing-page had 5 minor bumps in two weeks). Keeps the 2026-11-28 decision (one version in the tree, git is the archive) and changes only its trigger. Joe approved the spec, 2026-12-14 |
| 2026-12-14 | New skill `course-notes` digests a course (video course, certification prep) into exam-focused study notes cut to the user's reading budget, weighted by the official exam guide. Sources are chosen per lecture from a saved course map: the course's deck first, the transcript for what the deck leaves out, screenshots of demo moments, otherwise the lecture is listed under Still to watch. Notes live in the Briefed Library, one folder per course (`0 Reading plan` with the map, then one note per exam domain), so any chat or Project can resume them. Read only on the course account, own words, nothing of the course kept. A separate skill from `study-notes`, which saves one concept (DD nyka, builds on draft PR #138) | Joe has several certification courses and wants to read notes instead of watching each lecture; he approved the plan (separate skill, deck-first sources, Briefed folders, 150 wpm by exam weight) 2026-12-14. Built before the CCAR-P trial log arrived, so its numbers (reading speed, screenshot cap) are starting guesses the skill marks for replacement |
| 2026-12-19 | Required CI checks pick what they run from the changed paths: the core `gates` rule's "CI with a required check" line now reads a repository's path map (groups of paths, each listing the checks it may skip; anything in no group runs everything; one result under one name) instead of only a docs-only list, and the new `ci-gates` skill holds the map format, the classify step and how to prove a skip (spec issue #195, DD mc87). skill-forge's own map has one group, `skills` | A skill-only release was blocked by an unrelated flaky proxy test (DD m1h5). Joe chose a deterministic gate with no labels or flags, the rule widened in place rather than a new one, a new skill rather than a product-family-stack section (that skill does not load in skill-forge or the Site), and building it here first with Product Kit lifting the classifier later |
| 2026-12-20 | skill-forge's CI uses the Product Kit action `actions/path-gates` (v0.1.1) in place of its own `.github/scripts/path-gates.mjs`, as the Site and SKF Cloud do; the map stays here, gains an `everything else` group for the action's coverage step, and is read from the base so a change cannot loosen its own gate (DD w7c3) | Joe 2026-12-20: shared CI steps come from the kit, only SKF-specific ones stay local |
| 2026-12-21 | A skill names the skills that belong in the same session as it in an optional `loadWith` list on its registry entry (1 to 5 other installable, non-retired registry skills, no repeats; `validate` checks it, `skf skill write --load-with` sets it). It is registry metadata, like `tags` and `requires`, so changing it needs no version bump. SKF Cloud's `list_skills` MCP tool returns it, so an agent with no repo learns a skill's companions with the skill. Conditional pairings ("only for app-like pages") stay in the SKILL.md text | Owner, 2026-12-21 (DD 3klt): an agent in a plain chat asked to rewrite a landing page picked neighbours and missed `landing-page`; the fix is an MCP search that returns each skill with its "load with" companions. Companions lived only in prose, which a server cannot read reliably |
| 2026-12-21 | The `no-match-skill` rule (both variants) looks skills up itself when the Skill Forge connector is connected: `suggest_skills` with the task, `get_skill` for each that fits plus its `load_with`, for this session only, then one line to the user naming each loaded skill, its version and why, before the work. Without the connector it asks once, as before. Installing or declaring still needs the user | Owner, 2026-12-21 (DD 3klt, spec #202): asking first is what let a plain chat miss `landing-page`; a session load is read-only and ends with the session. Owner asked that loads be visible to the user, never silent. Refines the 2026-12-01 steward-only task check for this one case |
| 2026-12-21 | `operation-coverage` 0.2.0 covers a product's in-app agent as an optional third part on the same operation list: it does what MCP does and the reverse, or the row says why it is left out; a product without one writes `In-app agent: none` once and skips the part. Writes that need a person's approval are a separate notion from human steps: the product picks them, and each has exactly one gate on both agent paths, which the agent can neither pass nor turn off. How to build the gate stays out of the skill (DD qaea) | Joe 2026-12-21: extend this skill, not a new one (it would duplicate the operation list) and not an opt-in rule (those are short, always-on behaviour); nothing in Product Kit until a second product needs the parity test or approval step, which Briefed builds first |
| 2026-12-22 | The gates before a `dev` merge run with one command, `node <kit file> run` from Product Kit's `actions/path-gates` (v0.3.0, then v0.3.1), in place of this repository's own shell block. The path map lists every check and its command: `validate`, `tests`, and one check for each harness test file a skill change may skip. The `everything else` group now leaves out the files of the `skills` group, since the action fails a file in groups with different skips (DD fsk8) | Joe 2026-12-22: every product moves to the shared gate, to cut unnecessary gate runs and keep `dev` runs off the runners |
| 2026-12-22 | Third-party skills are no longer copied into `inventory/`: the 21 imports approved in the SKF Cloud catalog install unmodified from their authors' repositories at the catalog's pinned commit, and the five Marketing Psychology Kit skills, which have no public source, are retired: each ships as a retired stub at 0.1.1, deleted once no consumer declares it (the 2026-12-01 retirement path; spec #190, step 4). This supersedes the 2026-11-30 rows on third-party copies and on `trustedSources` for every skill but `product-competitive-brief`, which keeps its copy until Joe decides what replaces it. `loadWith` may now name a skill the registry lacks (checked only as a skill name; validate warns, since a misspelt name is dropped), which SKF Cloud's `list_skills` and `suggest_skills` resolve from the catalog, so `landing-page` keeps `ux-copy` and `accessibility-review` | Joe approved #190 on 2026-12-16 and asked to be asked before the copies go (2026-12-22) |
| 2026-12-22 | Skills have full names, `<namespace>/<short name>` (skill-forge-cloud issue #122, part B): official skills under `skill-forge`, third-party ones under their GitHub owner. A short name keeps today's meaning for good (the official skill, or one of the 25 imports listed before this), and third-party skills listed later are declared by full name only. Folders, lock keys and `state.json` keys stay the short name, so one environment holds one skill per short name: in a thread the first declared is installed and the other refused and reported (`D-skill-name-clash`); `skf sync` stops, naming both. `validate` refuses an official skill with one of the 25 names. | Joe approved the spec on 2026-12-22 (card: "Approve, start building") |
| 2026-12-22 | An organization's own skills install from SKF Cloud by full name (skill-forge-cloud issue #130): `skf-cloud.mjs` reads the list and the text with the environment's ingest token, once an owner or admin allows that token, checks each file's hash, and looks at them at every thread start. A failed or refused read keeps installed copies; a retired or deleted skill leaves. `state.json` gains optional `orgSkills`, `orgNames` and `orgSkillsError`, and doctor five findings. This replaces the platform plan's private git registry per tenant | Joe approved the spec on 2026-12-22 (card: "Approve, start building") |
| 2026-12-22 | The study sink (spec #127, DD tgfi): the model queues the owner's cleaned message with `skf-cloud.mjs study --note`, and `Stop`/`SessionEnd` hooks send it to a study store with the reply read from the transcript, for a feed thread also the coordinator's reply by message id. Store-neutral names; off without `SKF_STUDY_URL` and `SKF_STUDY_TOKEN`; the connector stays the path where no hook runs ([STUDY-SINK.md](STUDY-SINK.md)) | Joe approved the spec on 2026-12-08 (card: "Approve with your picks"); built once Tutored's endpoint reached its dev, so the model stops writing each reply twice |
| 2026-12-22 | The Tutored chat feed runs once a day by default, overnight in the owner's time zone, and at once when the owner asks (`tutored-harness` 0.2.1, DD bfuk). A request in the project chat reaches the feed thread as a message from the coordinator, which the capture line tells it to send; the run starts from the saved cursor and leaves the schedule alone. This supersedes "hourly" in the 2026-12-08 row | Owner, 2026-12-22: daily is the default rule, with an immediate upload on request; the messages are a sample for practice, so timing need not be strict |
| 2026-12-22 | The study sink's settings are `TUTORED_STUDY_URL`, `TUTORED_STUDY_TOKEN` and `TUTORED_STUDY=0`, in place of `SKF_STUDY_*`, which are no longer read; a setup with only the old names is off, and `study --note` and doctor say why (DD 9v04) | Joe 2026-12-22: the settings are for Tutored, not Skill Forge. Changed the day of the first release, before any real send, so no transition period |
| 2026-12-22 | Each dictation fix the `tutored-harness` skill lists may carry a `cause`, `name` or `pronunciation`, left out when unsure; `study --note` takes it as an optional key and passes it on (`tutored-harness` 0.3.0, spec [#127](https://github.com/more-than-code/skill-forge/issues/127) amended, DD 90wy) | Joe 2026-12-22: a fix may be the dictation tool not knowing a name, or his own pronunciation, and he wants to tell them apart. It is a guess from the text, since the agent never hears him |
| 2026-12-23 | The public `landing-page` skill is retired at 0.7.1, a stub; it continues as `more-than-code/landing-page`, private to that organization in SKF Cloud, from 0.8.0 (DD vnr9). Older public versions stay in the version index, so existing pins keep installing | Joe 2026-12-23: the skill is private from now on, and two versions under one name would drift apart |
| 2026-12-24 | `skf-cloud.mjs setup` sets up a person's own computer with one command ([LOCAL-SETUP.md](LOCAL-SETUP.md), skill-forge-cloud issue #201, DD v8eg): sign-in by OAuth in the browser with a `127.0.0.1` redirect and no typed code, one token per computer in `~/.skill-forge/config.json`, hooks that update each repository's own copies and send usage to the project the repository belongs to | Joe approved the spec as written. A typed code can be used to approve somebody else's computer; per-repository copies keep two projects on one computer apart; older copies inside a repository now update by themselves, which replaces the 2026-11-27 decision to ask first there |
| 2026-12-28 | Model choice, revising the 2026-12-07 row (#115): planning, design, evaluation and review also stay on the default model, Opus. Fable only when that work is complex (several systems or products must fit together, and no existing pattern covers it) or high stakes (security, sign-in, data changes, or a public API or format that is hard to undo), or when the owner asks, with the reason in one line; it never builds. Same test in the cloud variant, the full core and the steward's coordinator line (block 5) ([#257](https://github.com/more-than-code/skill-forge/issues/257), DD qalk) | Joe asked why a small layout design went to Fable: the old rule allowed it for any design. He wants the rule to say which kinds of task need a higher-tier model, in every Project's instructions, maintained by Skill Forge |
| 2026-12-28 | One source, one path ([HARNESS.md](HARNESS.md#the-approach-one-source-one-path), DD a4ie): a project's skills and instructions are chosen in SKF Cloud, and cloud and local sessions install them the same way at their start. Only a thin first step differs per tool or place. The smaller setup script (DD c0b8) and starters for other agent tools are planned, not built | Joe: agent tools such as Antigravity and Codex may set up their environments differently, so relying on environment setup is not portable, and a local session has no setup script; both can follow one path |
| 2026-12-28 | An organization's own rules install from SKF Cloud at thread start (issue #259, skill-forge-cloud issue #244, DD fl0t): one file each, `rules/skill-forge-org-<rule>.md`, beside the public rules or in place of one, which is left out only once the replacement is on disk. The text is private: it is never in this repository, a manifest or a lock, and no log shows it. `state.json` gains optional `orgRules` and `orgRulesError`, a replaced rule's `ruleStates` entry `replacedBy`, and doctor four findings ([PROJECT-SKILLS.md](PROJECT-SKILLS.md#organization-rules)) | Joe 2026-12-28: like skills, people pick the public instructions or adopt their organization's own. Writing the private text into `skill-forge.md` was set aside, since that file is checked against the public lock and an outage would leave the two out of step; loading both and saying which wins would put two versions of one rule in a thread |
| 2026-12-29 | One setup script with the same text in every Project: it fetches `skf-cloud.mjs` from `main` and runs `bootstrap`, which is `install` with shared defaults. The work gate, its Defect Drainer project and hidden connectors become settings of the project in SKF Cloud, applied by the hook at each thread start; a value the project sets wins over the setup variable (issue #264, skill-forge-cloud issue #261, DD c0b8). Older scripts keep working, with no end date | Joe approved the plan 2026-12-29: the script is only a first step, and choices kept in one tool's setup are lost in the next. The cost: a thread that can't reach SKF Cloud runs without the project's choices, and says so. Reverting must keep `bootstrap` on `main` |
| 2026-12-29 | Design previews are shared as the HTML page the mock-up was drawn in; a picture is added only when it helps the owner decide quickly, and only what the decision depends on is clickable. One paragraph in the core rule `reporting` and in the full core; screenshots that prove a finished change are unchanged ([#268](https://github.com/more-than-code/skill-forge/issues/268), DD bsmt) | Joe wants the cheapest form that works, in every project. A rule of its own would stay off in projects whose rules are already chosen, and a design skill reaches only the repositories that declare it |
