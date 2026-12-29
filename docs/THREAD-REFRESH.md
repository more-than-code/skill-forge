# Keep Project threads on the latest release (spec)

Status: approved by Joe 2026-11-29 ("Okay, go with your suggestion.", after the spec and the `install --refresh` pick).
Amended by issue #71 (approved by Joe 2026-11-30, "go with your picks"): bootstrap failures reach the agent, one refresh
at a time, no second `ls-remote`, the recorded repos folder and defaults, a retry after a passing network failure, and
doctor's registry base. See "Failures the agent hears about" below. Tier 3: it adds a command to `bin/skf-cloud.mjs`,
makes `install` write a user-level `~/.claude/settings.json` hook, and adds fields to
`state.json`. It tracks Defect Drainer requirement
DEF-20261129-thread-skills-stay-stale-setup-output-is-e467.

## Problem

A Project thread does not run the environment's setup script. It reuses the snapshot that
the last setup run left behind. Checked on 2026-11-29: a thread started at 07:23 UTC had
`~/.claude/skill-forge/state.json` and `~/.claude/skills/*` from 2026-11-27 03:37 UTC, at
ref `29f16ea`, with steward 0.2.2. At that moment main had steward 0.3.2.

The setup script resolves `SKF_REF` to the latest main, but only when the snapshot is
rebuilt, for example after an edit to the script. So the rules, subagents and skills in a
thread fall behind main without anyone noticing. Doctor's `D-ref-behind` reports this only
when doctor runs, and its fix ("update SKF_REF") does nothing for a script that already
reads main.

## Goal

Each new thread gets the latest released rules, subagents and skills without the owner
touching the setup script, and loses no edits.

This rests on two tested facts (memory `repo-hooks-in-cloud-threads`, 2026-11-28):

- A user-level `~/.claude/settings.json` SessionStart hook runs in Project threads.
- A repository's own hooks never run there.

## Overlap check (done before filing)

| Existing | What it does | Relation |
|---|---|---|
| `install --top-up` | Adds repo-declared skills that are missing, at the recorded ref. It never updates. | Complementary; unchanged. |
| doctor `D-ref-behind` | Reports that installed versions are behind main. | Its evidence stays. When the refresh hook is present, the fix text changes (see below). |
| `ensure --hook` | A repo-level hook for local machines. It installs into `<repo>/.claude/skills` and does nothing in cloud threads. | Different target; unchanged. |
| Decision 2026-11-28 "setup always fetches latest main" | Setup trusts main's tip. | The refresh extends the same trust to thread start. |

## Changes

### 1. `skf-cloud.mjs install --refresh [--hook]` (new mode)

It runs inside a thread. It rebuilds the declaration from `state.json` (`rules`, `agents`,
`skills`, `fromRepos`; setup's environment variables are gone by then), with `ref` set to
main's current commit, which it reads itself with `git ls-remote` (the registry's git URL, or
`SKF_REGISTRY_GIT`; there is no `--ref`, so it never installs a commit that is not main's tip;
only the exact `refs/heads/main` line counts, since `ls-remote` also matches branches named
`<x>/refs/heads/main`), and runs the normal install path at that ref. Files come from
`SKF_BASE` (the hook passes the base setup baked in) or the public registry, never from
`state.json`'s `base`. `--hook` prints the SessionStart JSON instead of
the log.

