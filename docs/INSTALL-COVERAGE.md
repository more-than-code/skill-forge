# Say when skills may be missing elsewhere (spec)

Status: approved by Joe 2026-11-29 10:28 UTC (decision card "Approve spec, build it"). Tier 3: it adds doctor finding ids, a doctor
option and a JSON field, an `ensure` report field, and changes the bootstrap one-liner that
`ensure --write-hook` writes into repos. It tracks Defect Drainer requirement
DEF-20261129-steward-stays-silent-on-skill-install-ri-xd7f.

## Problem

Joe, 2026-11-29: "in my environment, the skills may be up to date or installed, but in
another one's machine or another environment, that possibility there that the skill declared
not installed, also even installed but not up to date. So the hook will address this issue,
but the skill should identify it and suggest it."

A steward run in a fresh Marketing OS thread (steward 0.3.3, doctor at 939d773, everything
installed and current) reported nothing. Doctor and the steward only check this machine.
Three places stay silent, all at main 939d773:

1. **Repo hook for local sessions.** Doctor's only repo-hook check, `D-repo-local-hook-pin`
   (`checkRepos`), runs only when a hook already exists. A repo that declares skills and has
   no ensure hook gets no finding. The steward's section 3 says to offer the hook "for a repo
   whose collaborators use local sessions", but no step makes it check. A collaborator's
   local session never installs or updates the declared skills.
2. **Home refresh hook.** `hasRefreshHook()` is called only inside `D-ref-behind`. With every
   version current and the hook missing, the report is clean until the snapshot goes stale.
3. **Other environments.** Doctor cannot see the setup script, and the steward never reads
   it. Marketing OS's script had a fallback `SKF_REF` (29f16ea) whose script knows neither
   `SKF_DEFAULT_SKILLS` nor `install --refresh`, and resolved main with `cut -f1`. Whenever
   `ls-remote` fails, a thread there gets no steward and no refresh hook.

Joe's repo-hook test (DD note, 2026-11-29) found two more gaps in `ensure`:

4. A copy inside the declared range but older than the pin's version (0.1.3 for `^0.1.0`,
   pin has 0.1.4) is `ok` and silent.
5. When the GitHub API rate-limits the bootstrap one-liner (HTTP 403 from a shared egress
   IP), it says "the pinned commit is not on skill-forge main", which is wrong.

## Goal and acceptance criteria (Joe's, DD note 2026-11-29 10:05 UTC)

- **AC1** For every repo that declares skills in `skill-forge.json` and has no SessionStart
  ensure hook in `.claude/settings.json`, the steward recommends adding it
  (`ensure --write-hook` and the `AGENTS.md` line). The reason it gives: local sessions on
  other machines otherwise never install or update the declared skills.
  Every report also states, for each repo, whether that hook is installed (present, with
  its pin, or missing), even though Project threads never run it: it is the setup for local
  sessions (Joe, 2026-11-29 10:14 UTC).
- **AC2** When `~/.claude/settings.json` has no refresh hook, the steward recommends
  installing it, whether or not versions are behind. Cloud only: a home-level hook for
  local machines is a separate DD item (Joe, decision card 2026-11-29 10:13 UTC).
- **AC3** A clean report still says it covers only this machine and environment, and names
  these two hooks as what enforces the rest.

The repo hook stays opt-in (steward 0.3.2). The steward recommends it on every run where it
is missing, and writes it only on the owner's yes.

## Overlap check (done before claiming)

| Existing | Relation |
|---|---|
| `D-repo-local-hook-pin` | Kept. It covers a hook with a different pin; the new `D-repo-hook-missing` covers no hook at all. Never both for one repo. |
| `D-ref-behind` (owner `thread` or `owner-paste` by hook presence) | Kept as is. The new `D-refresh-hook-missing` is reported on its own, so a current snapshot without the hook is no longer clean. |
| Steward 0.3.2, "the repo hook is opt-in" | The wording moves from "offer for local-session repos" to "recommend for every repo that declares skills". Writing it still needs the owner's yes. |
| Joe 2026-11-29, "consumer repos are out of this Project's reach" | Unaffected. The finding is a note to the repo's own Project. This Project's threads open no PR in a consumer repo. |
| Steward section 2, `grep -c SKF_DEFAULT_SKILLS` by hand | Becomes a doctor check (`--setup-script`), and the by-hand line points at it. |

