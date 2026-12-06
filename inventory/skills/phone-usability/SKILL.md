---
name: phone-usability
description: Make a web app work well on phone screens, in two modes that share one rulebook - Design mode while specifying or building a page or component (pick the overlay from the boundary table, name each table's title column, keep one width check, accept with the measuring script before the PR), and Review mode for checking or repairing pages that already exist (run the real app with long realistic data at 390x844, measure sideways scroll, tap targets under 44 px, overlays leaving the screen and small form text, rank, fix by pattern, write a spec a phone reader can follow). Activate when building or reviewing a console, dashboard or work tool that people use on phones, when the owner reports a phone annoyance or asks whether the app "works on a phone", or before merging UI changes that add menus, dialogs or tables, even if nobody says "phone usability". Not for visual style in general (quiet-ui-style-guide), a full accessibility audit (accessibility-review) or public landing pages (landing-page).
---

# Phone usability

Two modes, one rulebook. Read [RULES.md](RULES.md) first in either mode: it holds the width
boundary, the overlay table, the rules and the build lessons, so a rule changes in one place.

- **Building or specifying something new** (a page, a component, a menu, a dialog, a table):
  use **Design mode**.
- **Checking or repairing what exists** (pages built before the rules, a phone complaint, a
  review before merge): use **Review mode**.

Why this exists: phone problems repeat across products (popovers off the screen, tables that
scroll sideways, 28 px buttons, iOS zooming into a field), and each project otherwise works the
rules out again. Observed once (2026-12-06, an ops console): a single review found every page
affected by the same five patterns, and fixing the five shared components fixed them all.

## The measuring script

`scripts/phone-measure.mjs` loads each URL at a phone viewport (390x844, touch, 2x) and reports:
the page scrolling sideways, elements that scroll sideways inside themselves, links, buttons
and fields under 44 px, open overlays whose box leaves the viewport, and form fields with text
under 16 px. It exits 1 when anything is found. It needs Playwright in the project.

```bash
# <skill-dir> is wherever this skill is installed in the project or profile you work in.
node <skill-dir>/scripts/phone-measure.mjs http://localhost:5173/ http://localhost:5173/items
node <skill-dir>/scripts/phone-measure.mjs --json --shots phone-shots/ --storage auth.json <url>...
```

Overlays are measured only when open, so for menus and dialogs import `measure(page)` from the
script into a test of your own that opens each one first. Inline links in running text are
exempt from the size check, as WCAG 2.5.8 allows; `--ignore <selector>` leaves out anything
else that must stay small, with the reason written next to it.

## Design mode

While writing the spec or building the page:

1. **Choose each overlay from the table** in RULES.md section 2. Name the choice in the spec
   ("row actions: bottom sheet on phone, dropdown when wide").
2. **Name the title column of every table** and say where sorting goes when the headers
   disappear.
3. **Reuse the shared pieces**: the one sheet component, the one boundary helper, the one phone
   stylesheet block. If they don't exist yet, build them once, first, and route every overlay
   through them.
4. **Check the keyboard case** for every form: which button must stay visible, and how.
5. **Accept with numbers before the PR**: run the script on every changed page and on each new
   overlay opened; zero sideways scroll, zero targets under 44 px, and wide-screen screenshots
   unchanged. Put the script output in the PR.

## Review mode

1. **Run the real app with realistic data, not empty states.** Seed long names, long emails,
   long commands and ids, several rows per table, an offline or failed item, and enough
   notifications to scroll. Most phone problems only show with long content.
2. **Use one fixed phone viewport** (390x844, touch on) and screenshot at 2x. Capture every page
   top to bottom, then every overlay: each menu, popover, select, dialog, drawer and toast.
3. **Measure, don't eyeball.** Run the script on every page and with each overlay open.
4. **Look at each screenshot** for what a script cannot see: text cut with "…", content hidden
   behind hover, wrapped dates and names, how much of the first screen is chrome, what the
   keyboard would cover.
5. **Rank by how often it hurts**: things on every page first (header, navigation, tap size),
   then the main lists, then dialogs, then rare pages.
6. **Turn findings into a few rules, not a list of one-off fixes.** Map each finding to a rule
   in RULES.md and to the one shared component or stylesheet block that carries it. Fixing by
   pattern is what stops pages drifting back.
7. **Show before and proposed side by side** at the same viewport, as a throwaway mock-up on the
   real app. Keep the mock-up out of the spec PR.
8. **Write the spec for a phone reader**: recommendation first, a ranked table, one image per
   pattern, at most three decisions with a recommended answer each. Say what is already fine
   and leave it alone.
9. **Accept with numbers**: no sideways scroll at the phone viewport, every tap target at least
   44 px (script output), every column and action reachable, wide screens unchanged.

Treat the owner's one or two examples as samples of a class, not the whole list.

## Reviewer checklist

Use it on any PR that changes UI, in either mode:

- [ ] Phone-viewport screenshots of every changed page and overlay, light and dark.
- [ ] Script output in the PR: no sideways scroll, zero targets under 44 px on changed pages.
- [ ] The longest realistic name, email and command were in the test data.
- [ ] With the keyboard open, the primary button is still visible.
- [ ] Each new overlay follows the RULES.md table and uses the shared sheet or drawer.
- [ ] One width boundary: no new media query with a different value.
- [ ] Wide-screen screenshots unchanged.