- **Already current:** if main's commit equals `state.ref` and the settings it follows have not
  changed (the Project skills and rules read from SKF Cloud, and the cloned repos' rule
  switches: `ruleStates` and `rulesChosen` would come out the same, [RULES.md](RULES.md); while an
  organization's own skill is installed or declared, its list too, and the organization's rules
  that are on: [PROJECT-SKILLS.md](PROJECT-SKILLS.md)), the
  mode exits at once with no fetch. A changed setting refreshes at the same commit. This is the common case: a thread start costs two `ls-remote` calls (the hook's and
  the script's) and, the first time per commit, the script download.
- **What gets updated:** a file Skill Forge installed and nobody changed (its sha256 still
  matches `state.files`) is replaced with main's version. A skill with any edited or
  unrecorded file is kept whole (never half updated), and an edited rules or subagent file
  is kept as `install` already does; each kept package keeps its recorded version in
  `state.versions`, so doctor and the notice stay true. Repo-declared skills are re-read from the cloned
  repositories, the same way setup reads them. An installed repo skill the new plan leaves
  out (repos not cloned yet, an unreadable manifest, a range main's version no longer
  satisfies) is kept at its recorded version, not removed. A skill a cloned repo declares
  now but the snapshot lacks is installed, as setup would; a refresh never removes one (the
  next rebuild does). Doctor still reports the range skip.
- **Project rules:** a file installed from `SKF_PROJECT_RULES_FILE` (`projectRules: true`)
  is kept exactly as it is. The refresh has no source for it and never removes it.
- **The script itself:** `skf-cloud.mjs` at main's commit is written to
  `~/.claude/skill-forge/skf-cloud.mjs`, so doctor runs the new code.
- **Recording the run:** `state.json` gets `ref` set to the new commit. It also gets one
  new object:
  `refresh: { at, from, to, result: "updated" | "current" | "failed", kept: [labels], error? }`,
  where a label is `<skill> (<edited files>)` or a path under `~/.claude`.
- **Per package, failing open:** everything (main, the registry, every file, the script)
  is fetched and checked before anything is written. Only an unreadable main, registry,
  lock or script stops the whole refresh (recorded as `failed`; no file changes). A
  package with its own failure (a missing or mismatched file, a name or variant main no
  longer has) keeps its old copy whole at its recorded version, is listed in the notice
  as "not updated (old copy kept)" when the failure is new, and everything else updates;
  the failures go to `state.failed` (doctor's `D-setup-failed`). If a write fails after
  that (disk full), the package keeps its recorded version and `state.ref` stays, so the
  next thread retries.
- **Crash safety:** before writing, the refresh records the hashes it is about to write in
  `state.json` `pending`; a later refresh treats a file whose bytes equal its pending hash
  as ours, not as an edit, so a kill between the writes and the state write never freezes
  a package. The final state write drops `pending`.
- **Fetching:** a file already on disk with the locked hash is not downloaded; the rest are
  fetched four at a time. Downloads refuse redirects and anything over 16 MB. The mode always exits 0. A thread must never fail to start because of
  this. A failure of the hook's own bootstrap is recorded too (see "Failures the agent hears
  about").
- **Deadline:** the hook has 30 s: 5 s to read main, 5 s for the script download, 15 s for
  the script, which takes main's commit from the hook (`SKF_MAIN_SHA`) and fetches everything
  within one 10 s deadline (`SKF_DEADLINE_MS` overrides it; the pack and the catalog list, asked
  at the same moment and at most 3 s each, share it:
  [PROJECT-SKILLS.md](PROJECT-SKILLS.md#the-pack-one-request-at-a-thread-start); a saved copy from the shared
  folder, only when SKF Cloud is down, adds at most 2 s), leaving time to write, and 4 s
  for the offline fallback. A refresh that hits its deadline is recorded as `failed` and
  changes nothing; the skills line then asks for a snapshot rebuild.
- **When install writes the hook:** only after an install recorded a state (a refresh needs
  one to start from). `SKF_REFRESH=0` removes our entry either way.

### 2. The hook (written by `install` at setup)

`install` adds one SessionStart entry to `~/.claude/settings.json`, matched on `startup`,
with `timeout: 30`.

- **Existing settings:** if the file exists, the entry is merged in and every other key
  and hook is kept, the file's mode is kept, and an unchanged file is not rewritten. The entry is recognised by its shape, as `ensure --hook` does.
- **Hook text:** a fixed bootstrap one-liner. It resolves main's commit with
  `git ls-remote`, fetches `skf-cloud.mjs` at that commit over TLS into
  `~/.claude/skill-forge/cache/`, and runs `install --refresh --hook` with
  `SKF_REGISTRY_GIT` set to the same URL. The registry base and git URL are baked into the
  text at setup; a local-path `SKF_BASE`, or a git URL with credentials, gets no hook.
  (`git ls-remote`, not GitHub's API: the unauthenticated API is rate limited on shared
  cloud addresses.) Git runs with no credential helper or askpass and https (or file) only;
  the download refuses redirects and a declared size over 4 MB (the 5 s timeout bounds the rest). Running the downloaded script, not the cached one,
  means bugs fixed on main reach old snapshots too.
- **Pins:** no sha256 pin. Main moves, and this is the same trust the setup script
  already places in main.
- **What the hook prints:** only JSON that has `systemMessage` or `hookSpecificOutput`;
  anything else the script prints is dropped, and a downloaded script without
  `async function runRefresh(` (for example a revert on main) is never run.
  - On `updated` with a changed version: a `systemMessage` that lists the versions that
    changed and anything newly kept or not updated, plus `hookSpecificOutput.reloadSkills: true`.
  - On `updated` with no version changed and nothing new to report (a docs-only commit):
    nothing.
  - On `current`: nothing (the previous `kept` list stays in `state.json`).
  - On `failed`: a one-line `systemMessage` that says the thread runs on the snapshot's
    versions.
  - In every case with a recorded install, `hookSpecificOutput.additionalContext` also carries
    the skills summary for the agent (a `systemMessage` reaches neither the user nor the agent
    in a Project thread); see `docs/THREAD-SKILLS-LINE.md`. "Nothing" above means no notice.
- **Opt-out:** `SKF_REFRESH=0` in the setup script leaves the hook out, and removes our
  entry if an earlier setup wrote it. This is for a Project that pins `SKF_REF` on
  purpose, and it is also the rollback.

### 3. doctor

- `D-ref-behind`: same id, same evidence. When the refresh hook is present, its owner
  becomes `thread` (the thread can fix it) instead of `owner-paste`, and the fix text says
  the hook updates it at the next thread start, except packages kept because they were
  edited, or run `install --refresh` now.
  Without the hook (owner `owner-paste`), the fix says to save the setup script once unchanged,
  which rebuilds at main and adds the hook; only a Project pinned to a fixed sha on purpose
  (`SKF_REFRESH=0`) moves that sha.
- New note `D-refresh-failed` (owner `thread`). It appears when `state.refresh.result` is
  `failed`, and its evidence is the error.
- No other findings change. The doctor JSON stays at `version: 1`, because this only adds
  an id.

### 4. Steward

The steward's facts section gets one line: threads refresh at start via the home hook, and
`SKF_REFRESH=0` turns it off. It never offers to edit `SKF_REF` just to pick up a release.

## Failures the agent hears about (issue #71)

- **Bootstrap failures (H1).** When the hook cannot read main, download the script, finds a
  script without the refresh mode, or its child fails or times out, it runs the snapshot's
  own copy, `~/.claude/skill-forge/skf-cloud.mjs install --refresh --hook`, with
  `SKF_REFRESH_FAILED=<reason, at most 200 characters>`. That mode makes no network call: it
  records `refresh: { result: "failed", error }`, appends to `~/skf-setup.log` and prints the
  usual JSON (`systemMessage` plus the skills line), so doctor's `D-refresh-failed` fires. A
  copy that is missing or does not know the variable gets a fixed `additionalContext`
  sentence with the reason instead.
- **One refresh at a time (M1).** A refresh takes `~/.claude/skill-forge/refresh.lock`
  (created exclusively, holding the pid and time). A run that finds a live lock changes
  nothing and prints only the skills line. A lock older than 60 s, or whose process is gone,
  is stale and replaced. The lock is removed when the run ends.
- **No double work (L4).** The hook passes the commit it read as `SKF_MAIN_SHA`, used instead
  of a second `ls-remote` when it is 40 hex characters. A script run from the cache file
  named for that commit copies itself for doctor instead of downloading itself again. Run by
  hand, with no variable, it behaves as before.
- **Recorded repos folder and defaults (L3).** `install` writes `reposDir` and `defaults` to
  `state.json`. Refresh, top-up, the skills line and doctor use the recorded `reposDir` when
  neither a flag nor `SKF_REPOS_DIR` is given, then `/home/user`. A refresh adds main's
  default skills when `defaults` is true, or absent on a state whose `skills` holds the steward.
- **Retry after a passing network failure (L2).** A file that failed with a timeout, a
  dropped connection, HTTP 429 or 5xx keeps `state.ref`, so the same container retries at its
  next start. A 404 or a hash mismatch still advances.
- **Doctor's registry base (L5).** Doctor reads `SKF_BASE` when set, else a local mirror path
  recorded in `state.json`, else the public registry. An https base recorded there is ignored
  with a note on stderr.
- **A stale snapshot (M2).** See `docs/THREAD-SKILLS-LINE.md`: the skills line asks the user
  to rebuild the snapshot after a failed refresh or a catch-up from a snapshot over 7 days old.
- **"Always exits 0" (M4)** is unchanged pending a platform test of what a failing setup
  script does to the snapshot.

## Contract diff

| Interface | Before | After |
|---|---|---|
| skf-cloud commands | `install`, `install --top-up`, `ensure`, `doctor` | adds `install --refresh [--hook]` |
| Declaration variables | `SKF_REF`, `SKF_RULES`, `SKF_AGENTS`, `SKF_SKILLS`, `SKF_PROJECT_RULES_FILE`, `SKF_DEFAULT_SKILLS`, `SKF_FROM_REPOS`, `SKF_REPOS_DIR` | adds `SKF_REFRESH` (optional; only `0` changes anything) and `SKF_REGISTRY_GIT` (optional; the registry's git URL, default the public one) |
| `~/.claude` layout | no `settings.json` written | `settings.json` with one SessionStart entry, merged into any existing file |
| `state.json` | version 2 | still version 2, with an optional `refresh` object added. Older readers ignore it. |
| doctor JSON | version 1 | still version 1, with an added id `D-refresh-failed`; `D-ref-behind`'s owner is `thread` when the hook is present |
| Hook-to-script interface | — | the hook runs `~/.claude/skill-forge/cache/skf-cloud-<sha>.mjs install --refresh --hook` with `SKF_BASE` and `SKF_REGISTRY_GIT` set, and passes on only its JSON stdout; the cache folder holds one script per main commit; `state.json` may hold a transient `pending` map. Issue #71 adds the optional `SKF_MAIN_SHA` and `SKF_REFRESH_FAILED`, the `reposDir` and `defaults` state fields and a short-lived `refresh.lock` |
| Compatibility of main's script | a Project runs the script of its `SKF_REF` | a Project with the hook also runs main's script at each thread start, so main's `install --refresh` must read every older `state.json` and recognise the hook shape (recorded in AGENTS.md) |
| README and steward setup block | `ls-remote ... \| cut -f1` | `ls-remote ... \| awk '$2=="refs/heads/main"{print $1}'` (exact ref only) |

## Rollout and rollback

- **Rollout:** a Project gets the hook at its next snapshot rebuild, because the setup
  script fetches the latest main. Its threads stay unchanged until then. One rebuild is
  needed once per environment, and this is the owner's step: any edit to the setup script
  triggers one.
- **Rollback:** set `SKF_REFRESH=0` (the next snapshot rebuild removes the hook). A Project
  that pins a fixed `SKF_REF` must set it too, or the hook moves its threads to main.
  Reverting this on main is not enough by itself: a snapshot that already has the hook
  downloads main's script, and a script without `--refresh` reads `install --refresh` as a
  plain `install` with no declaration. That fails at every thread start, overwrites
  `~/skf-setup.log` and the doctor copy, and prints its log lines as the hook's output. So
  revert together with `SKF_REFRESH=0`, or by a release whose `--refresh` is a no-op.

## Alternatives considered

- **Extend `ensure --hook` with a home mode.** One hook command would cover both. But
  `ensure` writes into a repository's `.claude/skills` and is built for local machines,
  whereas `install` already owns `~/.claude` and its file hashes. Joe picked `install --refresh`
  on 2026-11-29.
- **Ask before updating.** A SessionStart hook cannot ask a question; it can only print a
  notice or add context for the agent. Updating only untouched files, and keeping edited
  ones with a notice, gives the same safety without asking.
- **A scheduled snapshot rebuild.** We have no control over the snapshot cache, and a
  rebuild still would not reach threads that are already running.

## Open question (deferred)

Claude Code may load `~/.claude/rules/*.md` and subagents before SessionStart hooks run.
If it does, an updated rules file takes effect from the next thread, not the current one.
Not verified in this build (it needs a real thread start after a release); the notice says
skills reload now and rule and subagent changes may apply only from the next thread.

## Acceptance criteria

1. On a snapshot whose `state.ref` is behind main, `--refresh` updates untouched files,
   keeps edited ones (it lists them), records `refresh`, and leaves `projectRules` files
   alone.
2. When `state.ref` already equals main, it fetches nothing from the registry, writes
   nothing except `refresh.result: current`, and prints no notice.
3. On a network failure or a timeout, nothing changes on disk except `refresh`, the exit
   code is 0, and a one-line notice is shown.
4. `install` writes the hook entry into a missing, empty (0 bytes, read as `{}`) or existing
   `~/.claude/settings.json` and keeps every other key; an unparsable or symlinked file is
   left alone. Running it again does not duplicate the entry.
   `SKF_REFRESH=0` removes our entry only.
5. Doctor reports `D-refresh-failed` after a failed refresh, and the changed
   `D-ref-behind` fix text when the hook is present.
6. A real Project thread, after one snapshot rebuild, starts on main's versions.

## Tests

- **Unit and integration,** in `test/skf-cloud*.test.mjs`: the local fake registry with
  two commits (behind and current), a decoy `a/refs/heads/main` branch, an edited skill,
  rules file and subagent, a project-rules file, repo skills with and without the repos
  cloned, an unreadable main, a missing commit, one missing file (that package kept, the
  rest updated), an unreadable lock (nothing changes), a docs-only commit (silent), a kill
  between writes and state (pending), a version 1 state, hostile `SKF_BASE` and
  `SKF_REGISTRY_GIT` values, symlinked settings and `~/.claude`, our hook sharing a user
  group, a silent server (deadline), a main script without the refresh mode,
  settings.json merge, idempotence, removal and bad files, credentials in the git URL,
  doctor's ids, and the hook text run by bash against a local HTTPS server.
- **Manual:** criterion 6, in a Project thread.

## Gates

- `npm test`: the full suite, since this is Tier 3.
- `node bin/cli.js lock` and `node bin/cli.js validate` (for the steward bump).
- The independent review lenses: spec conformance, security, code quality, tests, docs,
  and architecture.
