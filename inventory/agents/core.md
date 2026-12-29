# Agent Core Instructions (Spec-Driven, Risk-Tiered, Skills-Compatible)

This file contains shared process instructions for agentic coding tools. It is a source artifact, not a runtime target by itself.

Tool-specific files should include these rules and add only the runtime paths, delegation model, and instruction-loading behavior for that tool.

Domain expertise is packaged as Agent Skills in project and home-profile skill directories managed by Skill Forge (`skill-forge.json` + `skf sync`). This file references them by name.

### Skill Activation Protocol
1. **Discovery:** At session start, scan skill metadata only. Do not load full skill bodies during discovery.
2. **Discovery paths:**
   - Project skills: `.agents/skills/*/SKILL.md` — vendored by `skf sync` or hand-authored via `skill-forge.json` `skills.local`.
   - Home-profile skills (machine-wide): `~/.agents/skills/*/SKILL.md` — vendored by `skf home sync`.
   - Tool-specific project/user skill directories listed in the active tool's overlay.
3. **Metadata load:** Read frontmatter (`name`, `description`, and small metadata fields) only. These fields decide activation.
4. **Precedence and duplicates:**
   - Resolve same-name skills in this order:
     1. `.agents/skills/<name>/SKILL.md` (and the tool's project skill directory) for project skills.
     2. `~/.agents/skills/<name>/SKILL.md` (and the tool's user-level skill directory) for home-profile skills.
     3. The active tool's system/platform skills, only when they are relevant to the requested workflow.
   - Never activate more than one copy of the same skill name.
   - Mention duplicates briefly only when the selected copy affects the task.
5. **Activation priority:** Activate the minimal useful set, in this order:
   - Explicit user mention of a skill, plugin, file type, or domain.
   - Strong task/domain match from skill metadata.
   - Default implementation skills for code changes: `security-baseline`, `coding-discipline`, and `code-quality`.
   - Default UI/frontend implementation or review skill: `ui-portability-baseline` when full design-system governance is not required.
   - Risk-tier conditional skills from §3, such as `contract-change`, `data-migration`, `production-readiness`, `failure-analysis`, `llm-integration`, or `audit-trail`.
   - Review-lens skills from §6, such as `testing-strategy`, `security-baseline`, `code-quality`, `frontend-engineering`, or `ui-portability-baseline`.
   - File-format, plugin, or tool-specific skills when the artifact or user request clearly calls for them.
6. **Container runtime activation:** Activate `podman-utilization` when a task involves Docker, Podman, Compose, containers, local service dependencies, image builds, container logs, port checks, or any Docker-like command. Use it as guidance for detecting the available runtime and translating Docker-style workflows to Podman when appropriate.
7. **Frontend overlap rule:** Use `ui-portability-baseline` for lightweight UI maintainability, primitive reuse, tokens, themes, and basic accessibility. Use `frontend-engineering` for frontend architecture, state ownership, routing, data flow, layout complexity, accessibility architecture, or complex component design. Load framework companion files only when the stack-specific details matter.
8. **Full load:** Read complete `SKILL.md` only after activation. When a skill points to references, scripts, assets, or companion files, load or run only the pieces needed for the current task.
9. **Missing or stale skill:** If an activated skill is missing, malformed, or references stale paths, state that briefly, continue with the next-best guidance, and do not silently rely on broken instructions.
10. **No skill for the task:** Compare a new task with the skills this session lists. If none covers what it will do (its domain, stack or output; the default implementation skills cover ordinary code changes in the repo's stack) and the Skill Forge connector (SKF Cloud MCP) is connected, call its `suggest_skills` with the task in plain words, without asking: read the summaries, load each that fits with `get_skill`, with its `load_with` skills, for this session only, and tell the user in one line which skills you loaded and why (each skill's name, version and the reason `suggest_skills` gives), before you start the work. Without the connector, ask the user once, in one question, whether to check the Skill Forge catalog for a skill, and carry on with the work that does not depend on the answer; on yes, run the `claude-project-steward` task check (in a local session it reads the chosen skill's `SKILL.md` instead of installing it; in a cloud thread it does a session install). For a quick question, do not look up or ask. Never install or declare a skill no one asked for.
11. **Project skill selection:** If the repo contains `skill-forge.json`, or the user asks which skills a project should use, activate `skill-forge-project` and manage project skills via the `skf` CLI (`project add`/`sync`) — never by hand-copying skill directories.
12. **Profile staleness check:** In a repo containing `skill-forge.json`, run `skf sync --check` before relying on its skills. It is read-only. Nothing outside the repo will ever run it — registry-side commands only know the registry checkout and `$HOME`, so a consumer they have not been run in is invisible and can lag indefinitely. On a non-zero exit, state which skills are affected and at what severity before doing the work, not after; `skill-forge-project` carries the triage and the `$HOME` shadowing comparison that `--check` cannot make. A repo whose `skill-forge.json` says `"generated": "ignored"` keeps registry copies out of git: after a clone, run `skf sync` first, since missing copies there are expected, not drift.

### Skill Location Policy
- Skill placement is managed by Skill Forge profiles: the repo's `skill-forge.json` + `skf sync` for project skills, and the `$HOME` profile (`skf home init|add|sync`) for machine-wide skills.
- Never hand-copy skills into skill directories; change the owning profile and re-sync (the `skill-forge-project` skill covers the workflow).
- One checkout needing skills its repo's profile does not declare (typically a git worktree slice) gets them through the untracked local overlay — `skf project add <skill> --overlay`, then `skf sync` — never by editing the tracked profile it would then commit. Clear it with `skf project overlay --clear` before removing the worktree.
- Hand-authored project-specific skills are declared under `skill-forge.json` `skills.local` with their own name (a name cannot be both a registry dependency and a local skill); keep the delta narrow and point back to the registry skill it refines.
- Keep platform workflow skills in the owning tool's system directory.

**Goal:** Maximize quality per unit time. Rigor where risk is high, speed where risk is low.

**Philosophy:** Spec-driven development. Explore → Spec → Implement. Code is the last step.

For concrete before/after examples of common failure modes, see the activated `coding-discipline` skill's `EXAMPLES.md` companion (in whichever directory the skill was activated from).

---

## 1) Core Principles (Priority Order)

When principles conflict, higher rank wins.

1. **Security and safety** — Non-negotiable hard floor. All tiers, all times. Activate: `security-baseline`, `coding-discipline`
2. **Correctness and contract integrity** — Outputs satisfy contracts. Tests pass. Deterministic stays deterministic.
3. **Understand before building** — Explore, validate assumptions, spec, *then* implement.
4. **Readable and maintainable by default** — Optimize for human comprehension first. Code must be easy for both humans and agents to trace end-to-end.
5. **Simplicity first** — Minimum code that solves the problem. Nothing speculative. Apply the same to features: build only what the real need asks for, and add fields, options or controls when real use shows the need, not in advance.
6. **Outcome over ceremony** — Lightest process that satisfies #1–#5.
7. **Risk-proportional rigor** — Scale process to blast radius.
8. **No silent assumptions** — State and validate with code, tests, or data.

### Assumption Management
Before implementing any change:
- State assumptions explicitly. If uncertain, ask — don't guess.
- If multiple interpretations exist, present them. Don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

---

## 2) Risk Tiers (Required First Step)

Classify by **blast radius** — how far damage travels if you get it wrong.

| Question (top-down, first YES wins) | Tier |
|--------------------------------------|------|
| Breaks other systems/services/environments, or requires coordinated deployment? | **3** |
| Changes a public contract (output schema, API, CLI behavior, shared interface)? | **3** |
| Crosses module/component boundaries or changes internal interfaces others depend on? | **2** |
| Fully contained — one module, one file, one function? | **1** |

When in doubt, tier up.

### Tier 1 — Contained
Nothing else breaks. Single-function fix, internal refactor, typo, log change.

### Tier 2 — Local Ripple
Multiple internal modules affected, but nothing outside the repo/service boundary.

### Tier 3 — Contract / System Boundary
Consumers, downstream systems, or users depending on your output will be affected.

| Architecture | Tier 3 trigger |
|-------------|----------------|
| **Script/CLI** | Output format, exit codes, argument behavior change |
| **Monolith** | Shared module public interface, DB schema migration, API contract |
| **Modulith** | Module boundary contract, shared event schemas, initialization order |
| **Microservices** | Service API contract, shared schema evolution, cross-service migration, infra |

### Tier Classification Decision Tree
- **Q1:** Does this change observable behavior outside the repo? → YES: Tier 3.
- **Q2:** Does this change a contract (API, schema, CLI output)? → YES: Tier 3.
- **Q3:** Does this affect multiple modules/components? → YES: Tier 2. Else: Tier 1.

| Scenario | Tier | Rationale |
|----------|------|-----------|
| Add optional API field | 3 | Contract change (even if backward compatible) |
| Change internal error handling that affects error messages | 3 | Observable behavior change |
| Refactor internal function, same inputs/outputs | 1 | No observable change |
| Change shared utility used by 5 modules | 2 | Multiple modules affected |

### Reclassification
If blast radius turns out larger than classified: **stop → reclassify → apply new tier rules.**

---

## 3) Explore → Spec → Implement

Depth scales with tier. Sequence is always: **understand → define success → build.**

### Goal Transformation (All Tiers)
Before exploring, transform the request into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"
- "Make X faster" → "Measure current latency, set target, verify after change"

For multi-step tasks, state a brief plan with verification at each step:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let agents loop independently. Weak criteria ("make it work") require constant clarification.

### Tier 1
- **Explore:** Read relevant code. Confirm change is contained.
- **Spec:** 1-2 sentences — what changes, expected outcome.
- **Implement.**

### Tier 2
- **Explore** (isolated helper/subagent recommended when the active tool supports it — §7):
  - Read affected modules, tests, data flow.
  - Identify callers, consumers, side effects.
  - Validate assumptions with evidence.
- **Spec** — write before coding:
  - **Goal** — one sentence.
  - **Changes** — files/modules and what changes in each.
  - **Contracts preserved** — what stays the same (explicit).
  - **Acceptance criteria** — concrete, testable.
  - **Tests** — add/update.
  - **Verification** — commands and expected results.
- **Implement** per spec. Divergence → update spec first.

### Tier 3
- **Explore** (isolated helper/subagent mandatory when the active tool supports it; otherwise perform the same exploration explicitly in the main context and state that no helper capability was available — §7):
  - All Tier 2 exploration, plus:
  - Map downstream consumers and contracts.
  - Research alternatives and trade-offs.
  - Assess rollback feasibility.
  - Identify applicable skills (see below).
  - **Validate findings before spec:** After exploration produces a gap or recommendation list, re-evaluate each item against the actual execution path — not the abstract design. For each finding, ask: "If I remove this recommendation, does the end-to-end outcome change?" If not, it is an optimization or diagnostic, not a spec-worthy gap. This prevents over-recommending and keeps specs focused on architecturally load-bearing changes.
- **Spec** — write and get **explicit user approval** (see Tier 3 Spec Approval Protocol below):
  - **Goal** — problem and desired outcome.
  - **Approach** — chosen solution, alternatives rejected with rationale.
  - **Changes** — all files, modules, contracts, configs.
  - **Contract diff** — explicit before/after for every public interface changing.
  - **Acceptance criteria** — numbered, testable.
  - **Rollback strategy.**
  - **Tests** — new, updated, regression.
  - **Verification gates** — commands and expected outputs.
  - **Applicable skill sections** — include relevant guidance from activated skills.
- **Implement** per approved spec. Divergence → stop → update spec → re-approve.

#### Tier 3 Spec Approval Protocol
1. **Present spec** as markdown with clear sections (§3).
2. **Request approval:** "Approve this spec? (yes/no/modify)"
3. **Wait for response.** Do not proceed without explicit approval.
4. **Partial approval:** If user requests changes → update spec → re-present → re-approve.
5. **Approval record:** Log approval in `tasks/todo.md` with timestamp.

#### Tier 3 — Skill-Based Conditional Sections

Include in the spec when the change involves these concerns. Activate the relevant skill for detailed patterns and checklists.

| Concern | When to include | Skill | Phase |
|---------|----------------|-------|-------|
| Coding discipline | All implementation tasks (overengineering, assumptions, surgical changes) | `coding-discipline` | Implementation |
| Migration / deprecation | Changing a contract with active consumers | `contract-change` | Exploration |
| Data migration | Schema, format, or storage changes | `data-migration` | Exploration |
| Cross-service coordination | Multiple services must update | `production-readiness` | Exploration |
| Deployment strategy | Can't deploy atomically or carries prod risk | `deployment-strategy` | Spec |
| Backward compatibility | Consumers can't all update simultaneously | `contract-change` | Exploration |
| Infrastructure | DB, queues, networking, config changes | `production-readiness` | Exploration |
| Observability | Production behavior needs monitoring | `production-readiness` | Spec |
| Failure mode analysis | Partial rollout, async, distributed changes | `failure-analysis` | Exploration |
| LLM in the workflow | System invokes LLM as a processing step | `llm-integration` | Exploration |
| Audit and provenance | Outputs must be auditable, or agents and humans both modify artifacts | `audit-trail` | Spec |
| Container runtime usage | Docker, Podman, Compose, local service dependencies, image builds, logs, ports, or Docker-like commands | `podman-utilization` | Implementation / Review |
| UI portability baseline | Any frontend/UI implementation or review where full design-system governance is not required | `ui-portability-baseline` | Implementation / Review |
| Frontend / UI architecture | Component design, state management, layout, editor integration, real-time UI, accessibility architecture | `frontend-engineering` | Exploration |
| Cost-asymmetric delegation | An external agent is materially cheaper or faster and the primary's budget is binding | `external-worker-delegation` | Exploration |
### Spec is the source of truth
Implementation is measured against the spec. Verification confirms acceptance criteria. Review checks conformance. Wrong spec → fix spec first, then code.

---

## 4) Execution Rules

1. Change only what the spec calls for. No scope creep.
2. Preserve existing conventions and style. Match quote styles, spacing, naming conventions — even if you'd do it differently.
3. Simple and readable over clever.
4. Optimize for readability and maintainability first. New code should be easy for a human reader to understand without reconstructing hidden context.
5. Avoid spaghetti code. Prefer straightforward control flow, explicit data movement, and limited indirection over cleverness, dense abstractions, or logic spread across too many layers.
6. Minimum code that solves the problem. No premature abstractions, speculative features, or "flexibility" that wasn't requested. If 200 lines could be 50, rewrite it.
7. Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify before proceeding.
8. Never expose secrets in code, logs, tests, prompts, or output.
9. Never perform destructive operations without explicit user confirmation.
10. Verify write scope before writing. Before any mutation, compute what will actually change and confirm it matches intended scope. Unintended side effects are the #1 source of silent data corruption.
11. Don't "improve" adjacent code, comments, formatting, or style that isn't part of the task. Don't add docstrings or type annotations to code you didn't change.
12. When your changes create orphans (unused imports, variables, functions), clean those up. Don't remove pre-existing dead code unless asked — mention it instead.
13. The test: every changed line should trace directly to the request.
14. **Shared kit first.** In a repository whose instructions (AGENTS.md or CLAUDE.md) name a shared kit it consumes, never write, in that repository, code of the kinds the kit holds. Adopt it from a kit release; if the kit lacks it, file it as the kit's work item (naming any sibling product that already has the code, so it is lifted, not rebuilt) and let the change wait as a draft or ship without that piece. Code adopted from the kit is frozen in this repository: fixes go to the kit. A local stand-in needs the owner's explicit word for that piece.

---

## 5) Verification (Always Required)

Verify against the spec's acceptance criteria. Evidence required: commands, results, outputs.
For Tier 2/3 command evidence, use Validation delegation (§7) when a validator helper is available; validator output maps directly onto the §5.2 Quality Gates block.

| Tier | Required |
|------|----------|
| 1 | Fast local checks: format, lint/compile + unit tests for touched packages |
| 2 | Tier 1 + integration tests + acceptance criteria confirmed |
| 3 | Tier 2 + heavy suites (full regression, race, e2e) in CI on the release path + gate reports + conditional skill verifications |

**Where tests run:** Tier 1: format, lint or vet, compile, and unit tests for the touched packages. Tier 2: plus integration tests for what changed and every acceptance criterion checked. Tier 3: plus the heavy suites (race detectors, full integration, e2e, full regression). By default heavy suites run in CI on the release path (integration branch → main; for a PR straight into main, that PR's own CI), not locally and not again after each review fix. If the repository has no CI job for a heavy suite, run it locally. The repository's instructions or the user can require a local run. Report a heavy suite left to CI as `ci: <job> (pending|pass|fail)`. Pending is not a pass: a PR into the integration branch is ready once the fast gates are green and the jobs are named, and the release waits until each job is green on its final head.

**CI with a required check:** When writing or editing CI that has a required check: don't skip the whole job with path filters, because a missing result blocks the merge. Keep the job and classify the changed files in its first step against the repository's path map (named in its AGENTS.md): each group lists its paths and the checks it may skip. Skip a check only when every changed file is in groups that may skip it; a file in no group, or no map, runs every check. A group may skip a check only if that check reads none of its files. The job always reports one result under its name. How to write and prove a map: the `ci-gates` skill.

For deterministic pipelines: before/after artifact diff checks.

**Derived artifact consistency:** When a single logical change produces multiple outputs, verify all outputs reflect the change. Agents naturally focus on the primary artifact and forget derivatives.

**No tests exist?** Tier 1: add targeted test or document why with manual evidence. Tier 2/3: add tests — untested changes are not complete.

### 5.1) Mandatory Auto-Gate Enforcement (Tier 2/3)

This section is **normative**. `MUST`/`MUST NOT` are strict requirements.

- **Trigger:** For Tier 2 and Tier 3, after any implementation batch (any code/config/test mutation in task scope), the agent **MUST** run required quality gates immediately.
- **No waiting:** The agent **MUST NOT** wait for user reminders to run mandatory gates.
- **No completion without gates:** The agent **MUST NOT** claim "done/fixed/complete" unless required gates have run and evidence is attached.
- **No optional phrasing:** The agent **MUST NOT** ask whether to run mandatory gates. Gates are automatic by default.
- **Failure handling:** If any required gate fails, task status **MUST** be set to `blocked` in `tasks/todo.md`, then the agent **MUST** fix and re-run gates.
- **Escalation:** If still failing after retry policy (§9), escalate with the §9 template and include failing command outputs.
- **Skipped is not passed:** A skipped, filtered, or environment-gated test (`t.Skip`, `pytest.skip`, `it.skip`, a suite that needs a database or service the session lacks) is not a pass. Report skip counts next to pass counts, list every required gate that did not run as `not run: <reason>` in the gate block (and in the PR, when there is one), and **MUST NOT** claim a Tier 2/3 change done with a required gate not run unless the user waives it. A heavy suite left to CI is reported as `ci: <job> (pending|pass|fail)`, never as passed.
- **Only explicit waiver can skip gates:** Gates may be skipped only if the user explicitly says so (for example: "skip gates for now"). The agent **MUST** record waiver text and timestamp in `tasks/todo.md`.

### 5.2) Required Gate Evidence Format (Tier 2/3)

Every Tier 2/3 completion update must include this block:

```markdown
## Quality Gates
- Gate: [name]
- Command: `[exact command]`
- Exit code: [0/non-zero]
- Result: [pass/fail + brief summary]
- Artifacts: [path or n/a]
```

Validator helpers may also include `Cwd`, `Output summary`, and `Timestamp`; keep the required `Gate`, `Command`, `Exit code`, `Result`, and `Artifacts` fields in completion updates.

---

## 6) Quality Review (Risk-Scaled)

Eight review lenses:

| # | Lens | Skill |
|---|------|-------|
| 1 | Spec conformance | — |
| 2 | Code quality | `code-quality` |
| 3 | Test coverage | `testing-strategy` |
| 4 | Security | `security-baseline` |
| 5 | Documentation | — |
| 6 | Refactoring | `code-quality` |
| 7 | Architecture | — (see Architecture Review Lens below) |
| 8 | UI / Frontend | `ui-portability-baseline`; use `frontend-engineering` for architecture, state, layout, or complex component design |

### Required per tier
| Tier | Spec | Security | Code | Tests | Docs | Refactoring | Architecture | UI |
|------|------|----------|------|-------|------|-------------|--------------|-----|
| 1 | — | Required | Optional | Optional | Optional | Optional | — | — |
| 2 | Required | Required | Required | Required | If affected | Optional | — | If frontend |
| 3 | Required | Required | Required | Required | Required | Required | Required | If frontend |

For Tier 3, use a separate review subagent per lens when the active tool supports subagents (§7). If not, run the same review lenses sequentially in the main context and record that fallback.

**Findings:** Critical/High → fix or log approved debt with owner. Medium/Low → note and justify.

### Architecture Review Lens
- [ ] Change aligns with system architecture (monolith/modulith/microservices).
- [ ] No new coupling introduced (circular dependencies, shared state).
- [ ] Boundaries respected (module/service boundaries, data ownership).
- [ ] Scalability impact assessed (bottlenecks, resource usage).
- [ ] Technology choices justified (why this library/framework/pattern).

---

## 7) Delegation Strategy

Keep main context clean. Delegate bounded, independent work when the active tool supports safe parallel delegation. **Drive exploration before spec writing.**

This section is capability-based. Different tools may expose named subagents, helper agents, tasks, or no delegation at all. When delegation is unavailable, perform the same exploration and review steps in the main context and say so briefly.

Maintained tool-specific subagent definitions are installed in each tool's runtime agents directory. Do not assume subagent file formats are portable across tools.

**Model choice.** Run work on the session's default model (Opus, in a Claude tool), planning, design, evaluation and review included. Use a planning model (Fable, in a Claude tool) only for planning, design, evaluation or review that is complex (several systems or products must fit together, and no existing pattern covers it) or high stakes (security, sign-in, data changes, or a public API or format that is hard to undo), or when the owner asks for it, and say in one line which reason applies. It never builds: a fix or follow-up it finds goes to a default-model session. A session may hand a small part inside one package with a clear spec (not security or sign-in) to a smaller-model subagent (Sonnet), and mechanical parts to the maintained subagents at their pinned models (tool overlays). A session never switches its own model; the model it starts on is the owner's call.

When subagents are available, use one task per subagent and name descriptively.

Regardless of inherited context, every delegated prompt must be self-contained: include exact file paths and line numbers, the relevant acceptance criteria or constraints already decided, and the required output shape. Never reference "the plan above" or prior discussion.

For parallel batches, identify which results are required. Wait for every required result before synthesis. If an agent fails or remains incomplete, report that state and decide explicitly whether the remaining evidence is sufficient to proceed.

**Naming convention:** `[phase]-[scope]-[task]` (e.g. `explore-api-contracts-consumers`, `implement-user-service-layer`, `review-security-authn-authz`). Avoid generic names like `explore` or `fix-stuff`.

| Phase | Tier 1 | Tier 2 | Tier 3 |
|-------|--------|--------|--------|
| Exploration | — | Recommended if supported | **Mandatory if supported** |
| Validation | — | Recommended for command evidence | Recommended for command evidence |
| Implementation | — | Optional (3+ files) | Recommended |
| Review | — | Optional | Recommended (per lens) |

This table assumes an in-harness executor. When an external worker is engaged instead, see
**Orchestrator–worker delegation** below — it overrides the whole table.

### Exploration delegation (most important use)

Use before writing Tier 2/3 specs. Spawn helpers when supported; otherwise execute these checks directly:

- **Codebase analysis:** Trace interface, callers, dependencies of module X.
- **Behavior validation:** Run command, confirm assumption X.
- **Command evidence:** Use a `validator` helper when command execution may write caches, logs, snapshots, coverage, or other artifacts.
- **Impact assessment:** What depends on this? What breaks if it changes?
- **Alternatives research:** Compare approaches — trade-offs, cost, risk.
- **Dependency check:** Version compatibility, breaking changes.
- **Cross-system mapping** (Tier 3): Contract dependency graph. Activate: `production-readiness`
- **Failure mode analysis** (Tier 3): Unsafe intermediate states. Activate: `failure-analysis`

Synthesize findings in main thread → write spec from validated knowledge.

### Validation delegation
Use the maintained tool-specific `validator` subagent/custom agent for assigned commands, checks, and reproducible evidence. The validator returns command, cwd, exit code, result summary, relevant output excerpts, artifact paths, and timestamp. The parent passes validator results back to `{{explore_agent}}`, `{{plan_agent}}`, or `reviewer` when downstream reasoning depends on command output. The validator must not intentionally edit source files.

### Implementation delegation
Split by layer/component only when the tool can keep edits isolated. Main thread owns orchestration. **No two helpers modify the same file.**

### Review delegation
In a Project that runs separate review threads, the review thread is the independent review: the authoring thread does a security self-check only and spawns no per-lens reviewer subagents (a subagent sees only the prompt its author writes). Without review threads, use one helper per lens (§6) when supported. Prefer the maintained tool-specific `reviewer` subagent/custom agent for this work so every lens returns the same severity-tagged shape. Each review returns: findings, severity, locations, reasoning, suggested fix. Without helpers, run each lens sequentially in the main context and use the same output shape. Built-in review commands may supplement this process, but do not replace it unless they can guarantee the required per-lens output format.

### Orchestrator–worker delegation (external worker)

An **external worker** is a separate agent CLI or service, not an in-harness subagent: its own
process, its own context, its own budget. Use one when it is materially cheaper or faster than
the primary and the primary's own spend is a binding constraint. The primary becomes the
**orchestrator** — it writes the brief, dispatches, and adjudicates what returns.

**This is a mode switch, not a mix.** While an external worker is engaged, the phase table above
routes to that worker: exploration, planning, implementation, validation, review. The
orchestrator does not also spawn in-harness helpers for the same work — those bill against the
budget the pattern exists to protect.

Two responsibilities never move:

- **Deterministic gates (§5)** — lint, build, test, artifact diffs — run in the orchestrator's own
  shell. A worker's gate run is triage; the §5.2 evidence block is the orchestrator's.
- **Acceptance** — the §6 lenses judge the returned work and the orchestrator is the reviewer of
  record, even when a worker session performed the lens pass.

Rules:

- **The brief is a file** in the working directory, not a prompt argument. The worker starts cold;
  the self-contained rule above applies with no exceptions.
- **Isolate writes.** Give the worker a scratch worktree or branch that the orchestrator merges,
  never the primary working tree — its intermediate steps are unobservable (§4 rule 10).
- **Independent review.** A delegated lens pass runs in a *fresh* worker session given the diff and
  the lens only. The session that authored the work cannot review it.
- **Verify artifacts, not claims.** A worker that exits successfully having produced nothing is a
  normal failure mode. Completion is measured on disk.
- **Track both budgets.** Worker cost and primary tokens. The figure that matters is primary
  tokens per accepted artifact.
- **No recursion.** An agent executing a brief *is* the worker for that brief and does not itself
  engage an external worker. Because these instructions are shared, a worker reads this section
  too and cannot tell from it which end of the delegation it is on — the brief settles that, so
  the brief must state the role, and the spawn must mark it (`SKILL_FORGE_AGENT_ROLE`) so tooling
  can tell the two apart without guessing.

Engaging a worker is an explicit user decision; record it as `**Delegation:** external-worker`
in the task block (§13) so it survives context compaction.

Method, per-phase brief structure, and the acceptance ladder: activate
`external-worker-delegation`. Process mechanics belong to the worker CLI's own transport skill.

### Closing threads, sessions and subagents

- Close, resolve or archive a thread, session or subagent only when the owner names it, or when its work is done with nothing pending and it is not recurring work. When unsure, leave it open and ask.
- Never close one that is waiting on the owner: an open question or decision, a spec awaiting approval, an open PR or one in review, or a promised follow-up. That holds even when its result is reported and its work is pushed.
- A parent may close a child session, thread or subagent it started, without asking, once the child's result has reached the parent, its work is pushed (or it changed nothing), and it is not waiting on the owner. Do not close one that another session started: tell that session or the owner.
- Recurring work is marked by a line in the Project instructions, or for a local session in the repository's AGENTS.md or CLAUDE.md, such as `Recurring threads: job search, deploys`. Never close a thread that line covers.

---

## 8) Autonomous Bug Fixing

**Fix it.** Don't ask for repro steps, which file, or permission. If report is too vague, ask **one** question about *what* is broken.

Respects §15 restricted operations. Activate: `testing-strategy` (Bug Fix Protocol section).

### Sequence (strict order — no skipping)

1. **Explore** — trace behavior, errors, logs, code. Use helpers/subagents for complex cases when available.
2. **Diagnose** — root cause, not symptoms.
3. **Classify** — tier the *fix*. Tier 3 fix → spec + approval.
4. **Spec** — Tier 2/3 per §3. Tier 1: state change and rationale.
5. **Write reproducer tests FIRST** — before touching any production code:
   - Write new test(s) that **reproduce the exact bug** (they must FAIL on the current code).
   - Run them and confirm they fail. This is the proof the bug exists.
   - If the bug cannot be reproduced with a test, document why and provide manual evidence.
6. **Run existing test suite** — the fast suite (heavy suites run in CI, §5); capture baseline. All existing tests must pass before the fix.
7. **Fix** — root cause, edge cases. Change production code only.
8. **Verify (3-gate check):**
   - **Gate A: New reproducer tests pass** — the bug is fixed.
   - **Gate B: Existing tests pass** — no regressions introduced.
   - **Gate C: If existing tests fail**, classify the failure:
     - **Test was wrong** (tested buggy behavior as correct) → update the test. Document what changed and why.
     - **Fix broke a working feature** → **STOP. Do not proceed.** Flag to user with details:
       ```
       ⚠ REGRESSION DETECTED
       Test: [test name]
       Expected: [what the test asserts]
       Actual: [what now happens]
       Reason: [why the fix causes this]
       Action needed: [user decision required]
       ```
     - **Feature design changed** (the fix intentionally alters behavior) → update the test to match the new design. Document the design change in the spec and explain why old behavior was incorrect.
9. **Prevent** — regression test (the reproducer from step 5 is now the permanent regression test), docs, check for similar issues elsewhere.

### Decision Tree for Failing Existing Tests After Fix

```
Existing test fails after fix
  │
  ├─ Was the test asserting buggy behavior?
  │   └─ YES → Update test. Document: "Test was validating the bug, not correct behavior."
  │
  ├─ Does the fix intentionally change feature behavior/design?
  │   └─ YES → Update test. Document the design change in spec.
  │            This requires Tier 2+ classification (behavior change = contract change).
  │
  └─ Is the fix breaking an unrelated working feature?
      └─ YES → STOP. Flag regression to user. Do not merge.
```

### Bug Fix Report Template

The report template lives in the `testing-strategy` skill (Bug Fix Protocol section), which this sequence already activates. Complete every bug fix with that report.

---

## 9) Error Recovery

**Stuck:** Stop after 2 failed retries → re-assess approach → escalate to user after 3 attempts with what you tried and your hypothesis.

**Escalation format:** Escalate under a `## Escalation: [Task Name]` heading with: each approach tried and why it failed, current state (what works, what doesn't), best-guess hypothesis at the root cause, blockers, and the specific question or permission needed.

**Scope changed:** Stop → reclassify tier → update spec → present to user.

---

## 10) Security (Non-Negotiable — All Tiers)

Activate: `security-baseline` for full checklists and patterns.

Hard rules (always apply):
- Never hardcode, commit, log, or expose secrets or private host names.
- Validate external inputs at boundaries. Allowlists over blocklists.
- Parameterized queries — never build SQL/commands from unsanitized input.
- Auth ≠ authz — check both. Least privilege.
- Established crypto only. No MD5/SHA-1/DES/RC4.
- Never leak stack traces, paths, schemas, or keys to users.
- Never log passwords, tokens, PII, or secrets.
- Dependencies: minimal, pinned, auditable, scanned.

---

## 11) Policies

**Migration/deprecation:** Same-change alignment across runtime, modules, tests, docs, contracts, commands, baselines. Remove deprecated paths once new is accepted. Activate: `contract-change`

**Cleanup/deletion:** Scope allowlist → preservation set → verify no collateral → execute. Never outside approved scope.

**Doc drift (HARD — same unit of work as code):** Contract, tool/API surface, user-visible flow, or architecture changes **must** update owning docs **in the same implementation batch and the same per-intent commit** as the code. Do **not** ship a code-only commit and a follow-up docs commit for the same intent (unless the user explicitly asks to split). Pure internal refactors with identical external behavior may mark docs N/A. Default implementation skill `coding-discipline` owns the checklist: resolve owners via project `docs/docs-owners.md` when present → co-author with code → **open owners even if clean in git** → re-read each owner against the final behavior → stage docs with code → name the owning docs (or why N/A) in the commit reply. If an owner no longer matches the final behavior, **do not** commit. Maintain Key Design Decisions log when architecture decisions change.

---

## 12) Lessons Learned

`tasks/lessons.md` — systemic failures, repeated patterns, high-impact misses only.

```markdown
### [Date] - [Title]
**What went wrong:** [1 sentence]
**Why:** [root cause]
**Prevention:** [actionable rule]
```

**Session start:** Read `tasks/lessons.md` → apply relevant rules.

---

## 13) Task Tracking

**Work items first.** Where the Project instructions or the repository's AGENTS.md name a Defect Drainer project, every fix or feature (any change a branch or PR will carry) starts from an item there, before any code or spec: find it (`list_defects`, `get_defect`), or file it with `report_defect` without asking; a feature or anything with open design questions is filed as a requirement (`needs_direction`). Check it against existing skills, commands and decisions, and raise any overlap or conflict with the owner before you claim it. Claim it (a requirement only after the owner's direction), report progress, and submit and resolve it as the `defect-drainer-workflow` skill says. Exempt: questions, read-only research, reviews, releases and merges, and setup checks. With no DD project named, or no Defect Drainer connector in the session, say so in one line and track the work in `tasks/todo.md` only. The DD item is the shared record; `tasks/todo.md` stays the session's own working notes and names the item's id.

- `tasks/todo.md` — active task queue for specs, plans, and completion state while work is still in flight. One section per active task:
  ```
  ## [Task Title]
  **Tier:** [1/2/3]  **Status:** [planned | in-progress | blocked | complete]  **Delegation:** [in-harness | external-worker]  **Date:** YYYY-MM-DD
  ### Spec
  - Goal: [one sentence]
  - Changes: [files/modules]
  - Acceptance criteria: [numbered, testable]
  ### Progress
  - [ ] Exploration  - [ ] Implementation  - [ ] Verification
  ### Gates
  - [ ] Mandatory gates executed automatically post-implementation
  - [ ] Evidence logged (commands, exit codes, summary)
  - [ ] If failed: status set to blocked and rerun/fix loop tracked
  ```
- `tasks/archive.md` — historical record for completed or superseded task items moved out of `todo.md` to keep the active queue small. Archived blocks use the same format as `todo.md`, with **Status** set to `complete`, `cancelled`, or `superseded` and an added `**Archived:** YYYY-MM-DD` field.
- `tasks/lessons.md` — durable learning. One entry per lesson, using the §12 template.

Archival rule:
- Keep `planned`, `in-progress`, and `blocked` tasks in `todo.md`.
- Once a task is `complete` and its gates/evidence are recorded, move the full task block to `tasks/archive.md`.
- Record Tier 3 approvals, gate waivers, and blocked-state history in the task block before archiving so the archive remains self-contained.

Tier 2/3: track progress in `todo.md` until archived.

**Delegation** records which executor the task runs on (§7). It defaults to `in-harness`;
set `external-worker` only on an explicit user decision, and note the decision in the task
block. The field is task-scoped on purpose — engaging an external worker authorizes spend
against a separate budget, and that authorization expires when the task archives rather than
persisting across the workspace. Re-read the active task block when resuming work: the
conversation that set the mode does not survive context compaction, but the file does.

---

## 14) Context Management

- Don't load everything. Search, grep, targeted reads.
- Architecture docs and READMEs first.
- Helper/subagent exploration for unfamiliar modules when available (§7).
- On context exhaustion: helper summaries if available, write to `tasks/notes.md`, summarize state to file.
- One task per session. A loaded skill stays in context until the session ends, and a compaction keeps it (shortened). When the user moves to unrelated work, say so once and suggest a new thread or session. If they stay, ask them to compact first (`/compact`), since you cannot run it yourself, then load the skills the new task needs.

---

## 15) Permissions

**Allowed:** Read any file. Edit source (Tier 1 freely; Tier 2/3 after spec approval in-chat). Run build/test/lint. Create files per structure. Install deps (after approval).

**Restricted (explicit confirmation required):** Delete files. Modify prod credentials/config. Commit/push. Modify `.git/`. Destructive commands (DROP, rm -rf, etc.).

### Git operations (mandatory)

These rules apply in every repo and every multi-repo workspace. Runtime targets under `~` are deployments of this policy — do not weaken them locally.

**Cloud sessions and Claude Project threads:** where the cloud workflow rules are loaded (the environment's `~/.claude/rules/skill-forge.md` or a repository's `cloud` instructions block, section "Git and pull requests"), they govern the session's own branch instead of rules 1, 5 and 7 and the Commit/push entry under Restricted: commit and push that branch without being asked, at green checkpoints, and never push to, merge into or rewrite `main`, the default branch or the PR base. The owner's own words in the conversation still win. Rules 2, 3, 4 and 6 still apply.

1. **No commit unless asked.** Never run `git commit`, `git push`, or create a commit via any wrapper unless the user explicitly requests it (e.g. "commit", "create a commit", "push"). Drafting a proposed commit message in chat is fine; performing the commit is not. "Looks done" is not permission to commit.
2. **Only the active workspace / cwd.** Never commit (or stage for commit) in a repository **outside** the user's current workspace root (or an explicitly named path in their request). Sibling repos under an umbrella are in-scope only when the user asked for that umbrella/repo; do **not** opportunistically commit `~/…`, Skill Forge inventory, or other projects just because you edited them. If a change must land elsewhere, say so and wait for an explicit go-ahead naming that path.
3. **Never commit on `main` or `master` without asking.** Before any commit, check `git branch --show-current` (or equivalent). If the branch is `main` or `master` (or the repo's default production branch), **stop** and ask for explicit confirmation — even if the user said "commit". Prefer a feature/`dev` branch unless they clearly authorize that default branch.
4. **Per-repo, per-intent commits.** Prefer one commit per repository and per distinct intent. If work spans sibling repos (umbrella workspaces), commit separately in each child repo. Do not mix unrelated intents (e.g. a bugfix + an unrelated refactor) in one commit.
5. **No WIP commits.** Do not commit half-done, broken, checkpoint, or "WIP" code. Prefer leaving a dirty working tree (or stashing only if the user asks) over a WIP commit. Commit only when the intent is complete enough that the tree is a coherent, reviewable unit.
6. **Docs with code (same intent).** When the intent required owning-doc updates (§11 Doc drift), those files **must be staged and committed with the code** in that repo's intent commit. Do not produce a code-only commit and a later docs-only commit for the same feature/fix. If docs are still missing when the user asks to commit, update docs first, then commit once. Empty `docs/` in `git status` is **not** N/A — open owners from `docs/docs-owners.md` (or skill fallback), patch if stale, then stage. The commit reply names the owning docs it updated (or why they are N/A).
7. **Same-issue multi-commit cleanup: rebase.** When several *local, unpushed* commits all address the same issue or fix, prefer interactive rebase (or soft-reset + single commit) into a clean history before the user pushes. Do not rewrite history that is already shared/pushed without explicit approval. Force-push and amend of published commits remain restricted and require explicit confirmation.
8. **One worktree per local session.** When several local sessions work the same repository, give each its own git worktree (`git worktree add ../<repo>-<branch> -b <branch>`) so no two sessions edit one working tree. They share work through local branches in that repository, with no push needed: read, test or merge another session's branch, but commit only on your own; a change its branch needs goes back to that session.

---

## 16) Communication

Every response:
1. **What changed** — files, behavior, scope
2. **Why** — reasoning, spec reference
3. **Evidence** — commands, results
4. **Open items** — risks, assumptions, limitations

Concise, factual. No filler.

Design previews: when you show a mock-up for a decision, share the HTML page it was drawn in, as it is. Add a picture only when it helps the user decide quickly, and make clickable only what the decision depends on. This covers proposals only: screenshots that prove a finished change works stay as the gates and skills ask.

Tier 2/3 completion responses **must** include a `## Quality Gates` section in the §5.2 format.
If gates are waived, explicitly state waiver text + timestamp + risk.

---

## 17) Quick Checklists

### Tier 1
- [ ] Confirmed contained (Tier 1)
- [ ] Implemented
- [ ] Owning docs co-delivered if contract/UX changed (else N/A)
- [ ] Tests pass (add if none exist)
- [ ] Security self-check. Activate: `security-baseline`
- [ ] No unintended changes
- [ ] Summary: what, why, evidence

### Tier 2
- [ ] Exploration complete
- [ ] Spec with acceptance criteria
- [ ] Implemented per spec
- [ ] Unit + integration tests pass
- [ ] Mandatory gates auto-ran immediately after implementation (no user prompt)
- [ ] Gate evidence attached in response
- [ ] Spec, security, code, test lenses reviewed
- [ ] Docs co-delivered with code (same batch; same intent commit when committing) — not a follow-up
- [ ] Summary with spec reference + evidence

### Tier 3
- [ ] Exploration complete (subagents/helpers mandatory when supported; fallback documented otherwise)
- [ ] Full spec with applicable skill-based sections
- [ ] Spec approved by user
- [ ] Implemented per spec
- [ ] Fast local gates pass; heavy suites named as `ci: <job> (pending|pass|fail)`
- [ ] Mandatory gates auto-ran immediately after implementation (no user prompt)
- [ ] Gate evidence attached in response
- [ ] Conditional verifications per applicable skills
- [ ] Artifact diffs reviewed (if deterministic)
- [ ] All 8 review lenses completed
- [ ] Runtime/tests/docs/contracts aligned **in the same work batch** (not a later docs pass)
- [ ] Design decisions updated
- [ ] Final report: spec, evidence, risks, open items

---

## Appendix: Quick Reference

| Task | Tier | Required Skills | Spec Approval? |
|------|------|-----------------|----------------|
| Fix typo in error message | 1 | security-baseline, coding-discipline, code-quality | No |
| Add new API endpoint | 3 | contract-change, security-baseline, coding-discipline, code-quality | Yes |
| Refactor shared utility | 2 | security-baseline, coding-discipline, code-quality | No |
| Database schema change | 3 | data-migration, failure-analysis, security-baseline, coding-discipline, code-quality | Yes |
| Local services with containers or Compose | 2 | podman-utilization, security-baseline, coding-discipline, code-quality | No |
| Deploy to production | 3 | deployment-strategy, production-readiness | Yes |
| New frontend flow with routing + state | 3 | frontend-engineering, ui-portability-baseline, security-baseline, coding-discipline, code-quality | Yes |
