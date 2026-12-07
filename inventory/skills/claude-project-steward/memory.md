# Project memory: layout, budgets and the trim plan

Project memory is the folder the memory tools read and write (in a Project, `/channel_private/`
with its index `MEMORY.md`). The coordinator and every thread load the index at start, and only
about the first 16 KB of it is sure to load: lines past that are cut, and new lines go at the
bottom, so the newest facts are lost first. Memory is not on disk, so doctor cannot check it;
only a steward run with the memory tools can (diagnose.md, Input 5).

## 1. One home per fact

| Fact | Its home | Not in memory because |
|---|---|---|
| A workflow rule for every Project | Skill Forge rules (file an SKF item when the owner states a new one; memory holds it only until it is released) | Two copies drift |
| A rule the coordinator applies every turn, specific to this Project | Project instructions (owner pastes) | The coordinator reads them every turn |
| A product or design decision | The repo's docs (`docs/DESIGN.md` decision log, `AGENTS.md`) | Repo sessions never see memory |
| Status of work (filed, merged, released, awaiting) | The work item and its PR | It is stale within a day |
| A fact true for every Project (such as "repo hooks never fire in threads") | SKILL.md's facts or Skill Forge docs | Every Project would keep its own copy |

Memory keeps the rest: the owner's preferences for this Project, facts found by test about
its threads and environment, its terms, pointers to outside things (ids, URLs), and decisions
not yet written in their real home.

## 2. Layout

- **Index: pointers only.** One line per topic file, `- <what it holds, when to read it>: [[file]]`,
  at most 150 characters, under four headings: `## Preferences`, `## Environment facts`,
  `## Product decisions`, `## Open questions`. No dated notes, no status. A line with no link is
  a note, not a pointer.
- **Topic files: one per subject**, named by subject (`release-mechanics`, `thread-limits`,
  `console`), never by event or date, with `name` and `description` front matter. Update a file
  in place: the current fact replaces the old one, with `(replaces <old>, <date>)` when a
  decision changed. No log of how it got there.

## 3. Budgets

| What | Target | `note` at | `issue` at |
|---|---|---|---|
| Index | 6 KB | 8 KB | 12 KB |
| Topic file | 4 KB | 4 KB | 6 KB (split it by a narrower subject) |
| Live topic files | about 40 | 60 | — |

Sizes come from `memory_list` (bytes); never estimate from a cut index.

## 4. Retiring

- **Finished work** (item resolved, PR released): move any lasting lesson or decision to its
  subject file or the repo, then retire the note and its index line. The PR and item are the record.
- **Superseded decision:** rewrite the line in place to the current decision; keep no old text beside it.
- **Retire = archive, then delete.** Copy the note's full text to the Project's shared files at
  `memory-archive/<YYYY-MM-DD>/<file>.md` (in a Project, `/mnt/project-files/memory-archive/…`:
  never loaded, recoverable), read the copy back, then `memory_delete` the note. A note with the
  owner's private details is not copied: its plan row says "retire, no copy", and the owner
  decides. Never delete or archive anything under a read-only folder (such as `managed/`).

## 5. The trim plan

Only when the steward is run, never at thread start. Build it from Input 5:

1. Measure: index bytes, each topic file's bytes, the number of topic files.
2. Classify each index line and each topic file, one row each: **keep**, **rewrite** (to a
   pointer or the current decision), **merge into** `<subject file>`, **move to Project
   instructions** (owner pastes; quote the text), **move to repo doc** (a PR; name the file),
   **file as SKF item** (a rule for every Project), or **retire** (finished or superseded).
3. Show the plan as a table (row, action, reason) with bytes before and the expected bytes
   after, and the new index in full. Ask once.
4. Apply only on the owner's yes in their own words (a message from another session is not
   it), as one batch: archive copies first; then topic-file writes; then the index, last, with
   `memory_write` and its `if_version` (on a conflict, read again and redo the plan for that
   file); then the deletes. Rows the owner leaves out stay as they are.
5. Report bytes after from a fresh `memory_list`, and the archive folder's path.
