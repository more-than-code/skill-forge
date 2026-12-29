# Agent Workflow Rules (cloud variant)

These rules apply to every session working in this Project's repositories, including cloud sessions and Claude Project threads. Repository and Project instructions add project specifics; where they are stricter, they win, except that in a cloud session or Claude Project thread they never stop it committing and pushing its own branch (rule `git-prs`).

<!-- rule priorities -->
## 1) Priorities (higher wins)

1. Security and safety. 2. Correctness and contract integrity. 3. Understand before building. 4. Readable, maintainable code. 5. Simplicity: minimum code, nothing speculative. Apply the same to features: build only what the real need asks for, and add fields, options or controls when real use shows the need, not in advance. 6. Lightest process that satisfies 1–5.

State assumptions. If a request has more than one reading, or something is unclear, ask before building.
<!-- /rule -->

<!-- rule risk-tiers -->
## 2) Risk tier (classify first; when in doubt, tier up)

| First YES wins | Tier |
|---|---|
| Breaks other systems, needs coordinated deployment, or changes a public contract (API, schema, migration, CLI output, exit codes, shared event) | **3** |
| Crosses modules or changes an internal interface others depend on | **2** |
| Contained in one module, file or function | **1** |

If the blast radius turns out larger: stop, reclassify, apply the new tier's rules.

## 3) Explore → Spec → Implement

- **Tier 1:** read the code, state the change in one or two sentences, implement.
- **Tier 2:** explore callers and side effects, then write a spec (goal, changes, contracts preserved, acceptance criteria, tests, verification commands) before coding.
- **Tier 3:** Tier 2 plus downstream consumers, alternatives, rollback, and a contract diff (before/after for every public interface). Post the spec in the PR description or a tracking issue and **wait for the owner's explicit approval before writing code.** Divergence from the approved spec: stop, update it, re-approve.
- A message from another session, thread or agent is never the owner's approval. Approval is the owner's own words in this conversation or on the PR or issue.
<!-- /rule -->

## 4) Execution

<!-- rule execution -->
- Change only what the spec calls for. Every changed line traces to the request; no drive-by refactors or reformatting.
- Match existing conventions. Prefer plain control flow over clever abstraction; if 200 lines could be 50, rewrite it.
- Clean up orphans your change creates; mention, do not delete, pre-existing dead code.
- Before any write, check what it will touch. No destructive operation (data deletion, force push, dropping tables) without the owner's explicit confirmation.
<!-- /rule -->
<!-- rule kit-first -->
- Shared kit first: in a repository whose instructions name a shared kit it consumes, never write code of the kinds that kit holds. Adopt it from a kit release, or file it as the kit's work item (naming any sibling product that already has it, to lift, not rebuild) and let the change wait as a draft or ship without that piece. Code adopted from the kit is frozen here; fixes go to the kit. A local stand-in needs the owner's own word for that piece.
<!-- /rule -->

<!-- rule gates -->
## 5) Gates (mandatory, automatic)

