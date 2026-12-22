---
name: ci-gates
description: >
  Load before writing or editing CI that has a required check (a pull request gate, a release
  gate on the integration branch, a ruleset's required status), and when a release or merge is
  slow or blocked by tests that have nothing to do with what changed, even if nobody says "path
  map". Pick the checks a required job runs from the changed paths, deterministically, with no
  labels or manual flags: the repository's path map, the classify step, one result under one
  name, and how to prove that a group may skip a check. Not for writing the tests themselves
  (testing-strategy), deploy strategy (deployment-strategy) or a flaky test's root cause.
---

# CI gates: pick checks by changed paths

The core `gates` rule says what must hold; this skill says how to build it. A required check
that runs everything on every change makes a one-line docs or skill change wait for the
slowest and flakiest suite in the repository. Skipping the job with a `paths:` filter is
worse: a required check that never reports blocks the merge. The fix is one job that always
runs, decides from the diff what it needs, and reports one result.

## The path map

A JSON file in the repository, named in its AGENTS.md (`.github/path-gates.json` is a good
default). It lists groups; each group says which files it covers and which checks it may skip.

```json
{
  "checks": ["unit", "e2e"],
  "commands": {
    "unit": ["npm ci", "npm test"],
    "e2e": "npm run e2e"
  },
  "groups": [
    {
      "name": "docs",
      "paths": ["docs/**", "*.md"],
      "skip": ["unit", "e2e"]
    },
    {
      "name": "content",
      "paths": ["content/**"],
      "json": { "index.json": [["entries"]], "index-lock.json": [["packages", "content/*"]] },
      "skip": ["e2e"]
    },
    {
      "name": "core",
      "paths": [".github/**", ".gitignore", "package.json", "package-lock.json", "src/**", "tests/**"],
      "skip": []
    }
  ]
}
```

Every tracked file belongs to a group: the coverage check, which `run` does first, fails on one that
doesn't. The code, the workflow files, the map and the package manifests go in a group with
`"skip": []`, here `core`, so changing them runs every check.

- `checks`: every check name, in the order they run. A `skip` that names anything else is an error.
- `commands`: how to run each check on a machine, one shell command or a list. Every check needs one.
- `paths`: globs relative to the repository root. `*` matches within one path segment, `**`
  across segments. `except` (optional) takes globs out of the group again: a file in two groups
  with different `skip` lists is an error, so name the one it belongs to.
- `json` (optional): for a JSON file that mixes kinds of entries, such as a registry or a lock
  file. The file belongs to the group only when every difference between base and head lies
  under one of the listed key paths; a key may end in `*` to match a prefix. Any other
  difference, or a file that does not parse, puts it in no group for that change.
- `skip`: the checks this group may skip, by the names the workflow uses (a job step, a script,
  a test file glob). List what may be skipped, never what runs, so a check added later runs by
  default.

## The decision

1. List the changed files: `git diff --name-only --no-renames <base>...HEAD`. Without
   `--no-renames`, git lists a moved file only under its new path, so moving a file out of
   one area into a group would hide the path it left. On a pull request the base is
   its target branch. On a release gate that runs on the integration branch (`dev`), the base is
   the release branch (`main`), so a code change merged to `dev` and not yet released still runs
   everything on every later push. Check out with full history (`fetch-depth: 0`).
2. Put each file in every group whose `paths` (or `json` rule) it matches.
3. A check is skipped only when every changed file is in at least one group that may skip it.
4. Run everything when: any file is in no group, the map is missing or does not parse, the base
   cannot be found, or the diff is empty. This is CI's fallback, not a way to set up the map: a
   file left out of every group fails the coverage check.
5. Print the decision in the job log: each file's groups and the checks skipped.

The classify step belongs inside the required job, as its first step, not in a separate job
the required one depends on: a failed or skipped dependency would leave the required name
without a result.

## Proving a group may skip a check

A group may skip a check only if that check reads none of the group's files. Files that a
test, linter, validator or generator reads are what the check checks, even when they look like
data. Before adding a skip:

- Search the check's code for each path the group covers (and for a reader of the whole
  directory or the JSON file).
