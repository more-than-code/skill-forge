# Skill Forge Repository Instructions

This repository evaluates and evolves agent artifacts (instructions, skills, subagents) on top of a skill-registry substrate; see `docs/DESIGN.md` for goals and architecture. These rules apply only when working inside it; they intentionally do not ship in the composed agent instructions.

- Work items: Defect Drainer project "Skill Forge" (prj_04cbc9005cfa7d06). Every fix or feature starts from an item there.
- Gates: `npm ci`, then `npm test`. In a Project thread, run the tests with the `SKF_CLOUD_*` variables unset (`env -u SKF_CLOUD_URL -u SKF_CLOUD_TOKEN npm test`), or the usage tests read the thread's own SKF Cloud settings. After a change to `registry.json` or `inventory/`, also lock and validate (Change Workflow below).

## Inventory Skill Handling

- `inventory/skills/*/SKILL.md` are installable repository artifacts, not automatically activated agent skills. Activate one only when the task is to create, review, edit, install, or explicitly use that skill.
- In skill precedence, `inventory/skills/<name>/SKILL.md` sits between project-local skills (this repo vendors its own profile to `.claude/skills/`) and home-profile skills, and only under the condition above.
- Versions live in `registry.json`, never in skill frontmatter.

## Authoring Paths

- Managed agent instructions are composed from `inventory/agents/core.md` plus `inventory/agents/<tool>/` overlays. Runtime files (`~/.codex/AGENTS.md`, `~/.copilot/instructions/agents.instructions.md`, `~/.claude/CLAUDE.md`, `~/.grok/AGENTS.md`) are deployment targets, not the source of truth — edit inventory, then reinstall.
- Tool-specific subagent definitions are authored under `inventory/subagents/<tool>/` and install to each tool's runtime agents directory. Role sets intentionally differ per tool; do not copy definitions between tool directories.
- Keep shared process in `core.md`; put tool/runtime specifics in the matching overlay.
- Per-project instruction variants are `instructionVariants` entries in `registry.json` (a `core` file, an optional `claude` block, `vars`). A variant has no directory of its own; it is locked as `instructions:<name>` by the blocks it renders, so editing `core.md` or the Claude overlay changes both the global installs and every variant built from them. Bump the variant's `version` when its rendered text changes.

## Change Workflow

After changing `registry.json` or anything under `inventory/`: run `node bin/cli.js lock`, then `node bin/cli.js validate` (a stale lockfile is an error). Then:

- **Skills** propagate pull-based: consumer directories with a `skill-forge.json` (repos and `$HOME`) pick up changes on their next `node bin/cli.js sync`; `sync --check` there detects staleness. Skills are no longer installed to per-tool global directories.
- **Agents, subagents, hooks** stay push-based: reinstall with `node bin/cli.js <agent|subagent|hook> install` and confirm with the read-only `<agent|subagent|hook> diff` commands.
- **`bin/skf-cloud.mjs`** is fetched by cloud environments at a pinned commit, so its declaration variables, the repo manifests it reads (`skill-forge.json` `skills.dependencies`), `~/.claude` layout, `state.json` and doctor JSON are a public contract: keep them backward compatible (a breaking change to the doctor JSON bumps its `version` field), and a change reaches a Project when its environment is rebuilt at a newer `SKF_REF`. Snapshots with the refresh hook (`docs/THREAD-REFRESH.md`) also run main's script at every thread start, so main's `install --refresh` must keep reading every older `state.json` (`ref`, `rules`, `agents`, `skills`, `fromRepos`, `projectRules`, `skillSources`, `skipped`, `versions`, `failed`, `base`, `files`; `reposDir`, `defaults`, `retired`, `usage` and `work` are optional) and recognising the hook shapes (`isRefreshHook`, `isUsageHook`, `isCloudPushHook`, `isWorkHook`: the work hooks (`PreToolUse`, `PostToolUse`) run `~/.claude/skill-forge/skf-cloud.mjs work --hook`, the usage hook runs `~/.claude/skill-forge/skf-cloud.mjs usage --hook` and the cloud push hooks (`Stop`, `SessionEnd`) run `~/.claude/skill-forge/skf-cloud.mjs usage --push --hook`, so those commands must stay; the steward runs `usage --cloud --gaps --json`, whose output is the API's JSON as returned, so that form stays too), and the hook-to-script interface stays: the hook runs `~/.claude/skill-forge/cache/skf-cloud-<sha>.mjs install --refresh --hook` with `SKF_BASE`, `SKF_REGISTRY_GIT` and `SKF_MAIN_SHA` (optional), on a bootstrap failure runs `~/.claude/skill-forge/skf-cloud.mjs install --refresh --hook` with `SKF_REFRESH_FAILED=<reason>` (only when that file contains the name), refuses a script without `async function runRefresh(`, and passes on only JSON stdout. With neither optional variable set, the script must behave as hooks written before them expect. A breaking change there reaches existing Projects immediately.
- **Retiring a skill:** the `retired` tag in `registry.json` is the signal consumers see. `skf-cloud.mjs` records declared names that carry it (`state.json` `retired`), the thread-start skills line names them with the stub's description and asks the agent to offer the steward's migration, and doctor reports `D-skill-retired`. So the stub's description must name the replacement.
- **Instruction variants** propagate pull-based like skills: a change to `core.md` or the Claude overlay also changes every `instructionVariants` entry built from them, so bump that variant's `version` (validate does not enforce it) and consumers that declare the variant pick it up on their next `sync`. Mind the range: below 1.0 a caret range does not reach the next minor.
- **Skill showcases** (`showcase/<skill>/`) sit outside `inventory/`, so they need no lock or version bump; `validate` checks them, and the Site picks them up on its next `pnpm catalog` snapshot of `main`. Format and rules: `docs/SHOWCASE.md`.
