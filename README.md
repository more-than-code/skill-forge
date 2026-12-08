# <img src="docs/brand/logo/mark.svg" alt="" width="36" height="36" align="absmiddle"> Skill Forge

The `skf` CLI and the community skill registry for agent engineering. Bring your own skills.

This repository holds both halves of Skill Forge:

- **The registry**: the skills, managed agent instructions (Codex, Copilot CLI,
  Claude Code, Grok) and subagent definitions under `inventory/`, versioned in
  `registry.json` and hash-locked in `registry-lock.json`. Contribute a skill by
  opening a pull request here; browse them on
  [skillforgecloud.com](https://skillforgecloud.com).
- **The tooling**: the `skf` CLI that validates, locks, syncs and installs those
  artifacts, and `bin/skf-cloud.mjs`, the installer and doctor for Claude cloud
  sessions and Project threads.

Skill Forge is for agent engineering: the rules your coding agents follow when
they review, test, ship and operate real software, not one-off task recipes such
as "make a video". It follows the forge loop:

1. **Bring**: write the skills you already use as plain `SKILL.md` files in a
   git registry you own.
2. **Use**: pin them in each repo's `skill-forge.json`; `skf sync` vendors exact,
   hash-locked copies for every supported tool.
3. **Evaluate** (coming): run each new version against no skill and against the
   previous version, and gather signals from real use.
4. **Evolve**: revise a skill as it meets real work and ship a new version
   through a reviewed pull request.
5. **Share**: propose what works to this registry; others install it as it is or
   fork it for their own workflow.

The repository is the source of truth. Skills are project-scoped: consumer
repositories (and `$HOME` for machine-wide skills) declare a profile in
`skill-forge.json`, and `skf sync` vendors exact copies into the repo. Managed
instructions deploy to per-tool runtime files and, for a root that declares an
instruction variant, into marked blocks of its own `AGENTS.md`/`CLAUDE.md`;
subagents and hooks deploy to per-tool runtime files. All runtime locations are
deployment targets, never the source of truth.

## Features

- Tracks all artifacts in `registry.json`.
- Locks artifact integrity in `registry-lock.json` using package-lock-style
  `packages` entries with SHA-256 integrity hashes.
- Syncs project and `$HOME` skill profiles (manifest + lockfile + vendored
  copies) and installs agents, subagents, and hooks to per-tool runtimes.
- Composes managed agent instructions from `inventory/agents/core.md` plus a
  tool-specific overlay, globally or per project as a chosen variant.
- Validates registry metadata, skill frontmatter, managed artifact paths, and
  lock freshness.
- Diffs canonical inventory against runtime targets without writing.
- Prompts before overwriting existing files unless `--yes` is provided.

Architecture, design principles, the evaluation-framework roadmap, and the key
design decisions log live in [docs/DESIGN.md](docs/DESIGN.md).

## Repository Layout

```text
bin/cli.js                 # skill-forge CLI
inventory/
  skills/                  # installable custom skills
  agents/                  # managed instruction core and overlays (global installs and project variants)
  subagents/               # managed subagent definitions
  hooks/                   # managed runtime hook scripts (usage stats)
showcase/<skill>/          # optional Site showcase per skill (not installed; see docs/SHOWCASE.md)
test/                      # node:test CLI suite (npm test)
docs/
  DESIGN.md                # architecture, roadmap, design decisions
  HARNESS.md               # how the harness works: each part by job (remediate, detect, recommend, enforce, record)
  MCP.md                   # MCP server for consumer agents (approved design, not built)
  mcp-architecture.svg     # its architecture diagram
  PLATFORM.md              # multi-tenant platform design (approved, not built)
  CONSOLE.md                # web console design (approved, not built)
  EVALS.md                 # evaluation workflow, suites and metrics (approved, not built)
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

## Install Dependencies

```bash
npm install
```

Run the CLI from the repository:

```bash
node bin/cli.js --help
```

If installed as a package, the binary names are:

```bash
skill-forge
skf
```

Until the package is published to npm, install it globally straight from git
(registry and inventory travel inside the package), or link a checkout for
development. The repository is public, so the HTTPS URL needs no GitHub
credentials.

```bash
npm install -g git+https://github.com/more-than-code/skill-forge.git   # consumers
npm install && npm link                                                # contributors
```

New-machine bootstrap after install:

```bash
skf home init && skf home sync
```

Declare the machine's agent role, so delegation tooling can tell an orchestrator from a worker
(writes a managed, idempotent block to your shell rc; omit `--install` to print the line instead):

```bash
skf home env --install
```

Declare the remote machines this one may delegate work to. You write
`~/.skill-forge/hosts.json` (or `$SKILL_FORGE_HOME/hosts.json`) by hand; neither the CLI nor an
agent ever writes it, because `"dedicated": true` is a trust grant that decides whether a delegated
run may go unsandboxed. The file must be owned by you and not writable by group or others. A
`SKILL_FORGE_HOME` override must be an absolute path outside the current directory and outside any
git work tree, so a repository cannot point it at a file it ships; the default `~/.skill-forge` is
always trusted. (This guards the override variable only; an environment that can change `HOME` or
`PATH` is already outside what any check here can stop.)

```json
{ "schema": 1, "hosts": [ { "name": "pi4", "ssh": "pi4", "dedicated": true } ] }
```

`ssh` is an alias already defined in `~/.ssh/config`; keys, users and ports stay there. Only the
literal `true` counts as dedicated, so leave the key out for any host you have not declared.

```bash
skf home hosts             # list the declared hosts
skf home hosts --probe     # read-only ssh check of each declared host; add --json for agents
```

`--probe` never scans the network: it connects only to declared hosts, with `BatchMode`, strict
host-key checking, and agent, port and X11 forwarding and connection sharing switched off, and runs
one fixed command. That command reads no credentials; its one side effect is running
`grok --version` on the host. It reports a short list of facts (OS, architecture, memory, disk,
`grok` version, running `grok` processes, temperature) and never prints raw remote output.

- Each host is `reachable` (with `facts`) or `unknown` with a `reason`: `loopback-alias`,
  `resolve-failed`, `timeout`, `auth-failed`, `host-key-unverified`, `ssh-error` or `bad-output`.
  A host that is `unknown` is data, not an error. `proxy: true` flags an alias that goes through a
  ProxyCommand or ProxyJump.
- An alias that resolves to loopback (`localhost`, `*.localhost`, `127.*`, `::1` and their numeric
  spellings) is refused without connecting. That check is best effort: it does not do DNS, so a
  name that DNS maps to loopback is not caught.
- Exit codes: `0` when the file is valid and the command finished, `1` for a missing, invalid or
  refused file. With `--json`, a failure prints `{ "error", "file", "problems" }` and a probe prints
  `{ "schema", "file", "probedAt", "hosts": [{ name, ssh, dedicated, status, reason?, proxy, facts? }] }`.
- The remote account's shell must be POSIX-compatible (`bash`, `sh`, `zsh`); `fish` or `csh` give
  `bad-output`.

## Common Commands

List installable skills:

```bash
node bin/cli.js list
```

List all tracked skills:

```bash
node bin/cli.js list --all
```

Validate the registry and lockfile:

```bash
node bin/cli.js validate
```

Regenerate `registry-lock.json` after changing inventory or `registry.json`:

```bash
node bin/cli.js lock
```

Diff canonical artifacts against runtime targets without writing:

```bash
node bin/cli.js agent diff
node bin/cli.js subagent diff
node bin/cli.js hook diff
node bin/cli.js sync --check        # this repo's skill profile
node bin/cli.js home sync --check   # the $HOME profile
```

Check that a session root (a directory with a `skill-forge.json`) has the
agent instruction files its tools read, without writing anything:

```bash
node bin/cli.js project instructions            # report; exits 0
node bin/cli.js project instructions --check    # exits 1 on any issue (CI gate)
node bin/cli.js project instructions --json
```

It requires `AGENTS.md` to exist and be non-empty. When the manifest's
`skills.shims` includes `claude-code`, it also requires a `CLAUDE.md` that
imports it (a line `@AGENTS.md` outside a code fence, or a symlink to
`AGENTS.md`); other content in `CLAUDE.md` is allowed, and an import of some
other path is reported as a note, not an issue. Without that shim, `CLAUDE.md`
is reported but never an issue. Output is states, issues and, in a note, at most
the imported path (sanitised and truncated), never other file text. It refuses
to run in `$HOME`, whose files `agent install` and `agent diff` already manage.

Create the files it expects, without ever overwriting one:

```bash
node bin/cli.js project scaffold --role umbrella --dry-run   # show the plan
node bin/cli.js project scaffold --role umbrella             # create what is missing
```

`scaffold` creates a missing `AGENTS.md` from a placeholder template for the
role (`repo`, `umbrella` or `child`; default is the stored role, else `repo`)
and, with the `claude-code` shim, a missing `CLAUDE.md` containing `@AGENTS.md`.
Files are created exclusively, so an existing file, directory or symlink is left
untouched and reported, and neither instruction file is ever written through a
link. The role is recorded in the manifest as `"instructions": {"role":
"umbrella"}` before any file is created, also on a root whose files already
exist; a different `--role` later is an error until you edit that key. A
schemaVersion 1 manifest is not rewritten: run `skf sync` to migrate it first.
With `--dry-run` nothing is written, and any issues listed describe the
directory as it is now. `instructions` notes the scaffold marker line until you
delete it. Like `instructions`, it needs a `skill-forge.json` and refuses to run
in `$HOME`.

### Managed instructions (per-project variants)

A session root can carry the managed agent instructions itself, at a variant and
version its manifest chooses, instead of relying on the global files that
`agent install` writes:

```bash
node bin/cli.js project instructions use full            # ^ of the registry version
node bin/cli.js project instructions use full@^0.1.0     # explicit range
node bin/cli.js project instructions use none            # remove the managed blocks
```

`use` records `"instructions": {"variant": "full", "version": "^0.1.0"}` in
`skill-forge.json` (any `role` is kept) and runs `sync`; if that sync fails,
the manifest is restored. The registry's `instructionVariants` list what exists
(`full` is today's `core.md` plus the Claude Code overlay; its agent names read
`Explore`/`researcher`, since the block serves every tool). Commit the blocks
with the repository, so fresh clones and cloud sessions, which never read
`~/.claude`, get them. With a variant declared, `sync`:

- writes the variant's core into `AGENTS.md` between
  `<!-- >>> skill-forge instructions full@0.1.0 >>> -->` and
  `<!-- <<< skill-forge instructions <<< -->` (a begin line counts only when it
  is the whole line, so a marker quoted in prose is left alone). Text outside
  the markers is yours and is never changed. A new block is appended after one
  blank line, in the file's own line endings (CRLF when the file uses them);
  `use none` removes the block and that blank line, so a newline-terminated
  file comes back byte for byte (one without a final newline gains one).
  Claude Code strips these comment lines before the model sees them.
- with the `claude-code` shim, writes the variant's Claude block (if it has one)
  into `CLAUDE.md` the same way. `CLAUDE.md` must import `AGENTS.md`
  (`@AGENTS.md`); a missing `CLAUDE.md` is created as that import (plus the
  block). A `CLAUDE.md` that is a symlink to `AGENTS.md` satisfies `project
  instructions`, but sync refuses it, since it would write through the link.
  Dropping the shim later removes the Claude block.
- adds `claudeMdExcludes` entries to `.claude/settings.local.json` for every
  ancestor directory that has its own `skill-forge.json` (an umbrella above a
  child or a `work-*` worktree): its `CLAUDE.md`, `.claude/CLAUDE.md` and
  `AGENTS.md`, as absolute real paths. Claude Code loads every ancestor's
  instruction file at launch, so without this a child session would load the
  umbrella's copy as well as its own. `$HOME`'s profile never counts as an
  ancestor. Sync owns exactly the entries naming those files of the root's
  current skf ancestors; every other entry (say, one for `~/.claude/CLAUDE.md`)
  is yours and is kept, as are other keys (the file is re-written as 2-space
  JSON). The file stays out of git through this work tree's block in
  `info/exclude` (`overlay --clear` keeps that line). An ancestor whose path
  holds glob characters (`* ? [ ] { } ! ( ) | + @ \ ^`) is not excluded but
  reported by `sync --check`, since a glob matcher could misread it.
- records `instructions: {variant, version, sha256: {agents, claude}}` in
  `skill-forge.lock.json` (`claude` only when a Claude block is written). The
  exclude entries are absolute paths, so they are recomputed per checkout and
  never written to the tracked lock.

Sync refuses, before writing anything: a lone or duplicated marker; an
instruction file, `.claude/settings.local.json` or the `.claude` folder that is
a symlink; a `CLAUDE.md` without the import; a `settings.local.json` that is not
a JSON object, has a non-array `claudeMdExcludes`, or is tracked by git; and a
variant declared in the `$HOME` profile (a `~/AGENTS.md` would load in every
project under it). `sync --check` reports a block that is missing, stale (the
registry changed), edited (text changed inside the markers; told apart from
stale by the lock's hash) or no longer declared, and an exclude entry that is
missing or left over. Sync replaces an edited block and says so. A block whose
variant and lock entry are both gone (an interrupted `use`) is still found by
its markers and removed. `use none` strips both blocks, deletes an `AGENTS.md`
that removing the block left empty (and a `CLAUDE.md` then holding only its
import), and removes only the exclude entries sync owns.

**The `cloud` variant** is for repositories worked by Claude Code cloud sessions
and Claude Project threads. From the repository those load only `CLAUDE.md` and
its imports, `.claude/rules`, `.claude/skills|agents|commands` (never `.mcp.json`
or the hooks and permissions in `.claude/settings.json`), and they have none of
your own `~/.claude`. In a Claude Project the same text is better delivered once
per Project by the environment's setup script; see "Claude Project threads"
below.
It is a separate, compact core (`inventory/agents/variants/cloud/`, at most 150
lines for both blocks, enforced by `validate` through the variant's `maxLines`):
tiers, gates with "skipped is not passed", independent review, git rules for
thread branches (threads commit and push their own branch without being asked;
repository rules about commits and pushes govern shared branches only, and
`skf-cloud doctor` flags common "do not commit / do not push" phrasings), task state in the
PR, security, docs with code. `full` carries the matching exception for
sessions that load the cloud rules. It drops the workstation-only parts of
`full` (the `tasks/` ledger, external workers and Grok, podman, skill-path
protocol). The variant sets `requiresClaude`, so `use
cloud` adds the `claude-code` shim when the profile lacks it and says so, and
sync refuses a `cloud` declaration without the shim. Switch with `use cloud`
from `full` or from nothing; `use none` removes the blocks but keeps the shim
(it also links `.claude/skills`), and, as with `full`, deletes a `CLAUDE.md`
left holding only its import.

One read-only gate for a session root, composing the other checks:

```bash
node bin/cli.js project doctor            # report; exits 0
node bin/cli.js project doctor --check    # exits 1 on any issue (CI gate)
node bin/cli.js project doctor --json
```

`doctor` reports four sections. **Profile** is the `sync --check` result.
**Instructions** is the `project instructions` result. **Layout** depends on the
role recorded by `scaffold` (`skf project scaffold --role <role>` records it
without creating anything when the files already exist; with no role the section
is skipped and says so). An `umbrella` needs `tasks/todo.md`, and its absolute
path in `AGENTS.md` (issues), and every child repo it holds named in `AGENTS.md`
(a warning, since the match is a heuristic). A `child` needs `AGENTS.md` to
mention `SESSION.md` and git to ignore its `tasks/` ledger (issues; it asks
`git check-ignore`, so `.gitignore`, `.git/info/exclude` and global excludes all
count, and any failure to run git is only a warning). `repo` has no layout
rules. **Managed instructions** fails when this root's variant or version
differs from that of an ancestor with its own `skill-forge.json` (an umbrella
session that touches the child would load both); both sides are read as the
declared variant at the version their lock recorded. A root that declares no
variant under an ancestor that does gets a note, not an issue (it is not opted
in). The section also notes the ancestor files Claude Code sessions rooted here
skip, or would skip once a variant is declared. Warnings and notes never fail `--check`, and a section that cannot run is
reported as an issue while the others still appear. A missing or invalid
manifest, a bad role, or running in `$HOME` aborts with exit 1 before any report.
It writes nothing.

### Claude Project threads (`bin/skf-cloud.mjs`)

For what each part of this harness does, by job, and its limits, read [docs/HARNESS.md](docs/HARNESS.md) first.

Claude Project threads, and cloud sessions on the same environment, have no `skf`, no
umbrella and no `~/.claude` of yours. They get Skill Forge from the Project's cloud
environment instead: its setup script runs when the environment's snapshot is built, every
new thread starts from that snapshot, and whatever the script wrote to `~/.claude` loads in
that thread. `bin/skf-cloud.mjs` is the one file that does
this. It uses Node built-ins only and is fetched from this public repository at a commit
resolved from `main` when the environment is built, so a Project that only ever existed in
claude.ai needs nothing else.

The setup-script block (a thread drafts it; the owner pastes it, since claude.ai has no API
for Project settings):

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

- The block reports a total failure: `install` exits 1 only when nothing could be installed
  and no earlier install is recorded, and its last line says whether the cause is the network
  (save the script again or start a new session to retry) or the declaration (`SKF_REF`, a
  name). A failed setup script still lets sessions start: the session shows "Setup script
  Failed" to the owner, the platform tells the agent, and a failed build is not cached, so the
  next session runs setup again (tested 2026-11-30, issue #81). Any other failure exits 0 and
  shows on the thread's skills line. `exit ${SKF_FAILED:-0}` must stay the script's last line,
  after the owner's own lines.
- `SKF_REF` follows `main` by default: the `ls-remote` line resolves it to a full commit sha
  at every environment build, and `skf-cloud.mjs` receives and records that sha. A change
  merged to `main` reaches every Project at its next environment rebuild (a setup-script save,
  or about every 7 days), and, once that rebuild has the refresh hook (below), every new
  thread at its start. The `awk` keeps only the exact `refs/heads/main` line: `ls-remote`
  also matches branches named `<x>/refs/heads/main`. The fallback sha must be 658baf1 or
  newer, the first commit with the thread-start refresh: an older one (such as 29f16ea)
  means a rebuild where `ls-remote` fails ships no refresh hook; `doctor --setup-script
  <file>` checks it. To roll one Project back, replace the
  `ls-remote` and fallback lines with a fixed known-good `SKF_REF=<40-char commit sha>`, add
  `export SKF_REFRESH=0` (without it the refresh hook moves every thread back to `main`),
  and save the script. Never set `SKF_REF` to a branch name.
- `install` reads `registry.json` and `registry-lock.json` at `SKF_REF`, downloads the declared
  variant (rendered into `~/.claude/rules/skill-forge.md`), subagent set (`~/.claude/agents/`)
  and skills (`~/.claude/skills/<name>/`), checks every file against the lock, and writes only
  files that verify. `SKF_PROJECT_RULES_FILE` adds `~/.claude/rules/project.md`. It records
  what it wrote in `~/.claude/skill-forge/state.json` (ownership is that record; there are no
  marker files), never touches files it did not write (the platform's own `~/.claude` files,
  `CLAUDE.md`) or writes through a symlink, keeps a file it wrote that has since been edited,
  removes a file it wrote earlier only while its hash still matches and never when this run
  failed to fetch its replacement, and refuses skills tagged `workstation-only`. A bad name
  or file fails alone and is recorded; the run has a 90-second budget, logs to
  `~/skf-setup.log` and always exits 0 so a failure cannot stop threads from starting.
- Repositories declare skills; the environment installs them. `install` also reads the
  `skill-forge.json` of every repository cloned in its working directory (`/home/user` in a
  setup script; `SKF_REPOS_DIR` overrides it) and installs each registry skill under
  `skills.dependencies` **once**, unless the environment level (`SKF_SKILLS` or the default
  steward) already provides it (the higher level wins), at the version `SKF_REF` pins, and only if that version satisfies every declaring
  repository's range. Otherwise that one skill is skipped and recorded (out of range, not in
  the registry, or `workstation-only`), not failed. `skills.local` skills stay committed in
  their repository and are not installed. So repositories commit `skill-forge.json` and its
  lock but no registry skill copies, and `SKF_SKILLS` shrinks to environment extras.
  `SKF_FROM_REPOS=0` installs exactly what the explicit-list setup did (same files, plus the
  default steward unless `SKF_DEFAULT_SKILLS=0`) and
  keeps doctor's explicit-list findings. Every repository cloned for the Project is trusted
  to add registry skills for all of its threads. The repo reading needs this version of the
  file: on a fixed pin, shrink `SKF_SKILLS` only in the same change that moves `SKF_REF` to it.
- `claude-project-steward` installs by default, after `SKF_SKILLS` and before the repos'
  skills, so the setup block needs no `SKF_SKILLS` line for it (`docs/DEFAULT-SKILLS.md`). A
  script that still lists it gets the same single copy. Only the literal `SKF_DEFAULT_SKILLS=0`
  turns the default off, for example in a Project that has the steward as a claude.ai account
  skill and does not want a second copy. A fixed `SKF_REF`, or the block's fallback sha, older
  than this change runs the older script, which ignores the default and says nothing.
  `doctor --setup-script <file>` checks the fallback sha (it must be 658baf1 or newer, which
  knows both the default and the refresh); for a fixed pin, `curl -fsSL https://raw.githubusercontent.com/more-than-code/skill-forge/<sha>/bin/skf-cloud.mjs | grep -c SKF_DEFAULT_SKILLS` prints 1 or more when its script knows the default. Use a fallback sha
  that passes; where a pinned or fallback sha does not, keep `claude-project-steward` in
  `SKF_SKILLS`. Any other non-empty value of `SKF_DEFAULT_SKILLS` is ignored, and the setup log
  says so. `SKF_SKILLS` is only for other environment extras, such as process skills no
  repository declares; leave it out when there are none.
- Project skills (`docs/PROJECT-SKILLS.md`): with `SKF_CLOUD_URL` and `SKF_CLOUD_TOKEN` set,
  install, each thread-start refresh and `--top-up` also read the skills SKF Cloud lists for the
  environment's project (opted in on the Console Project page or with the `update_project_skills`
  MCP tool) and install them from the registry, keeping the last list when SKF Cloud cannot be
  reached. `SKF_PROJECT_SKILLS=0` turns the read off.
