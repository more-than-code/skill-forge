---
name: phone-usability
description: >
  Make web pages work on a phone screen, in two modes that share one rulebook. Design mode,
  while specifying or building a page or component: choose each overlay from the boundary
  table, name each table's title column, keep one width boundary, and accept with the
  measuring script before the PR. Review mode, for pages that already exist: run the real
  app with long realistic data at 390x844, measure sideways scroll, tap targets under 44 px,
  form text under 16 px, clipped content and overlays leaving the screen, rank the findings
  by pattern, and propose fixes in shared components. Activate when the owner asks whether a
  console, dashboard, work tool, site or docs page "works on a phone" or on mobile, reports
  a phone annoyance (a menu off the screen, tabs that scroll or are cut off, a table that
  scrolls sideways, tiny buttons, iOS zooming into a field), works mostly from a phone, or when building or reviewing web UI
  that adds menus, dialogs, tables, forms or a header, even if nobody says "phone
  usability". Not for native or Flutter apps, a full accessibility audit
  (accessibility-review), visual style (quiet-ui-style-guide), what a landing page says and
  in which order (landing-page), or load speed on mobile networks (performance-analysis).
---

# Phone usability

Two modes, one rulebook. Read [RULES.md](RULES.md) in either mode: it holds the width
boundary, the overlay table, the rules, the numbers and the build lessons, so a rule changes
in one place.

| You are | Use |
|---|---|
| Specifying or building something new: a page, a component, a menu, a dialog, a table, a form | **Design mode** |
| Checking or repairing what exists: a phone complaint, pages built before the rules, a review before merge | **Review mode** |

Why it exists: phone problems repeat across products and come from a few shared pieces, so
fixing pages one by one never ends. Two dated observations, each one product, to show the
mechanism (measure your own):

- 2026-12-06, an ops console: every page was hit by the same five patterns; fixing five shared
  components fixed them all.
