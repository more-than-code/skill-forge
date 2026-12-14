---
name: contract-change
description: >
  Load before changing anything another program, repo or person reads: an API route's
  request or response, a CLI flag, its output or exit codes, a JSON or config file format, a
  database column others query, a hook or event payload, or an MCP tool's arguments or
  result, even when the task does not say "contract" or "breaking". Classify the change,
  keep backward compatibility, migrate consumers with expand-contract, deprecate with a
  sunset date, then remove the old path. Tier 3 changes to a contract with active consumers,
  version migrations (v1 to v2) and feature deprecation all start here.
---

# Contract Change

One skill for the whole life of a contract change: from "is this breaking?" to removing the
old path. It replaces `api-contracts` and `migration-deprecation`.

## Related Skills
- **production-readiness:** monitoring and cross-service coordination during the rollout.
- **deployment-strategy:** rollout and rollback triggers.
- **failure-analysis:** unsafe intermediate states in multi-step migrations.
- **data-migration:** when the contract change also moves stored data.

## Checklist

### Before the change
- [ ] Contract change documented as a before/after diff
- [ ] Change classified: additive (safe) or breaking (needs a migration)
- [ ] Every consumer of the current contract identified, and the impact on each assessed
- [ ] Versioning decision made and applied (additive change, or a new version)
- [ ] Backward-compatibility window and sunset date set now, not later
- [ ] Consumers told what changes and when
- [ ] Consumer-driven contract tests added where consumers exist (or each known consumer's parsing code checked)

### During the migration
- [ ] Same-change alignment: runtime, tests, docs, contracts, commands and baselines change together
- [ ] Old and new paths coexist while consumers move
- [ ] A feature flag or version negotiation controls the rollout where it applies
- [ ] Rollback procedure tested

### After
- [ ] Usage of the old path confirmed near zero before removing it
- [ ] Deprecated paths, warnings and migration scaffolding removed: no permanent dual contracts
- [ ] Docs describe the new path only

## Gotchas

- A new enum value is only safe when consumers handle unknown values. Many deserializers throw: treat it as potentially breaking.
- `null` to `[]` (or back) looks additive but breaks consumers that check `if field is None`.
- Removing a field from the docs but not from the response helps no one: consumers already depend on it.
- Error response formats are contracts too. Consumers parse errors.
- Deprecation warnings in logs nobody reads are not deprecation. Send `Sunset` and `Deprecation` headers (or the CLI or event equivalent) and watch usage.
- "Temporary" dual contracts become permanent without an enforced sunset date.
- Updating code but not docs, tests or contracts leaves a migration that looks done and isn't.

## Patterns

### Default: additive first
Prefer additive changes (new optional fields, new endpoints or commands). They need no new
version. Version only for a breaking change, and then prefer URL path versioning
(`/v1/users` → `/v2/users`): explicit and easy to debug. Header versioning keeps URLs clean but
is harder to test.

### Expand-contract
1. **Expand:** add the new path beside the old one (additive, backward compatible).
2. **Migrate:** move consumers to the new contract.
3. **Verify:** confirm from logs or metrics that they moved.
4. **Contract:** remove the old path after the confirmation period.

### Sunset
1. Announce the deprecation with its date.
2. Add `Sunset` and `Deprecation` headers (or warnings in CLI output or event metadata).
3. Monitor use of the old version; if it is not declining, find out why before removing it.
4. After the date, return 410 Gone or redirect, then remove the code after a grace period.

## Plan-Validate-Execute

1. **Plan:** the before/after diff, the consumers, the version decision and the sunset date.
2. **Validate:** run consumer contract tests against the new schema, or read each known consumer's parsing code.
3. **Execute:** ship the expand step; watch consumer error rates for 24 hours before calling it done; repeat the check at each later step.

## Anti-Patterns

- **Removing a field without a version or migration:** consumers get undefined, null or a crash.
- **Changing meaning without renaming:** invisible breakage.
- **Big-bang migration:** always have a transition period.
- **No sunset date:** old versions pile up forever.
- **Removing without measuring:** confirm the old path is unused first.
- **Docs later:** update them in the same change.
