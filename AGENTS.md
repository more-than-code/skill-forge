# Skill Forge Repository Instructions

This repository evaluates and evolves agent artifacts (instructions, skills, subagents) on top of a skill-registry substrate; see `docs/DESIGN.md` for goals and architecture. These rules apply only when working inside it; they intentionally do not ship in the composed agent instructions.

- Work items: Defect Drainer project "Skill Forge" (prj_04cbc9005cfa7d06). Every fix or feature starts from an item there.
- Gates: `npm ci`, then `npm test`. In a Project thread, run the tests with the `SKF_CLOUD_*` variables unset (`env -u SKF_CLOUD_URL -u SKF_CLOUD_TOKEN npm test`), or the usage tests read the thread's own SKF Cloud settings. After a change to `registry.json` or `inventory/`, also lock and validate (Change Workflow below).
- Path map: `.github/path-gates.json` (core rule `gates`, skill `ci-gates`), read by the Product Kit action `actions/path-gates` (pinned in `ci.yml`), which reads the map from the base and checks in a coverage step that every tracked file is in a group (the last group, `everything else`, skips nothing). Only the step that turns its skip list into test files is ours; skip entries are exact test file paths. When every changed file is a skill (`inventory/skills/**`, `showcase/**`, or only skill entries of `registry.json`, `registry-lock.json` and `registry-versions.json`), CI runs validate and every test except the harness tests the map lists, which read no skill file. Anything else runs every test. A new `test/<skill>.test.mjs` is outside the group, so it runs everything.
- CI (`.github/workflows/ci.yml`, one job `full`) runs only on the release path: on a pull request from `dev` into `main` (validate, map coverage and the tests the path map picks from the combined diff against `main`, on Node 22 and 24), on a push to `main` and on a manual run (`workflow_dispatch`; both run every test). Pull requests into `dev` run no CI, and no check is required on `dev`. GitHub-hosted runners only (a public repo: never the shared self-hosted one).

## Merging into dev

Pull requests go into `dev`; CI does not test them (above), so the gates run on a machine before each merge.

- **Gates**: the ones the path map selects for the PR's changes against `origin/dev`, with the same map and
  kit action CI uses on a release (a change no group lets skip runs everything). From the repository root:
  ```sh
  git fetch origin dev && git merge origin/dev
  pin=$(grep -rhoE 'actions/path-gates@[0-9a-f]{40}' .github/workflows | head -n1 | cut -d@ -f2)
  gates=$(cd "$(mktemp -d)" && pwd -P)/path-gates.mjs   # pwd -P: through a symlink, v0.3.0 and older run nothing and exit 0
  curl -fsSL "https://raw.githubusercontent.com/more-than-code/product-kit/$pin/actions/path-gates/index.mjs" -o "$gates"
  node "$gates" run          # exit 0 only if every selected check passed
  ```
  `run` refuses a branch without the latest `origin/dev`, checks the map's coverage, picks the checks with the
  map from `origin/dev`, runs each one's `commands`, stops at the first failure and prints a table for the PR.
  A run that prints no table ran nothing: it is not a pass.
  When the branch changes a command it shows both versions and runs nothing: read the difference, then add
  `--accept-commands` and say so in the PR. `validate` needs `dev`'s full history (`git fetch --unshallow origin dev`).
  The tests run on this machine's Node (22); CI adds 24.
- Keep the map's `commands` and `ci.yml`'s steps the same: change both in the same PR.
- **Author:** before opening the PR, merge the latest `origin/dev` into the branch and run the gates there.
- **Merge:** an independent review thread, never the author, merges the PR into the latest `origin/dev` on its own machine, runs the gates there, and merges only if all of them pass. If `dev` moves before the merge, it merges the new `dev` in and runs the gates again. It never rebases a pushed branch.
- **Release:** the release PR (`dev` into `main`) runs CI once on the combined diff. A red release run means a merge into `dev` skipped the gates: fix it on `dev` first, then release.

## Inventory Skill Handling

- `inventory/skills/*/SKILL.md` are installable repository artifacts, not automatically activated agent skills. Activate one only when the task is to create, review, edit, install, or explicitly use that skill.
- In skill precedence, `inventory/skills/<name>/SKILL.md` sits between project-local skills (this repo vendors its own profile to `.claude/skills/`) and home-profile skills, and only under the condition above.
- Versions live in `registry.json`, never in skill frontmatter.

## Authoring Paths

- Managed agent instructions are composed from `inventory/agents/core.md` plus `inventory/agents/<tool>/` overlays. Runtime files (`~/.codex/AGENTS.md`, `~/.copilot/instructions/agents.instructions.md`, `~/.claude/CLAUDE.md`, `~/.grok/AGENTS.md`) are deployment targets, not the source of truth — edit inventory, then reinstall.
- Tool-specific subagent definitions are authored under `inventory/subagents/<tool>/` and install to each tool's runtime agents directory. Role sets intentionally differ per tool; do not copy definitions between tool directories.
- Keep shared process in `core.md`; put tool/runtime specifics in the matching overlay.
- Rules are `rules` entries in `registry.json` (`docs/RULES.md`), each with `fits` and `skip` lines and locked as `rule:<name>`. A core rule is a section of a variant's source between `<!-- rule <name> -->` and `<!-- /rule -->` lines (entry `in`); an opt-in rule has its text in `inventory/agents/opt-in/<name>.md` (entry `file`, at most 15 lines) and is also listed, unchanged, in `optInRules` for older installers. A repo switches any rule in its `skill-forge.json` `instructions.rules` (and `rulesChosen`). Bump the rule's `version` when its text changes, and the variant's when a marked section changes.
- Per-project instruction variants are `instructionVariants` entries in `registry.json` (a `core` file, an optional `claude` block, `vars`). A variant has no directory of its own; it is locked as `instructions:<name>` by the blocks it renders, so editing `core.md` or the Claude overlay changes both the global installs and every variant built from them. Bump the variant's `version` when its rendered text changes.