- Thread-start refresh (`docs/THREAD-REFRESH.md`): a thread starts from the environment's
  cached snapshot, which can be days behind `main`. After a recorded install, `install`
  writes a user-level SessionStart hook into `~/.claude/settings.json` (merged with any other
  settings) that resolves `main` with `git ls-remote`, fetches `skf-cloud.mjs` at that commit
  and runs `install --refresh --hook`: the recorded declaration again at `main`, per package
  (a package that fails to fetch keeps its old copy; an unreadable registry changes nothing),
  replacing only files nobody edited (an edited skill is kept whole), keeping repo skills
  while no repo declaring them is cloned, with a short notice and a skill reload when a
  version changed and silence otherwise. It
  always lets the thread start, and runs one refresh at a time (`refresh.lock`). A failure
  is recorded in `state.json` `refresh` and `~/skf-setup.log` (doctor: `D-refresh-failed`) and
  reaches the agent in the skills line, including a failure before main's script runs (main
  unreadable, the download): the hook then runs the snapshot's own copy offline with
  `SKF_REFRESH_FAILED`. A file that failed with a timeout, HTTP 429 or 5xx keeps the recorded
  commit, so the next start retries it. Run it by hand
  with `node ~/.claude/skill-forge/skf-cloud.mjs install --refresh`. `SKF_REFRESH=0` leaves
  the hook out and removes one an earlier setup wrote; a local-path `SKF_BASE` gets no hook.
  `SKF_REGISTRY_GIT` (default the public repository) is the registry's git URL; it must be a
  plain https URL or absolute path without credentials.
