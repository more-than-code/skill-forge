---
name: product-completeness
description: Make sure a product has the everyday capabilities users of its category expect from products they already know, in two modes that share one checklist - Design mode while specifying or building a feature or product (inventory what users manage, let them set, see, change in place and change many at once, keep the UI level with the API, MCP and CLI, meet the category's basics), and Review mode for finding what an existing product is missing (confirm each gap in code and on a running copy, rank, file must-haves, build nothing). Activate when designing a new object, page or feature, when a basic feature turns out to be missing, before a launch, after API- or MCP-first work while the UI lagged, or when the owner asks what is missing or what users would expect, even without naming this skill. Not for reviewing a code change (review-checklist), visual style (quiet-ui-style-guide), competitor positioning (product-competitive-brief) or matching two clients (product-parity).
---

# Product completeness

Two modes, one checklist. Read [CHECKLIST.md](CHECKLIST.md) first in either mode: it holds the
reference products, the object inventory, the capability matrix, surface parity, defaults and
the category basics, so an expectation changes in one place.

- **Designing or building** a product, object, page or feature: use **Design mode**.
- **Finding what an existing product is missing**: use **Review mode**.

Why this exists: missing basics are usually found by accident, one at a time, long after launch.
Building to a fixed checklist prevents most of them, and walking it once over a finished product
finds the rest in one pass. Observed once (2026-12-06, an issue-tracker console): a single review
found a dozen gaps, among them no manual resolve, no way to add a note and a list that opened on
every status, all missed for weeks.

The owner's scope rule (for example "keep it simple, only necessary features") governs both modes.
Ask for it if you don't know it. Under such a rule, bulk actions, shortcuts and email stay out
until real use asks for them; the matrix's first three questions still apply.

## Design mode

While writing the spec or building:

1. **Name the category and reference products** (CHECKLIST.md section 1) in the spec.
2. **Inventory the objects** the feature adds or touches, with their fields and states.
3. **Answer the capability matrix in the spec** for each field and state: where it is set, where
   it is seen, how it is changed, whether in place, whether in bulk. A "not in this version"
   answer is fine when it is written down and fits the scope rule; a silent gap is not.
4. **Keep the surfaces level.** When the feature adds an API route, MCP tool or CLI command, the
   UI gets the same capability in the same PR or a filed follow-up, and the reverse.
5. **Set the defaults** (section 5) and **meet the category basics** (section 6) that the feature
   touches: a new list gets a default view, filters and an empty state; a new object gets edit,
   history and a link.
6. **Before the PR**, tick the matrix for what changed and put it in the PR description.

## Review mode

Inputs: the UI code on the branch users will get and a way to run it with seed data; the API
route table, MCP tools and CLI commands; the open backlog and recent PRs; the scope rule.

1. **Name the category and reference products.**
2. **Inventory the objects** from the data model, not from the screens: the screens are what you
   are checking.
3. **Run the capability matrix** on every field and state. A "no" to "can they change it later"
   is nearly always a real gap.
4. **Compare surfaces.** This usually finds the most gaps for the least effort.
5. **Find read-only and orphaned values**: shown or filtered but never written, menu options no
   action produces, server fields the UI never sends.
6. **Check the defaults** as a first-time user.
7. **Walk the category basics.**
8. **Confirm each candidate twice**: once in the code (the control and its API call are absent)
   and once on a running copy with seed data, at desktop and phone width. Drop anything that
   exists under another name. Record the file and line, route or screenshot that proves it.
9. **Remove duplicates** against the open backlog and recent PRs; note related items instead.
10. **Rank.** How often does the task come up in daily use, and is there a workaround a normal
    user would find inside the UI? Must-have: frequent, no workaround. Nice-to-have: rare, or a
    few-click workaround exists. Apply the scope rule last.
11. **Report and file.** Use the shape below. File the must-haves in the product's tracker as
    items needing the owner's direction (with `defect-drainer-workflow` when the tracker is
    Defect Drainer). Start no build.

### Review rules

- Every gap carries proof: a file and line, a route, or a screenshot.
- A gap is a missing or awkward capability. Bugs, styling and copy go to their own reviews.
- Don't propose a design. Say what the user can't do and what they expect to be able to do.
- Keep the must-have list to three to five items. A long list is not read.
- The owner decides. The review never starts the build.

### Output

```
Category: <one sentence>. Reference products: <two or three>.
Must-have
1. <what the user can't do>: <evidence>. <tracker id>
Nice-to-have
- <gap>: <evidence>
Already filed: <ids, one line>
Recommendation: <one or two sentences>
```
