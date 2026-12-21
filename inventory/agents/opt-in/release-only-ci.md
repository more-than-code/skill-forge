## Release-only CI (opt-in rule)

CI gates run only on the release path; each merge into `dev` is gated on a machine.

- Workflows run their gates on a pull request from `dev` into `main`, on a push to `main` and on `workflow_dispatch`, never on pull requests into `dev`. Nothing is required on `dev`; keep the job names `main`'s ruleset requires. Public repos use GitHub-hosted runners only.
- The gates before a dev merge are the ones the repo's path map selects for the change against `origin/dev`, with the same map and pinned kit action CI uses (skill `ci-gates`). The repo's AGENTS.md "Merging into dev" lists the exact commands.
- Author: merge the latest `origin/dev` into the branch and run those gates before opening the PR.
- Merge: an independent review thread, never the author, merges the PR into the latest `origin/dev` on its own machine, runs the gates and merges only if all pass; if `dev` moves first, it merges `dev` in and runs them again. It never rebases a pushed branch.
- Release: the release PR (`dev` into `main`) runs CI once on the combined diff. A red release run means a dev merge skipped the gates: fix that on `dev` first.
- A required check on a `dev` ruleset can't be removed from a thread: give the owner the ruleset's settings link.
