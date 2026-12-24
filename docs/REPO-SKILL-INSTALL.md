# Installing a repo's declared skills on any machine

Status: **approved by Joe on 2026-11-27 ("Approve.") and built** (Tier 3: it adds an
`skf-cloud.mjs` command, a repo-local state file and doctor behaviour). Where the build
differs from the text that was approved, it says so under "Changes during the build" at
the end. Tracked in Defect Drainer as
`DEF-20261127-local-windows-friendly-install-of-a-repo-kf8u`.

On a computer that is set up with `setup` ([LOCAL-SETUP.md](LOCAL-SETUP.md)), the hook this page describes stands down and
older copies inside a repository update by themselves (Joe, 2026-12-24, replacing the 2026-11-27 "ask first" there).

## Goal

`skill-forge.json` is tracked like `package.json`; the skills it declares are installed
per machine, like `node_modules`. Cloud threads get them from the environment's setup
script (`skf-cloud.mjs install`). A collaborator on local Claude Code (any OS, no `skf`,
possibly non-technical) gets nothing today, so the repo's declared skills never load.

This adds one platform-agnostic way to make a checkout's declared skills present: it
finds them where the agent already looks, keeps any copy at or above the declared version,
warns loudly about an older one, installs only what is missing into the repo, changes no
tracked file, and runs on its own when a session starts.

It finishes a design already in the decision log (2026-11-25): the installer's resolver
"is designed to take a target, repo dirs and a higher-level set", with "repo-rooted
sessions (target `<repo>/.claude`, `$HOME` higher)" named as later work.

Generic, not Windows-specific: the core is tool-neutral and OS-neutral; Claude Code is the
first (and today only) trigger.

**The steward owns it** (Joe, 2026-11-27, DD note): the bootstrap is the existing
`claude-project-steward` skill, not a new skill or a repo script. Skill Forge publishes one
copy-ready `AGENTS.md` line that points at the steward and carries the pinned one-line
command that gets the steward onto a machine that lacks it; the steward then installs the
declared skills that are missing. The SessionStart hook stays the deterministic trigger,
so nothing depends on the agent reading the line. A repo's instruction line points at the
steward, never at another skill or a repo-specific script. (This supersedes the item's
earlier "the repo will not carry an instruction line".)

Three pieces, one mechanism: the **`ensure` command** (section 1) does the finding,
comparing and installing; the **steward** (section 4) is the agent-facing entry point and
runs `ensure`; the **hook** (section 5) runs the same command without the agent.

## Non-goals

- No change to `skf sync`, `skill-forge.json`, `skill-forge.lock.json` or their formats.
- No workflow rules, subagents or other default skills (the steward is the one exception,
  section 2); no scan of sibling repos.
- No install logic in skill prose: the steward runs `ensure`, it does not re-describe it.
- No global install of `skf`, no npm package, no symlinks.
- Project threads: unchanged. They ignore `.claude/settings.json`, so the environment's
  `install` keeps doing the work there.

## Design

### 1. Core: `skf-cloud.mjs ensure [--repo <dir>] [--check] [--json] [--hook]`

A new subcommand of the existing single-file installer (Node 18+, built-ins only).

