---
name: course-notes
description: Turn a whole course (a video course on Udemy or a similar platform, a certification prep course, a lecture series) into compact study notes the user reads instead of watching it, cut to a reading budget they set, focused on what the exam tests, with a reading time per topic area and a list of lectures that still need watching. Works from the text that comes with the videos (transcripts, titles, slides, resources, quiz topics) and the official exam guide, in its own words, and never takes quizzes or changes the course account. Activate when the user asks to summarise, digest, condense or "get through" a course, its sections or lectures, to prepare for a certification exam from a course, or to read notes instead of watching videos, even if they do not say "notes". Not for saving one concept (study-notes), language practice (tutored-harness), or explaining a Skill Forge skill (skill-explainer).
---

# Course notes

The user has courses to get through (certification prep, often 10 or more hours of video) and
wants to read a short set of notes instead of watching every lecture. This skill goes through
the course's text, keeps what an exam is likely to test, cuts the rest to fit a reading budget,
and publishes the notes as one page.

You cannot watch video. Everything comes from the text around it: lecture transcripts, lecture
titles and durations, slides and downloadable resources, section quiz titles and topics, and the
official exam guide. Say so once at the start, so the user knows what the notes rest on.

## Ground rules

- **Read only.** Never take, start or submit a quiz, practice test or exam; never mark a lecture
  complete, rate or review the course, post in its Q&A, or change any account setting. If just
  opening a lecture or quiz page would record progress or start an attempt, stop and ask before
  going on. The course account is the user's record of their own study, so it stays as they
  left it.
- **Own words.** Write every note in your own words. Never copy transcript passages, slide text,
  quiz questions or answers; a term, a product name, a command or a short definition the exam
  expects word for word is fine. Redraw diagrams in your own form rather than copying slides.
  The course is someone else's paid work: the notes are a study aid for this user, not a copy
  of it.
- **The exam guide decides weight, not the course.** Courses spend time on demos and repetition;
  the official exam guide (domains, weights, task statements) says what is tested.
- **Say what is missing.** A lecture with no transcript, a resource you could not open, an exam
  topic the course does not cover: list it. A gap the user knows about is cheap; one they
  don't is a wrong answer on the exam.

## Inputs

Ask once for anything missing, in one message, then work:

1. **The course**: a link the user is signed in to in a browser you can use, or exported
   transcripts and resources they give you. If neither is reachable, say so and ask for an
   export; do not guess the content from the course's title or public page.
2. **Scope**: the whole course or some sections (for example "sections 2 to 5 first").
3. **Reading budget**: the total reading time for the notes over the whole course (for example
   one to two hours for a 13.5-hour course). For a partial scope, give that part its share of
   the budget by its share of the exam guide's weight.
4. **The exam**: its name and the official exam guide (link or file). If the user has none,
   find the vendor's official page; if there is no public guide, say so and weight by the
   course's own structure instead.
5. **Where the notes go** (see Publishing). Use the project's saved choice if there is one.

## Steps

1. **Map the course.** List the sections and lectures in scope with their durations, and for
   each whether it has a transcript, slides or resources, and which quizzes exist and what
   topics their titles or descriptions name. This map is your checklist and the source of the
   coverage list.
2. **Map the exam.** From the exam guide, list the domains with their weights and the task
   statements under each. Tag every lecture with the domain(s) it serves; lectures that serve
   none (course intro, promotion, setup the exam does not test) get the least space.
3. **Read section by section.** For each lecture, read its transcript and resources and take
   working notes: definitions, rules, numbers and limits, how a thing works, when to choose one
   option over another, and anything the lecturer flags as a common mistake or exam favourite.
   Keep working notes out of the published page; for a long course keep them in a file so a
   later run can carry on.
4. **Budget.** Convert the budget to words at about 150 words a minute (dense technical
   reading is slower than prose), and split it across domains by exam weight. Within a domain,
   keep in this order and cut from the bottom: what a task statement names, decisions and
   trade-offs, limits and numbers, steps of a process, background, examples and demos.
5. **Write the notes** (template below), one part per exam domain, with a diagram wherever a
   flow, hierarchy or comparison is easier to see than read. Check every fact against its
   lecture; leave out what you cannot check.
6. **Reading time.** Count each part's words and give its reading time at 150 words a minute,
   rounded to 5 minutes, and the total. If the total is over budget, cut by step 4's order and
   count again; never cut the coverage list to fit.
7. **Publish and link** (below), then reply.

For a course in several runs (sections 2 to 5 now, the rest later), publish each run as a new
version of the same page, keep earlier parts as they were unless the user asks for changes, and
redo the reading times for the whole page.

## The notes

```markdown
# <Course> — study notes (<exam name>)

Scope: <sections covered> · Sources: transcripts, slides and resources as of <d Mon YYYY>,
exam guide <version or date> · Reading time: <total> of a <budget> budget

## Reading plan
| Exam domain (weight) | Course sections | Reading time |
|---|---|---|

## <Domain> (<weight>) · <reading time>
<Key ideas as short paragraphs or lists, in your own words.>
<Diagram, if it helps.>
**Exam focus:** <what this domain is likely to ask and the traps to avoid>.

## Still to watch or check
- Lectures with no transcript: <lecture, section, duration>
- Exam guide topics the course does not cover: <topic>
- Resources not read: <name and why>
```

Write for someone reading on a phone with no video open: short paragraphs, terms explained at
first use, one idea per list item. Diagrams: Mermaid or plain-text boxes and arrows, whichever
the publish target shows; label every box in words, not icons.

## Publishing

Where the notes go is the user's choice and differs between projects, so ask the first time and
save the answer in the project's memory (target, and the hub page if any) for later runs:

- **A page that opens in the app** (default): publish the notes as a private artifact page,
  using the artifact tools' own guide for the page rules, one page per course.
- **A file or doc** the user names: write it there instead.
- **A learning hub**: if the user keeps an index page of their study (an artifact, a doc, a note
  in a notes library), add one line there linking the new page: course, exam, scope covered and
  date. Change only that line; the hub's other content is theirs.

Then reply in a few lines: the page link, the total reading time against the budget, and the
count of lectures still to watch. Do not paste the notes into the chat.

Keep out of the page anything that should not leave the user's account: their name, progress
or scores, the course's private links or download URLs, and any personal detail.
