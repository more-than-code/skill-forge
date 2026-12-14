# Project skills

Spec: issue #124 (installer and steward), with skill-forge-platform issue #46 (the Project record,
its API, Console and MCP tool). Approved by Joe on 2026-12-07.

A **Project skill** is a skill about the Project or its owner rather than one repository (English
study, a product harness such as Tutored's, study notes). A **repo skill** is one a repository's
`skill-forge.json` declares, for that repository's own development; nothing about it changes.

## Where the list lives

In SKF Cloud's Project record. An owner or admin opts a skill in or out on the Console Project
page, or with the `update_project_skills` MCP tool; the `claude-project-steward` skill does it when
the owner says "opt this Project into <skill>". SKF Cloud keeps names only: no version, content,
URL or ref. Without SKF Cloud the steward falls back to the harness's own Project-level setting
(for a Claude Project, `SKF_SKILLS` in the setup script).

## How a thread gets them (`skf-cloud.mjs`)

- **When:** `install` (setup), `install --refresh` (each thread start) and `install --top-up`,
  whenever `SKF_CLOUD_URL` and `SKF_CLOUD_TOKEN` are set (the same check as the usage push) and
  `SKF_PROJECT_SKILLS` is not `0`. `ensure` (a repository's own declarations on any machine) and
  `skf sync` do not read the list (decision 4: no workstation support).
- **The read:** `GET <SKF_CLOUD_URL>/ingest/v1/project-skills` with the ingest token, through
  `HTTPS_PROXY` / `NO_PROXY` like the usage push, with `If-None-Match` from the cached list, and a
  3 s limit. In a refresh it shares the refresh's 10 s deadline.
  Answer: `{ "v": 1, "project": { "id", "name" } | null, "skills": [{ "name" }], "rules": [{ "name" }],
  "rule_states": [{ "name", "state" }], "rules_chosen": false }`.
  Each name must be a safe skill name; at most 50 are read; anything else in the body is ignored.
  `rules` (platform issue #50) are the Project rules, opt-in rules the Project's list switches on:
  at most 20, written as rule files ([RULES.md](RULES.md), "Project rules"); an
  answer without the field means none. `rule_states` and `rules_chosen` (platform issue #61) are
  every rule the Project sets, core rules included, on or off (at most 50), and the mark that its
  owner chose its rules; the Project's setting wins over the cloned repos'. An answer without
  `rule_states` reads `rules` as on. The cache in `state.json` `project` keeps both, and an older
  cache without them never sends its ETag.
- **Install:** each name joins the plan as source `project` and is installed from the registry at
  the script's ref. A name `SKF_SKILLS` (or a default) gives stays the environment's; a name a
  cloned repository declares is installed as that repository's, with its range. A name the registry
  lacks is recorded in `skipped` with no repos and reason `not-in-registry`, and reported as
  `missing`; a workstation-only name is skipped the same way.
- **Removal:** a name gone from a list read successfully is removed at the next setup or refresh by
  the usual "no longer declared" path, unless another source still declares it or its copy was
  edited. Top-up only adds. With `SKF_PROJECT_SKILLS=0` (or SKF Cloud no longer configured) the
  read is off, `state.json` drops `project`, and Project skills go the same way.
- **A failed read** (timeout, network, `401`, `429`, `5xx`, a body that is not the list): the cached
  names are used, `project.error` records why, and nothing is removed. A `404` (an SKF Cloud from
  before the feature) means no Project skills, with no error. A thread never fails to start
  because of this read.
- **A refresh at the same ref** still applies a changed list: when main has not moved but the
  names differ from the cached ones, the refresh runs (reusing files already on disk).

## What it records and reports

- `state.json` gains an optional `project`: `{ "skills": [name], "rules": [name], "etag", "fetchedAt",
  "id", "name", "error" }` (`rules` optional, from platform issue #50). A state without it reads as none. `skillSources` gains the value `"project"`; a
  script from before this change keeps only `"env"` and lists of repo names, so it drops the entry
  and its fallback keeps working. Project skills never go into `skills` (the `SKF_SKILLS` list).
- The thread-start skills line names them under `project:` beside `environment:` and the repo
  groups; a missing one is listed under "Declared but not installed".
- The install report sends them with `origin: "project"`; the Console Project page shows each
  one's version and state per environment.
- Doctor: `D-project-skills-stale` (note: the last read failed; the list is from `fetchedAt`),
  `D-project-skill-unknown` (issue: a listed name the registry lacks at the recorded ref),
  `D-project-rule-unknown` (issue: a Project rule the registry lacks),
  `D-project-unplaced` (note: the token's environment is in no project). Doctor JSON gains a
  `project` block (`id`, `name`, `skills`, `rules`, `fetchedAt`, `error`, or `null` when the read is off);
  additive, so `version` stays 1.

## Other harnesses

The contract for another agent harness is the read endpoint plus "install each name from the
registry". None is built here.