1. **Repo and manifest.** The repo is `--repo`, else the git top level of the working
   directory, else the working directory. It reads `skill-forge.json`
   `skills.dependencies` (registry skills only; `skills.local` names are the repo's own).
   No manifest: nothing to do, silent. A manifest with no dependencies still gets the
   steward (section 2) unless `SKF_DEFAULT_SKILLS=0`.
2. **Defer to skf sync.** If `<repo>/.claude/skills` is a symlink (the `skf sync`
   layout), `ensure` changes nothing and says once that `skf sync` manages this repo.
3. **Discover before install** (the point of the feature: never reinstall or duplicate
   a skill that is already there). For each declared name it records every copy at
   `<dir>/.claude/skills/<name>/SKILL.md` for every folder from the working directory up
   to the filesystem root, and `~/.claude/skills/<name>/SKILL.md`, and labels each:
   - **repo**: inside this repo (the working directory up to the repo root);
   - **parent**: in a folder above the repo root, such as an umbrella workspace;
   - **user**: `~/.claude/skills`.

   Claude Code reads project skills from the session's start folder and its parents up
   to the repository root, and ranks personal (user-level) skills above project skills
   ([docs](https://code.claude.com/docs/en/skills.md)). So a **user** copy always wins;
   a **parent** copy loads when the session starts in that parent folder (the umbrella
   case), not when it starts inside the repo.
   - Any copy found counts as present: `ensure` installs nothing for that name, so there
     is never a second copy. A **parent**-only copy is reported once ("found in <dir>;
     it loads when a session starts there") and not duplicated into the repo.
     `--include-parent-copies=no` (open item) would install a repo copy instead.
   - More than one copy already (for example repo and user): reported as a duplicate,
     naming which one wins; `ensure` removes nothing it did not install.
4. **Version of a found copy.** Versions are never in frontmatter (AGENTS.md), so they
   come from installer state: `~/.claude/skill-forge/state.json` (`versions`) for a
   user-level copy, the repo state file (below) for a repo copy, and the repo's
   `skill-forge.lock.json` for a copy `skf sync` committed. A copy no state knows
   (hand-installed, third-party) counts as present and is never touched.
5. **Decide per name: the installed copy is respected unless it is older than declared**
   (Joe, 2026-11-27: "the version pinning should be respected if the declared version is
   higher than the installed version; there should be a shout-out or an error; otherwise
   it should be respected". Read here as: an installed copy older than the declared
   version gets a loud warning; one at or above it is kept as is and never reinstalled.
   Correct this reading if it is wrong.)
   - **At or above the declared minimum** (the version in the range, `^0.2.0` -> 0.2.0):
     kept, nothing installed. That includes a copy newer than the range's upper bound
     (0.3.0 against `^0.2.0`): it is reported once as "newer than declared, kept", not
     replaced.
   - **Unknown version** (no state knows the copy): kept, reported as "version unknown".
   - **Older than declared**, the copy that wins (user, or the repo/parent copy when there
     is no user copy): a **warning that names the copy, its version, the declared range
     and which copy wins**, shown to the user every session until fixed (hook
     `systemMessage`, and the steward repeats it); `--check` exits 1 for it. It is never
     silently replaced, wherever it is (repo, parent or user level): the steward asks the
     user to upgrade that copy in place (option A below). Joe, 2026-11-27: two versions of
     one skill are redundant either way, so the existing copy is upgraded, never joined by
     a second one.
   - **Missing**, or a copy `ensure` owns with files missing on disk: install into
     `<repo>/.claude/skills/<name>/`.
6. **Which version.** The registry commit in `skill-forge.lock.json`
   (`registry.commit`) when the repo has a lock, else the commit the script itself was
   fetched at (`--ref`, written into the hook). Same rule as `install`: that version when it
   satisfies the range, else the highest published version in that commit's
   `registry-versions.json` that does (fetched at its own commit, checked against that
   commit's lock), else report a skip that names the versions available.
7. **Ownership and writes.** Reuses `planInstall`/`applyInstall` with the target as a
   parameter (the resolver's "target"), so the existing rules hold: verify each file
   against `registry-lock.json`, never write through a symlink, adopt identical bytes,
   keep a file edited since install, leave anything not recorded alone. Other folders in
   `.claude/skills` are untouched.
8. **Repo state.** `<repo>/.claude/skill-forge/state.json`, the same shape as the
   environment's state (`version`, `ref`, `versions`, `files`, `skillSources`,
   `skipped`, `failed`), `files` keys limited to `<repo>/.claude/skills/`.
9. **Nothing tracked changes.** Ignore rules go in `.git/info/exclude` (local, untracked:
   the same file the local overlay already uses), one managed block listing each
   installed `/.claude/skills/<name>/` and `/.claude/skill-forge/`. A path git already
   ignores is not added. A tracked path is never written.
10. **Disk, not only state.** A name is present only if its `SKILL.md` exists on disk.
    The same fix goes into `install --top-up`: a recorded repo skill whose folder was
    deleted is treated as missing and added again.

11. **`--check`** (read-only, writes nothing, fetches nothing): prints the discovery for
    every declared name: each copy found, its level and version, whether it is older than declared,
    which copy wins, duplicates, and what `ensure` would install. `--json` gives the same
    as JSON (a new, versioned shape: `{"version": 1, "skills": [...]}`). The steward runs
    this first, so it can tell the user what is already installed before anything is.

### 2. Getting the steward too

`ensure` also installs `claude-project-steward` into `<repo>/.claude/skills/` when no
copy is found at the levels above (same finding and version rules, range: any version at
the pinned commit), whether or not the repo declares it. That is the "get steward itself
onto the machine" step; `SKF_DEFAULT_SKILLS=0` turns it off, as for `install`. It applies
to a manifest with an empty `skills.dependencies` too: having the manifest is what marks the
repo as a Skill Forge consumer.

### 3. Output and exit

- Nothing missing: silent, exit 0.
- Installed: one line, `skill-forge: installed <names> into .claude/skills (<ref short>)`.
- Warnings (out-of-range user copy, skip, offline, fetch failure): one line each, at most
  three, then exit 0 under `--hook`, 1 otherwise.
- `--hook`: output is Claude Code hook JSON (`systemMessage`, plus `reloadSkills: true`
  when it installed something, so the skills load in the same session); it never blocks
  and exits 0 on any failure.
- `CLAUDE_CODE_REMOTE=true` (cloud sessions): `--hook` exits 0 at once.
- Deadline: the existing 90 s fetch deadline, with the hook's own `timeout` as the outer
  bound.

### 4. The steward: one published line, and a local-session section

**The published line.** The steward's README section and the skill itself carry one
copy-ready line for a repo's `AGENTS.md` (pinned to the sha of the release that publishes
it):

> Skills: this repo declares skills in `skill-forge.json`. In a local session, use the
> `claude-project-steward` skill to check they are installed; if that skill is missing,
> first run this from the repo root:
>
> ```sh
> node -e '<bootstrap, pinned to <sha> and the script's sha256>'
> ```

The command goes in a fenced block, not inline code: it contains backticks.

The bootstrap is the same one-line command as the hook's (section 5) without `--hook`, so
it prints its one line to the terminal. Doctor's existing checks treat this line as
repository text: it is not workstation-only (any machine can follow it), and its `node -e`
fetch is pinned to a full sha, so it is not an unpinned remote runner.

**The steward's new section** ("Local sessions: install a repo's declared skills"), used
when `CLAUDE_CODE_REMOTE` is not `true`:
1. run discovery first: `ensure --check --json` from the installed copy
   (`node ~/.claude/skill-forge/cache/skf-cloud-<sha>.mjs`, or the published line's command when
   none is there), and tell the user what is already installed and where (repo, parent
   folder, user level), which copy wins, any duplicates and anything older than declared (a warning);
2. only if something is missing, run `ensure` and report in one line what it installed;
   never suggest reinstalling a skill that discovery found;
3. after an install, the new skills are picked up within the session; if not, tell the
   user to run `/reload-skills`.
The steward's description gains "or when a local session finds a repo's declared skills
missing", and its version goes up (a minor bump). In threads the steward behaves as
today; `ensure` is never its fix there (the environment's `install` and `--top-up` are).

**Where the line goes.** The steward skill's own section 3 ("Fix repositories by PR") adds: a repo
with `skill-forge.json` dependencies and collaborators on local sessions gets the line in
its `AGENTS.md` and the hook in `.claude/settings.json`, in one PR.

### 5. Trigger: a SessionStart hook in the repo

A hook, not an instruction line, so it runs before the agent reads anything. The repo
commits one entry in `.claude/settings.json`:

```json
{ "hooks": { "SessionStart": [ { "matcher": "startup|resume", "hooks": [
  { "type": "command", "timeout": 120, "command": "node -e '<bootstrap, pinned to <sha>>' -- --hook" }
] } ] } }
```

The bootstrap is a one-line Node program: unless
`~/.claude/skill-forge/cache/skf-cloud-<sha>.mjs` exists with the sha256 the hook pins, it
checks that the sha is in main's history (GitHub's compare API), fetches `bin/skf-cloud.mjs`
at that sha over HTTPS, checks the hash and caches it there (outside the repo); then it runs
it with `ensure --hook --ref <sha>`. Written so the same text works in Git Bash and
PowerShell (the shells Claude Code uses for hooks on Windows): one outer pair of single
quotes, no quotes or `$` inside. A fetch failure warns once and exits 0.

Who writes it: `skf-cloud.mjs ensure --write-hook [--repo <dir>]` merges the entry into
`.claude/settings.json` (creates the file if absent, keeps every other key, replaces only
the entry it recognises by its marker, pins the sha it runs at). A thread runs it and
opens the PR; the steward skill's checklist gains one line for repos with collaborators
on local Claude Code. `skf project init` is unchanged (it refuses existing manifests, so
it cannot serve existing repos).

### 6. Doctor

- `D-repo-settings-ignored`: a `.claude/settings.json` whose only content is this hook is
  not reported (the hook is meant for local sessions; threads ignoring it is correct).
- New note `D-repo-local-hook-pin`: the hook's sha differs from the environment's
  `SKF_REF`; fix: re-run `ensure --write-hook` in a PR, unless the older pin is deliberate.
- Doctor JSON gains only finding ids; its `version` does not change.

### Not folded in

`staleness.mjs` stays as is. It serves workstations that have `skf` and the
`.agents/skills` link, which `ensure` defers to; folding it in would mix two layouts.

## Decided: an older copy is upgraded in place, on the user's yes

Joe chose A on 2026-11-27, for a copy at any level (repo, parent or user). The options
were:

- **A. Warn, and offer an upgrade of the existing copy in place** (chosen). No repo
  duplicate. `ensure` warns (section 1, step 5); the steward offers to upgrade the
  older copy where it is, and does it only on the user's yes, through
  `ensure --upgrade <name>`. Before offering, it checks that the new version still fits
  every range it can see for that name: this repo's `skill-forge.json`, the parent
  folder's own `skill-forge.json` when there is one (an umbrella, or the `$HOME`
  profile for a user copy). If one of those would break, it says which and
  offers nothing. It upgrades only a copy that Skill Forge installed (recorded in a
  state file) and not edited since. A hand-installed copy gets instructions, not a write.
- **B. Install the declared version into the repo as well.** This makes a duplicate. For
  a user-level copy it does not even help: Claude Code ranks personal skills above
  project ones ([docs](https://code.claude.com/docs/en/skills.md)), so the older user
  copy still runs. For a parent copy it helps only in sessions started inside the repo.
- **C. Upgrade the shared copy silently.** Other repos on the machine may rely on that
  copy, so it can break them without a word.

A is recommended because it never makes a copy that cannot win, and never changes a
shared copy without the user's yes. It adds `--upgrade <name>` to the contract diff.

A note on parent folders: Claude Code reads project skills from the session's start
folder up to the repository root. A copy in a folder above the repo root therefore
loads only in sessions started in that folder, not in sessions started inside the repo.

## Open items for the owner


- A copy only in a **parent** folder: report it and install nothing (default here, no
  duplicates), or install a repo copy so a session started inside the repo has it too?
- Name of the command (`ensure`).
- `.git/info/exclude` instead of the `.gitignore` block.

## Contract diff

| Surface | Before | After |
|---|---|---|
| `skf-cloud.mjs` commands | `install`, `install --top-up`, `doctor` | adds `ensure [--repo] [--ref] [--check] [--json] [--hook] [--write-hook]` |
| `ensure --upgrade <name>` | — | upgrades the winning copy (repo, parent or user level) that Skill Forge installed, in place, only when the steward runs it after the user's yes |
| `ensure --check --json` | — | new versioned JSON shape (`version: 1`), a public contract from release |
| `install --top-up` | trusts `state.json`; a deleted folder is "nothing to add" | a recorded skill with no `SKILL.md` on disk is added again |
| `~/.claude` layout, `state.json` | unchanged | unchanged |
| Repo files | none written by skf-cloud | ignored `<repo>/.claude/skills/<name>/`, `<repo>/.claude/skill-forge/state.json`; a block in `.git/info/exclude` |
| User files | — | the hash-checked script cache `~/.claude/skill-forge/cache/skf-cloud-<sha>.mjs` |
| Committed repo files | — | `.claude/settings.json` hook entry, only via `--write-hook` and a PR |
| Doctor JSON | — | `D-repo-settings-ignored` skips a hook-only settings file; new `D-repo-local-hook-pin`; `version` unchanged |
| `claude-project-steward` skill | threads only | adds the local-session section, the published line and the PR step; minor version bump |
| Repo `AGENTS.md` | — | may carry the one published steward line (by PR) |
| `skill-forge.json`, locks, `skf` CLI | — | unchanged |

All additive: an older `SKF_REF` ignores the new command; nothing that exists today
changes meaning except top-up's disk check, which only adds back what is missing.

## Alternatives considered

- **`install` with `HOME=<repo>`** (the Marketing OS prototype): works, but installs the
  defaults path, writes `~/skf-setup.log` into the repo and has no version check.
- **A Claude Code plugin carrying the hook**: each collaborator has to add the
  marketplace and install the plugin first, so it is not deterministic; the pin follows
  the plugin's version, not a commit. Possible later as a second trigger.
- **`npx github:more-than-code/skill-forge#<sha>`**: pinned, but installs the whole CLI
  and its dependencies on every cold start, needs git, and doctor flags `npx` runners.
- **Repo copies in `.agents/skills/`**: without a symlink Claude Code does not read it.
  `ensure` writes `.claude/skills/` and keeps the target a parameter for other tools.
- **Writing the `.gitignore` block**: changes a tracked file on every local install.

## Rollback

Remove the hook entry from `.claude/settings.json` (a PR). Installed copies are ignored
files; deleting `<repo>/.claude/skills/<name>/`, `<repo>/.claude/skill-forge/` and the
`info/exclude` block returns the checkout to today. Reverting the skf-cloud commit leaves
older pins unaffected.

## Acceptance criteria

0. Discovery finds a declared skill at each level (repo, parent folder, user) and
   `--check --json` lists every copy, its level, version, range result and which one
   wins; with copies at two levels it reports the duplicate and removes nothing.
1. Every declared skill present at user level in range: `ensure` writes nothing, prints
   nothing, exits 0.
2. Some missing: only those land in `<repo>/.claude/skills/`, verified; `git status`
   shows no change.
3. A repo copy deleted on disk (state still lists it): the next run installs it again;
   same for `install --top-up`.
4. User-level copy older than declared: one warning naming copy, version, range and
   which copy wins; nothing installed for it; `--check` exits 1. A copy newer than the
   range's upper bound: kept, one "newer than declared" note, exit 0.
5. Repo with skf's `.claude/skills` symlink: nothing written, one line.
6. Third-party folder in `.claude/skills`: untouched; a file edited since install: kept.
7. `CLAUDE_CODE_REMOTE=true` with `--hook`: exit 0, no output, no writes.
8. Offline or HTTP error: one warning, exit 0 under `--hook`.
9. `--write-hook`: creates or merges `.claude/settings.json`, idempotent, other keys kept.
10. The bootstrap text runs unchanged under bash and PowerShell (`pwsh -Command`).
11. A machine with no steward and nothing installed: the published line's command
    installs the steward and the declared skills; a second run prints nothing.
12. The steward, in a local session with a skill missing, runs `ensure` and reports it;
    in a thread (`CLAUDE_CODE_REMOTE=true`) it does not run `ensure`.
13. Paths built with `path.join` throughout; tests cover a Windows-style home via
    `path.win32` where the code splits paths.

## Tests and verification

- `npm test`, with new cases in `test/skf-cloud.test.mjs` using the existing local-mirror
  fixtures (`SKF_BASE=/abs/mirror`): criteria 1–9 and top-up's disk check.
- Bootstrap: a test that runs the hook command through `bash -c`, and through `pwsh -c`
  when `pwsh` is on PATH (reported as skipped otherwise; this environment has no `pwsh`).
- Windows and macOS end to end: not runnable here; the owner or a collaborator runs the
  hook once in a fresh clone on each.
- `node bin/cli.js lock` and `validate`: the steward skill changes, so both run, after
  `node bin/cli.js skill bump claude-project-steward --minor` (or `set-version`).

## After merge

- Pin move: optional. Threads do not use `ensure`; the steward's new text reaches a
  Project's threads only when its setup script moves to the new `SKF_REF`. A repo that
  wants the line and the hook gets both by PR from a thread at the new sha.
- Workstation: nothing.

## Changes during the build

None of these widens what was approved:

- `--upgrade` checks the ranges in the `skill-forge.json` of the copy's own folder (an
  umbrella, or `$HOME` for a user copy) in place of "ranges recorded in state.json". The
  state file records which repos declared a skill, not their ranges.
- `D-repo-local-hook-pin` fires when the pin **differs** from `SKF_REF`. Doctor cannot
  tell offline which of two commits is older, and its fix keeps a deliberate older pin.
- The hook passes `-- --hook`: after `node -e`, Node would take a bare `--hook` as its own
  option. The hook's timeout is 120 s, to cover the script fetch plus the 90 s install deadline.
- In hook mode, `ensure` waits at most 2 s for the hook payload on stdin.

Changes from the security, spec, code and test reviews (2026-11-27). The first three make
the trust model hold against a hostile repository; none adds a surface:

- **The pin.** `--ref` wins: the hook's sha, or the cached script's own (taken from its file
  name `skf-cloud-<sha>.mjs`). The repo lock's commit is used only without `--ref`, and only
  after GitHub's compare API confirms it is in `more-than-code/skill-forge` main's history:
  GitHub serves a sha that exists only in a fork under the same raw URL, so a repo-chosen sha
  is not authenticated by the URL alone. The check proves only that the sha is somewhere in
  main's history: a lock can pin any past main commit, older skill versions included (they
  are still Skill Forge's own text). A local mirror (`SKF_BASE` an absolute path) is the
  user's own files and is not checked; since the reviewer pass of 2026-11-28 an https
  `SKF_BASE` is checked like the default, as the bootstrap always did.
- **The script.** The hook pins the sha256 of `bin/skf-cloud.mjs` at its sha, and the cache moves
  out of the repo to `~/.claude/skill-forge/cache/skf-cloud-<sha>.mjs`. The bootstrap runs a cached
  copy only when its hash matches; otherwise it checks the sha is on main, fetches it over
  HTTPS, checks the hash and writes it under a random name opened exclusively. `--write-hook`
  makes the same main check before writing. Overrides (`SKF_BASE`, `SKF_GITHUB_API`) are https only.
- **Writes.** No write through a link at `<root>`, `skills`, `skill-forge` or `state.json`; an
  `--upgrade` target folder owned by another user is refused; `writeAtomic` uses a random,
  exclusive temp name; state keys that are not normalised paths are ignored; repo JSON is read
  only from regular files up to 1 MB.
- **State.** An existing state (the environment's at `~/.claude`) keeps its `ref`, `base`,
  `failed`, `skipped` and `env` sources on an upgrade. A version is recorded only for a skill
  whose every file now holds the planned bytes, so a partial copy shows as `incomplete`; a
  skill the pin cannot give keeps the copy it has.
- **Output.** `--check --json` is always one JSON document, with a `warnings` array (and
  `managedBy: "skf sync"` for the link case). The hook's JSON carries no `additionalContext`.
  Warnings are capped at three lines. A copy found only in a parent folder is said once per
  run ("loads only in sessions started in <dir>"), not duplicated. `--check` also exits 1 for
  `missing` and `incomplete`. A flag with no value is a usage error (exit 2). Any error in
  `--hook` becomes a warning and exit 0.
- **The install core** takes the target root as a parameter (`planInstall`, `applyInstall` and
  helpers); there is no module-level target.
- **The published line** is printed by `--write-hook` (pinned to its sha and hash) rather than
  written into the skill or README, which cannot know a future release's sha.
- **Not done:** Windows end to end and the PowerShell test (criterion 10) were not run in
  this environment.

Changes from the reviewer thread's pass (2026-11-28):

- **Partial installs.** A skill with a file that fails to fetch is not written at all, and its
  old copy (and version) stays whole. Files recorded with no version (a write that stopped part
  way) are `incomplete`, not `unknown`, so the next run repairs them. `--upgrade` checks every
  file of the copy before writing: one edited file, or one Skill Forge did not install, refuses
  the whole skill.
- **Paths.** The home folder is `os.homedir()` everywhere, as in the bootstrap and Claude Code.
  The start folder is resolved to its real path, and paths compare case-folded on Windows and
  macOS. `path.win32` and `path.posix` unit tests cover the helpers (criterion 13), imported
  with `SKF_CLOUD_NO_MAIN=1`, which only tests set.
- **Tests against a local HTTPS server** with a test certificate: the compare check (`ahead`,
  `identical` pass; `diverged`, `behind`, an HTTP error refuse, for the lock commit and for
  `--write-hook`) and the bootstrap's download (a cold cache downloads and runs; an off-main
  pin, an HTTP error and a wrong hash never run or cache anything).
- **Smaller fixes.** Doctor's `D-repo-local-hook-pin` matches only the exact command
  `--write-hook` writes (superseded on 2026-11-29: it reads the pin from the hook's shape; see
  the follow-ups below). `unsafeRoot` follows a symlinked home or checkout above the root, and
  checks the root itself. `--check --json` error paths keep `repo` and `skills: []`. Names from a
  repo's manifest are quoted in log lines when not plain. `--write-hook` prints the command in
  a fenced block. `reloadSkills` was checked against the hooks reference: it is a documented
  SessionStart field.

Follow-ups, 2026-11-29 (DD `DEF-20261129-skf-cloud-ensure-five-low-follow-ups-fro-jkrn`):

- **The hook's shape is the contract, not its text.** Doctor and `--write-hook` recognise our hook
  by its shape: one single-quoted `node -e` program with no quotes or `$` inside, naming
  `skf-cloud-<sha>.mjs`, run with `-- --hook`. A later release may change the program inside,
  and hooks written by older releases stay recognised and are re-pinned in place (`--write-hook`
  names each hook it replaces). Commands of another shape that mention the file are left alone.
  Doctor stays silent about a hook-only settings file, and names a hook as ours in
  `D-repo-local-hook-pin`, only when the hook is exactly this release's text: the shape is easy to imitate around other code, so a look-alike, or an older
  release's hook, is still reported as an ignored settings file.
- The home folder is `os.homedir()` (which reads `$HOME` on POSIX); an empty or relative result
  is an error, never a path under the working directory. `install --top-up` and `doctor` print
  one line on stderr and exit 1 (`doctor --json` prints no JSON then). `ensure` and
  `ensure --check` warn and exit 1 (`--check --json` keeps its JSON shape). `ensure --hook`
  shows the warning and exits 0, and plain `install` logs it and exits 0, so neither blocks a
  session or a setup script.
- Discovery compares real paths, so a symlinked `$HOME` with the repo under the real home lists
  the user copy once.
- The install core's owned-file check uses the same case-aware `isUnder` as the rest, and the
  tests import the script by file URL (Windows).