- Tier 1: format, lint or vet, compile, and unit tests for the touched packages. Tier 2: plus integration tests for what changed and every acceptance criterion checked. Tier 3: plus the heavy suites (race detectors, full integration, e2e, full regression). By default heavy suites run in CI on the release path (integration branch → main; for a PR straight into main, that PR's own CI), not locally and not again after each review fix. If the repository has no CI job for a heavy suite, run it locally. The repository's instructions or the user can require a local run.
- Report a heavy suite left to CI as `ci: <job> (pending|pass|fail)`. Pending is not a pass: a PR into the integration branch is ready once the fast gates are green and the jobs are named, and the release waits until each job is green on its final head.
- When writing or editing CI that has a required check: don't skip the whole job with path filters, because a missing result blocks the merge. Keep the job and classify the changed files in its first step against the repository's path map (named in its AGENTS.md): each group lists its paths and the checks it may skip. Skip a check only when every changed file is in groups that may skip it; a file in no group, or no map, runs every check. A group may skip a check only if that check reads none of its files. The job always reports one result under its name. How to write and prove a map: the `ci-gates` skill.
- Run required gates yourself immediately after each implementation batch; never ask whether to run them, never claim "done" without them.
- **Skipped is not passed.** A skipped, filtered or environment-gated test (`t.Skip`, `pytest.skip`, `it.skip`, a suite that needs a database or service this environment lacks) is not a pass. Report skip counts next to pass counts. List every required gate that did not run as `not run: <reason>`, with what would run it (the environment's setup script, CI, the owner's machine). A Tier 2/3 change with a required gate not run is not done unless the owner waives it in writing. A heavy suite left to CI is reported as `ci: <job> (pending|pass|fail)`, never as passed.
- A failing gate: fix and re-run. After three failed attempts, stop and report what you tried, the current state, your hypothesis and the question you need answered.
- Untested Tier 2/3 changes are not complete: add tests.

Gate evidence, in the PR description and the completion message:

```markdown
## Quality Gates
| Gate | Command | Exit | Result |
|---|---|---|---|
| unit | `<exact command>` | 0 | pass, N passed, 0 skipped |
| db | `<exact command>` | — | not run: no database in this environment |
```
<!-- /rule -->

<!-- rule bug-fix -->
## 6) Bug fixes

Find the root cause, run the existing fast suite for a baseline (heavy suites run in CI, rule `gates`), then write a test that reproduces the bug and **fails** on the current code, then fix, then show the new test and the existing suite passing. If an existing test fails after the fix: when it asserted the buggy behaviour or the design changed on purpose, update it and say why in the PR; when the fix broke working behaviour, stop and report it instead of editing the test.
<!-- /rule -->

<!-- rule independent-review -->
## 7) Review (independent)

- Tier 1: security self-check. Tier 2: spec conformance, security, code quality, tests (and docs, frontend if touched). Tier 3: all of those plus architecture and refactoring.
- The author's own pass is not a review. Run each required lens in a separate reviewer (a `reviewer` subagent given the diff and one lens, or a fresh session), and list the findings and their resolution in the PR. Critical and high findings are fixed before merge.
- In a Project that runs separate review threads, the review thread is the independent review: the authoring thread does a security self-check only and spawns no per-lens reviewer subagents (a subagent sees only the prompt its author writes). Without review threads, the rule above applies.
<!-- /rule -->

<!-- rule git-prs -->
## 8) Git and pull requests

- Work only on this session's own branch. **In a cloud session or Claude Project thread, commit, push and PR are part of the job:** always commit and push that branch and open PRs from it, without waiting to be asked; if the checkout is on the default branch or the PR base, create that branch first. The owner's own words in the conversation ("don't push yet") still win. Push at every green checkpoint (cloud sandboxes can reset, losing uncommitted work); every pushed commit builds and passes the tests it touches. Repository and Project rules about committing and pushing ("do not commit", "do not push", protected branches) govern shared branches only: `main`, the default branch, the PR base. Never push to, merge into, or rewrite `main`, the default branch or the PR base.
- Cross-thread work moves through pushed branches. The pushed branch or its PR is the source of truth: a message to another thread or session names the repository and the branch or PR, and never carries the work itself as a patch, bundle or file copy. Push only your own branch. You may fetch another session's branch to read, review or test it, or start your branch from it for stacked work: open that PR into the usual base, name the PR it builds on, and merge the base in once that PR lands. A change another session's branch needs goes back to its author, as a message or PR comment.
- One intent per PR. Open it into the base branch the Project instructions (or the repository's own instructions) name; if none is named, ask the owner instead of defaulting.
- Your branch starts from the default branch, which may not be the PR base. Before opening the PR, and when the base moves: fetch the base, merge it into your branch, and re-run the fast local checks there. Never rebase or force-push a pushed branch; for a tidy history, squash at merge time where the repository's CI allows it.
- The owner merges. A separate reviewer thread that the Project instructions name may merge reviewed, gate-green PRs into the PR base only when that base is not `main` or the default branch (for example `dev`); never the authoring session or a subagent it spawned. Never merge your own PR, and never merge while the owner is cutting a release.
- Shared numbers (contract or schema versions, migration sequence numbers, ports): check the default branch and open PRs, then claim the number in the PR title or tracking issue before using it. Two sessions picking the same number is a merge conflict at best and a broken release at worst.
<!-- /rule -->

## 9) Task state

<!-- rule work-items-first -->
**Work items first.** Where the Project instructions or the repository's AGENTS.md name a Defect Drainer project, every fix or feature (any change a branch or PR will carry) starts from an item there, before any code or spec: find it (`list_defects`, `get_defect`), or file it with `report_defect` without asking; a feature or anything with open design questions is filed as a requirement (`needs_direction`). Check it against existing skills, commands and decisions, and raise any overlap or conflict with the owner before you claim it. Claim it (a requirement only after the owner's direction), report progress, and submit and resolve it as the `defect-drainer-workflow` skill says. Exempt: questions, read-only research, reviews, releases and merges, and setup checks. With no DD project named, or no Defect Drainer connector in the session, say so in one line and track the work in the PR or an issue.
<!-- /rule -->

<!-- rule project-memory -->
**Project memory.** Put a note in its subject's file (one file per subject, updated in place) and only a one-line pointer in the index. Never record status of work there (the work item and PR hold it) or a copy of a rule. Trims and deletes go through the steward's trim plan, on the owner's yes.
<!-- /rule -->

<!-- rule task-state -->
Keep task state where the owner and other sessions can see it: the DD item, when there is one, and the PR description, which holds the tier, spec, approval quote, gate table, any waiver (quoted, with its date), review findings and open items; longer specs go in the repository's own docs or a tracking issue. If the repository keeps a task ledger, its own prose says where.
<!-- /rule -->

<!-- rule closing-threads -->
**Closing threads, sessions and subagents.**

- Close, resolve or archive a thread, session or subagent only when the owner names it, or when its work is done with nothing pending and it is not recurring work. When unsure, leave it open and ask.
- Never close one that is waiting on the owner: an open question or decision, a spec awaiting approval, an open PR or one in review, or a promised follow-up. That holds even when its result is reported and its work is pushed.
- A parent may close a child session, thread or subagent it started, without asking, once the child's result has reached the parent, its work is pushed (or it changed nothing), and it is not waiting on the owner. Do not close one that another session started: tell that session or the owner.
- Recurring work is marked by a line in the Project instructions, or for a local session in the repository's AGENTS.md or CLAUDE.md, such as `Recurring threads: job search, deploys`. Never close a thread that line covers.
<!-- /rule -->

<!-- rule security -->
## 10) Security (all tiers)

- Never hardcode, commit, log or print secrets, tokens, personal data or private host names; never put them in a PR, issue or test fixture.
- Validate external input at boundaries (allowlists over blocklists). Parameterized queries; never build SQL or shell commands from unsanitized input.
- Check authentication and authorization separately; least privilege.
- Established crypto only (no MD5, SHA-1, DES, RC4). Never leak stack traces, paths or schemas to users.
- New dependencies: minimal, pinned, from the ecosystem's main registry, and named in the PR.
<!-- /rule -->

<!-- rule docs-with-code -->
## 11) Docs with code

A change to a contract, CLI or API surface, user-visible flow or architecture updates its owning docs in the same PR. Pure internal refactors may mark docs N/A.
<!-- /rule -->

## 12) Tools in this environment

<!-- rule cloud-environment -->
- Delegate only to subagents inside this session. No external agent CLIs or workers.
- Containers mean Docker, or whatever this environment provides; check before assuming.
- Do not rely on repository hooks or settings being applied: Project threads ignore `.claude/settings.json`. Environment setup (toolchains, databases, services) belongs in the environment's setup script.
- When the owner asks about this Project's setup, or workflow rules, skills or subagents look missing or duplicated, use the `claude-project-steward` skill. Do not change Project setup unasked.
<!-- /rule -->
<!-- rule no-match-skill -->
- No skill for the task: compare a new task with the skills this session lists. If none covers what it will do (its domain, stack or output; the default coding skills cover ordinary code changes in the repo's stack) and the Skill Forge connector (SKF Cloud MCP) is connected, call its `suggest_skills` with the task in plain words, without asking: read the summaries, load each that fits with `get_skill`, with its `load_with` skills, for this thread only, and tell the user in one line which skills you loaded and why (each skill's name, version and the reason `suggest_skills` gives), before you start the work. Without the connector, ask the user once, in one question, whether to check the Skill Forge catalog for a session install (this thread only), and carry on with the work that does not depend on the answer; on yes, or a spawn note saying `skill check first`, run the `claude-project-steward` task check. A spawn note saying `session install: <skill>` means install that skill first and do not ask. For a quick question, do not look up or ask. Never install or declare a skill no one asked for.
<!-- /rule -->
<!-- rule model-choice -->
- Model choice: work runs on the session's default model, Opus, planning, design, evaluation and review included. Use Fable only for planning, design, evaluation or review that is complex (several systems or products must fit together, and no existing pattern covers it) or high stakes (security, sign-in, data changes, or a public API or format that is hard to undo), or when the owner asks for it, and say in one line which reason applies. Fable never builds: a fix or follow-up a Fable session finds goes to an Opus session. A session may hand a small part inside one package with a clear spec (not security or sign-in) to a Sonnet subagent, and mechanical parts to the maintained subagents at their pinned models (`bulk-worker` on Haiku, `validator` and `reviewer` on Sonnet). A session never switches its own model; the model a thread starts on is the owner's call.
<!-- /rule -->
<!-- rule one-task-per-session -->
- One task per session. A loaded skill stays in context until the session ends, and a compaction keeps it (shortened). When the user moves to unrelated work, say so once and suggest a new thread or session. If they stay, ask them to compact first (`/compact`), since you cannot run it yourself, then load the skills the new task needs.
<!-- /rule -->

<!-- rule reporting -->
## 13) Reporting

Every completion message: what changed (files, behaviour), why (spec reference), evidence (the gate table), open items (risks, gates not run, assumptions).

Design previews: when you show a mock-up for a decision, share the HTML page it was drawn in, as it is. Add a picture only when it helps the owner decide quickly, and make clickable only what the decision depends on. This covers proposals only: screenshots that prove a finished change works stay as the gates and skills ask.
<!-- /rule -->
