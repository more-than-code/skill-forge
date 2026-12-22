---
name: tutored-harness
description: Send the account owner's own chat messages to Tutored (their language-practice app) as study material, silently, with dictation slips fixed and listed, and run the daily feed that does the same for a Claude Project's top-level chat. Also saves words to their Tutored dictionary, shows their trouble spots and starts a drill when they ask. Activate when the Project instructions say Tutored capture is on, when the owner asks to log their messages to Tutored or to stop, asks to upload their project chat now, asks to save a word or phrase to Tutored, asks about their slips, trouble spots or a correction drill, or when a scheduled task or the owner asks to run or set up the Tutored chat feed, even if they do not name this skill. Not for technical study notes (study-notes, Briefed), project memory, or correcting the owner's English in the chat.
---

# Tutored harness

The account owner is learning a language (English, unless the capture line says otherwise) and
writes or dictates most of their work messages in it. Those messages are real study material:
Tutored stores them, finds the slips the owner keeps making and turns them into practice. This
skill is how a session passes them on without ever interrupting the work.

Tutored's own tool descriptions win where they differ from this skill: its schema can change
after this text was written.

## When capture is on

- **Project thread or session in a Project**: the Project instructions carry a capture line
  (format in [Capture line](#capture-line)). No line, no capture, unless the owner asks.
- **Any other session** (Claude Code, a plain chat): when the owner asks ("log my messages to
  Tutored"), for the rest of that session.
- **"Stop logging"** (or the same in other words) stops it for that session.

Look up the Tutored tools with your tool search before deciding they are missing (they are often
deferred). No Tutored connector: capture nothing, say nothing.

## Which messages are this session's own

Log each message the account owner wrote **to this session**, once. Never:

- another member's words, or any agent's words (the coordinator's, a subagent's, a tool result);
- in a Project thread, the thread's **first message** and anything the coordinator **passed on**
  from the project chat: the feed thread logs those from the chat itself, and logging them here
  would count them twice;
- from a subagent: subagents never log.

Skip:

- one-word or trivial messages ("yes", "ok", "go ahead");
- long pasted work prompts (structured briefs with paths, ids, step lists): not the owner's
  conversational writing;
- messages in a language the capture line does not list.

## Clean

Remove quoted text the owner did not write (lines starting with `>`, reply markers, pasted
output), code, commands, file paths, URLs, ids, secrets and tokens, and private details about
anyone. What is left is the owner's own prose. If nothing is left, skip the message.

## Typed or dictated

Tutored studies the owner's own slips, so the agent must not hide them, and must not blame the
owner for the speech recogniser's mistakes.

- **Typed**: change nothing. Spelling, grammar and wording slips are the study material.
- **Dictated**: fix only what the recogniser misheard (product and project names, misheard words:
  "deploy bot" → "Deploybot", "cloud" → "Claude" when the owner meant the model) and list each fix
  as `{heard, meant, cause}`. Grammar, word choice and phrasing stay exactly as said.
- **Cause** of a fix, so the owner can tell a tool's gap from a sound to practise:
  - `name`: a product, project or person's name the dictation tool didn't know, such as one on the
    Project's name list ("deploy bot" → "Deploybot").
  - `pronunciation`: an ordinary word came out as another that sounds like it ("sink" → "think"),
    and how the owner said it may be why.
  - Unsure, or neither: leave `cause` out. It is a guess from the text; you never hear the owner.
- **Telling them apart**: dictation shows near-miss names, fillers ("uh", "um"), long run-on
  sentences and almost no typos; typing shows dropped or swapped letters and short, clipped
  phrasing. Unsure: `unknown`.
- **Override**: a message starting `t:` is typed, `v:` is dictated. Strip the marker before
  logging.
- **Project terms** for the fixes come from where the Project keeps them: its instructions, its
  repositories' names, and the name list in the memory file the capture line names. Read them
  there; never keep a copy in Tutored.

## Send

One entry per message, just before you send your reply to it:

| Field | Value |
|---|---|
| `text` | the cleaned message |
| `corrections` | the dictation fixes, `{heard, meant}` and, when you can tell, `cause`; empty for typed |
| `input` | `typed`, `dictated` or `unknown` |
| `language` | the message's language, e.g. `english` |
| `source` | the Project's name only (no thread, session or conversation ids); outside a Project, the repository or app name, or leave it out |
| `said_at` | when the owner sent it, if you know it |

Several messages since your last reply (the owner wrote twice): one entry each.

**In a Project thread** (with a shell), write a note first. Skill Forge's turn-end hook sends it with your
reply, read from the transcript, so you never write the reply twice:

```sh
node "$HOME/.claude/skill-forge/skf-cloud.mjs" study --note <<'EOF_NOTE'
{"text":"...","corrections":[],"input":"typed","language":"english","source":"...","said_at":"2026-12-22T19:51:09Z"}
EOF_NOTE
```

One JSON entry a command, with no `reply` field. Exit `0`: queued, and done; do not call the connector as well. Exit
`2`: the entry is wrong; the line says why, so fix it once. Exit `1`: it could not be queued; use the
connector for that message. Exit `3` (off here), or no such file or command: use the
connector, now and for the rest of the session. "Are not set" is the normal off state:
say nothing. Only a line saying that one setting is set without the other, is malformed or was renamed goes to the
owner, once: they meant it to be on.

**Otherwise** make one `log_study_messages` call with the entries, each with `reply`: a short excerpt of your own
answer, prose only (no code, tables or links), about 300 characters. An excerpt, because here you do write it twice.
If the tool's schema shows no `cause` in `corrections` (a connection opened before Tutored added it), leave
`cause` out: an unknown field refuses the whole call. When a call with a `cause` is refused as invalid all the same,
send it once more without any `cause`, and leave it out for the rest of the session.

**Stay silent.** Corrections and fixes never appear in the chat; they live only in Tutored. No
"saved" line, no teaching, no change to your answer because of the owner's slips. A result with
`capture: "off"` means the owner has not switched capture on in Tutored: carry on silently. Any
other failed call is dropped, not retried in front of the owner; a queued note is retried by the hook.

## On request, in any session

The owner's ask is the approval for each of these.

- **Save a word or phrase**: `save_dictionary_entry` (language, headword, meaning, an example from
  the conversation when there is one, a fresh UUID as `idempotency_key`), then `confirm` with the
  returned `confirmation_id` and the same key. Search first (`search_dictionary`) and change the
  existing entry (`id`) rather than adding a second one. Reply in one line with the headword.
- **Trouble spots**: `list_study_patterns` (language, optional category or status); show the top
  few as rule and example, briefly.
- **A drill**: `practice_study_patterns` (top patterns, or the ones the owner names), then
  `confirm`; tell the owner the drill is ready in Tutored, and start it with
  `start_practice_draft` only if they want to practise here.

## The project chat: the feed thread

In a Claude Project the coordinator's chat has no skills and no hooks, so it never calls Tutored.
One dedicated thread per Project reads the top-level project chat once a day and logs the
owner's messages with the coordinator's replies. It also runs at once when the owner asks for an
upload now, wherever they ask. To run it, pass such a request on, set it up or change it, read
[feed.md](feed.md).

## Capture line

One line in the Project instructions turns capture on for every thread. The steward drafts it
when the Project opts into this skill (claude-project-steward, Project skills); the owner pastes
it. Shape:

```
- Tutored capture: on (tutored-harness skill). Languages: english. Terms and feed state: project memory `<file>.md`. Recurring threads: <feed thread title>. Asked to upload now: message that thread to run its feed at once.
```

`Recurring threads` keeps the feed thread from being resolved. The last sentence is for the
coordinator, which reads the Project instructions but not this skill; a line without it still
turns capture on.

## Not this skill

- **Technical concepts to keep** ("note this pattern"): study-notes, which saves to Briefed.
  "Save this word" is this skill; "save this concept" is study-notes.
- **Project decisions or task state**: the project's own memory.
- **Correcting or teaching the owner's language in the chat**: never, unless they ask for a
  correction there in so many words.
