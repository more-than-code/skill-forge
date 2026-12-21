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
    }
  ]
}
```

- `paths`: globs relative to the repository root. `*` matches within one path segment, `**`
  across segments.
- `json` (optional): for a JSON file that mixes kinds of entries, such as a registry or a lock
  file. The file belongs to the group only when every difference between base and head lies
  under one of the listed key paths; a key may end in `*` to match a prefix. Any other
  difference, or a file that does not parse, puts it in no group.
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
   cannot be found, or the diff is empty.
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
empty diff, and that every glob in the map matches at least one tracked file (a stale glob
silently stops covering what it was meant to).

## What changes in the instructions

The repository's AGENTS.md names the map file and says in one line what each group skips, so
an agent reading the gates knows a skill-only or docs-only change runs less. The workflow file
itself, the map, the classifier and the package manifests are never in a group: changing how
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

The action's `base` input is `''`: a pull request diffs its target branch, a push or a manual
run runs every check. AGENTS.md gets a "Merging into dev" section with one block that runs the
kit action file at the SHA the workflow pins, then each check unless the map lets it skip:

```sh
(set -eo pipefail   # stops at the first failing gate; exit 0 only if all pass
P="${TMPDIR:-/tmp}/path-gates.mjs"; O="${TMPDIR:-/tmp}/path-gates.out"; : > "$O"
curl -fsSL https://raw.githubusercontent.com/more-than-code/product-kit/<pinned sha>/actions/path-gates/index.mjs -o "$P"
INPUT_COVERAGE=true node "$P"                                 # map coverage: always
GITHUB_OUTPUT="$O" INPUT_BASE=origin/dev node "$P"            # each changed file's group
SKIP=$(sed -n 's/^skip=//p' "$O"); echo "skip: $SKIP"
skips() { jq -e --arg c "$1" 'index($c) != null' <<<"$SKIP" >/dev/null; }
skips <check> || <that check's commands>                      # one line per check in the map
)
```

Run it from the repository root, on the branch with the latest `origin/dev` merged in. The
subshell keeps `set -e` from closing an interactive shell; without `-e` a failing gate is
followed by the next and the exit code is the last line's, a false green. Give a
check's environment flag to every command that needs it (`FLAG=1 build && FLAG=1 guard`).

## Anti-patterns

| Wrong | Right |
|---|---|
| `on: push: paths:` or a job-level `if:` on a required check | One job, classify first, always report |
| Labels or a "skip tests" flag in the commit message | The decision comes only from the diff and the map |
| Listing the checks a group runs | Listing the checks a group may skip |
| A group that skips its own validation | Validation of a group's files always runs |
| Diffing only the last commit on a release gate | Diff the release branch against the head |