## Changes

### 1. doctor: `D-repo-hook-missing` (AC1)

In `checkRepos`, for each repo whose `skill-forge.json` declares at least one skill in
`skills.dependencies`, and whose `.claude/settings.json` has no hook `localHookPin` recognises:

- id `D-repo-hook-missing`, severity `note`, owner `thread-pr`.
- Evidence: `<repo> declares <n> skills in skill-forge.json but has no SessionStart ensure
  hook, so local sessions on other machines do not install or update them (Project threads
  are not affected: the environment installs them)`.
- Fix: `With the owner's yes, PR in <repo>: run node ~/.claude/skill-forge/skf-cloud.mjs
  ensure --write-hook --repo <that repo's folder>, commit .claude/settings.json and paste the
  AGENTS.md lines it prints. Skip it when nobody works on this repo in a local session.`

A repo whose `.claude` or `.claude/skills` is a symlink (managed by `skf sync`) is skipped.

Doctor also reports the hook's state for every repo, present or missing, not only as a
finding. Doctor JSON gains `localHooks`, one entry per repo:
`{ "repo": "<name>", "declares": <n>, "hook": "present" | "missing" | "not needed", "pin": "<sha>" | null }`
(`not needed`: the repo declares no skills, or `skf sync` manages its skills). The text
report prints one line per repo under `Local-session hooks (threads do not run them):`, for
example `- marketing-os-prototype: present, pinned to 939d7737b6c0` or `- skill-forge-site:
missing (declares 4 skills)`.

### 2. doctor: `D-refresh-hook-missing` (AC2)

In a thread (`CLAUDE_CODE_REMOTE=true`) with a recorded install (`state.json` has `ref`), and
`hasRefreshHook()` false:

- id `D-refresh-hook-missing`, severity `note`, owner `owner-paste`.
- Evidence: `~/.claude/settings.json has no Skill Forge refresh hook, so new threads keep
  this snapshot's versions until the environment is rebuilt`.
- Fix: `Unless the setup script sets SKF_REFRESH=0 on purpose (a pinned Project), save the
  setup script once unchanged: the rebuild runs install, which adds the hook.`

`state.json` does not record `SKF_REFRESH`, so the fix text names the deliberate case
instead of a new state field. The fix text also names the other likely cause: a setup
script whose fallback `SKF_REF` is older than 658baf1 (the first commit with `runRefresh`),
so a rebuild where `ls-remote` failed installed a script that writes no hook (`--setup-script`
checks it).

### 2a. Docs: the fallback sha's floor (folded in from DD nw0i, closed as won't fix)

`README.md` (setup block, fallback line) and the steward's section 2 (block and the
`SKF_REF` / `SKF_SKILLS` notes) say the fallback `SKF_REF` must be 658baf1 or newer, the
first commit with `runRefresh`. An older fallback such as 29f16ea means a rebuild where
`ls-remote` fails ships no refresh hook (and, before the default-skills change, no steward). `D-ref-behind` is unchanged.

### 3. doctor: coverage line and field (AC3)

- Doctor JSON gains `coverage`, a fixed object:
  `{ "scope": "this machine and environment", "enforcedBy": ["repo ensure hook", "home refresh hook"] }`.
- The text report ends with one line, also when there are no findings:
  `Covers only this machine and environment. Other machines rely on each repo's ensure hook,
  and new threads on the home refresh hook.`

### 4. doctor: `--setup-script <file>` (gap 3)

New read-only option. The steward saves the environment's setup script to a temporary file
and passes it in. Doctor never prints lines from the file, only the fallback sha and fixed text:

