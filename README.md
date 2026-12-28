# <img src="docs/brand/logo/mark.svg" alt="" width="36" height="36" align="absmiddle"> Skill Forge

**A skill only matters if it works in your workflow.** Skill Forge keeps the skills and rules
your coding agents already rely on in one git registry, pins them per repository, and installs
the same checked copies in Claude Code, Codex, Copilot CLI, Grok Build and Claude
Project threads.

It is for agent engineering, the way your agents review, test and ship real software, not
one-off task recipes. Bring your own skills, use them everywhere, evolve them version by version.

[Browse the skills](https://skillforgecloud.com) · [Quick start](#quick-start) ·
[Claude Project threads](#use-it-in-claude-project-threads) · [Learn more](#learn-more)

## What's in this repository

- **The registry**: skills, managed agent instructions and subagent definitions under
  `inventory/`, versioned in `registry.json` and hash-locked in `registry-lock.json`.
- **The `skf` CLI**: a repository declares the skills it uses in `skill-forge.json`, and
  `skf sync` vendors exact, locked copies into it.
- **The harness for Claude Project threads**: `bin/skf-cloud.mjs` installs a Project's rules
  and skills into every new cloud thread, keeps them current, and checks the setup with
  `doctor`.

## Quick start

You need Node.js 18 or newer. Install the CLI from git, then give a repository its first two
skills:

```bash
npm install -g git+https://github.com/more-than-code/skill-forge.git

cd your-repo
skf project init                                    # writes skill-forge.json
skf project add coding-discipline security-baseline
skf sync                                            # vendors the skills and writes the lock
```

The skills land in `.agents/skills/`, with a `.claude/skills` link for Claude Code. Commit
`skill-forge.json`, `skill-forge.lock.json` and both folders. Later, `skf sync --check` tells
you (or CI) when the repository has drifted from the registry.

Run `skf project add` with no names to search the registry, or browse it on
[skillforgecloud.com](https://skillforgecloud.com).

## Use it in Claude Project threads

Project threads and cloud sessions have no `skf` and none of your own `~/.claude`. Paste this
block into the Project environment's setup script instead, and every new thread starts with the
Skill Forge rules, subagents and the skills your repositories declare:

```bash
# >>> skill-forge >>>
cat > /tmp/skf-project-rules.md <<'SKF_EOF'
<Project rules threads need; optional, drop these lines and SKF_PROJECT_RULES_FILE if empty>
SKF_EOF
# Follow Skill Forge's main: resolved to a commit each time the environment is built.
SKF_REF=$(git ls-remote https://github.com/more-than-code/skill-forge refs/heads/main 2>/dev/null | awk '$2=="refs/heads/main"{print $1}')
[ ${#SKF_REF} -eq 40 ] || SKF_REF=<40-char known-good commit sha, 658baf1 or newer>   # fallback if GitHub is unreachable
export SKF_REF SKF_RULES=cloud SKF_AGENTS=claude-code
export SKF_PROJECT_RULES_FILE=/tmp/skf-project-rules.md
curl -fsSL "https://raw.githubusercontent.com/more-than-code/skill-forge/$SKF_REF/bin/skf-cloud.mjs" -o /tmp/skf-cloud.mjs \
  && node /tmp/skf-cloud.mjs install || SKF_FAILED=1
# <<< skill-forge <<<
# (the owner's own setup lines, if any)
exit ${SKF_FAILED:-0}   # skill-forge: keep this the script's last line
```

- Every file is checked against the registry's lock before it is written, and a failure never
  stops a thread from starting.
- A hook moves each new thread to the latest `main`, so you rarely need to save the script
  again.
- `node ~/.claude/skill-forge/skf-cloud.mjs doctor` inside a thread checks the install and the
  repositories, and says who fixes each finding.

Easier still: the `claude-project-steward` skill drafts this block, runs `doctor` and opens the
fixes for you. Every variable and command is in [docs/CLOUD-THREADS.md](docs/CLOUD-THREADS.md),
and what each part of the harness does is in [docs/HARNESS.md](docs/HARNESS.md).

## How it works: the forge loop

1. **Bring**: write the skills you already use as plain `SKILL.md` files in a git registry.
2. **Use**: pin them in each repository's `skill-forge.json`; `skf sync` vendors exact,
   hash-locked copies.
3. **Evaluate** (in [SKF Cloud](#skf-cloud)): give the same real task to two set-ups, such as
   with and without a skill, and see which one passes, what it cost and how long it took.
   It runs in Claude Project threads today.
4. **Evolve**: revise a skill as it meets real work and ship a new version through a reviewed
   pull request.
5. **Share**: propose what works to this registry; others install it as it is or fork it.

The repository is the source of truth. Files in `~/.claude`, `~/.codex` and other tool folders
are deployment targets, not the source of truth: change the registry, then sync or reinstall.

## Learn more

| To... | Read |
|---|---|
| Use every `skf` command: profiles, `$HOME` skills, managed instructions per project, global installs of agents, subagents and hooks | [docs/CLI.md](docs/CLI.md) |
| Set up or fix Claude Project threads: every variable, `install`, `--top-up`, `ensure`, `doctor` | [docs/CLOUD-THREADS.md](docs/CLOUD-THREADS.md) |
| See how a skill reaches a cloud thread, when it goes away and how the Console counts it | [docs/CLOUD-SKILLS.md](docs/CLOUD-SKILLS.md) |
| Tell an SKF Cloud environment from a Claude cloud environment, and see its parts | [docs/CLOUD-USAGE.md](docs/CLOUD-USAGE.md#what-an-environment-is) |
| Understand the approach (one source, one path for every session), what works today, and each part of the harness | [docs/HARNESS.md](docs/HARNESS.md) |
| See the architecture, roadmap and design decisions | [docs/DESIGN.md](docs/DESIGN.md) |
| Write a skill's page on the Site | [docs/SHOWCASE.md](docs/SHOWCASE.md) |

## SKF Cloud

Skill Forge is open source and works on its own. SKF Cloud is a separate, hosted service built on
it, for seeing which skills your projects use, how their versions compare in real use, and which
set-up does better on the same real task. Sign-in is by invitation for now. See
[skillforgecloud.com](https://skillforgecloud.com). How this repository's harness sends usage to
it, if you opt in, is in [docs/CLOUD-USAGE.md](docs/CLOUD-USAGE.md).

## Contribute

Skills, fixes and ideas are welcome as pull requests into `dev`.

- Add or change a skill with `skf skill write` (or by hand, see
  [Adding or updating a skill](docs/CLI.md#adding-or-updating-a-skill)), then run
  `node bin/cli.js lock` and `node bin/cli.js validate`.
- Run the tests with `npm ci` and `npm test`.
- Sign off every commit (DCO); see [CONTRIBUTING.md](CONTRIBUTING.md). Repository rules for
  agents are in [AGENTS.md](AGENTS.md).

<details>
<summary>Repository layout</summary>

```text
bin/cli.js                 # skill-forge CLI
bin/skf-cloud.mjs          # installer and doctor for Claude Project threads
inventory/
  skills/                  # installable custom skills
  agents/                  # managed instruction core and overlays (global installs and project variants)
  subagents/               # managed subagent definitions
  hooks/                   # managed runtime hook scripts (usage stats)
showcase/<skill>/          # old Site showcases (the Site keeps its own now; see docs/SHOWCASE.md)
test/                      # node:test CLI suite (npm test)
docs/
  CLI.md                   # skf CLI reference
  CLOUD-THREADS.md         # skf-cloud reference for Claude Project threads
  CLOUD-SKILLS.md          # how skills reach a cloud thread, and how they are counted
  LOCAL-SETUP.md           # skf-cloud setup: a person's own computer
  DESIGN.md                # architecture, roadmap, design decisions
  HARNESS.md               # the approach (one source, one path), then each part by job (remediate, detect, recommend, enforce, record)
  MCP.md                   # first design of the MCP server (the live one is in SKF Cloud)
  mcp-architecture.svg     # its architecture diagram
  PLATFORM.md              # first design of the multi-tenant platform (now SKF Cloud)
  CONSOLE.md               # first design of the web console (the live one is in SKF Cloud)
  EVALS.md                 # suite-based evaluation design (its runner is not built; Evaluate in SKF Cloud is live)
  SHOWCASE.md              # skill showcase format and rules for the Site
  DD-WORKER-JOBS.md        # draft requirements for the Defect Drainer worker (generic jobs, BYOK)
  platform-architecture.svg # platform diagram
  brand/logo/mark.svg      # the brand mark; apps and `skf site` copy it from here, never redraw it
otel/                      # local observability stack configs (see otel/README.md)
docker-compose.yml         # container stack definition (docker/podman compose)
registry.json              # human-maintained registry manifest
registry-lock.json         # generated integrity lockfile
skill-forge.json           # this repo's own skill profile (it is also a consumer)
skill-forge.lock.json      # generated profile lockfile
.agents/skills/            # vendored profile skills (committed) - the one real copy
.claude/skills/            # symlink -> ../.agents/skills, written by `skf sync`
```

</details>

## License

Apache License 2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
Versions released before the switch on 2026-11-30 remain under the MIT License
they were released with. Contributions are made under Apache 2.0 and signed off
with the DCO; see [CONTRIBUTING.md](./CONTRIBUTING.md).

Skill Forge and its logo are not licensed under Apache 2.0.
