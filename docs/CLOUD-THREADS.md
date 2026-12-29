# Skill Forge in Claude Project threads (`bin/skf-cloud.mjs`)

The reference for `bin/skf-cloud.mjs`: the setup-script block, every declaration variable, and the
`bootstrap`, `install`, `--top-up`, `ensure` and `doctor` commands. The [README](../README.md#use-it-in-claude-project-threads)
has the short version.

For what each part of this harness does, by job, and its limits, read [HARNESS.md](HARNESS.md) first. For how a skill
reaches a thread, when it goes away and how it is counted, read [CLOUD-SKILLS.md](CLOUD-SKILLS.md).

Claude Project threads, and cloud sessions on the same environment, have no `skf`, no
umbrella and no `~/.claude` of yours. They get Skill Forge from the Project's cloud
environment instead: its setup script runs when the environment's snapshot is built, every
new thread starts from that snapshot, and whatever the script wrote to `~/.claude` loads in
that thread. `bin/skf-cloud.mjs` is the one file that does
this. It uses Node built-ins only and is fetched from this public repository at a commit
resolved from `main` when the environment is built, so a Project that only ever existed in
claude.ai needs nothing else.

The setup-script block is in the [README](../README.md#use-it-in-claude-project-threads), kept in one
place so it cannot drift (a test runs it). A thread drafts it; the owner pastes it, since claude.ai has
no API for Project settings.

## The setup script

The block is the same in every Project ([issue #264](https://github.com/more-than-code/skill-forge/issues/264)). It
fetches this one file from `main` and runs `bootstrap`, which is `install` with these defaults:

| Setting | Default |
|---|---|
| `SKF_REF` | `main`'s commit, read with `git ls-remote`, up to 3 tries inside the 90-second budget |
| `SKF_RULES` | `cloud` |
| `SKF_AGENTS` | `claude-code` |

- A variable exported above the block still wins, and every other variable below works too.
- When `main` can't be read, or nothing could be installed, `bootstrap` exits 1 with one line naming the cause. The
  block is the script's last, so the setup shows as failed, and the next session runs it again.
- The Project's own lines (databases, toolchains) stay above the block.

What a project chooses has a home outside the script, read at every thread start:

| Variable | Home |
|---|---|
| `SKF_SKILLS` | The project's skills list in SKF Cloud. A skill for one repository's own work goes in that repository's `skill-forge.json` |
| `SKF_PROJECT_RULES_FILE` | An organization rule switched on for the project ([RULES.md](RULES.md#organization-rules)) |
| `SKF_WORK_GATE` | **Work item reminder**, under Thread settings on the project's page in SKF Cloud |
| `SKF_DD_PROJECT` | The Defect Drainer project id on the same page |
| `SKF_MCP_HIDE` | **Hidden connectors**, under Thread settings |

- **Which value counts:** the project's setting when it is set, else the variable, else what the last setup recorded,
  each on its own. "Off" and an empty list are settings. So nothing changes until someone sets a value.
- **When SKF Cloud can't be reached,** a thread uses what it last read there. A new thread starts from the setup's saved
  copy, which never had the project's choices, so its first reply says what is missing. A skill that a thread must never
  start without belongs in a repository's `skill-forge.json`.
- **Without SKF Cloud** the block is the same. Skills and public rules come from the repositories' `skill-forge.json`,
  and anything else is an exported variable above the block.
- **To move an older script:** set each value in its new home, check in SKF Cloud that they are all there, then replace
  the block and compare a new thread with the one before. `doctor --setup-script <file>` names each setting still in the
  script (`D-setup-script-settings`). To go back, save the older script again. There is no end date for it.
- **To pin a Project to one version:** export `SKF_REF=<40-char commit sha>` and `SKF_REFRESH=0` above the block. The
  script itself still comes from `main`; the rules and subagents come from that commit. Pin a skill by its version range.

### The longer block

What setup scripts used before `bootstrap`. It keeps working:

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

What each line does:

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
  or when the platform's copy expires, roughly two days), and, once that rebuild has the refresh hook (below), every new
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
  install, each thread-start refresh and `--top-up` (in a Claude Project not the setup script, which runs before
  the platform sets these variables) also read the skills SKF Cloud lists for the
  environment's project (opted in on the Console Project page or with the `update_project_skills`
  MCP tool) and install them from the registry, keeping the last list when SKF Cloud cannot be
  reached. `SKF_PROJECT_SKILLS=0` turns the read off.
- Third-party skills (spec: issue #190): a name the registry at `SKF_REF` does not have is
  looked up in the SKF Cloud catalog (a registry skill whose version misses a range stays a
  registry range skip)
  (`GET <catalog>/catalog/v1/skills`, public, no token; `https://ingest.skillforgecloud.com` by
  default, `SKF_CATALOG_URL` to change it, `SKF_CATALOG=0` to turn it off). A live row (or,
  for a range, the highest live or superseded version inside every range) installs from its
  author's GitHub repository at the row's pinned commit, each file checked against the row's
  SHA-256; a mismatch fails that skill alone. The registry wins a name both have. A skill
  whose newest version is retired installs nothing at any version (retiring stops every
  version), is recorded as a `catalog-retired` skip and is reported by doctor as
  `D-catalog-skill-retired`, with what replaces it. A thread-start refresh removes a retired
  skill's installed copy, whoever declares it (the environment, the Project's list or a repo),
  and while any catalog skill is installed the refresh reads the catalog at every start, even
  when main has not moved. `state.json` records the source and commit
  under `catalog`. When the catalog cannot be read, installed copies stay as they are, from
  the environment, the Project's list or a repo, on install, top-up and refresh; the failure
  (`state.json` `catalogError`, doctor `D-catalog-unreachable`) makes the next thread start
  retry.
  `SKF_CATALOG_RAW` overrides the raw-file host (tests and mirrors); a local-path `SKF_BASE`
  reads `<base>/catalog/skills.json` and `<base>/github/<owner>/<repo>/`.
- Official skills from SKF Cloud (skill-forge-cloud issue #163): the same catalog lists Skill Forge's own skills and serves
  their text (`GET <catalog>/catalog/v1/skills/skill-forge/<name>/<version>`), each version signed with Ed25519 over its
  name, version, status and file hashes. The installer holds the public keys (`OFFICIAL_KEYS`, a list, so a new key can
  be added before the old one goes; `SKF_OFFICIAL_KEYS` adds one for a trial, in hex or in the base64 SKF Cloud logs; the
  log says when a value is not a key). An empty list would mean the registry repository only. It takes the live version, or for ranges the
  highest version inside every range, checks the signature and every hash, and fetches text only for a skill whose files
  differ. The list is then read at every thread start, also when main has not moved, so a new version needs no release;
  when nothing it says about this environment's skills changed (`state.json` `officialSeen`), or it cannot be read, that
  start does nothing more.
  - The registry repository is the second source while it has the skill: when the catalog or a text cannot be read, when a
    signature is missing or wrong or a hash differs, and when the registry has a newer version than the catalog. A
    copy newer than the registry's stays instead of going back. A skill only SKF Cloud has keeps its installed copy.
    Doctor reports an unreadable catalog, a text that failed and a wrong signature as `D-catalog-unreachable`.
  - `SKF_REF` then fixes the installer, rules and subagents, not the skills: pin a skill by its version range.
  - A retired official skill installs no stub. Doctor (`D-skill-retired`) and the `Retired:` line still name what replaces it.
  - `state.json` `officialSkills` records what came from SKF Cloud. `SKF_OFFICIAL_SKILLS=repo` in the environment puts
    official skills back on the registry repository.
- Full names (`docs/PROJECT-SKILLS.md`, "Full names"): every list accepts `<namespace>/<short name>`
  beside the short name; the folder is the short name. Of two skills with one short name the first
  (`SKF_SKILLS`, then the Project's list, then repositories by name) is installed and the other is
  refused, recorded under `clashes` and reported by doctor as `D-skill-name-clash`.
- An organization's own skills (`docs/PROJECT-SKILLS.md`, "Organization skills"): a full name under the name of
  the organization the environment's token belongs to installs from SKF Cloud, read with that token once an owner
  or admin allows it there. They are checked at every thread start, also when main has not moved; when they cannot
  be read, installed copies stay.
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
  wrote. See [THREAD-USAGE.md](THREAD-USAGE.md).
- `SKF_WORK_GATE=warn|block` with `SKF_DD_PROJECT=prj_...` (off by default) adds the work gate: `PreToolUse` and
  `PostToolUse` hooks that keep the session's active Defect Drainer item and stage, and warn about (or block) repo
  edits, commits, pushes, tags and PR create or merge without one; interactive sessions only, and any hook error lets
  the call through. `skf-cloud.mjs work --status` shows it, `work --waive "<reason>"` lifts it for one session. See
  [THREAD-WORK-GATE.md](THREAD-WORK-GATE.md).
- `TUTORED_STUDY_URL` with `TUTORED_STUDY_TOKEN` (environment variables, off by default; `TUTORED_STUDY=0` turns it off) adds the
  study sink: `Stop` and `SessionEnd` hooks that send the owner's cleaned messages, queued with `study --note`, to a
  study store with the session's reply. See [STUDY-SINK.md](STUDY-SINK.md).
- `SKF_MCP_HIDE=Vercel,Gmail,...` (off by default) hides those account connectors (MCP servers, named as in
  their `mcp__<Name>__` tool names) from this environment's threads: install writes `mcp__<Name>` entries into
  `permissions.deny` in `~/.claude/settings.json`, removes the ones it wrote when a name is dropped, and leaves every
  other setting alone. It keeps a Project's tool list small; it is not a security boundary. See
  [CONNECTORS.md](CONNECTORS.md).
- `SKF_CLOUD_URL` and `SKF_CLOUD_TOKEN` (an ingest token, pasted into the environment's settings by a
  person, never through an agent) send the thread's usage records and the install state to SKF Cloud:
  `Stop` and `SessionEnd` hooks start a detached push from the transcript; interactive sessions only.
  `SKF_CLOUD=0` turns it off. `skf-cloud.mjs usage --push --dry-run` shows what it would send. With
  `SKF_CLOUD_READ_TOKEN` (a separate read token) as well, `skf-cloud.mjs usage --cloud` reads the environment's
  per-skill usage back and `usage --cloud --gaps` the install gaps the steward's gap report uses. See
  [CLOUD-USAGE.md](CLOUD-USAGE.md).
- Rules: every rule is on, off or new in a thread, from the Project's setting in SKF Cloud, then
  the cloned repos' `instructions.rules` and `rulesChosen`, then the variant.
  `~/.claude/rules/skill-forge.md` holds only the core rules that are on (no marker lines); each
  opt-in rule that is on is written to `~/.claude/rules/skill-forge-<name>.md`. The skills line
  names rules set off and new ones; `skf-cloud.mjs installed` lists every rule's state and source,
  from local files ([RULES.md](RULES.md)).
- `install --top-up [--repos-dir <dir>]` (default `SKF_REPOS_DIR`, then `/home/user`, like
  `doctor`) runs inside a thread when a repository declared a skill
  after the environment snapshot was built (it is rebuilt when the setup script changes or
  when the platform's copy expires): it adds the missing skills at the recorded `SKF_REF` and replaces or removes
  nothing. A skill added this way is usable in the same thread after a moment. It checks the disk, not only `state.json`: a repo-declared skill whose folder
  was deleted counts as missing and is added again. A folder of that name that Skill Forge
  did not install is left as it is: the skill is not counted as added, the run exits 1 and
  the failure is recorded until the folder is gone.
  A declared skill it leaves out is named with the reason. While organization skills are off for the
  environment's token, it says so and where to turn them on, and each run asks again, so one switched on
  since then is added in the same thread.
- `session-install <skill>` puts one skill into the running cloud session only, declared nowhere: an official or
  third-party skill from SKF Cloud's catalog, by the name it is declared by, with no `git` and no token, or one of
  the organization's own by its full name ([PROJECT-SKILLS.md](PROJECT-SKILLS.md#organization-skills)). An official
  skill's text comes from SKF Cloud, checked against its signature; a third-party skill's files come from its
  author's GitHub repository at the pinned commit; every file is checked against its hash. Exit 0 installed, 1 with
  one line saying why not (nothing is written), 2 for a name that is not a skill's.
- `setup [--status | --remove]` sets up a person's own computer, once: sign-in through the browser, then hooks that
  keep each repository's skills and rules current and send usage ([LOCAL-SETUP.md](LOCAL-SETUP.md)). It refuses to
  run in a cloud session.
- `ensure [--repo <dir>] [--ref <sha>] [--check [--json]] [--upgrade <name>] [--hook] [--write-hook [--offer-setup]]`
  installs a repo's declared skills on **any machine** (a local Claude Code session on Windows,
  macOS or Linux, no `skf`, no symlinks), only when missing
  ([REPO-SKILL-INSTALL.md](REPO-SKILL-INSTALL.md)). It first finds every copy where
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
  (`D-skill-retired`, with who declares it), one the SKF Cloud catalog retired
  (`D-catalog-skill-retired`), a catalog it could not read (`D-catalog-unreachable`), two
  declared skills that share a short name (`D-skill-name-clash`), the organization's own skills when the environment may not
  read them, they could not be read, or a declared one is unknown or retired (`D-org-skills-off`,
  `D-org-skills-unreachable`, `D-org-skill-unknown`, `D-org-skill-retired`), notes one declared under an old name of the
  organization (`D-org-name-old`), does the same for its own rules (`D-org-rules-off`, `D-org-rules-unreachable`, and the
  notes `D-org-rule-kept` and `D-org-rule-replaces`; [PROJECT-SKILLS.md](PROJECT-SKILLS.md#organization-rules)), notes a skill installed at an older published
  version because a repo's range asks for it (`D-skill-older`; a range no published version
  fits stays `D-skill-range`, with the versions available), reports a missing home refresh hook in a thread
  (`D-refresh-hook-missing`) even when nothing is behind, and ends every report, a clean one
  too, by saying it covers only this machine and environment (`coverage`;
  [INSTALL-COVERAGE.md](INSTALL-COVERAGE.md)). With `--setup-script`, it checks the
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
