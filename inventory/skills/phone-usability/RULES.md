# Phone rulebook

The one rulebook for both modes of `phone-usability`. Change a rule here and both modes follow.
These are defaults: a product may override one with a reason written in its own design doc.

Contents: 1. The boundary. 2. Which overlay. 3. Rules (A every page, B overlays, C work
tools, D reading pages). 4. The numbers. 5. Build lessons.

## 1. The boundary: one width rule

- **Width decides, not the device.** The problem is room, not the finger: a tablet has room for
  a popover, a narrow desktop window has not. Pick one boundary (640 px is a good default) and
  switch layouts on it.
- **Keep it in one place.** One media-query helper for component swaps, the matching breakpoint
  classes, and one stylesheet block for phone sizes. Never a second, slightly different width.
- **Tooltips follow the input, not the width.** No tooltips where the device cannot hover
  (`@media (hover: none)`), whatever the width.
- **Wide screens stay as they are.** Phone rules apply below the boundary only.
- **Same app on both sides.** URL state, focus order and screen-reader names stay the same on
  both layouts; only the presentation changes.

## 2. Which overlay

| What it is | Phone (below the boundary) | Wide |
|---|---|---|
| Top-level places (the app's main navigation) | bottom tab bar, at most 5 tabs; past 5, four and a More (⋯) tab that opens a bottom sheet | top tabs or sidebar |
| Section tabs inside a page | the tabs that fit, the rest under a More (⋯) tab that opens a bottom sheet | tabs |
| Menu of actions or places (row actions, switchers, account menu) | bottom sheet | dropdown or popover |
| Notifications | bottom sheet | popover |
| Small dialog (short form, confirm) | sheet anchored to the bottom | centred dialog |
| Large editor (edit form, logs, a place you stay and work in) | full-screen drawer | side drawer |
| One value in a form | native select | select (unchanged) |
| Toast | unchanged | unchanged |
| Table | stacked rows | table |
| Header | one sticky row | unchanged |

For a new element: a short list or short form is a sheet; something that needs the whole screen
is a full-screen drawer; one value in a form is a select.

Why a sheet for a list like notifications: a list you glance at and act on belongs in thumb
reach and closes with one tap. A drawer suits a place you stay and work in.

## 3. Rules

### A. Every page

- **A1. The page never scrolls sideways**, at 390 wide or at 320. Any row that holds a name
  someone typed (account, organisation, project, repository) must be able to wrap or shrink
  (`min-width: 0`, then wrap or truncate); a row of fixed-width pieces is how one long name
  pushes the whole page off the screen.
- **A2. Tap targets at least 44 px in both directions**, set once for the phone boundary on the
  shared button, input, select and link styles, not per page. A link that stands alone (a row's
  title, a chip, a "back" link, a file name) gets the height through padding or by making the
  row the link. Only a link inside a sentence is exempt.
- **A3. Form fields use at least 16 px text**, so iOS does not zoom the page on focus. This
  includes selects in a header or a table cell, which are the ones usually missed.
- **A4. Nothing depends on hover.** Text cut with "…" can be opened in full and copied; no
  information lives only in a tooltip or a `title` attribute; no tooltip opens by itself on
  focus.
- **A5. Nothing is clipped.** A label or button that outgrows its box wraps; it is never cut by
  `overflow: hidden`. A button's label does not carry a name of unknown length ("Delete
  project", not "Delete <the project's full name>"); the name goes in the confirmation.
- **A6. Long text wraps where a person reads it** (names, emails) and stays on one scrollable
  line only where shape matters (logs, commands, code).
- **A7. Zoom stays on.** The viewport tag is `width=device-width, initial-scale=1`, with no
  `user-scalable=no` and no `maximum-scale=1`.
- **A8. Heights use `dvh`, not `vh`**, so the browser bars and the keyboard do not cover the
  bottom of the layout.

### B. Overlays

- **B1. Overlays come from the bottom on a phone.** A bottom sheet is full width, has a title
  and a close button, rows at least 48 px, wrapping text, scrolls inside, respects the safe
  area, closes on Escape and on an outside tap, and returns focus to what opened it.
- **B2. One sheet component for all of them.** Do not restyle each popover separately: one
  shared component is what keeps pages from drifting.
- **B3. A sheet's title carries the subject**; its items do not repeat it ("Deploy", not
  "Deploy api").
- **B4. No overlay's box leaves the screen**, on any side, with the longest item in it.

### C. Work tools (consoles, dashboards, admin pages)

- **C1. One header row, sticky.** Brand mark, the main switcher, alerts, the account. The
  signed-in name, role, organisation switcher and sign-out move behind the account menu. The
  header and anything else fixed or sticky take at most a quarter of the first screen.
