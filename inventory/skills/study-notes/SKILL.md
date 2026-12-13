---
name: study-notes
description: Save a technical concept the user wants to keep as a short, self-contained study note in their Briefed Library folder "study-notes", through the Briefed MCP connector, so their notes live in one place whichever Project or session they come from. Activate when the user asks to note, save, write down or remember a technical concept, pattern, term or lesson ("put that in my study notes", "take a note of this", "save this so I can study it later", "add it to my notes"), even when they do not name Briefed. Not for project decisions or working memory (the project's own memory), repo docs, polished pages to share (artifacts or docs), words and phrases for language practice (tutored-harness, Tutored), or digesting a whole course into notes (course-notes).
---

# Study notes

The user keeps the technical things they learn in one place: the **study-notes** folder of their
Briefed Library. Agents in different Projects used to save such notes wherever was at hand
(artifacts, project memory, repo files), so they ended up scattered. This skill sends every one
to the same folder, in the same shape, through the Briefed MCP connector.

## When it applies

Use it when the user asks to keep a piece of *knowledge* for themselves: a concept, a term, a
pattern, why something works the way it does, a lesson from a bug.

Use something else for:

- **Project decisions, task state, working facts** ("remember we deploy from dev"): the project's
  own memory or docs. A later session needs those; the user does not study them.
- **Repo documentation**: the repo, in the same PR as the code.
- **A page for others to read** (a write-up, a report): an artifact or a doc.

If the ask is ambiguous ("remember this"), ask once: a study note for them, or project memory.

## Steps

1. **Check the connector.** The Briefed tools (`list_library`, `create_library_folder`,
   `create_library_note`, `append_library_note`, `get_library_note`) may be deferred: look them
   up with your tool search before deciding they are missing. If there is no Briefed connector,
   say so in one line and offer to connect it. Do not save the note anywhere else instead: a note
   in the wrong place is the problem this skill exists to fix.
2. **Find the folder and any existing note.** `list_library` with folder `study-notes`. If the
   folder does not exist, create it with `create_library_folder` (title `study-notes`).
   If a note on the same topic is already there and `writtenByThisApp` is true, add to it with
   `append_library_note` (a `## <d Mon YYYY>` heading, then the new part) instead of making a
   second note. A note the user or another app wrote cannot be changed: make a new one.
3. **Write the note** (template below) and save it with `create_library_note`: folder
   `study-notes`, title `<Topic> (<d Mon YYYY>)` (for example `Server-only cookies in SvelteKit
   (7 Dec 2026)`; the tool adds `.md`), and a fresh UUID as `idempotencyKey`. Reuse the same key
   only to retry the same save.
4. **Reply** with the note's title as a link to the `url` the tool returns, in one line. Do not
   paste the note back into the chat.

The user asking to save the note is their permission for the write. Save one note per ask; do
not start saving notes on your own.

## The note

Write it for the user reading it weeks later with no other context: short, plain, and complete
on its own. Explain terms the first time they appear. Use the conversation's facts, not general
filler; if you are unsure of a fact, check it or leave it out.

```markdown
# <Topic>

**What it is:** <one or two sentences, defining any term it uses>.

**Why it matters:** <the problem it solves or the mistake it prevents>.

**Example:** <a small, concrete example: a code snippet, a command, or a before and after>.

**Where it came from:** <the project and situation, one line, e.g. "Console move to a static
build, 7 Dec 2026">.
```

Add a short list or a second example only when it helps; most notes fit in under 300 words.

Keep out of the note anything that should not leave the project: secrets, tokens, private host
names, customer data, personal details. Briefed returns contact details as placeholders such as
`{{MY_NAME}}`: keep any placeholder exactly as it is.