- 2026-12-06, a usage console built on a component library, seeded with long names: 155
  measured failures on 9 pages came from 6 places (the header row, the library's table wrapper,
  and the library's default button, input, select and link sizes). With short test names the
  header failure did not show at all.

## The measuring script

`scripts/phone-measure.mjs` opens each URL at a phone viewport (390x844, touch, 2x) and
reports, per page and then ranked by how many pages share a pattern:

- **Failures** (exit code 1): the page scrolls sideways (with the elements that cause it); an
  element scrolls sideways inside itself (code blocks are allowed); a tab row that scrolls
  sideways (a `[role=tablist]`, or a box such as a `<nav>` that holds only links or buttons:
  rule C2 wants the tabs that fit and a More tab); a bottom tab bar with more than 5 tabs; a
  link, button or field under 44 px; form text under 16 px; an open overlay whose box leaves the screen; a
  viewport tag that is missing or forbids zoom.
- **Checks** (never fail; you decide): text cut with "…", text or a control clipped by its box,
  tooltip-only text, text under 12 px (also inside scaled drawings), `vh` heights, bars taking
  over a quarter of the first screen, pages over 8 screens tall.

Findings on the same component are one pattern, named by the component (`button[button]`,
`td[table-cell] a`), because the fix is one change there.

```bash
# <skill-dir> is where this skill is installed in the project or profile you work in.
# Run it from the project being measured: it uses that project's Playwright (or a global one).
node <skill-dir>/scripts/phone-measure.mjs http://localhost:5173/ http://localhost:5173/items
node <skill-dir>/scripts/phone-measure.mjs --shots phone-shots/ --storage auth.json <url>...
node <skill-dir>/scripts/phone-measure.mjs --click 'button[aria-label="Account"]' <url>   # measure with a menu open
node <skill-dir>/scripts/phone-measure.mjs --width 320 --height 568 <url>...             # small-phone pass
```

Options: `--storage <file>` a Playwright storageState file for a signed-in session;
`--shots <dir>` first-screen and full-page screenshots per URL; `--scheme dark`;
`--click <selector>` (repeatable) to open an overlay before measuring; `--json`; `--all` to
list every finding instead of one line per pattern. Two options record a decision, so write
the reason where you use them: `--ignore <selector>` leaves a target out of the size check,
and `--allow-scroll <selector>` lets an element scroll sideways inside itself (a wide
diagram). Links inside a sentence are exempt from the size check, as WCAG 2.5.8 allows; a
link that is a row's title or sits among chips is not.

For a flow of several steps (open a sheet, then a dialog), write a short Playwright test of
your own and call `measure(page)` from the script at each step.

What the script cannot see, and you check on the screenshots: what the first screen spends
on chrome, whether a header wraps onto several rows, dates and names wrapping badly, what
the keyboard would cover, and whether a cut diagram still makes sense.

## Before either mode: a phone-sized app with real data

1. **Run the real app, not a mock-up or empty states.** Seed through the app's own API or UI
   (a signed-in browser session can call the same API the pages call), never by editing the
   database by hand, so the data is shaped as the app shapes it.
2. **Seed long.** The longest name the product allows for every user-named thing (account,
   organisation, project, repository, label), a long email, a long command or id, several
   rows in every table, one failed or offline item, enough notifications to scroll. Phone
   problems are mostly long-content problems.
3. **Save the signed-in session** to a storageState file and pass it with `--storage`. Keep
   the file out of the repository: it holds a session.
4. **List every page and every overlay** (menu, popover, select, dialog, drawer, toast)
   before measuring, so none is skipped. "This app has no overlays" is a valid answer; write
   it down.

## Design mode

While writing the spec or building:

1. **Choose each overlay from the table** in RULES.md section 2 and name the choice in the
   spec ("row actions: bottom sheet on a phone, dropdown when wide").
2. **Name the title column of every table**, list which columns a phone row shows, and say
   where sorting goes when the headers disappear.
3. **Say what each header row holds on a phone** and what moves behind the account menu.
   **List the top-level places** and which ones the bottom tab bar shows: all of them up to
   5, otherwise the first 4 and More, with the rest in its sheet (RULES.md C2).
4. **Reuse the shared pieces**: the one sheet component, the one boundary helper, the one
   phone block in the stylesheet, the shared button, input, select and table. If one does not
   exist yet, find out where it belongs before building it. When the project takes its shell
   from a shared kit (its `AGENTS.md` names one, or `product-family-stack` applies), the piece
   is built in the kit, never in the product: file it as the kit's work item and wait for its
   release. Otherwise build it first, in one place, and route everything through it.
5. **Test with the longest names** (step 2 above) before calling a layout done.
6. **Check the keyboard case** for every form: at 390x500 (a phone with the keyboard open),
   the field being typed in and the primary button are both visible or one scroll away.
7. **Accept with numbers before the PR**: the script on every changed page and with each new
   overlay open reports zero failures at 390x844 and no sideways scroll at 320 wide; each
   check is fixed or answered in a line; screenshots at 1280 wide are the same before and
   after on pages that were not meant to change. Put the script's ranked output in the PR.

## Review mode

1. **Prepare** as above. Treat the owner's one or two examples as samples of a class, not the
   whole list.
2. **Measure every page**, and every overlay open, at 390x844 with `--shots`. Run a second
   pass at 320 wide and read only the sideways-scroll lines.
3. **Look at every screenshot** for what the script cannot see (listed above).
4. **Rank.** First by what it costs the person, then by how many pages have it (the script's
   ranked list):
   - **Blocks**: content or an action cannot be reached. The page scrolls sideways, a control
     is off the screen or clipped, a table's action column is out of sight, an overlay leaves
     the screen, zoom is forbidden.
   - **Slows**: every use costs effort. Targets under 44 px, iOS zooming into a field, a
     table read by scrolling sideways, a header that takes the first screen, a long page with
     no way back to the navigation.
   - **Polish**: cut text that can be read elsewhere, small text in a drawing, tooltip-only
     hints.
5. **Map each pattern to one rule in RULES.md and to the one shared place that carries the
   fix** (a component, a stylesheet block, a layout). A finding with no shared place is a
   one-off: say so. Fixing by pattern is what stops pages drifting back. When the project
   takes that piece from a shared kit, the shared place is the kit: the fix is the kit's work
   item, not an edit to the product's copy.
6. **Say what is already fine** and leave it alone.
7. **Report** in the format below. When the owner will decide from the report, add a before
   and proposed image per pattern at the same viewport, built as a throwaway mock-up on the
   real app and kept out of the PR, and ask at most three decisions, each with a recommended
   answer.
8. **After the fix, measure again** on the same pages with the same data, and accept with the
   numbers of Design mode step 7.

### Report format

Written for someone reading on a phone: the recommendation first, short rows, one image per
pattern.

```markdown
**Recommendation:** <one sentence: what to fix first and why>

Measured <N> pages at 390x844 with <what data>: <F> failures in <P> patterns, <C> checks.

| # | Level | Problem | Pages | Rule | Fix, in one place |
|---|---|---|---|---|---|
| 1 | Blocks | The page scrolls sideways: the account row does not wrap | 9 of 9 | A1, C1 | Layout header: one row, name truncates, the rest behind the account menu |

Already fine: <what needs no change>.
Not checked: <pages, overlays or states left out, and why>.
```

## Reviewer checklist

On any PR that changes web UI, in either mode:

- [ ] Script output in the PR: zero failures on changed pages at 390x844, no sideways scroll
      at 320 wide, every check answered.
- [ ] Phone screenshots of every changed page and overlay, light and dark.
- [ ] The longest realistic name, email and command were in the test data.
- [ ] Each new overlay follows the RULES.md table and uses the shared sheet or drawer.
- [ ] No tab or navigation row scrolls sideways; a phone's top-level places are in a bottom
      tab bar of at most 5 tabs, with More past that.
- [ ] Each table has a named title column and a phone row; no column or action is out of
      reach.
- [ ] One width boundary: no new media query with a different value.
- [ ] At 390x500, the primary button of each form is still reachable.
- [ ] Every `--ignore` and `--allow-scroll` has its reason next to it.
- [ ] Screenshots at 1280 wide are unchanged where no change was meant.

## Related skills

- `quiet-ui-style-guide`: the look of a work tool. Its target-size and reflow lines point
  here for phones.
- `accessibility-review` (third-party): the full WCAG audit. This skill covers only what a
  phone screen changes.
- `landing-page`: what a public page says and in which order. This skill checks that page on
  a phone (RULES.md section 3, group D).
- `ui-design-tokens`: where the breakpoint and size values live when a project uses it.
- `frontend-engineering`: component and state structure behind the shared pieces.