- **C2. Navigation never scrolls sideways and never wraps.** A scrolling tab row hides places
  with no sign that they exist and cuts the last label mid-word. On a phone the top-level
  places go in a **bottom tab bar**: fixed to the bottom, full width, one equal column per tab,
  icon over a short label, at most 5 tabs. With more than 5 places, show the first 4 and a
  **More (⋯)** tab that opens the shared bottom sheet with the rest; order the places so the
  rarely used ones are the ones in the sheet. Mark the current tab by more than colour (a
  tinted pill behind the icon and a bold label); when the current page is one in the sheet,
  More is marked current. The bar sits above the safe area and the page is padded by its
  height, so the last content is never stuck under it. Section tabs inside a page follow the
  same idea: the tabs that fit, the rest under a More (⋯) tab. Wide screens keep their top tabs;
  both layouts render from one list of places.
- **C3. No sideways-scrolling tables.** Below the boundary a row is a stacked block: a title
  column chosen per table, then "Label value" pairs, actions at the end (more than two go into
  a "⋯" sheet). When the headers go, give sorting another home (a sort select above the
  list). A table wrapped in a sideways scroller shows a phone its first column only: the
  numbers the page exists for, and the action column, are out of sight.
- **C4. Anything with a keyboard keeps its buttons in reach**: anchor the form to the bottom
  or keep a fixed action bar. At 390x500 the field in use and the primary button are both
  visible or one scroll away.
- **C5. A destructive action is never the easiest thing to hit**: it sits apart from the
  primary action and asks for confirmation.

### D. Reading pages (sites, docs, catalogs, landing pages)

- **D1. The header is one row.** Brand mark, at most the links that fit beside it, and the
  primary action; the rest goes behind one menu button. Navigation that wraps onto a second
  and third row is a header problem, not a spacing problem.
- **D2. A long page gives a way around.** Over 8 screens tall: jump links near the top, and a
  way back to the navigation without scrolling the whole page (a sticky one-row header or a
  "back to top" link).
- **D3. A list row is one target.** In a catalog or a search result, the row's title link has
  a 44 px tap height, or the whole row is the link. Tags shown on a row are text, or get the
  same height; a 28 px chip between two links is a mis-tap.
- **D4. A wide diagram is redrawn for the phone, not shrunk and not cut.** Shrinking to fit
  turns its labels into text under 12 px; cutting it off at the screen edge hides the part
  that explains it. Draw a stacked version below the boundary. Where that is not worth it, let
  the figure scroll inside its box, make sure the first screenful stands on its own, and
  record it with `--allow-scroll`.
- **D5. Text inside a drawing is at least 12 px as drawn**, after any scaling.
- **D6. The first screen says what the page is and offers the main action.** A heading, one
  or two sentences and the primary button fit in 390x844 with the header.

## 4. The numbers

One place for every threshold the rules and the script use.

| What | Value |
|---|---|
| Phone viewport for measuring and screenshots | 390 x 844, touch, 2x |
| Small-phone pass (sideways scroll only) | 320 wide |
| Keyboard-open check | 390 x 500 |
| Width boundary (default) | 640 px |
| Tap target | at least 44 x 44 px |
| Bottom-sheet row | at least 48 px high |
| Bottom tab bar | at most 5 tabs (past 5: four and More), at least 56 px high |
| Form field text | at least 16 px |
| Smallest text, also inside drawings | 12 px as drawn |
| Fixed and sticky bars on the first screen | at most 25% of its height |
| Page length that needs jump links and a way back | over 8 screens |
| Unchanged-wide-screen check | 1280 wide, before and after |

## 5. Build lessons

- **Start from the shared component, not the page.** A component library's defaults are sized
  for a desktop pointer (28 to 36 px controls, a table wrapped in a sideways scroller). Change
  the base classes of the project's own copy once; every page follows.
- Set the 44 px size on the elements themselves (button, input, links styled as buttons), not on
  a component library's marker attributes: a trigger that renders a child element can replace
  the marked one, and the size silently disappears.
- A row stretched by a wrapped neighbour can pass the size check by accident. Fix the wrap
  first, then measure the targets again.
- Run the measuring script again after the fix, with the same long data; a size that looks
  right in one place can be lost in another.
- When an item in a sheet opens a dialog, open the dialog only after the sheet has closed, or
  focus and scroll locking fight each other.
- Build the bottom tab bar and the wide top tabs from the same list of places, and hide each
  on the other side of the boundary. Add `viewport-fit=cover` to the viewport tag, or
  `env(safe-area-inset-bottom)` reads 0 and the bar sits under the iPhone home indicator.
- Put the More tab's sheet on the shared sheet component, and close it when one of its links
  is followed, or the sheet stays open over the new page.
- Give the boundary helper an override for server-rendered tests, so a test can render either
  layout without a real viewport.
- A full-page screenshot of a page that scrolls sideways is wider than the phone and looks
  fine. Judge sideways problems on the first-screen image, which shows what the person sees.