## Change Workflow

After changing `registry.json` or anything under `inventory/`: run `node bin/cli.js lock`, then `node bin/cli.js validate` (a stale lockfile is an error). `lock` also writes `registry-versions.json` from `origin/dev`'s history, so a shallow clone needs `git fetch --unshallow origin dev` first, and a published skill version is immutable: change its files only with a version bump. Then:

- **Skills** propagate pull-based: consumer directories with a `skill-forge.json` (repos and `$HOME`) pick up changes on their next `node bin/cli.js sync`; `sync --check` there detects staleness. Skills are no longer installed to per-tool global directories.
- **Agents, subagents, hooks** stay push-based: reinstall with `node bin/cli.js <agent|subagent|hook> install` and confirm with the read-only `<agent|subagent|hook> diff` commands.
- **`bin/skf-cloud.mjs`** is fetched by cloud environments at a pinned commit, so its declaration variables (`SKF_PROJECT_SKILLS` among them), the `bootstrap` command (every Project's setup script runs it from `main` with no arguments, so `main` must always have it), the repo manifests it reads (`skill-forge.json` `skills.dependencies` and `instructions.rules`), the SKF Cloud Project-skills read (`docs/PROJECT-SKILLS.md`), `~/.claude` layout, `state.json` and doctor JSON are a public contract: keep them backward compatible (a breaking change to the doctor JSON bumps its `version` field), and a change reaches a Project when its environment is rebuilt at a newer `SKF_REF`. Snapshots with the refresh hook (`docs/THREAD-REFRESH.md`) also run main's script at every thread start, so main's `install --refresh` must keep reading every older `state.json` (`ref`, `rules`, `agents`, `skills`, `fromRepos`, `projectRules`, `skillSources`, `skipped`, `versions`, `failed`, `base`, `files`; `reposDir`, `defaults`, `retired`, `usage`, `work`, `project`, `optIn`, `ruleStates`, `rulesChosen`, `older`, `catalog`, `officialSkills`, `officialSeen`, `catalogError`, `fullNames`, `clashes`, `orgSkills`, `orgNames`, `orgSkillsError`, `orgRules`, `orgRulesError`, `pack`, `project.settings` and `mcpHideSetup` are optional; `skillSources` values are `"env"`, `"project"` or a list of repo names) and recognising the hook shapes (`isRefreshHook`, `isUsageHook`, `isCloudPushHook`, `isWorkHook`, `isStudyHook`: the work hooks (`PreToolUse`, `PostToolUse`) run `~/.claude/skill-forge/skf-cloud.mjs work --hook`, the usage hook runs `~/.claude/skill-forge/skf-cloud.mjs usage --hook` and the cloud push hooks (`Stop`, `SessionEnd`) run `~/.claude/skill-forge/skf-cloud.mjs usage --push --hook`, the study hooks (`Stop`, `SessionEnd`) run `~/.claude/skill-forge/skf-cloud.mjs study --send --hook`, and the `tutored-harness` skill runs `study --note` (entry on stdin; exit 0 queued, 2 bad entry, 3 off; `docs/STUDY-SINK.md`), so those commands must stay; the steward runs `usage --cloud --gaps --json`, whose output is the API's JSON as returned, so that form stays too, and `installed [--json]`; the `skill-forge-import` skill runs `session-install <skill>` (a declarable name, short or full): exit 0 installed, 1 with one line why not, 2 usage), and the hook-to-script interface stays: the hook runs `~/.claude/skill-forge/cache/skf-cloud-<sha>.mjs install --refresh --hook` with `SKF_BASE`, `SKF_REGISTRY_GIT` and `SKF_MAIN_SHA` (optional), on a bootstrap failure runs `~/.claude/skill-forge/skf-cloud.mjs install --refresh --hook` with `SKF_REFRESH_FAILED=<reason>` (only when that file contains the name), refuses a script without `async function runRefresh(`, and passes on only JSON stdout. With neither optional variable set, the script must behave as hooks written before them expect. A breaking change there reaches existing Projects immediately.
- **Computers set up with `setup`** (`docs/LOCAL-SETUP.md`) also run main's script at every session start: its "Contract" section lists what must stay backward compatible (the `setup --hook` command, the two function names the bootstrap looks for, `~/.skill-forge/config.json`).
- **Retiring a skill:** the `retired` tag in `registry.json` is the signal consumers see. `skf-cloud.mjs` records declared names that carry it (`state.json` `retired`), the thread-start skills line names them with the stub's description and asks the agent to offer the steward's migration, and doctor reports `D-skill-retired`. So the stub's description must name the replacement.
- **Instruction variants** propagate pull-based like skills: a change to `core.md` or the Claude overlay also changes every `instructionVariants` entry built from them, so bump that variant's `version` (validate does not enforce it) and consumers that declare the variant pick it up on their next `sync`. Mind the range: below 1.0 a caret range does not reach the next minor.
- **Skill showcases** (`showcase/<skill>/`) sit outside `inventory/`, so they need no lock or version bump; `validate` checks them. The Site no longer reads them: write or change a showcase in `showcase/<skill>/` of skill-forge-site. Format and rules: `docs/SHOWCASE.md`.
