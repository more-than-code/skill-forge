---
name: social-posts
description: >
  Plan and draft the owner's own social posts for X and LinkedIn, which they publish by hand: a
  posting calendar that mixes their themes, drafts fitted to each platform, one consistent voice,
  and a log of what went out so posts and angles are not repeated. Activate when the user asks
  for a post, a thread, a week of posts or a posting plan for X or LinkedIn, or asks what they
  have already posted, even without saying "social". Not for publishing or scheduling through a
  service or API (it never posts), for other channels (content-creation), or for a full
  multi-channel campaign brief (campaign-plan).
---

# Social posts for X and LinkedIn

This skill plans and drafts. The user publishes every post themselves. Never ask for an account,
API key or posting service, and never post on their behalf.

It builds on two other skills. content-creation covers general post structure, and campaign-plan
covers multi-channel campaigns. This skill adds the platform limits, one voice kept on file, and
a log that stops repeats.

## Settings: the `docs/social/` folder

Everything lives in the repository the user works in. A different folder can be named in
`voice.md`.

| File | Holds | If missing |
|---|---|---|
| `docs/social/voice.md` | Voice, themes, audience per platform, cadence, words to avoid | Ask the questions below once, then write it |
| `docs/social/log.md` | One line per published post | Create it empty |
| `docs/social/drafts/<date>-<slug>.md` | Drafts waiting to be published | — |

To set up `voice.md`, ask one batch of questions:
1. Who is each platform's audience?
2. What are the two to five themes, and how should they be mixed?
3. What are three to five voice traits, each with a "this, not that" example?
4. Which words, claims or topics should be avoided?
5. How often do they want to post on each platform?

Cadence has no default. If the user has not set it, plan only what they ask for, and say that
no cadence is set.

```markdown
# Social voice
Audience: X: <who> · LinkedIn: <who>
Themes (mix): <theme> 40% · <theme> 40% · <theme> 20%
Voice: <trait>: "<this>", not "<that>" (3–5 lines)
Avoid: <words, claims, topics>
Cadence: X <n per week | not set> · LinkedIn <n per week | not set>
```

Log format, newest first, one line per post:

```markdown
| Date | Platform | Theme | Angle (one line) | Link |
```

## Plan a calendar

1. Read `voice.md` and the last 30 entries in `log.md`.
2. Fill the period at the set cadence, mixing themes by their shares.
   - Don't run the same theme twice in a row on one platform.
   - Never reuse an angle from the log. A new fact about an old topic is a new angle; the same
     point in new words is not.
3. For each slot, give the date, platform, theme, angle in one line, and the source fact it rests
   on (a release, a result, something the user did). If a slot has no real fact behind it, say so
   rather than inventing one.
4. Show the plan and wait for the user's edits before drafting.

## Draft a post

**X**
- 280 characters per post, and a link counts as 23.
- The first line carries the point. Use a thread only when each post stands alone, and number
  them `1/`.
- Use at most one hashtag, or none.

**LinkedIn**
- Up to 3,000 characters. Only about the first two lines (roughly 200 characters) show before
  "see more", so the hook goes there.
- Keep paragraphs short, one idea each, with a blank line between them.
- Add up to three hashtags at the end.
- A link in the body is fine. The user decides whether it goes in a comment instead.

**Both**
- Write in the voice from `voice.md`.
- State only what is true and shipped. A product claim must match what is live today. Mark
  anything planned as planned.
- A job-seeking post never includes contact details beyond what the user provides, or anything
  confidential about an employer or client.
- Give two variants when the hook is uncertain, and count characters for each.
- Save each draft under `drafts/`, with the platform, theme, angle and character count at the
  top.
- To check a draft against a longer brand guide, use brand-review.

## After the user publishes

When the user says a post is live, add its line to `log.md` with the link, and delete its draft.
If they edited the text before posting, take the angle from what they posted.

When asked what has been posted, answer from the log, grouped by theme. Point out themes that
have gone quiet against their share in `voice.md`.