- `D-setup-script-no-block` (note, `owner-paste`): no `skf-cloud.mjs` `bootstrap` or `install` line.
- `D-setup-script-settings` (note, `owner-paste`, issue #264, only with SKF Cloud in use): the script still carries a
  setting that has a home in SKF Cloud. Names the variables, never their values, and each new home.
- `D-setup-script-ref-match` (note, `owner-paste`): `ls-remote` piped to `cut -f1`, not the
  exact `awk '$2=="refs/heads/main"{print $1}'` match.
- `D-setup-script-exit` (note, `owner-paste`, added by issue #81): the install line ends in
  `|| true`, so a run that installs nothing looks like a success (or, since issue #264, the `bootstrap` line is not the script's last). Fix: `|| SKF_FAILED=1` and
  `exit ${SKF_FAILED:-0}` as the script's last line.
- `D-setup-script-fallback` (issue, `owner-paste`): the fallback `SKF_REF=` sha is not 40 hex
  characters, or its `bin/skf-cloud.mjs` lacks `SKF_DEFAULT_SKILLS` or `async function
  runRefresh(`. Fix: use the current main commit as the fallback.
- `D-setup-script-unchecked` (note, `thread`): in a thread run without `--setup-script`, or
  when the fallback's script cannot be fetched (`--offline`, network), or when the
  `--setup-script` file cannot be read. This makes the unchecked state visible instead of
  silent.
- The lookup checked is the `ls-remote` line naming `more-than-code/skill-forge` (an owner's
  own `ls-remote` does not hide it); `D-setup-script-ref-match` fires when it lacks the exact
  `$2=="refs/heads/main"` match. A fallback with no `|| SKF_REF=<sha>` line found (an `if`
  block, a `${SKF_REF:-…}` default, or none) is a `D-setup-script-fallback` note, not an
  issue; a quoted sha is read without its quotes. A script with a fixed `SKF_REF` and no `ls-remote` lookup (the owner's rollback pin) is
  not checked here.
- Every check reads the script by logical line: CRLF trimmed, backslash continuations joined,
  no regex across lines.

### 5. `ensure`: update available inside the range (gap 4)

When the pin is known, `ensure` reads `registry.json` at the pin once (the same fetch as
`upgradeFits`, capped at 5 s because the hook runs at session start; a failure or timeout
means nothing is reported, so it is best-effort). A winning copy that
the installer wrote (`owned`), is older than the pin's version, and whose every range (this
repo's and the manifest in the copy's own folder, as `--upgrade` checks) the pin's version
fits. The registry is read only when some entry could qualify:

- keeps status `ok`, so exit codes are unchanged;
- gains `update: "<pin version>"` in the `--check --json` entry;
- `describe` adds `; <version> is available at the pinned commit (the claude-project-steward skill offers the upgrade)`;
- the hook (and a plain `ensure`) says it in one line, like `older`, but not as a warning, so
  the exit code stays unchanged (amended during the build: `older` is a warning and exits 1).

The steward's section 5 treats `update` like `older`: offer `ensure --upgrade <name>` on the
user's yes. `--upgrade` already accepts an in-range newer version.

### 6. Bootstrap one-liner: say when GitHub could not be asked (gap 5)

When the compare call is not `ok`, the one-liner throws `could not check the pinned commit
on skill-forge main (HTTP <status>)` instead of "not on main". `verifyOnMain` already words it
this way. No fallback to `git ls-remote`: it shows only main's tip and cannot prove that an
older pin is in main's history. The new text changes the hook's sha256 pin only for hooks
written from this release on. `localHookPin` recognises the hook by its shape, and the exact
check (`isExactHook`, used so a `settings.json` holding only our hook is not reported as
ignored settings) accepts both this release's text and the previous one's, so existing repo
hooks get no new doctor noise (found in review).

### 7. Steward (0.3.3 to 0.4.0)

- Section 1: after doctor, read the environment's setup script. Call `get_session` (no id)
  for the environment id, then `get_environment`. Write only the lines that mention
  `skf-cloud`, `ls-remote` or `SKF_REF` to a private `mktemp` file (`umask 077`, removed by a
  trap) and run `doctor --setup-script` on it in one command; the script's other lines never
  go into a report or a tool call (security review). If the tools are missing, ask the owner
  to paste just the Skill Forge block. Name the environment id in
  the report. The diagnose bootstrap line uses the exact `awk` match instead of `cut -f1`.
- Every report, even a clean one, says it covers only this machine and environment, names
  the two hooks, and lists each repo's local-session hook as present (with pin) or missing
  from doctor's `localHooks`.
- Section 3: recommend the repo hook whenever doctor reports `D-repo-hook-missing`; write it only on the
  owner's yes.
- Section 5: `update` handled like `older`.

## Contract diff

| Interface | Before | After |
|---|---|---|
| doctor options | `--repos-dir --context --offline --json --check` | adds `--setup-script <file>` |
| doctor JSON | version 1 | still version 1. Adds ids `D-repo-hook-missing`, `D-refresh-hook-missing`, `D-setup-script-no-block`, `D-setup-script-ref-match`, `D-setup-script-fallback`, `D-setup-script-unchecked`, a `coverage` object and a `localHooks` array. Older readers ignore them. |
| doctor `--check` exit | 1 on any `issue` | same; only `D-setup-script-fallback` is an issue, and only with `--setup-script` |
| doctor text | ends after the findings | adds the per-repo local-session hook lines and the coverage line |
| `ensure --check --json` (report version 1) | entries `name range status wins copies duplicate` | adds an optional `update`; statuses and exit codes unchanged |
| bootstrap one-liner / repo hook text | "not on skill-forge main" on any API failure | names the HTTP status; new hooks get a new sha256; shape unchanged |
| `state.json`, `~/.claude` layout, declaration variables, hook-to-script interface | — | unchanged |

## Rollout and rollback

- Rollout: doctor and the steward reach a Project at its next thread start (the refresh hook
  runs main's script and installs the new steward). Repo hooks change only when a repo
  re-runs `ensure --write-hook`. A consumer that declares the steward with a `^0.3.x` range
  does not get 0.4.0 until it widens the range (below 1.0 a caret stops at the minor); none
  does today, since the environment installs the steward by default.
- With the snapshot behind and no refresh hook, doctor reports both `D-ref-behind` (owner
  `owner-paste`) and `D-refresh-hook-missing`. Since DD ngr2, `D-ref-behind`'s fix text
  there also says to re-save the script unchanged, as the steward does; only a deliberate pin moves a sha.
- Rollback: revert on `dev` and `main`. Everything here is read-only or additive. A repo hook
  written with the new one-liner keeps working after a revert, because the script it pins is fetched by
  sha.

## Not in this item

- A home-level hook for local machines (AC2 local). Separate DD item.
- A Windows run of the repo hook (Joe's gap 3). Not testable here; it needs a real Windows
  machine.
- Recording the environment id in `state.json`. The container has no variable for it, so the
  steward names it from `get_session` instead.

## Tests

- In `test/skf-cloud.test.mjs`:
  - `D-repo-hook-missing` for a declaring repo with no hook, and not for one with the hook,
    with an empty `dependencies`, or with a symlinked `.claude/skills`.
  - `D-refresh-hook-missing` with current versions and the hook removed, and not outside a
    thread.
  - The `coverage` field and text line on a clean run.
  - `localHooks`: `present` with its pin, `missing`, and `not needed` (no declarations, and a
    symlinked `.claude/skills`), in JSON and text.
  - `--setup-script`: the current README block passes against a local fake registry; `cut -f1`,
    a short sha, and a fallback whose script lacks `runRefresh` are each found. No script line
    other than the sha appears in the output. `--offline` gives `unchecked`.
- In `test/skf-cloud-ensure.test.mjs`:
  - An in-range copy older than the pin gets `update` and a hook warning, with exit 0.
  - A current copy and a foreign copy get no `update`.
  - The one-liner against a local HTTPS server returning 403 prints the HTTP status.

## Gates

- `npm test`, the full suite (Tier 3).
- `node bin/cli.js lock` and `node bin/cli.js validate` (steward bump).
- Independent review lenses: spec conformance, security, code quality, tests, docs,
  architecture.
