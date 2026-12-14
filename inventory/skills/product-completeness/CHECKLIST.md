# Product completeness checklist

The one checklist for both modes of `product-completeness`. Design mode builds to it; Review mode
checks against it. Change it here and both modes follow.

Contents: 1. Reference products. 2. Object inventory. 3. The capability matrix. 4. Surface parity.
5. Defaults. 6. Category basics.

## 1. Reference products

Name the product's category in one sentence ("an issue tracker with an agent runner") and two or
three products its users already know (for a tracker: Linear, Jira, GitHub Issues). Expectations
come from these, never from the designer's or reviewer's taste.

## 2. Object inventory

List each thing a user manages (item, job, member, invite, project, token). For each, list its
fields and its states from the data model, not from the screens.

## 3. The capability matrix

For every field and every state transition of every object:

| Question | A "no" means |
|---|---|
| Can a person set it when creating the object? | they must create, then edit |
| Can they see it in the list and in the detail? | a hidden value nobody can act on |
| Can they change it later, in the UI? | nearly always a real gap |
| Can they change it where they see it (in place)? | awkward: a separate form for a one-value change |
| Can they do it to many objects at once? | fine until real use asks for it |

Also: no value is shown or filtered on that nothing can set, and no menu option exists that no
action produces (a "Duplicate" status that nothing sets is dead UI).

## 4. Surface parity

List what the API, MCP and CLI can do to each object. The UI can do the same, or the difference
is chosen and written down. Agent-first products grow their MCP faster than their UI, so this is
where gaps collect. Check the reverse too: what only the UI can do, an agent can't.
Whether each operation can be finished on both the console and MCP paths (read-back, human
steps, gaps) is `operation-coverage`: run its review mode here.

## 5. Defaults

- Each list's default view answers "what needs me now".
- Finished things are hidden by default and one click away.
- A count means what a user would assume it means.

## 6. Category basics

For a tracker-like product (swap in the category's own list: a deploy tool expects rollback,
logs, history and alerts; a study app expects review queues, progress and streaks):

- **Lists:** default view, filters that combine, search scope, sort, state kept in the URL, bulk
  actions, paging.
- **Detail:** every field editable, comments, history of who changed what, a link to copy, next
  and previous.
- **Create:** the fields a user expects up front (title, kind, priority, assignee).
- **Notifications:** what happens to things I own or reported, in the app and outside it.
- **People and access:** invite, change role, remove, leave, transfer.
- **Keyboard and phone:** the main task works with each. For phone layout and tap sizes use
  `phone-usability` if it is installed.
- **States:** empty, loading, error, refused, and a destructive action's confirm and undo.
