# Sending study notes and the reply to a study store

Spec: [issue #127](https://github.com/more-than-code/skill-forge/issues/127), approved by Joe on 2026-12-08. Tracked as
Skill Forge DD `tgfi`. Status: built, **off** until an environment sets both variables below. The first store is Tutored
(its DD `f9f7`), and the settings carry its name (Joe, 2026-12-22, DD `9v04`; `SKF_STUDY_*` in the first release).
Nothing else in the installer is specific to it. The `tutored-harness` skill says what a session notes and
how it cleans it.

The model writes only the owner's cleaned message. A turn-end hook adds the session's reply, read from the transcript,
so the model never writes a reply twice.

## Turning it on

1. In the study store, create a study-log token (Tutored: Settings, the study log token page, which also shows the
   address to use).
2. In the cloud environment's settings, add:

   | Variable | Value |
   |---|---|
   | `TUTORED_STUDY_URL` | The full address notes are posted to, for Tutored `https://learn.tutored.app/api/study-notes/log` (https; plain http only to `127.0.0.1`/`localhost`) |
   | `TUTORED_STUDY_TOKEN` | The token. Paste it there yourself, never into an agent chat |
   | `TUTORED_STUDY` | Optional: `0` turns it off without removing the token |

3. Under **Allowed domains** in the same environment's Network access settings, add the address's host
   (`learn.tutored.app`), when network access is limited.
4. Start a new thread; its thread-start refresh writes the hooks. A running thread keeps the script and settings it
   started with, a feed thread included: start a new feed thread on the same memory file.

Set the token as an environment **variable**. A network secret sets no variable, so the hooks would stay off.

The token is read from the process environment only. It is never written to a file, printed or logged.

## What runs

- **Note:** the model runs `study --note` with one JSON entry on stdin. It is checked and added to
  `~/.claude/skill-forge/study/queue.jsonl` (mode 600, at most 200 lines, oldest dropped). No network.

  ```sh
  node "$HOME/.claude/skill-forge/skf-cloud.mjs" study --note <<'EOF_NOTE'
  {"text":"...","corrections":[{"heard":"deploy bot","meant":"Deploybot","cause":"name"}],"input":"dictated","language":"english","source":"Skill Forge","said_at":"2026-12-22T19:51:09Z"}
  EOF_NOTE
  ```

  | Field | Rule |
  |---|---|
  | `text` | required, 1 to 4,000 characters |
  | `corrections` | at most 20 `{heard, meant}`, 100 characters each, with an optional `cause`: `name` (a name the dictation tool didn't know) or `pronunciation` (an ordinary word misheard, perhaps because of how it was said) (DD `90wy`) |
  | `input` | `typed`, `dictated` or `unknown` (default) |
  | `language`, `source` | optional, up to 40 and 80 characters |
  | `said_at` | RFC 3339; default now |
  | `reply_ref` | optional: the id of a message this turn read, whose text is the reply |

  Exit `0` queued, `2` bad entry (nothing queued), `3` off here: the variables are unset, the session is not
  interactive, or no turn-end hook is installed. On `3` the skill uses the store's connector instead. `1` means the
  queue could not be written.
- **Send:** `Stop` and `SessionEnd` hooks in `~/.claude/settings.json` run
  `node "$HOME/.claude/skill-forge/skf-cloud.mjs" study --send --hook` (timeout 5 s), which starts a detached send and
  returns at once. `install` and `install --refresh` write them while both variables are set and the kept script has
  the mode, and remove them, with the queue, otherwise.
- **By hand:** `study --send --dry-run` prints the requests a send would make now; `study --send` makes them. Notes of a
  turn still running wait for its end.

## Which reply

- A note belongs to the turn it was written in: from the prompt before it to the next prompt. The turn's last note
  gets the reply; earlier notes of the same turn go without one.
- In a Project thread the reply is the turn's `post_message` texts, since nothing else reaches the owner. In plain
  Claude Code it is the assistant's text. Subagents are never read.
- A note with `reply_ref` gets the text of that message from the turn's project chat or thread reads, also when Claude
  Code saved a large result to a file. Only an agent's message is taken. The shape of those reads is the platform's,
  not ours: a message that cannot be found means the note goes without a reply, and doctor says so.
- The reply is cleaned **by pattern**: code, tables, images, URLs, paths, email addresses and ids of 24 characters or
  more go, also inside a word (`path:/x`, `bin/x.mjs:12`); a link keeps its label. A single `a/b` with no extension
  stays, since "and/or" looks the same. It is then cut to 6,000 characters, the store's limit. This is not a judgment: a
  secret or a private detail written as ordinary words stays. The rule against putting secrets in replies is the guard.
- The raw user message is never read into a request.

## The request

`POST <TUTORED_STUDY_URL>` with `Authorization: Bearer <token>` and
`{"entries":[{text, corrections, input, language, source, said_at, reply}]}`, at most 20 entries, oldest message first,
5 s, through `HTTPS_PROXY`/`NO_PROXY` like the usage push ([CLOUD-USAGE.md](CLOUD-USAGE.md)). The store answers
`{stored, updated, duplicates, refused, capture, pending}`.

| Answer | The queue |
|---|---|
| `2xx`, `refused` 0 | those lines go |
| `capture: "off"` | emptied, quietly |
| `refused` above 0 (the store's daily or waiting limit) | the whole request stays, since the answer only counts refusals; an entry sent again with the same text and time adds nothing |
| `400`, `413`, `422` | its entries are sent one by one, so one bad entry holds back no other. Once a whole request fails that way too, the rest are not split |
| anything else, or no answer | all stays, with the replies already in it, for the next turn |

## Doctor

The JSON report has a `study` block: `on`, `queued`, `lastSent`, `error`.

| Finding | When |
|---|---|
| `D-study-token-missing` | One variable without the other, a malformed URL or token, or only the old `SKF_STUDY_*` names (they are not read) |
| `D-study-send-blocked` | The last failure was "host not allowed" |
| `D-study-token-rejected` | The store answered `401`, or its own `403` |
| `D-study-send-failed` | Any other failure |
| `D-study-reply-missing` | A `reply_ref` was not found in its turn's reads |

`~/.claude/skill-forge/usage.log` gets at most two lines per send with `sink: "study"` (time, class, reason, status); never the
token or any text.

## Limits

- It runs in Claude Project threads only for now, on an environment that sets the variables; any other session exits
  `3`, like the usage push's allowlist. A Project's
  coordinator chat has no hooks, so a feed thread reads it and notes its messages (`tutored-harness`, `feed.md`).
- Notes still queued when a container is lost are lost with it.

Rollback: unset the variables or set `TUTORED_STUDY=0`. The next thread start removes the hooks and the queue, `--note`
exits `3`, and the skill uses the connector.
