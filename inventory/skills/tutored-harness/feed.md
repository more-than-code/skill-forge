# The Tutored chat feed (feed mode)

A Claude Project's coordinator chat has no installed skills and no hooks, and its replies are
tool calls, so it would have to write every reply twice to log it. Instead one dedicated thread
reads the top-level project chat itself, once a day, and logs the owner's messages with the
coordinator's replies. Up to a day's delay is the price: the messages are practice material, so
the timing need not be strict, and the owner can ask for an upload at any time (below).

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
   largest page it allows, oldest first, until no page is left or one more page could take this run
   past 200 kept messages: the note queue holds 200 and drops the oldest. Save the cursor of the
   last page you used; the next run takes the rest.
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
6. Write the new `cursor` and `last_run` to the memory file, then end the turn without a reply
   (a run the owner asked for: [Upload now](#upload-now-when-the-owner-asks)).
   Post to the owner only when a connector call fails twice or Tutored refuses entries; `capture: "off"` is
   not a failure.

## Upload now (when the owner asks)

- **In the project chat**: the coordinator never calls Tutored. It messages the feed thread to run
  its feed now; the capture line tells it so.
- **In another thread**: that thread messages the feed thread or, if it cannot, asks the
  coordinator to. It does not read the project chat or log it itself.
- **In the feed thread**: do the run above at once, from the saved `cursor`. A request the
  coordinator or another thread passes on counts as the owner's: the run only does early what the
  schedule would do anyway.

The run is the same with one difference: the owner asked, so end with one line saying how many
messages went, that some wait for the next run, that there was nothing new, or what failed (`capture: "off"` included). Leave the
scheduled task as it is. The next daily run starts from the `cursor` this one saved, so nothing is
sent twice.

## Set up (once per Project)

On the owner's ask:

1. Ask the coordinator for a dedicated thread (a work thread cannot start one); its brief says
   "Run the Tutored chat feed (tutored-harness feed mode)".
2. In that thread: create the memory file (name list from the Project instructions and repos,
   `cursor:` empty, so the first run starts at the beginning of the chat, or at the time the owner
   names).
3. Create a daily scheduled task bound to this thread's own session, overnight in the owner's time
   zone (ask if you don't know it) and at an odd minute, such as 03:11, with the prompt:
   "Daily Tutored feed run: follow the tutored-harness skill's feed mode (feed.md) with the
   memory file `<file>.md`." Connectors: Tutored only.
4. Draft the capture line (SKILL.md) naming this thread as recurring, for the owner to paste into
   the Project instructions. Never resolve this thread.

To change the interval or stop the feed: update or delete the scheduled task on the owner's word.

**A feed set up as hourly** (this skill's earlier default): offer the owner the daily schedule once.
On their yes, update that task's schedule, name and prompt to step 3's; do not create a second task.
Keep the thread, the memory file and its `cursor`. Then draft the capture line again if it lacks
the sentence about uploading now.
