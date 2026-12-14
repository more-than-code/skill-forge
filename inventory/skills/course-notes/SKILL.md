---
name: course-notes
description: Turn a whole course (a video course on Udemy or a similar platform, a certification prep course, a lecture series) into compact study notes the user reads instead of watching it, cut to a reading budget they set, focused on what the exam tests, with a reading time per exam domain and a list of lectures that still need watching. Picks a source per lecture (the course's deck, then its transcript, then screenshots of demo moments), keeps the notes in the user's Briefed Library (one folder per course) so any chat can carry on, writes in its own words, and never takes quizzes or changes the course account. Activate when the user asks to summarise, digest, condense or "get through" a course, its sections or lectures, to prepare for a certification exam from a course, or to read notes instead of watching videos, even if they do not say "notes". Not for saving one concept (study-notes), language practice (tutored-harness), or explaining a Skill Forge skill (skill-explainer).
---

# Course notes

The user has courses to get through (certification prep, often 10 or more hours of video) and
wants to read a short set of notes instead of watching every lecture. This skill maps the course,
reads each lecture from the cheapest source that holds its content, keeps what the exam is likely
to test, cuts the rest to a reading budget, and saves the notes to the user's Briefed Library.

It needs the user's own export of the course material or, where the platform's terms allow
automated reading, a browser signed in to the course, and the Briefed connector. Without Briefed, say so and ask where else the notes should go.

## Ground rules

- **Read only.** Never take, start or submit a quiz, practice test or exam; never mark a lecture
  complete, rate or review the course, post in its Q&A, or change any account setting. Quizzes
  and practice tests are never opened: their titles may hint at topics, nothing more.
- **Own words, nothing kept.** Write every note in your own words. Never copy transcript
  passages, slide text, quiz items or download links into a note; a term, a product name, a
  command or a short definition the exam expects word for word is fine. Redraw diagrams in your
  own form. Decks and screenshots are read and dropped, never saved or published.
- **One person's pace.** One course, one signed-in session, page by page. No bulk download of
  video or resources, no parallel sessions. The notes are a study aid for this user from a course
  they are enrolled in, not a copy of it.
- **The exam guide decides weight, not the course.** Courses spend time on demos and repetition;
  the official exam guide (domains, weights, task statements) says what is tested.
- **Say what is missing.** A lecture no source covers, an exam topic the course does not cover:
  list it, never fill it in from elsewhere. A gap the user knows about is cheap.

## Inputs

Ask once for anything missing, in one message, then work:

1. **The course**: a link the user is signed in to in a browser you can use, or transcripts and
   decks the user exported themselves. If neither is reachable, say so; do not guess the content
   from the course's title or public page.
2. **Scope**: the whole course or some sections (for example "sections 2 to 5 first").
3. **Reading budget**: the total reading time for the whole course's notes (for example 90
   minutes for a 13.5-hour course). A partial scope gets its share by exam-guide weight.
4. **The exam**: its name and the official exam guide. If the user has none, find the vendor's
   official page; with no public guide, say so and weight by the course's own structure.

Before starting, look in the Briefed Library for the course's folder. If it exists, read its
`0 Reading plan` and carry on from its course map instead of starting again.

## Steps

0. **Check the platform's terms and pick the path.** Read the platform's terms of use for
   automated access (bots, scrapers, crawlers, automated reading of course pages).
   - **Export path**: if the terms forbid it, or you cannot read them, work only from the
     transcripts and decks the user exported themselves, and say so at the start. Udemy's terms
     forbid bots and scrapers, so Udemy courses always take this path. Ask the user for the
     export; never open the course pages to fetch it yourself.
   - **Browser path**: only where the terms allow it and the user is enrolled. Opening a lecture
     has side effects: a lecture page can start playing and record progress by itself. Pause at
     once and never let a video play through. Tell the user at the start that the course's "last
     viewed" place may move. If opening a lecture marks it complete, stop and ask.

   Record the path and why in `0 Reading plan`.
1. **Map the course.** List every lecture in scope with its section, length, kind (slide talk,
   live demo, quiz, intro or promotion), exam domain(s) from the guide, and which sources exist
   (deck, transcript). Lectures that serve no domain get a line at most. The map is the
   checklist, the coverage list, and the state a later run resumes from.
