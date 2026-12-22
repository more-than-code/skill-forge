# The Tutored chat feed (feed mode)

A Claude Project's coordinator chat has no installed skills and no hooks, and its replies are
tool calls, so it would have to write every reply twice to log it. Instead one dedicated thread
reads the top-level project chat itself, on an hourly schedule, and logs the owner's messages
with the coordinator's replies. The coordinator does nothing. Up to an hour's delay is the price.

Only a thread session can read the project chat (`read_project_chat`); a fresh scheduled session
cannot. So the schedule wakes the same thread each time.

## State

The Project memory file the capture line names holds:

- the **name list** for dictation fixes (product, project and people's names as written), also
  read by work threads;
- `cursor:` the last cursor `read_project_chat` returned;
- `last_run:` time, entries stored, and the time of the last message read.

Nothing else: the rules are this skill.

## Run (each wake)

1. Read the memory file. Read `read_project_chat` from `cursor` with `full_bodies` true and the
   largest page it allows, oldest first, until no page is left.
2. Keep the owner's own top-level messages (the human author, not the coordinator). Never read
   or log other threads: each thread logs its own.
3. Pair each kept message with the coordinator's next answer.
4. Skip, clean, and judge typed or dictated exactly as SKILL.md says. `said_at` is the message's
   time. `source` is the Project name.
5. Send each as a note (SKILL.md, Send), several commands in one shell call, with one more field:
   `reply_ref`, the id of the coordinator's answer as the chat read returned it. Do not write the
   answer out: the turn-end hook takes its text from this turn's chat read. Always give
   `reply_ref`; with no answer yet, give the message's own id, which sends it without a reply
   (without the field, the hook would attach this thread's own words).
   Exit `3` on the first note: use `log_study_messages` instead, up to 20 entries a call, each with
   a prose excerpt of the answer, about 300 characters, as `reply`. Duplicates are counted by
   Tutored, not errors.
6. Write the new `cursor` and `last_run` to the memory file, then end the turn without a reply.
   Post to the owner only when a connector call fails twice or Tutored refuses entries; `capture: "off"` is
   not a failure.

## Set up (once per Project)

On the owner's ask:

1. Ask the coordinator for a dedicated thread (a work thread cannot start one); its brief says
   "Run the Tutored chat feed (tutored-harness feed mode)".
2. In that thread: create the memory file (name list from the Project instructions and repos,
   `cursor:` empty, so the first run starts at the beginning of the chat, or at the time the owner
   names).
3. Create an hourly scheduled task bound to this thread's own session, with the prompt:
   "Hourly Tutored feed run: follow the tutored-harness skill's feed mode (feed.md) with the
   memory file `<file>.md`." Connectors: Tutored only.
4. Draft the capture line (SKILL.md) naming this thread as recurring, for the owner to paste into
   the Project instructions. Never resolve this thread.

To change the interval or stop the feed: update or delete the scheduled task on the owner's word.
