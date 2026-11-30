---
name: migration-deprecation
description: >
  Retired: use contract-change for contract migrations and deprecation.
---

# Migration & Deprecation (retired)

Retired on 2026-12-01. Use the `contract-change` skill: it covers everything this skill did
(expand-contract, same-change alignment, monitoring the old path, removing it) together with
versioning. Replace `migration-deprecation` with `contract-change` in your `skill-forge.json`.
