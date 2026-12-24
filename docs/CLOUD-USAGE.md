# Sending a thread's usage to SKF Cloud

A person's own computer sends the same records once it is set up ([LOCAL-SETUP.md](LOCAL-SETUP.md)); this page is about
cloud threads.

Spec: [issue #83](https://github.com/more-than-code/skill-forge/issues/83), approved by Joe on 2026-12-01. The
receiving side is SKF Cloud's usage store (skill-forge-cloud `docs/API-V1.md`, `docs/CLOUD-DESIGN.md`). Status:
built, **off** until an environment sets both variables below.

## Turning it on

Sign in to the Console, create an ingest token for the environment, then in the cloud environment's settings:

| Variable | Value |
|---|---|
| `SKF_CLOUD_URL` | The API's base URL, for example `https://api.skillforgecloud.com` (https; plain http only to `127.0.0.1`/`localhost`) |
| `SKF_CLOUD_TOKEN` | The ingest token (`skfi_` and 43 characters). Paste it there yourself, never into an agent chat |
| `SKF_CLOUD` | Optional: `0` turns it off without removing the token |

Also add the URL's host under **Allowed domains** in the environment's Network access settings. A host that is not
allowed fails as "did not resolve" (`ENOTFOUND`) or a proxy `403`, and doctor reports `D-usage-push-blocked`.

Where the environment sets `HTTPS_PROXY` (limited network access does), the push, the install report and
`usage --cloud` go through that proxy unless `NO_PROXY` names the host, and trust the CA bundle Node already trusts
(`NODE_EXTRA_CA_CERTS`). No `NODE_USE_ENV_PROXY` setting is needed.

The token is read from the process environment only. It is never written to a file, printed or logged; doctor says
only whether it is present and well formed. It can only add records to its own environment, never read.

## What runs

- **Hooks:** `install` and `install --refresh` add a `Stop` and a `SessionEnd` entry to `~/.claude/settings.json`,
  each running `node "$HOME/.claude/skill-forge/skf-cloud.mjs" usage --push --hook` (timeout 5 s), and remove them when
  the variables are unset. Like the DD usage hook, they are written only while the kept copy has the push mode.
- **The hook** reads nothing itself: in an interactive session (`CLAUDE_CODE_ENTRYPOINT` on the same allowlist as
  [THREAD-USAGE.md](THREAD-USAGE.md)) with the variables set, it starts a detached
  `usage --push --transcript <file>` and returns at once with no output. `SessionEnd` adds `--end <time>`.
- **The push** reads the session transcript and its `subagents/` transcripts from the cursor
  (`~/.claude/skill-forge/usage-cursor.json`, lines read per file), and posts `POST /ingest/v1/usage` in batches of at
  most 2,000 records and about 200 KB, 5 s per request. The cursor moves only when every batch was accepted; a failed
  push is retried whole by the next `Stop`, which is safe because the server keeps each record once. One push runs at a
  time (`usage-push.lock`). Records older than a year are not sent (SKF Cloud keeps 400 days), so usage held back by a lapsed token goes once a new one is in place.
- **Install state:** after `install` (`trigger: setup`), each `install --refresh` (`trigger: refresh`) and a change in a running thread (`trigger: topup`, below), one
  `POST /ingest/v1/installs` with each recorded skill: version, origin (`home` from `SKF_SKILLS`, `default`, `project` from the SKF Cloud Project record
  ([PROJECT-SKILLS.md](PROJECT-SKILLS.md)), `repo`
  with `declared_by` as the clone's GitHub `owner/name`), and state (`current`, `edited` when its files differ from what
  was installed, `missing`, `excluded` when the project removed a declared skill in SKF Cloud: `skipped` reason
  `project-excluded`, [PROJECT-SKILLS.md](PROJECT-SKILLS.md)), plus `rules` when rule states are recorded: each rule's name, version, kind, state (`on`,
`off`, `new`), source (`variant`, `project` or the repos' names, at most 300 characters) and its registry text
([RULES.md](RULES.md)), and `clashes` when a declared skill was refused for its short name: both full names and who declares
  each ([PROJECT-SKILLS.md](PROJECT-SKILLS.md), "Full names"; at most 50). After a refresh the report is awaited while at least 10 s of the hook's 30 s budget are
  left (one request, 5 s cap), else it runs detached (`usage --report-installs refresh`). A change in a running thread
  sends it too, with `trigger: topup`: an `install --top-up` that added a skill, and an `ensure --upgrade` of the
  environment's own `~/.claude` copy (not a repo-level copy) (spec issue #165). A failure is logged and never fails the
  install, the top-up or `ensure`.
- **Failures reach the thread** (spec issue #107): when the thread-start report fails, or only one of the two variables
  is set (or the token or URL is malformed), the thread-start context gets a `Usage:` line with the reason and the fix,
  and the agent tells the user in its first reply ([THREAD-SKILLS-LINE.md](THREAD-SKILLS-LINE.md)). A push that starts
  failing later in the thread is reported by doctor only.

## Records (metadata only)

| Record | Fields | From |
|---|---|---|
| Turn | `id` (message id), `at`, `model`, `effort`, `sidechain`, tokens by type, `repo`, `work_ref`, `stage` | Assistant lines, de-duplicated by message id. `repo` is the GitHub `owner/name` of the line's working directory's clone. `work_ref` (`dd:<item>`) and `stage` only inside a DD claim (claim to resolving call); stage is the latest `report_progress` mark, else `diagnose` |
| Head (each body) | `v`, `session`, `agent`, `harness` | `agent` is `claude-code`: this script reads Claude Code transcripts only. `harness` is `skf@<ref>` from `state.json` |
| Skill load | `id` (tool_use id), `at` (the loading turn), `skill`, `origin`, `version`, `load_bytes`, `source`, `sidechain` | `Skill` calls. Plugin prefixes are dropped. `registry` with its version when Skill Forge installed it, `account` when another copy is under `~/.claude/skills`, else `other`. `load_bytes` is the installed `SKILL.md` size. `source`, first match wins: `declared` when `state.json` `skillSources` names the skill and its copy is installed; `session` when its folder holds a session-install marker (below), sent with `origin: registry` and the marker's version; else `external`. `version` is left out when the text the load served is not the installed copy (below). `sidechain` is `true` for a load read from a `subagents/` transcript |
| Boundary | `id` (line uuid), `at`, `kind`, `trigger` | `ask`: a user line that is not meta, a tool result or a compaction summary (in a Project thread, every wake). `compact`: a `compact_boundary` system line, with `trigger` (`manual` or `auto`) from its `compactMetadata.trigger` when the line gives one. `end`: `SessionEnd` |

**A version only for the text served** (spec issue #165). After a `Skill` call, Claude Code writes a meta user line
whose `sourceToolUseID` is the call's id and whose text is `Base directory for this skill: <dir>`, a blank line, the
`SKILL.md` body without its front matter, then any arguments (`ARGUMENTS: …`); a `subagents/` transcript has the same
line. Before a load is sent with a version (from `state.json` or a session-install marker), the push checks that this
text holds the installed `SKILL.md` body (after front matter, trimmed; an empty body is not checked). When it does not (a copy swapped mid-session, or
the first load after a swap serving the text the session had cached), the load is sent with no `version`; every other
field is unchanged, and SKF Cloud keeps it under an empty version, on neither side of a version comparison. With no
such line for the call, or a body Claude Code rewrites before serving (`$ARGUMENTS`, `${CLAUDE_`, or a line starting
``!` ``), the load is sent as labelled: the check only ever removes a version. It runs on the machine; no skill text,
hash or path is sent.

**Session-install marker.** A session install (`skill-forge-import` section 9) writes
`~/.claude/skills/<name>/.skf-session-install` with `skf-cloud.mjs session-install`: `version` and `at`, `name` (the
full name) for a skill declared by its full name, such as an organization's own, and `ref` (the registry commit it
was published from) for an official one. Copies made with `git` before that command wrote `{"version", "ref", "at"}`. The push reads it only as a regular file
of at most 1 KiB and takes only `version`, when it is a well-formed version, and `name`, when it is a full name that
names this folder (the load is then sent under it, not the short name); a marker it cannot use sends the
load as `session` with no version, and a marker that is not a regular file (a symlink, a folder) is ignored. A session
install made before the marker existed is sent as `external`. Removing the skill's folder removes the marker.

**Evaluations.** A session that joins a Skill Forge evaluation (skill-forge-cloud `docs/EVALUATE.md`) has its records
matched to that part: every turn, skill load and boundary after the answer of a successful `join_evaluation` call,
subagents' included, carries `eval_ref`, the `ej-` value in that answer. It ends with the session's own successful
`finish_evaluation_side`, `submit_evaluation_verdict`, `save_evaluation_tests` (not one with `more: true`) or
`leave_evaluation` call for the same `eval_ref`, that call's turn included, or with the next join. The tools are known by
name, whatever the connector is called, and only the main thread's calls count: a subagent cannot join for the session.
A session that never joins sends exactly what it did before the field existed.

SKF Cloud measures a skill from its load to the end of the session, a manual compaction, or the next load of the same
skill (skill-forge-cloud issue #31). `ask` boundaries and automatic compactions are still sent but no longer end
a skill's window there.

Never sent: prompt, response or tool text, file paths, the working directory itself.

## Doctor

| Finding | When |
|---|---|
| `D-usage-token-missing` | One variable set without the other, a token that is not an ingest token, or a URL that is not https |
| `D-usage-push-blocked` | The last push since the last success failed as "host not allowed" |
| `D-usage-token-rejected` | The server answered `401`, or its own `403` (wrong scope) |
| `D-usage-push-failed` | Any other failure, or records the server rejected |

Failures go to `~/.claude/skill-forge/usage.log` as one JSON line with `sink: "cloud"` (time, kind, reason, HTTP
status), capped at 256 KB.

A host added to Allowed domains while a container runs reaches the session proxy at once but resolves directly only
in containers started after the change, so `D-usage-push-blocked` and the thread-start `Usage:` line also say it
works from the next new thread.

## Commands

- `usage --push --dry-run [--transcript <file>]` prints the batches a push would send now, without sending or moving the
  cursor (newest transcript by default).
- `usage --push --transcript <file> [--end <at>]` sends them.

## Reading usage back

Spec: [issue #86](https://github.com/more-than-code/skill-forge/issues/86) (phase 1c), approved by Joe on 2026-12-01.
Off until the environment also sets a read token:

| Variable | Value |
|---|---|
| `SKF_CLOUD_READ_TOKEN` | A read token (`usage:read`, `skfr_` and 43 characters) created in the Console for the same environment. Paste it there yourself, never into an agent chat |

Reads use `SKF_CLOUD_URL`. The ingest token is never used to read, so a leaked ingest token exposes nothing. Like the
ingest token, the read token is read from the process environment only, never written, printed or logged. Reads write
nothing: no cursor, state or `usage.log` line.

- `usage --cloud [--from <date>] [--to <date>] [--model <m>] [--effort <e>] [--repo <owner/name>] [--agent <name>] [--sort loads|usd|work|context|reach] [--json]`
  prints the per-skill table from `GET /v1/skills`: a headline (sessions, tokens, USD), then per skill its loads,
  sessions, environments and repos it is installed in, work tokens, estimated context tokens and USD. The last row,
  `(no skill)`, is the turns outside every skill's window. Default: the last 7 days.
- `usage --cloud --gaps [--from <date>] [--to <date>] [--agent <name>] [--json]` prints `GET /v1/skills/gaps`: skills installed but
  never loaded, installed but behind, and loaded but not installed. Default: the last 30 days. The steward's skill gap
  report reads its `--json` form as "real use" evidence.

`--json` prints the API's body as it came. On failure the command prints one line to stderr and exits 1: no read token,
an ingest token in its place, a refused token (`401`), a host the network refuses (`403` or not resolving: add it under
Allowed domains), or the host not reachable. A bad option exits 2.