2. **Map the exam.** From the guide, list the domains with weights and task statements.
3. **Read each lecture from its source**, chosen per lecture:

   | Order | Source | Used for | When |
   |---|---|---|---|
   | 1 | The course's deck or slides | Structure, terms, numbers, diagrams (redrawn) | Whenever the course provides them |
   | 2 | Transcript | What the deck leaves out: why, trade-offs, traps, what the lecturer says is tested | Read against the deck; keep only what the deck lacks |
   | 3 | Screenshots | What is on screen in a demo: commands, output, settings | Browser path only: live demos, or a lecture with no deck or transcript |
   | 4 | None | Listed under Still to watch with its length and domain | Nothing above would carry it |

   The deck sets each domain's outline, so the notes do not follow the lecturer's speech. Take
   screenshots by moment, not by interval: the transcript shows where the demo moments are, and
   only those frames are taken, at most 6 per lecture (a starting number, see Trial findings).
   Keep working notes out of the Library notes; for a long course keep them in a scratch file.
4. **Budget.** Convert the budget to words at 150 words a minute (a starting number, see Trial
   findings) and split it across domains by exam weight: 90 minutes is about 13,500 words, and a
   domain weighted 20% gets about 2,700. Within a domain keep in this order and cut from the
   bottom: what a task statement names, decisions and trade-offs, limits and numbers, steps of a
   process, background, examples and demos.
5. **Write the notes** (below), one note per exam domain. Check every fact against its lecture;
   leave out what you cannot check.
6. **Reading time.** Count each note's words, give its reading time at the same rate rounded to
   5 minutes, and the total. Over budget: cut by step 4's order and count again. Never cut
   Still to watch to fit.
7. **Save and reply** (below).

## The notes

One Briefed Library folder per course, named `<Course> (<exam>)`, beside `study-notes`. If the
folder exists, add to it; never change notes the user wrote there.

`0 Reading plan`, the note to open first:

```markdown
# <Course> — reading plan (<exam name>)

Scope: <sections covered> · Exam guide <version or date> · Updated <d Mon YYYY>
Path: <export or browser>, because <the platform's terms>
Reading time: <total> of a <budget> budget

| # | Exam domain (weight) | Reading time |
|---|---|---|

## Still to watch
<Lecture, section, length, domain; sorted by domain weight, heaviest first>
Exam guide topics the course does not cover: <topic>

## Course map
| Section | Lecture | Length | Kind | Domain | Source used |
|---|---|---|---|---|---|
```

`1 <Domain>`, `2 <Domain>`, … one per exam domain, about 10 to 25 minutes each:

```markdown
# <n> <Domain> (<weight>) · <reading time>

<Key ideas as short paragraphs or lists, in your own words.>
<Diagram, if a flow, hierarchy or comparison is easier to see than read.>

**Exam focus:** <what this domain is likely to ask and the traps to avoid>.

Sources: deck <lectures> · transcript <lectures> · screenshots <lectures>
```

The sources line shows how far to trust each note. Write for a phone with no video open: short
paragraphs, terms explained at first use, one idea per list item. Diagrams: try Mermaid in the
first note and look at it in Briefed; if it does not draw, use plain-text boxes and arrows
labelled in words for the rest of the course.

A later run (sections 6 to 9 after 2 to 5) updates the map, adds or rewrites only the domain
notes it changes, and redoes the reading times for the whole course.

Keep out of every note the user's name, progress or scores, the course's private links or
download URLs, and any personal detail.

Then reply in a few lines: the folder's link, the total reading time against the budget, and the
count of lectures still to watch. Do not paste the notes into the chat.

## Trial findings

The numbers above are starting guesses. The first real run (CCAR-P) answers these; record each
answer here and change the steps it contradicts:

| Question | Finding |
|---|---|
| Lectures with a deck, a transcript, both, or neither | pending |
| How the deck is reached (per course, section or lecture) and its format | pending |
| Whether opening lectures moved progress or marked any complete, and what prevented it | pending |
| What the transcript added beyond the deck, as a share of the notes (tests "deck first") | pending |
| What blocked the run: sign-in prompts, protected content, rate limits, captchas | pending |
| Screenshots needed per demo lecture (sets the cap of 6) | pending |
| Real reading time against the stated time (sets the 150 words a minute) | pending |
| Whether Briefed draws Mermaid, and how the notes read on a phone | pending |
| Run time and usage per hour of course covered | pending |