- `SKF_USAGE` is retired (spec #109, amendment 5): the hook that attached token usage to Defect
  Drainer's resolving calls is no longer written, and install and refresh remove one an older setup
  wrote. See [docs/THREAD-USAGE.md](docs/THREAD-USAGE.md).
- `SKF_WORK_GATE=warn|block` with `SKF_DD_PROJECT=prj_...` (off by default) adds the work gate: `PreToolUse` and
  `PostToolUse` hooks that keep the session's active Defect Drainer item and stage, and warn about (or block) repo
  edits, commits, pushes, tags and PR create or merge without one; interactive sessions only, and any hook error lets
  the call through. `skf-cloud.mjs work --status` shows it, `work --waive "<reason>"` lifts it for one session. See
  [docs/THREAD-WORK-GATE.md](docs/THREAD-WORK-GATE.md).
- `SKF_MCP_HIDE=Vercel,Gmail,...` (off by default) hides those account connectors (MCP servers, named as in
  their `mcp__<Name>__` tool names) from this environment's threads: install writes `mcp__<Name>` entries into
  `permissions.deny` in `~/.claude/settings.json`, removes the ones it wrote when a name is dropped, and leaves every
  other setting alone. It keeps a Project's tool list small; it is not a security boundary. See
  [docs/CONNECTORS.md](docs/CONNECTORS.md).
- `SKF_CLOUD_URL` and `SKF_CLOUD_TOKEN` (an ingest token, pasted into the environment's settings by a
  person, never through an agent) send the thread's usage records and the install state to SKF Cloud:
  `Stop` and `SessionEnd` hooks start a detached push from the transcript; interactive sessions only.
  `SKF_CLOUD=0` turns it off. `skf-cloud.mjs usage --push --dry-run` shows what it would send. With
  `SKF_CLOUD_READ_TOKEN` (a separate read token) as well, `skf-cloud.mjs usage --cloud` reads the environment's
  per-skill usage back and `usage --cloud --gaps` the install gaps the steward's gap report uses. See
  [docs/CLOUD-USAGE.md](docs/CLOUD-USAGE.md).
- `install --top-up [--repos-dir <dir>]` (default `SKF_REPOS_DIR`, then `/home/user`, like
  `doctor`) runs inside a thread when a repository declared a skill
  after the environment snapshot was built (it is rebuilt when the setup script changes or
  about weekly): it adds the missing skills at the recorded `SKF_REF` and replaces or removes
  nothing. A skill added this way is usable in the same thread after a moment. It checks the disk, not only `state.json`: a repo-declared skill whose folder
  was deleted counts as missing and is added again. A folder of that name that Skill Forge
  did not install is left as it is: the skill is not counted as added, the run exits 1 and
  the failure is recorded until the folder is gone.
- `ensure [--repo <dir>] [--ref <sha>] [--check [--json]] [--upgrade <name>] [--hook] [--write-hook]`
  installs a repo's declared skills on **any machine** (a local Claude Code session on Windows,
  macOS or Linux, no `skf`, no symlinks), only when missing
  ([docs/REPO-SKILL-INSTALL.md](docs/REPO-SKILL-INSTALL.md)). It first finds every copy where
  Claude Code reads skills (`repo`, a `parent` folder above the repo, `user` =
  `~/.claude/skills`; a user copy always wins) and never adds a second one. A copy at or above
  the declared version is kept; an older one gets a warning (at most three lines) and is
  upgraded in place only by `--upgrade <name>`; one the installer wrote that is inside the
  range but behind the pin stays `ok`, gains `update: "<version>"` in `--check --json` and is
  said in one line (exit codes unchanged; a best-effort registry read of at most 5 s at the
  pin), which the `claude-project-steward` skill runs
  on the user's yes. Missing or incomplete names land in the ignored `<repo>/.claude/skills/`
  (state in `<repo>/.claude/skill-forge/state.json`), listed in `.git/info/exclude`, so
  nothing tracked changes; the steward comes along unless `SKF_DEFAULT_SKILLS=0`. The pin is
  `--ref` (the hook's, or the cached script's own sha); without it, the repo lock's registry
  commit, used only once GitHub confirms it is in Skill Forge's `main` history. `--check
  --json` is the read-only discovery report (`version: 1`, with `warnings`); it exits 1 when
  something is missing, incomplete or older. `--hook` is for a SessionStart hook: silent in
  cloud sessions and when there is nothing to say, a `systemMessage` (plus `reloadSkills`
  after an install) otherwise, exit 0 on any failure. `--write-hook` merges that hook into
  `<repo>/.claude/settings.json`, pinned to a full sha on `main` and to the sha256 of this
  script at it, and prints the one `AGENTS.md` line that points at the steward. The hook runs
  `~/.claude/skill-forge/cache/skf-cloud-<sha>.mjs` only when its hash matches, fetching it
  once otherwise. A repo whose `.claude/skills` is the `skf sync` link is left to `skf sync`.
- `doctor` (read-only; `--json`, `--check`, `--repos-dir`, `--context <file>`, `--setup-script <file>`) checks the
  install, every repository cloned for the thread (missing `CLAUDE.md`, managed Skill Forge
  blocks, sections repeated across repos, always-loaded size, workstation-only rules and
  blanket "do not commit / do not push" lines,
  committed copies of installed skills, shadowing subagents, declared skills that are missing
  (fixed by `--top-up`), out of range or workstation-only, repo-installed skills that no repo
  declares any more (gone at the next rebuild), lock versions that differ from the installed
  ones, an instructions variant other than the environment's, repo skills that run unpinned
  remote code (`npx …@latest`, `curl | sh`), lines in a repo's instructions that only one
  machine or person can follow (a push to a remote the clone lacks or to `main`/`master`, a
  fixed commit identity, a personal home path; skipped under a "local"/"workstation" heading;
  also in nested `CLAUDE.md` files, their imports and the `AGENTS.md` beside them),
  a repo with instructions but no `skill-forge.json`, and committed `.claude/settings.json`,
  `settings.local.json` or `launch.json`, which threads ignore (a `settings.json` holding only the
  `ensure` hook is not reported; a hook pinned off this environment's `SKF_REF` is a note); a tracked `CLAUDE.local.md` or
  `.claude/settings.local.json`, or a `.gitignore` that does not cover them; and instructions
  kept only in `CLAUDE.md` with no `AGENTS.md`). It lists each repo's local-session `ensure`
  hook as present, missing or not needed (`localHooks`; a repo that declares skills without one
  is a `D-repo-hook-missing` note), reports a declared skill the registry tags `retired`
  (`D-skill-retired`, with who declares it), reports a missing home refresh hook in a thread
  (`D-refresh-hook-missing`) even when nothing is behind, and ends every report, a clean one
  too, by saying it covers only this machine and environment (`coverage`;
  [docs/INSTALL-COVERAGE.md](docs/INSTALL-COVERAGE.md)). With `--setup-script`, it checks the
  environment's setup script: the Skill Forge block, the exact `awk` match for main, an install
  line that reports failure (`D-setup-script-exit` for an old `|| true`) and a
  fallback `SKF_REF` of 658baf1 or newer (`D-setup-script-*`; quoting no line of the script)
  and, with `--context`, the Project-instructions text (missing or empty, length, missing PR
  base, restated workflow rules) and, unless `--offline`, whether each repo's `origin` has the
  PR base branch it names in backticks (`git ls-remote`, at most 10 s per repo and 30 s in all;
  an unreachable origin is a `D-context-base-unchecked` note). These checks run read-only git
  commands in each repo, with protocols allowlisted and repo settings that run commands
  (credential helpers, askpass, ssh command) overridden; a private origin that needs a
  credential helper is therefore reported as unchecked. In a thread (`CLAUDE_CODE_REMOTE=true`) it adds three
  prompts for the agent, as notes: check the Project instructions when `--context` was not
  given, judge each repo's instructions against what a thread can follow, and report the
  session's failing or unused connectors to the owner in one note. Whenever there are Project
  instructions to read (in a thread, or with `--context`), a `D-context-sort` note asks the agent
  to sort them into rules already in the shared core, shared rules to propose for the core,
  project-specific rules and conflicts. Unpinned remote code,
  machine-specific lines, tracked personal files, a missing PR base branch and missing Project instructions are issues, so they fail `--check`; with exactly one repo, missing Project instructions or a missing PR base in them are a note asking the agent to confirm the repo's own instructions name the base. It also reports when the
  environment's `SKF_REF` is behind the registry's
  `main` (`--offline` skips that; with the refresh hook the next thread start fixes it, otherwise with the default block re-saving the setup script does), and
  lists the registry skills at `SKF_REF` that nothing installs and no repo declares, keeps
  locally or commits, as a prompt for the thread's agent to match against the repos' stacks
  and propose to the owner, with a PR only for the skills they accept (`D-skill-suggest`; `--offline` skips it, a failed registry read is a
  `D-skill-suggest-unchecked` note; see `docs/SKILL-SUGGESTIONS.md`). Each finding names who fixes it: an owner paste, an owner account
  setting, a thread PR, or the thread itself. Not built: a branch-drift check for instruction
  files (the steward skill gives the manual `git diff`), and the "this repository" phrasing
  heuristic.
- The `claude-project-steward` skill tells a thread how to run `doctor` and then judge what
  it cannot (its `diagnose.md`: personal preferences in shared files, instructions that try to
  outrank others, rules that clash with the Project instructions, which suggested skills fit
  each repo's stack, and repo findings only on other active branches), draft the setup
  block, topic line and Project instructions, open repository fixes as PRs, and verify in a
  new thread. Upload it once as a claude.ai account skill so new Projects have it before any
  setup exists.
- Changes reach new threads only: a changed setup script rebuilds the environment's snapshot
  (picking up the current `main`), the refresh hook moves each new thread to the current
  `main`, and repository files load from each repo's default branch.

Run the test suite:

```bash
npm test
```

Generate a static HTML catalog (skills by tag, subagents per tool, composed
agent previews, and local usage stats when present) into `site/`:

```bash
node bin/cli.js site
```

## Skill Profiles (consumer workflow)

Skills are project-scoped. A repository declares its dependencies in
`skill-forge.json`; `skf sync` resolves them against the registry, vendors
exact copies into the repo, and pins versions and integrity hashes in
`skill-forge.lock.json`. Manifest, lockfile, and vendored directories are
committed together by default.

A repository can instead commit only what it owns: `skf project generated ignored`
sets `"generated": "ignored"`, writes one managed block to `.gitignore`

```gitignore
# >>> skill-forge generated >>>
/.agents/skills/*
!/.agents/skills/<each skills.local name>/
# <<< skill-forge generated <<<
```

and untracks the registry copies (index only; it never commits). The manifest,
lockfile, the `.claude/skills` link and the repository's own skills stay
committed; `skf sync` installs the registry copies locally, like `npm install`,
and Claude Project threads and cloud sessions get them from `skf-cloud install`.
A Defect Drainer job has no such installer yet (planned), so a repo DD works on
should stay committed until then. In this mode:

- a `skills.local` skill must sit at `.agents/skills/<name>` (Claude Code does
  not find skills nested deeper), and the `claude-code` shim is required;
- `sync` skips (and prunes an unedited project copy of) a registry skill the
  `$HOME` profile installs, unedited and with its `~/.claude/skills` shim, at a
  version every range here accepts (`project status` shows `home`); `sync
  --no-home`, or `SKF_NO_HOME=1` for any command, copies everything; use it
  consistently or `--check` reports the extra copy;
- `sync --check` asks git (`check-ignore --no-index`, `ls-files`) whether every
  copy is ignored and untracked, every repo skill (and, when there are any,
  the link) is not ignored, and no undeclared folder sits under
  `.agents/skills/`; a git failure only skips these checks, with a note; it also
  reports a `$HOME` copy outside a range. After a fresh clone it reports the
  copies missing: run `skf sync` first.

`skf project generated committed` removes the block and copies everything
again.

```bash
skf project init [--shims claude-code]  # default: every known shim
skf project add [<skill>...]     # interactive search when no names are given
skf project add <skill>... --overlay   # this checkout only, never committed (below)
skf project overlay [--clear]
skf sync [--check]               # vendor + lock; --check is the CI drift gate
skf project status [--json]
skf project generated ignored|committed  # keep registry copies out of git, or commit them
```

Skills are stored **once**, in `.agents/skills/`. There is no per-tool
materialization any more, and so no `tools` map: a tool that reads the neutral
path needs no configuration at all.

What remains is `skills.shims` — the list of tools that insist on their own
directory and therefore need a symlink to the store. Today that is only
`claude-code`, as `.claude/skills/ -> ../.agents/skills`. An empty shim list is
a valid, and preferable, end state. A shim is deleted when its tool learns to
read the neutral path; it is never moved or copied.

The manifest also takes an optional `instructions.role` (`repo`, `umbrella` or
`child`), written by `skf project scaffold`. Only the `instructions` and
`scaffold` commands read it; `sync` and `status` ignore it and preserve it.

`schemaVersion` 2 replaces the old `tools` map. A version 1 manifest is migrated
in place on the next `sync`, keeping only those tools that actually had a shim —
the rest were already no-ops.

`sync` migrates an existing real tool directory to a link, and refuses if that
directory holds anything Skill Forge does not manage. If a symlink cannot be
created, `sync` fails rather than silently falling back to a second copy — a
platform without symlinks is not supported.

### Local overlay (one checkout, never committed)

A git worktree working one slice sometimes needs skills its repository's profile
does not declare — an umbrella-only skill, say. Adding them to `skill-forge.json`
would commit them into the repo and merge them on. `--overlay` writes them to an
untracked `skill-forge.local.json` instead:

- `sync` vendors overlay skills into the same `.agents/skills/` (so shims see them)
  and locks them in an untracked `skill-forge.local.lock.json`. The tracked
  lockfile never contains them.
- Both files and every overlay skill folder are kept out of git by a block in the
  repository's `info/exclude`. That file is shared by every worktree of the repo,
  so each worktree owns one marked block. When any checkout's tracked profile
  starts declaring an overlay skill, `sync` removes that skill's line from every
  block, so the new tracked folder is not silently ignored.
- `sync --check`, `project status` and `project doctor` report overlay drift with an
  `overlay:` prefix; `status --json` adds an `overlay` field when one exists.
- Overlays hold registry dependencies only, work only inside a git work tree on
  top of an existing `skill-forge.json`, and refuse a skill the tracked profile
  already declares.
- `skf project overlay --clear` removes overlay skills, both files and this
  worktree's exclude block. Run it before `git worktree remove`: git runs no skf
  code on removal. `skill bump --update-pins` does not rewrite overlay ranges.

`$HOME` is the same mechanism for machine-wide skills, with its own spelling:

```bash
skf home init                    # seeds only skill-forge-project
skf home add <skill>... && skf home sync
skf home status
```

Skills are never written to per-tool global directories. `sync` and `home sync`
write only into a profile's own `.agents/skills/` and `.claude/skills/`. The
legacy `add` command is deprecated, and `skf install` for skills remains only as
a low-level escape hatch that requires an explicit `--path`.

Consequently, registry **skill** entries carry no `runtimeTarget` — skills are
materialized by `sync` into a profile's own directories, never to a global
per-tool path. Agents, subagents and hooks still carry one, because they are
installed rather than vendored.

## Installing Agents, Subagents, Hooks (global)

Managed instructions, subagents, and hooks stay push-based, one namespace per
artifact type. (Instructions can also be pulled per project as a variant; see
"Managed instructions" above.)

```bash
node bin/cli.js agent install codex-agents --target codex --path '~/.codex/AGENTS.md' --yes
node bin/cli.js subagent install codex-subagents --target codex
node bin/cli.js hook install claude-code-hooks --target claude-code \
  --path '~/.claude/hooks/skill-forge' --yes
```

Supported target names: `codex`, `copilot-cli`, `claude-code`, `grok`.

`--yes` only skips overwrite confirmation. The CLI still prompts interactively
for the target path, so non-interactive runs (scripts, CI) must also pass
`--path`. Bare `skf install` remains as an interactive picker across all
artifact types.

## Adding Or Updating A Skill

Manually:

1. Add or edit the skill under `inventory/skills/<skill-name>/`.
2. Ensure `SKILL.md` has `name` and `description` frontmatter.
3. Add or update the matching entry in `registry.json`.
4. Regenerate the lockfile:

   ```bash
   node bin/cli.js lock
   ```

5. Validate:

   ```bash
   node bin/cli.js validate
   ```

Versions are tracked in `registry.json`; skill frontmatter should not include a
`version` field.

### `skill` subcommand (agent-facing)

`skf skill` wraps the same steps into single commands intended for programmatic
(agent) use — `--json` never prompts, `--update-pins` applies pin rewrites
without asking, and `write`/`delete`/`set-version`/`bump` automatically
regenerate the lockfile and re-validate. On a TTY without `--json`,
`set-version`/`bump` may confirm rewriting local profile pins that the new
version no longer satisfies.

```bash
skf skill list [--all] [--json]
skf skill read <name> [--json]
skf skill write <name> [--set-version <semver>] [--tags <a,b,c>] [--installable <true|false>] \
  [--file <relpath>=<localpath>]... [--remove-file <relpath>]... [--skip-skill-md] [--json]
skf skill set-version <name> <semver> [--update-pins] [--json]
skf skill bump <name> [--patch|--minor|--major] [--update-pins] [--json]
skf skill delete <name> --yes [--json]
```

`write` reads the full `SKILL.md` body (including its `name`/`description`
frontmatter) from stdin and upserts it; `--set-version` is required when
creating a new skill. Companion files (e.g. `EXAMPLES.md`, or nested paths
like `refs/example.md`) are staged from local disk via repeatable
`--file <relative-path>=<local-source-path>` flags; `--file SKILL.md=<path>`
can be used instead of stdin (any case of the skill-root name, e.g.
`skill.md`, is treated as `SKILL.md`). `--remove-file <relative-path>`
(repeatable) deletes a companion file from the skill directory — it cannot
target `SKILL.md` in any case (use `skill delete` to remove the whole skill),
cannot overlap with a `--file` target in the same call, and pruning also
removes any now-empty parent directories under the skill dir. Removing a path
that doesn't exist is a no-op reported as a warning, not an error. All
`--file` and `--remove-file` paths are validated against path traversal (no
`..` segments, no absolute paths). Files not mentioned in a given `write`
call are left untouched. Pass `--skip-skill-md` to leave `SKILL.md`
untouched while changing companions, removals, tags, installable, and/or
version (valid only when updating an existing skill). `read --json` returns
companion contents as a `{ "<relative-path>": "<content>" }` map; both
`read` and `delete` refuse registry paths that are not a strict child of
`inventory/skills`. `set-version` sets the skill's registry version without
rewriting `SKILL.md`. `bump` increments the current registry version by one
step — default `--patch`, or `--minor` / `--major` (mutually exclusive);
minor/major reset lower components to 0. After a version write, both
commands scan the registry repo's own `skill-forge.json` and the `$HOME`
profile: if a declared range no longer satisfies the new version (the
usual `^0.x` pin after a 0.x minor bump), they report those pins. On a
TTY without `--json` they offer to rewrite each to `^<newVersion>`;
`--update-pins` does that without asking; `--json` never prompts and
lists leftovers in `stalePins` / applied rewrites in `updatedPins`.
Vendoring is still a separate `sync` / `home sync`. Version commands emit
`--json` with `previousVersion` / `version` (or `action: "unchanged"` when
`set-version` is a no-op). `delete` requires `--yes` explicitly since there
is no interactive confirmation.

`write` validates everything it can — SKILL.md frontmatter, every `--file`
local source's existence (including `SKILL.md=`) and that it is not the
destination it would be copied onto, every `--remove-file`
target's existence/type, duplicate `--file`/`--remove-file` targets —
*before* touching the filesystem, so a bad input never leaves a partial
write behind: on a new-skill create, if mutation fails before the registry
entry is written, the just-created skill directory is removed. Multi-file
**updates** are not crash-atomic after preflight: a mid-flight I/O error
(after any durable file, removal, registry, or lock change) can leave a
partially updated skill tree. With `--json`, those failures include
`"partial": true` so callers can re-issue a full `skill write`.
`--remove-file` refuses to target a directory (no recursive delete via a
typo) and refuses `SKILL.md`. If registry validation still fails *after* a successful write/delete/
set-version/bump (e.g. an unrelated pre-existing registry problem), that
change is left in place (no automatic rollback at that stage) and the command
exits non-zero with `"partial": true` on `--json` — run `validate` again after
fixing. For version commands the version change already landed; agents should
fix validation errors rather than re-issuing a content write. With `--json`,
failures also emit a JSON object (`{"error": "..."}`, optionally
`"partial": true`, or `{"error", "errors", "warnings", "partial"}` for a
post-mutation validation failure) to stdout instead of leaving it empty, so
callers can always `JSON.parse(stdout)` regardless of exit code.

## Managed Agents

Managed agent artifacts are composed from:

```text
inventory/agents/core.md
inventory/agents/<tool>/<overlay-file>
```

The CLI writes the composed result to the runtime target declared in
`registry.json`. For example, `codex-agents` targets `~/.codex/AGENTS.md`.

The same sources also ship per project: `instructionVariants` in `registry.json`
name a `core` (for `AGENTS.md`), an optional `claude` block (for `CLAUDE.md`)
and `vars`, and `skf project instructions use <variant>` delivers them through
`sync` (see "Managed instructions" above). Each variant is locked as
`instructions:<name>` by the hashes of the blocks it renders.

Run a read-only drift check before installing:

```bash
node bin/cli.js agent diff
```

## Managed Subagents

Subagent definitions live under:

```text
inventory/subagents/codex/
inventory/subagents/copilot-cli/
inventory/subagents/claude-code/
inventory/subagents/grok/
```

Role sets intentionally differ per tool. Codex and Copilot CLI define five roles
(`bulk_worker`/`bulk-worker`, `researcher`, `validator`, `planner`, `reviewer`).
Claude Code and Grok define only `bulk-worker`, `reviewer`, and `validator`;
exploration and planning map to their built-in agents (`Explore`/`Plan`,
`explore`/`plan`), as documented in each overlay. Claude's maintained roles pin
model-family aliases and effort levels; its built-in exploration and planning
roles inherit those settings from the parent session.

Install them with:

```bash
node bin/cli.js subagent install codex-subagents --target codex
```

## Managed Agent Placeholders

`inventory/agents/core.md` may use `{{placeholder}}` tokens (for example
`{{explore_agent}}`, `{{plan_agent}}`) that resolve at compose time from the
`vars` map on each managed agent entry in `registry.json`. This lets shared
process text name the tool-correct subagent (`researcher` for Codex,
`Explore` for Claude Code) without per-tool mapping prose. `validate` fails
on unresolved placeholders and warns on unused vars.

## Usage Stats

`inventory/hooks/claude-code/` provides a deterministic usage recorder for
Claude Code:

```bash
node bin/cli.js hook install claude-code-hooks --target claude-code \
  --path '~/.claude/hooks/skill-forge' --yes
```

Then merge the hooks block from
`~/.claude/hooks/skill-forge/settings-snippet.json` into
`~/.claude/settings.json` (or a project's `.claude/settings.json`). Each
`PostToolUse` on the Agent/Task tool and each `SessionEnd` appends one
metadata-only JSONL record (agent type, model, task description, project,
timestamps — never prompt or transcript content) under
`~/.skill-forge/stats/`. Set `SKILL_FORGE_HOME` to relocate. Other tools can
pipe an equivalent JSON payload to `node bin/cli.js stats record`. The
`site` command renders per-project aggregates from these files.

## Enforcement Hooks (Claude Code)

The same install and settings merge add two hooks that enforce rules the
instructions otherwise only advise:

- **`git-guard.mjs`** (`PreToolUse` on Bash) reads each command before it runs,
  following `cd` and `git -C`. A `git commit` or `git push` in a repository
  outside the session's project (`$CLAUDE_PROJECT_DIR`, its repository and any
  repository inside it) is **denied**. A commit on `main`/`master`, a push that
  updates `main`/`master`, or a command it cannot resolve (`bash -c`, `eval`, a
  subshell, `cd "$(…)"`, `--git-dir`, a checkout before the commit) gets
  **ask**: Claude Code shows its own permission prompt, so only the user's click
  passes — never a message relayed from another session. Everything else is
  silent. It never logs or echoes the command. It is a guardrail, not a sandbox:
  it does not see git aliases (`git ci`), scripts (`sh deploy.sh`), merges,
  rebases, pulls or cherry-picks onto `main`, `git branch -M`, push targets set
  in config (`push.default`, `remote.*.push`), or `..` through a symlink.
  Linked worktrees of the project's own repository count as the project.
- **`staleness.mjs`** (`SessionStart`) runs `skf sync --check` (5 s timeout)
  where a `skill-forge.json` exists and `skf` is on PATH, and on a stale profile
  adds one note to the session's context (on startup and resume only). It never
  runs `sync`.

Grok is not covered yet; `grok-hooks` carries only the stats and
delegation-mode hooks.

For whole-session token and cost economics (including main-loop vs subagent
spend), see [otel/README.md](otel/README.md) — a loopback-only container stack
(root `docker-compose.yml`; OTel collector, Prometheus, Grafana — works with
`docker compose` and `podman compose`) consuming Claude Code's native
telemetry, with a provisioned "Claude Code Token Economics" dashboard. The
JSONL stats above complement it with exact custom-subagent names joined on
session ID.

## Safety Notes

- `<type> diff`, `sync --check`, `project|home status`,
  `project instructions` (without an action), and `project doctor` are read-only.
  `project instructions use` writes `skill-forge.json` and then runs `sync`. `project scaffold` is create-only: it
  never overwrites a file, and its only edit to existing files is adding
  `instructions.role` to `skill-forge.json`.
- `sync` writes only the profile's own targets and never overwrites an
  unmanaged directory (declare hand-authored skills in `skills.local`). With
  `instructions.variant` declared it also edits `AGENTS.md`/`CLAUDE.md`, but only
  between its markers, and only its own `claudeMdExcludes` entries in
  `.claude/settings.local.json`.
- `agent|subagent|hook install` write to runtime targets; existing files are
  not overwritten without confirmation unless `--yes` is set.
- Runtime files are deployment targets, not the source of truth.

## License

Apache License 2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
Versions released before the switch on 2026-11-30 remain under the MIT License
they were released with. Contributions are made under Apache 2.0 and signed off
with the DCO; see [CONTRIBUTING.md](./CONTRIBUTING.md).

Skill Forge and its logo are not licensed under Apache 2.0.
