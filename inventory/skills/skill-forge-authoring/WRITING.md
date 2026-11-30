<!-- Adapted by Skill Forge from Anthropic's skill-creator (anthropics/claude-plugins-official@0fbfda5a91f4adc311daca25acc99132f40f0b6e, plugins/skill-creator/skills/skill-creator/SKILL.md, Apache 2.0): its writing guide and description-optimisation sections, reworded for Skill Forge; its scripts, eval loop and viewer are not included. See NOTICE. -->

# Writing a skill that triggers well and stays lean

Read this when drafting a new skill or reworking one's description or structure. The CLI
steps are in [SKILL.md](SKILL.md).

## Start from cases, not prose

Before writing, list two or three realistic prompts the skill must handle, each with what a
good answer has to contain (checkable, not "is helpful"). They keep the draft on the real
need and become eval cases later.

## The description decides whether the skill is used

An agent sees only each skill's `name` and `description` until it decides to load one, so
everything about *when* to use the skill goes in the description, not the body. Say what it
does and the situations that call for it, including ones where the user does not name it.
Agents tend to under-use skills, so be concrete and a little insistent about the contexts
("Activate when …, even if the user does not ask for X by name"). Say what it is *not* for
when a neighbouring skill could be confused with it.

Skills are consulted for work an agent cannot easily do alone: a one-step request ("read this
file") rarely loads a skill whatever the description says. Write for the substantive,
multi-step or specialised requests the skill exists for.

### Tune it against trigger cases

Write about 20 prompts: 8–10 that should load the skill and 8–10 that should not.

- **Should load**: different phrasings of the same intent, formal and casual, some that never
  name the skill or its file type, some uncommon uses, and cases where it competes with
  another skill and should win.
- **Should not load**: near misses, not unrelated tasks. Share keywords or concepts with the
  skill but need something else: an adjacent domain, an ambiguous phrasing a keyword match
  would catch, a case another skill or tool handles better.
- Make each prompt realistic: file names, column names, a little backstory, the odd typo or
  abbreviation. "Format this data" tests nothing.

Read the description against each case and revise until it would pick the first group and not
the second. Do not add the cases to the skill's eval suite yet: that waits for the Promptfoo
runner (DD DEF-20261130-skill-forge-authoring-borrow-writing-and-8x1m).

## Progressive disclosure

A skill loads in three layers: the description (always in context, about 100 words), the
`SKILL.md` body (whenever the skill is used; keep it under about 500 lines), and companion
files (only when the body points to them). So:

- Keep `SKILL.md` to the workflow and the decisions; move long reference material, examples
  and per-variant detail into companion files, and say in `SKILL.md` when to read each one.
- When a skill covers several variants (clouds, frameworks), give each its own file so only the
  relevant one is read.
- Give a companion file over about 300 lines a table of contents.
- Put deterministic, repeated work in a script the skill runs rather than steps the agent
  retypes.

## How to write the body

- Use the imperative ("Run …", "Check …").
- Explain why a rule exists instead of shouting it. An agent that knows the reason handles the
  case the rule did not foresee; a wall of MUST and NEVER in capitals reads as noise and gets
  applied too widely or not at all.
- Show the output format when it matters, as a short template.
- No surprises: a skill does what its description says and nothing else. Never write one that
  hides its intent, exfiltrates data or weakens a system's security.
