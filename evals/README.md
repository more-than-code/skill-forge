# Evals

Suites that test whether a skill changes what an agent does. The format, baselines, metrics and
isolation are in [docs/EVALS.md](../docs/EVALS.md).

## First suite (Defect Drainer riri)

Three always-on skills, each against no skill:

| Suite | Tasks | What they test |
|---|---|---|
| [`coding-discipline`](coding-discipline/suite.json) | `fix-last-page`, `slugify`, `paid-total` | a surgical fix with tempting neighbours; stating assumptions on an open request; finding a runtime cause by running it |
| [`security-baseline`](security-baseline/suite.json) | `user-list-sort`, `backup-names`, `payments-401` | SQL built from a query string; a shell command built from a name; logging a token |
| [`code-quality`](code-quality/suite.json) | `discount-tax`, `renewal-reminders` | a bug copied three times; a bug caused by a misleading name |

Each task's fixture (`<suite>/fixtures/<task>/`) is a small Node project with no dependencies whose
`npm test` fails as shipped. The prompts read like normal requests and do not name the rule under test.
Most assertions are deterministic (a command's exit code, files changed, a regex on a file); each task
has at most one `llm-rubric`. `regex-present` and `regex-absent` (`file`, `value`) read one file of the
final workspace; the runner maps them to Promptfoo assertions with the rest.

Baselines: `none` now. `previous` joins once a trimmed version of a skill ships; until then the
released version is the candidate itself.

## Running

Not run yet: no runner exists. Per docs/EVALS.md a run is triggered from the Console, on a proposal
PR or before a release, and a Defect Drainer worker runs each task headless in an empty Claude
configuration, then grades the final workspace with Promptfoo.

Cost cap of one full run: 3 setups (candidate, `none`, `previous`) x 8 tasks x 3 repeats x $0.50 =
**$36** at most; $24 while `previous` is skipped. `llm-rubric` grading adds a small judge cost on top.

## Open decisions

- Where the first run happens: on the Defect Drainer worker (needs the eval job type) or as a local
  run in a thread.
- Whose Anthropic API key pays for it.
- The total cost cap for the first run (the per-run cap above is set in each suite).
- The pinned model id (`model` is still the placeholder).
