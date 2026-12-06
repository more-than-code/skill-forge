---
name: product-gap-review
description: Find the everyday features a product is missing or makes awkward, judged against what users of its category expect from products they already know, and give the owner a short ranked must-have and nice-to-have list with proof for each gap, building nothing. Walks every object, field and state, compares the UI with the API, MCP and CLI, and confirms each gap in code and on a running copy. Activate when a basic feature turns out to be missing ("there's no way to resolve a bug by hand"), before a launch or opening a product to more users, after API- or MCP-first work while the UI lagged, or when the owner asks what is missing or what users would expect, even without naming this skill. Not for reviewing a code change (review-checklist), visual style (quiet-ui-style-guide, design-critique), competitor positioning (product-competitive-brief) or matching two clients (product-parity).
---

# Product gap review

Find capabilities that users of a product's category take for granted and that this product lacks
or makes awkward. It is not a code review and not a visual design review. The output is a short
ranked list for the owner, who decides what to build; the review itself builds nothing.

Why a fixed method: missing basics are usually found by accident, one at a time, long after
launch. Walking every object, field and state against named reference products finds them in one
pass. Observed once (2026-12-06, an issue-tracker console): a single run found a dozen gaps, among
them no manual resolve, no way to add a note and a list that opened on every status, all of which
had been missed for weeks.

## Inputs

- The UI code on the branch users will get, and a way to run it with seed data.
- The product's other surfaces: the API route table, MCP tools, CLI commands.
- The open backlog and recent PRs, to avoid filing duplicates.
- The owner's scope rule (for example "keep it simple, only necessary features"). Ask for it if
  you don't know it; it decides the ranking in step 10.

## Steps

1. **Name the category and the reference products.** One sentence ("an issue tracker with an
   agent runner"), then two or three products its users already know (for a tracker: Linear,
   Jira, GitHub Issues). Expectations come from these, not from taste.
2. **Inventory the objects.** List each thing a user manages (item, job, member, invite,
   project, token). For each, list its fields and states from the data model, not from the
   screens: the screens are what you are checking.
3. **Run the field and state matrix.** For every field and every state transition ask:
   - Can a person set it when creating the object?
   - Can they see it in the list and in the detail?
   - Can they change it later, in the UI?
   - Can they change it where they see it (in place), or only through a separate form?
   - Can they do it to many objects at once?
   A "no" to the third question is nearly always a real gap: a status nothing can set by hand, a
   kind the list filters on but nobody can choose, notes that are shown but not writable.
4. **Compare surfaces.** List what the API, MCP or CLI can do to each object and tick what the
   UI can do. Anything another surface can do and the UI can't is a candidate. This usually finds
   the most gaps for the least effort: products built agent-first grow their MCP faster than
   their UI. Check the reverse too (UI-only actions an agent can't do).
5. **Find read-only and orphaned values.** Search the UI for values it shows or filters on but
   never writes, menu options no action produces, and server fields the UI never sends. Each is
   a gap or dead UI.
6. **Check the defaults.** Open each list as a first-time user. Does the default view answer
   "what needs me now"? Are finished things hidden by default? Does a count mean what a user
   would assume?
7. **Walk the category checklist.** For a tracker-like product:
   - Lists: default view, filters that combine, search scope, sort, state kept in the URL, bulk
     actions, paging.
   - Detail: every field editable, comments, history of who changed what, a link to copy, next
     and previous.
   - Create: the fields a user expects up front (title, kind, priority, assignee).
   - Notifications: what happens to things I own or reported, in the app and outside it.
   - People and access: invite, change role, remove, leave, transfer.
   - Keyboard and phone: the main task works with each. For a deeper phone check use
     `phone-usability` if it is installed.
   - States: empty, loading, error, refused, and a destructive action's confirm and undo.
   Swap the list for the category's own: a deploy tool expects rollback, logs, history, alerts;
   a study app expects review queues, progress, streaks.
8. **Confirm each candidate twice.** Once in the code (the control and its API call are absent)
   and once on a running copy with seed data, at desktop and phone width. Drop anything that
   exists under another name. Record the file and line, the route, or the screenshot that
   proves it.
9. **Remove duplicates.** Check the open backlog and recent PRs. Note a related item instead of
   filing again.
10. **Rank.** Two questions per gap: how often does the task come up in daily use, and is there
    a workaround a normal user would find inside the UI? Must-have: frequent, with no workaround.
    Nice-to-have: rare, or a workaround of a few clicks exists. Apply the owner's scope rule
    last: under "only necessary features", bulk actions, shortcuts and email stay nice-to-have
    until real use asks for them.
11. **Report and file.** Give the list in the shape below. File the must-haves in the product's
    tracker as items that need the owner's direction (with `defect-drainer-workflow` when the
    tracker is Defect Drainer). Start no build.

## Rules

- Expectations come from the named reference products, never from the reviewer's preference.
- Every gap carries proof: a file and line, a route, or a screenshot.
- A gap is a missing or awkward capability. Bugs, styling and copy go to their own reviews.
- Don't propose a design. Say what the user can't do and what they expect to be able to do; the
  design comes later, from the owner's choice.
- Keep the must-have list to three to five items. A long list is not read.
- The owner decides. The review never starts the build.

## Output

```
Category: <one sentence>. Reference products: <two or three>.
Must-have
1. <what the user can't do>: <evidence>. <tracker id>
Nice-to-have
- <gap>: <evidence>
Already filed: <ids, one line>
Recommendation: <one or two sentences>
```
