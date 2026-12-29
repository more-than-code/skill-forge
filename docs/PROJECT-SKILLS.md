# Project skills

Spec: issue #124 (installer and steward), with skill-forge-cloud issue #46 (the Project record,
its API, Console and MCP tool). Approved by Joe on 2026-12-07. Project exclusions (removing a skill
a repository or the environment declares, for one project): issue #178, approved by Joe on
2026-12-14.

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
  `SKF_PROJECT_SKILLS` is not `0`. In a Claude Project the setup script runs before the platform sets the
  environment's variables, so setup makes no read there and the list arrives at the thread start
  ([CLOUD-SKILLS.md](CLOUD-SKILLS.md)). `ensure` (a repository's own declarations on any machine) and
  `skf sync` do not read the list (decision 4: no workstation support).
- **The read:** `GET <SKF_CLOUD_URL>/ingest/v1/project-skills` with the ingest token, through
  `HTTPS_PROXY` / `NO_PROXY` like the usage push, with `If-None-Match` from the cached list, and a
  3 s limit. In a refresh it shares the refresh's 10 s deadline, and the pack answers it ([below](#the-pack-one-request-at-a-thread-start)).
  Answer: `{ "v": 1, "project": { "id", "name" } | null, "skills": [{ "name" }], "rules": [{ "name" }],
  "rule_states": [{ "name", "state" }], "rules_chosen": false, "excluded": [{ "name" }],
  "settings": { "work_gate", "dd_project_id", "hidden_connectors" } | null }`.
  Each name must be a safe skill name, short or full ("Full names" below); at most 50 are read; anything else in the body is ignored.
  `rules` (platform issue #50) are the Project rules, opt-in rules the Project's list switches on:
  at most 20, written as rule files ([RULES.md](RULES.md), "Project rules"); an
  answer without the field means none. `rule_states` and `rules_chosen` (platform issue #61) are
  every rule the Project sets, core rules included, on or off (at most 50), and the mark that its
  owner chose its rules; the Project's setting wins over the cloned repos'. An answer without
  `rule_states` reads `rules` as on. The cache in `state.json` `project` keeps both, and an older
  cache without them never sends its ETag. `excluded` (issue #178) is optional too: absent means
  none, and a cache without it never sends its ETag either. `settings` (issue #264) is optional in the same way:
  the project's thread settings, each `null` when not set. The installer checks each one again (`work_gate` is off, warn
  or block; at most 50 connector names of letters, digits, `-` and `_`) and ignores one it can't use. Which value counts:
  [CLOUD-THREADS.md](CLOUD-THREADS.md#the-setup-script).
- **Install:** each name joins the plan as source `project` and is installed from the registry at
  the script's ref. A name `SKF_SKILLS` (or a default) gives stays the environment's; a name a
  cloned repository declares is installed as that repository's, with its range. A name the registry
  lacks is recorded in `skipped` with no repos and reason `not-in-registry`, and reported as
  `missing`; a workstation-only name is skipped the same way.
- **Exclusions:** a name in `excluded` is left out of the plan in `install`, `install --refresh`
  and `install --top-up`, whatever declares it (a cloned repository, `SKF_SKILLS`, a default, the
  Project list), except `claude-project-steward`, which is how the Project is repaired. A declared
  name it leaves out is recorded in `skipped` with reason `project-excluded` and the repos that
  declare it (none for an environment or Project name); a name nothing declares is only kept in
  `project.excluded`. An `SKF_SKILLS` name stays in `state.json` `skills`, so undoing the removal
  installs it again at the next refresh. A copy already on disk goes at the next setup or refresh
  by the "no longer declared" path below (an edited copy is kept); top-up adds nothing excluded
  and removes nothing. The repository's `skill-forge.json` is not changed: other projects, `ensure`
  and `skf sync` still use it.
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

## The pack: one request at a thread start

`install --refresh` asks SKF Cloud once for everything only it holds for the project (issue #271; the service half
is skill-forge-cloud issue #268): `GET <SKF_CLOUD_URL>/ingest/v1/pack`, at the same moment as the public catalog
list, 3 s each.

- **What it holds:** the answers of the project's list, the organization's skills and rules, and the texts of the
  skills the project lists, each under the path of the route that gives it. They stand in for those routes, so
  every check in this document stays the same. A path that is not in the pack is asked for by its own route.
- **Without a pack** (`404` from an SKF Cloud before it, another refusal, or an answer that is not a pack), the routes
  are asked one by one, as before. When nothing answers at all, the token's other routes are not asked again in that
  start, so a server that hangs costs 3 s, not 3 s for each route. A saved copy, when there is one, takes the pack's
  place ([below](#when-skf-cloud-is-down)).
- **The copy:** after the install the pack is kept in `~/.claude/skill-forge/pack.json`, for its `ETag`: a start with
  nothing changed gets `304` and works from the copy. It is kept only when its Ed25519 signature is by one of SKF
  Cloud's keys (the same as official skills'), it names this environment's token and it has a life. It is asked for
  whole again after a quarter of that life, a day at most. `401`, or the project's age setting at 0, removes it.
- **Trust:** a live pack is trusted over TLS, as the routes are. The signature matters for the copy.
- **Not used by** setup, `install --top-up`, `session-install` or a person's own computer (`setup`), which keep the routes.
- **Records:** `state.json` gains an optional `pack`: `{ "source": "cloud" or "saved", "issuedAt", "expiresAt", "etag" }`, absent
  when the start read no pack. An older script ignores it.

### When SKF Cloud is down

After the install a start also puts the pack in the project's shared folder, as
`/mnt/project-files/.skill-forge/pack-<owner>-<content>.json` (`SKF_SHARED_DIR` names another folder, for tests), so
another thread's start can use it. `<owner>` is the first 16 hex digits of the pack's `for.token`, `<content>` those of
its `ETag`.

- **Written only when needed:** no file with that name, or one older than a quarter of the pack's life or a day. The
  name carries the content, so an ordinary start only lists the folder. A valid copy that SKF Cloud made later, from
  another thread's start, is never replaced by an older one. After a write this environment's older files
  go, and any pack file there that has expired. Nothing else in the folder is touched.
- **The mount can be slow or hang**, so a process of its own does the writing and no start waits for it; the read in an
  outage has 2 s. A failure is logged in `~/skf-setup.log` and never fails a start. With no shared folder there is only
  the container's own copy.

| SKF Cloud | The thread |
|---|---|
| No answer in 3 s, no connection, a proxy's refusal, `429`, `5xx`, or an answer that is not a pack | Uses the newest valid copy, its own or the shared one |
| `401` | Uses no copy, and removes this environment's |
| `403` from SKF Cloud, or another `4xx` | Uses no copy |

- **A copy is valid** when it is a regular file (never a link) of at most 16 MB, one of SKF Cloud's keys signed it, it names
  this environment's token and no repository, it has not expired and it is not from the future (5 minutes of clock
  difference are fine). The log says why another one was ignored.
- **With a copy in use** nothing else is asked of SKF Cloud in that start, and the install report is sent in the
  background. If the public catalog list could not be read either, the copy has the rows of the project's skills, each
  checked against its own signature; a skill that is not among them counts as unread, never as unknown or retired.
  A public skill of which only the version changed is then not updated in that start: finding that needs the whole list.
- **The agent is told** in the thread-start context (`Project choices from a saved copy: …`, with the reason and the copy's
  age), and doctor reports `D-project-saved-copy`. Without a valid copy it is `Project choices missing`, as before.
- **How long** a copy lasts is the project's setting `saved_copy_days` in SKF Cloud: Thread settings on its page, or
  `update_project` (7 days when not set, 0 to 30, 0 keeps none).
- **Who can read it:** anyone who can open the project's files. They can already start a thread that gets the same
  skills. A thread that can write there can delete a copy or put back an older one that has not expired; it can't
  change one, make it last longer, or use another project's.

## Full names

Spec: skill-forge-cloud issue #122, approved by Joe on 2026-12-22.

A skill's **full name** is `<namespace>/<short name>`: `skill-forge/code-quality` for an official
skill, `anthropics/ux-copy` for a third-party one (its GitHub owner in lower case, or
`<owner>.github` when an organization in SKF Cloud holds that name). `SKF_SKILLS`, the Project list,
its exclusions and a repository's `skills.dependencies` accept either form. A namespace is lower-case letters,
digits and single hyphens between them, at most 39 characters before `.github`; any other is a bad name.

- **A short name keeps its meaning for good.** It means the official skill, or one of the 25
  third-party skills listed before full names (`IMPORT_SHORT_NAMES` in `lib/catalog.js`; `validate`
  refuses an official skill with one of those names). A third-party skill listed later is declared by
  its full name only: its short name alone is not found.
- **The folder is the short name**, so one environment holds one skill per short name. The two
  spellings of one skill are one install, under every range declared for either.
- **Two different skills with one short name** in a thread: the first is installed and the other
  refused. Order: the environment's list, then the Project's, then repositories by name, so every run
  gives the same result; a running thread's top-up never replaces the skill it has. Removing one of the
  two for the project in SKF Cloud settles it without touching a repository. In `skf sync` it is an
  error that names both, since a person is there to fix it.
- **Told by:** `state.json` `clashes`, the thread-start skills line, doctor (`D-skill-name-clash`, an
  issue) and the install report's optional `clashes` list.
- **Records:** `state.json` gains two optional maps: `fullNames` (`{ "<short>": "<full>" }`, only for
  skills the catalog lists by their full name) and `clashes` (`{ "<refused full name>": { "installed",
  "installedBy", "refusedBy", "names" } }`). `skillSources`, `versions` and `files` stay keyed by
  the short name. Usage and the install report send the name a skill is declared by.
- **Before a repository declares a full name**, everyone who runs `skf sync` in it must have updated
  their Skill Forge CLI: an older one stops with an error (`Skill "acme/posts" is not an installable
  registry skill`, exit 1). An older cloud installer skips the name and installs the rest.

## Organization skills

Spec: skill-forge-cloud issue #130 (section 9), approved by Joe on 2026-12-22.

An organization can keep skills of its own in SKF Cloud, private to it. One is declared by its full name,
`<organization>/<short name>`, in the same places as any other name. The Project's list is the recommended
place: a name in a repository's `skill-forge.json` can be seen by everyone who can read the repository, and
`skf sync` cannot read these skills yet and stops with an error on one.

Two other ways keep a skill private, with no SKF Cloud: hand-write it in one private repository and list it under
`skills.local` in that repository's `skill-forge.json`, or keep it in a private repository of its own and add that
repository to each Project that needs it.

- **The switch.** An environment reads them only after an owner or admin allows its token: *Allow skills* on the
  Console's Tokens page, or `set_token_skills`. The token's value stays the same. It holds while the person who
  made the token is a member of the organization; after that the environment needs a new token.
- **The read:** `GET <SKF_CLOUD_URL>/skills/v1/org` with the ingest token gives the organization's names (the
  current one, then its old ones) and every version with its files' hashes (3 s limit). It is asked only when a
  declared name has a `/` or an organization skill is installed, so other setups make no new request. A name
  under one of those names is the organization's own; every other name resolves as before.
- **Install:** the highest live version, or the highest live or superseded one inside every declared range. Its text
  (`GET /skills/v1/org/<short>/<version>`, 10 s limit) is fetched only when its files differ from the copy on
  disk, and every file is checked against its hash before anything is written.
- **One session only:** `skf-cloud.mjs session-install <organization>/<skill>`, in a cloud session, installs the
  highest live version for that session (spec issue #248). It reads with the same token, so it is refused while the
  switch is off; it never replaces a skill that is there, and changes neither `state.json` nor any list. The steps
  are in the `skill-forge-import` skill, section 9. The same command installs public skills ([CLOUD-THREADS.md](CLOUD-THREADS.md)).
- **Every thread start** checks them, also when Skill Forge's `main` has not moved.
- Short-name clashes, project removals and edited copies work as for any skill.

| What the installer meets | What it does |
|---|---|
| Not allowed (`403`), token refused (`401`), timeout, `429`, server error | Keeps the installed copies (also one the organization has renamed since), adds none, says why, and asks again at the next start |
| An SKF Cloud without the route (`404`), or none configured | Adds none and keeps the installed copies; other skills are unaffected |
| The skill is retired or deleted, or the token now belongs to another organization | Removes the copy unless it was edited, and says so |
| A version or status it does not know, from a newer SKF Cloud | Keeps the installed copy and says why; never goes back to an older version for it, and installs a newer one it does know |
| A file that does not match its hash | Writes nothing of that skill and keeps the old copy |
| An unknown name | Not installed: "not found in this organization or the catalog", whether or not another organization has it |

- **Records:** `state.json` gains three optional fields: `orgSkills` (`{ "<short>": { "version", "name" } }`),
  `orgNames` (the organization's names, the current one first; only while one is installed or declared) and
  `orgSkillsError` (why the last read failed). A retired one is in `skipped` with reason `org-retired`. An older
  script ignores all of it; an older state reads as none.
- **Doctor:** `D-org-skills-off` (the environment is not allowed), `D-org-skills-unreachable` (the last read
  failed), `D-org-skill-unknown` (no published skill of that name), `D-org-skill-retired`, all issues, and
  `D-org-name-old` (a note: declared under an old name of the organization, which keeps working).
- **Install report and usage** send the full name in the fields they already have. No new `reason` is sent, because
  an SKF Cloud refuses a whole report over one it does not know; the Console Project page works out why one is
  missing by itself.

## Organization rules

Spec: [issue #259](https://github.com/more-than-code/skill-forge/issues/259), approved by Joe on 2026-12-28. What
they are: [RULES.md](RULES.md#organization-rules).

1. The Project read carries `org_rules: [{ "name", "version", "sha256", "replaces" }]`, the organization's rules this
   project has on (always there, empty when none is; `replaces` is `""` when it takes no public rule's place).
2. Only when one differs from the copy on disk does the script read `GET <SKF_CLOUD_URL>/skills/v1/org-rules` (3 s
   limit), which gives their text. It needs the same permission on the token as organization skills.
3. It checks each text against its hash, writes `~/.claude/rules/skill-forge-org-<rule>.md`, and then composes the
   public rules without the ones replaced.

It runs in `install`, `install --refresh` and a computer's session start, also when `main` has not moved.
`install --top-up` changes none of them.

| What the installer meets | What it does |
|---|---|
| Timeout, `401`, `403`, `404`, `429`, server error, an answer that is no rule list | Keeps the copies on disk and what they replace. With no copy, the public rule stays on. Says why, and asks again at the next start |
| A Project read that fails, or an SKF Cloud that sends no `org_rules` (an older one) | Keeps the copies it has |
| `org_rules` is empty, or a rule is no longer in it | Removes the copy unless it was edited; the public rule returns in the same run. If the public text cannot be fetched or written then, the copy stays until it can |
| A text that does not match its hash | Writes nothing and keeps the old copy |
| A copy edited by hand | Keeps it and reports it. A file of that name that Skill Forge did not install is never overwritten |
| `replaces` names a rule the registry lacks | Installs the rule, replaces nothing, and doctor says so |
| `SKF_PROJECT_SKILLS=0`, or no SKF Cloud any more | Removes them; the public rules return |

- **Records:** `state.json` gains optional `orgRules` (`{ "<rule>": { "name", "version", "sha256", "replaces",
  "description", "checks" } }`) and `orgRulesError`; `project` gains `orgRules`, the list last read; `versions` has
  `rule:org-<rule>`. A state without them reads as none.
- **Doctor** (its JSON gains `orgRules`; `version` stays 1): `D-org-rules-off` (the environment is not allowed) and
  `D-org-rules-unreachable`, both issues; `D-org-rule-kept` (edited by hand) and `D-org-rule-replaces`, notes.
  `installed --json` gains the same `orgRules`: `name`, `version`, `state` (`installed`, `kept` at an older version,
  `edited`, `missing`), `replaces` and `reason`.
- **Install report:** optional `org_rules` with those fields but `replaces`, and any adoption results; never the text.

## What it records and reports

- `state.json` gains an optional `project`: `{ "skills": [name], "rules": [name], "excluded": [name],
  "etag", "fetchedAt", "id", "name", "error" }` (`rules` optional, from platform issue #50;
  `excluded` optional, issue #178). A state without it reads as none. `skillSources` gains the value `"project"`; a
  script from before this change keeps only `"env"` and lists of repo names, so it drops the entry
  and its fallback keeps working. Project skills never go into `skills` (the `SKF_SKILLS` list).
- The thread-start skills line names them under `project:` beside `environment:` and the repo
  groups; a missing one is listed under "Declared but not installed", and an excluded one under
  "Removed for this project", with who declares it.
- The install report sends them with `origin: "project"`; the Console Project page shows each
  one's version and state per environment. An excluded declared name is sent with
  `state: "excluded"` (origin `repo` with `declared_by`, `home` or `project`), so the Console shows
  which environments applied the removal; an older installer keeps installing it.
- Doctor: `D-project-skills-stale` (note: the last read failed; the list is from `fetchedAt`),
  `D-project-saved-copy` (note: SKF Cloud was down at this start and a saved copy was used),
  `D-project-skill-unknown` (issue: a listed name the registry lacks at the recorded ref),
  `D-project-rule-unknown` (issue: a Project rule the registry lacks),
  `D-project-unplaced` (note: the token's environment is in no project),
  `D-project-skill-excluded` (note: a skill a cloned repository declares is removed for this
  project, so an agent in that repository knows why it is absent). Doctor JSON gains a
  `project` block (`id`, `name`, `skills`, `rules`, `excluded`, `fetchedAt`, `error`, or `null` when the read is off);
  additive, so `version` stays 1.

## Other harnesses

The contract for another agent harness is the read endpoint plus "install each name from the
registry". None is built here.
