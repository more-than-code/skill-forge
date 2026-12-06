# Phone rulebook

The one rulebook for both modes of `phone-usability`. Change a rule here and both modes follow.
These are defaults: a product may override one with a reason written in its own design doc.

Contents: 1. The boundary. 2. Which overlay. 3. Rules. 4. Build lessons.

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
| Menu of actions or places (row actions, switchers, avatar menu) | bottom sheet | dropdown or popover |
| Notifications | bottom sheet | popover |
| Small dialog (short form, confirm) | sheet anchored to the bottom | centred dialog |
| Large editor (edit form, logs, a place you stay and work in) | full-screen drawer | side drawer |
| One value in a form | native select | select (unchanged) |
| Toast | unchanged | unchanged |
| Table | stacked rows | table |
| Header | one sticky row | unchanged |

For a new element: a short list or short form is a sheet; something that needs the whole screen
is a full-screen drawer; one value in a form is a select.

Why a sheet for lists like notifications: a list you glance at and act on belongs in thumb reach
and closes with one tap. A drawer suits a place you stay and work in.

## 3. Rules

1. **Overlays come from the bottom on a phone.** A bottom sheet is full width, has a title and a
   close button, rows at least 48 px, wrapping text, scrolls inside, respects the safe area,
   closes on Escape and on an outside tap, and returns focus to what opened it.
2. **One sheet component for all of them.** Don't restyle each popover separately: one shared
   component is what keeps pages from drifting.
3. **A sheet's title carries the subject**; its items don't repeat it ("Deploy", not
   "Deploy api").
4. **One header row, sticky.** Brand mark, the main switcher, alerts, avatar. Everything else
   moves behind the avatar.
5. **No sideways-scrolling tables.** Below the boundary a row is a stacked block: a title column
   chosen per table, then "Label value" pairs, actions at the end (more than two go into a "⋯"
   sheet). When the headers go, give sorting another home (a sort select above the list).
6. **Tap targets at least 44 px**, set once for the phone boundary, not per component.
7. **Tabs stay on one row** and scroll sideways; they never wrap.
8. **Nothing depends on hover.** Text cut with "…" can be opened in full and copied; no
   information lives only in a tooltip; no tooltip opens by itself on focus.
9. **Form fields use at least 16 px text**, so iOS doesn't zoom the page on focus.
10. **Anything with a keyboard keeps its buttons visible**: anchor the form to the bottom or keep
    a fixed action bar; size with `dvh`, not `vh`.
11. **Long text wraps where a person reads it** (names, emails) and stays on one scrollable line
    only where shape matters (logs, commands in a code block).

## 4. Build lessons

- Set the 44 px size on the elements themselves (button, input, links styled as buttons), not on
  a component library's marker attributes: a trigger that renders a child element can replace
  the marked one, and the size silently disappears.
- Run the measuring script again after the fix; a size that looks right in one place can be lost
  in another.
- When an item in a sheet opens a dialog, open the dialog only after the sheet has closed, or
  focus and scroll locking fight each other.
- Give the boundary helper an override for server-rendered tests, so a test can render either
  layout without a real viewport.
