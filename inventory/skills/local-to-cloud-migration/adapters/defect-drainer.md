# Adapter: Defect Drainer as the tracker

Fills the core's **tracker** role: where the open ledger items from step 2 are logged. Read it
with the core [SKILL.md](../SKILL.md). GitHub Issues, Jira, Linear and the like work the same
way: search the owning product's tracker first, then log one item per still-real entry.

- **Which project**: the owning product's Defect Drainer project, as its cloud workspace's
  instructions or the repo's `AGENTS.md` name it. Never file another product's item there.
- **Find before filing** (step 2): `list_defects` for the project, and read any similar open item
  with `get_defect`. An entry already covered is reported as skipped, with the item's id.
- **Log** (step 3): `report_defect`, one item per confirmed line; a feature or anything with open questions is filed as a requirement
  (`needs_direction`). The `defect-drainer-workflow` skill covers the calls.
- **Check from the cloud** (step 4): each item is listed with the id the plan line recorded.
- Item text is shown to the organisation's members: the secrets scan runs on it first, and it
  holds no paths from the machine.