- When unsure, leave the check out of `skip`. A slower gate is a cost; a gate that passes
  without checking is a defect.
- The checks that validate the group's own files (schema or lock validation, per-item tests)
  are never in its `skip`.

## Tests for the map and the classifier

Keep a test in the repository that covers: a change entirely inside one group, a mixed change,
a file in no group, a JSON file changed outside its allowed keys, a workflow file changed, an
empty diff, that every tracked file is in a group, and that every glob in the map matches at
least one tracked file (a stale glob silently stops covering what it was meant to). The kit's
coverage check does the last two.

## What changes in the instructions

The repository's AGENTS.md names the map file and says in one line what each group skips, so
an agent reading the gates knows a skill-only or docs-only change runs less. The workflow
files, the map and the package manifests stay in the group that skips nothing: changing how
checks are chosen runs every check.

## Gates before a dev merge (release-only CI)

Where CI runs only on the release path (opt-in rule `release-only-ci`), the same map picks the
gates on a machine before each merge into `dev`. The workflow's triggers:

```yaml
on:
  pull_request:
    branches: [main]
  push:
    branches: [main]
  workflow_dispatch:
```

Product Kit's action `actions/path-gates` (v0.3.1 or later) does both halves from the one map: in
CI it is the job's classify step, and on a machine `run` picks the checks and runs their `commands`.
The action's `base` input is `''`: a pull request diffs its target branch, a push or a manual run
runs every check. AGENTS.md gets a "Merging into dev" section with this block, which fetches the kit
file at the SHA the workflow pins, so there is one pin to move:

```sh
git fetch origin dev && git merge origin/dev
pin=$(grep -rhoE 'actions/path-gates@[0-9a-f]{40}' .github/workflows | head -n1 | cut -d@ -f2)
gates=$(cd "$(mktemp -d)" && pwd -P)/path-gates.mjs
curl -fsSL "https://raw.githubusercontent.com/more-than-code/product-kit/$pin/actions/path-gates/index.mjs" -o "$gates"
node "$gates" run          # exit 0 only if every selected check passed
```

- `run` refuses a branch without the latest `origin/dev`, checks the map's coverage, reads the skips
  from the map on `origin/dev`, stops at the first failure and prints a result table for the PR.
- A run that prints no table ran nothing: it is not a pass. Keep `pwd -P`: v0.3.0 and older exit 0 in silence
  when the path to its file goes through a symlink, as a macOS temp folder does.
- The commands come from the branch. When one differs from `origin/dev`, `run` shows both and runs
  nothing. Read the difference, then add `--accept-commands` and say so in the PR. A repository's
  first map with `commands` needs it once.
- Each command runs from the repository root in its own `bash -eo pipefail`: `cd` does not carry over
  to the next one. Give an environment flag to every part that needs it (`FLAG=1 build && FLAG=1 guard`).
- A command must fail, not skip, when a database or service it needs is missing.
- Take the commands from the steps CI runs, and change both in the same PR.
- To see the choice without running anything: `node "$gates"`.

Moving a repository from an older recipe: repin every use of the action, add `checks` and `commands`,
replace the shell block, run the coverage check (since v0.2.0 it also fails overlapping groups), and
compare the old and new `skip` for one sample change per group.

## Anti-patterns

| Wrong | Right |
|---|---|
| `on: push: paths:` or a job-level `if:` on a required check | One job, classify first, always report |
| Labels or a "skip tests" flag in the commit message | The decision comes only from the diff and the map |
| Listing the checks a group runs | Listing the checks a group may skip |
| A group that skips its own validation | Validation of a group's files always runs |
| A hand-written pick-and-run block in AGENTS.md | `commands` in the map and the kit's `run` |
| Diffing only the last commit on a release gate | Diff the release branch against the head |
