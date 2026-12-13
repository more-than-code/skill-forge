---
name: skill-explainer
description: Explain how a Skill Forge skill works, as diagrams on its Site page - its mental model, what it reads, its steps and what it hands back, where each step runs and where a person decides, the skills and tools it works with, and its use cases - by writing the explainer fields of showcase/<skill>/showcase.json from the skill's own text. Activate when asked to illustrate, diagram, explain or visualise how a registry skill operates, or to add or refresh a skill's showcase or polish a skill's page. Not for selling a product (landing-page) or for one-off diagrams in chat or artifacts.
---

# Skill explainer

A skill page lists a description and files; a reader still cannot tell what the skill does
when it runs. An explainer shows it with pictures the Site draws itself. A good one is not a
correct table of the skill's parts: it makes the one idea a newcomer needs visible at a glance.

The diagrams it can use:

1. **What does it assume about the world?** (`model`: rows with two named columns; a stack of
   layers by default)
2. **What does it read, do and hand back?** (`operation`: reads, steps, outputs, with where each
   step runs and where a person must say yes)
3. **What does it work with?** (`fit`: neighbours, each with its relation)
4. **When would I reach for it?** (`useCases`: what someone asks, what they get)
5. **Which tools fill its open roles?** (`tools` on the operation's read and output boxes: a
   short line of examples, such as GitHub for the code host or Defect Drainer for the tracker)

The format, limits and order are in skill-forge `docs/SHOWCASE.md`; `node bin/cli.js validate`
enforces them. This skill is about choosing what goes in.

## 1. Read the skill, all of it

Read `inventory/skills/<name>/SKILL.md` and every companion file it points to, and any doc
it cites. Note, with the line each comes from:

- the nouns it manages (layers, files, branches, items, phases) and who changes each;
- what it reads before acting, and what it writes or proposes, split by **who acts** on each
  output (the agent now, the owner, a PR, another system), and which step produces it;
- the steps it numbers, **where each runs** (this machine, a cloud thread, CI) and **where a
  person must decide** before the next one;
- the things it must never do;
- every product or tool it names, and the role each plays (tracker, code host, agent harness);
- the skills, scripts and tools it names, and the verb that joins them;
- the triggers in its description.

## 2. Write the one idea first

Before choosing any picture, write one sentence: what must a newcomer understand first about
this skill? Name what moves or changes, where, and who decides ("Nothing leaves the machine
without the owner's yes, and nothing is deleted before the cloud sees it arrive"). It becomes
the title of the diagram that shows it, and the test in step 6 checks the drawing against it.
If the sentence needs the skill's own jargon to make sense, it is not the idea yet.

### Then write the page for the first glance

A visitor decides in a few seconds whether the page is for them. The Site shows a page with a
showcase in layers (`docs/SHOWCASE.md`): what it is, the key points, the diagrams, the detail,
then related skills and the rest, with the skill's long description folded away at the end.

**Every explainer page opens the same way: a one-line value statement, then three key points.**
Write both for every showcase, new or refreshed; the long description stays folded below, so
nothing a newcomer needs first may live only there. Write each layer for its place in that order:

- **`value` is one line: what the skill is and who it is for.** Open with the situation a reader
  would recognise ("Retire a laptop"), then what the skill does about it, in one sentence.
  Mechanics and guarantees go to the key points and the diagrams.
- **`highlights` are the three things that matter most**: what the skill guarantees, in
  the reader's words (two only when a third would repeat one). Check each against the skill's
  text; one that is true of most items but not all is reworded until it is true of all ("Nothing worth keeping is lost", not "every file
  gets a place" when caches are deleted on purpose).
- **Short, plain, quotable lines.** A post, a reply or a slide about the skill is cut from the
  page, so `value` and `highlights` must read well lifted out alone, about the length of a
  short post. The page stays the full version: shorten a post from the page, never the page to
  a post.
- **Don't overwhelm.** One idea per section; cut a line that changes nothing a reader would do.
  Detail goes lower (captions, use cases), not into the boxes. Three strong use cases beat six
  similar ones.

## 3. Core first, tools as examples on its boxes

Draw the skill's core workflow first, in tool-agnostic words: "log it in the tracker", "push to
the code host", "the agent's session data", not a product name. Products (Defect Drainer, Jira,
GitHub, Claude Code and the like) never appear in the model or the steps. They go in the same
operation diagram, as `tools` on the read or output box whose role they fill (the clones on the
code host: GitHub, GitLab; the work items in the tracker: Defect Drainer, Jira), one short line
of examples, so the reader sees the core and how it is used in one picture, and a reader with
other tools sees the skill still fits. Add them only where they help a reader place the box;
a box that is plainly the machine's own files needs none. No separate section lists them. When one box
holds two roles (repos and tracker), name each role in its lines and give one example per role,
in the same order, so no reader takes a tracker for a code host. Name only tools the skill's own
text names (its roles table or adapters); add an alternative to the skill first, not just to
the picture.

**Exception: the product is the subject.** When a skill exists to work one product (the Defect
Drainer workflow, the steward of a Claude Project), that product is the skill's subject, not an
open role: name it in the model and steps ("DD verifies", "Project instructions"), since a
tool-neutral word would hide what the skill is for. Every other product still goes in `tools`. Commands and file names the core itself runs stay in the
boxes (`git ls-remote`). When the skill's own text ties a step to one product, say so in the PR
and propose splitting the skill into a core and adapters before drawing it; do not hide the tie
in the picture. A product the skill works with as a neighbour (a skill it calls, a script it
runs) stays in `fit`.

## 4. Choose the shape that shows it

Pick each diagram for what it must show, and fill every fact from step 1 into a field, not a
caption:

| The skill's structure | Use | Fields that carry it |
|---|---|---|
| Layers or tiers that load or override in order | `model` as a stack | `layers` (`owner` = who changes it); default column heads |
| Things sorted into destinations or kinds | `model` as a mapping | `heads` naming both columns (for example "On the machine, and where it goes" / "How it moves"), `holds` = the destination |
| A point where a person must say yes | `operation` | `gate` on the step it unlocks ("Owner's yes to the exact list") |
| An output one step produces, an input one step reads | `operation` | `step` on that read or output, so its connector meets that step |
| Roles the core leaves to a tool (tracker, code host, agent harness) | `operation` | `tools` on the read or output box that role fills: up to three examples on one line; never on steps |
| Neighbours of different kinds | `fit` | `relation` on each part: `calls`, `called-by`, `hands-to`, `instead` or `follows` |

- `operation`: always, unless the skill is a plain list of rules (then `howItWorks` alone). Two
  to five steps: merge sub-steps rather than abbreviate them. **Every step says where it runs**
  (`where`: "on the machine", "from the cloud", "in the session", "with the owner"; when the
  skill lets a step run in more than one place, say so, as in "machine or cloud"). Where each
  step runs is the skill's operating model: it shows what stays local and what touches the
  cloud or another system, so the caption states it in one sentence ("The audit, rescue and
  delete run on the machine; the check runs from the cloud"). `validate` refuses a step without
  `where`. Give every read and output a
  `step` when one step reads or produces it; leave it out only when the skill as a whole does.
- **Icons, sparingly.** An icon lets a reader get the rough idea at first glance: which steps
  stay on the machine, which run in the cloud, where a person decides. Icons come from Lucide,
  the open-source icon library (ISC licence), so their style is consistent and many are already
  familiar. The Site draws a small fixed set of them, each with one meaning: `machine` (the
  owner's computer), `cloud` (a cloud session or workspace), `person` (a person decides; every gate shows it), `repo` (a code repository or
  host), `tracker` (work items), `files` (shared files), `lock` (secrets). Put `icon` only on
  the key roles: a step (it stands for the step's place, so steps that run in the same place
  share one), and a read or output that is one of these things. Never on layers,
  lines or use cases. An icon sits beside its label and never replaces it, and it means the
  same thing everywhere on the page. Use at most five kinds on a page, and leave a box without
  one when no icon fits it exactly: an approximate icon teaches the wrong thing, and too many
  lose their meaning. `validate` refuses an unknown icon, two icons for one place, and a sixth
  kind.
- `model`: only when the skill rests on a structure a reader must hold in their head. A skill
  with no such structure gets none; an invented stack misleads. A mapping is not a stack: name
  its columns with `heads`, or the page labels them "Layer" and "Who changes it".
- `fit`: when the skill names other skills or tools it calls, hands off to or is called by.
  Mark registry skills `skill: true` so the Site links them. At most four; pick the ones a
  reader would otherwise confuse with it or need beside it.
- `useCases`: two to six, from the description's triggers, phrased as the user would say it.
  `get` names the concrete thing returned (a report, a PR, text to paste), not a benefit.

Each diagram's `title` states the finding ("It reads the whole setup, then hands each fix to
whoever can make it"), not a label ("Operation"). The diagram that shows the one idea carries
the step 2 sentence as its title.

## 5. Write it

- **Facts only.** Every box traces to the skill's text. Nothing planned, no counts, no claims
  of use. If the text is unclear, quote it in the PR and ask; do not guess.
- **Plain words.** Command and file names as written (`install --top-up`, `skill-forge.json`).
  A term the skill coins ("lines", "the store", "harvest") is replaced with a plain word or
  explained once where it first appears; a box must make sense to someone who has not read the
  skill. No marketing adjectives.
- **Fit the boxes.** SVG text does not wrap, so the limits in `docs/SHOWCASE.md` are hard.
  Split a line at a natural break; never cut a word. When a fact does not fit, find the plain
  short way to say it rather than a fragment.
- **One accent at most**, on the layer that matters most. Gates are drawn in their own colour,
  so they need no accent.
- `value` and `workflow` are required by `validate`, and the page rule above asks for `highlights` too. The Site shows `workflow` only when there is no
  `operation` diagram, so keep it the full ordered list. Add `inAction` only with a real run
  (its `source` names the commit or version and date). Look for one first: run reports, tracker
  items filed after a run, PRs that cite a run. Leave it out rather than invent one, and say in
  the caption when an excerpt summarises a report rather than printing output.

## 6. Check and hand off

1. `node bin/cli.js validate` in skill-forge (showcases need no lock or version bump).
2. Preview on the Site: in a skill-forge-site checkout, `pnpm catalog <skill-forge checkout>`,
   then `pnpm build` and look at `/skills/<name>` in light, dark and at 390px. A box whose
   text overflows is a text fix, not a layout change.
3. **Newcomer test.** From the diagrams alone, without the skill's text, answer: what moves or
   changes, where each step runs (every step, none left blank), when a person decides, and which step produces each output.
   Then read the step 2 sentence: does the drawing show it without the caption? Any answer
   that needs the caption or the skill's text is a gap in the drawing; fix the fields, not the
   caption. Last: would someone who uses other tools (another tracker, code host or
   agent) see that the core fits them? If a product name sits in a step or the model, move it to `tools` on the box it fills.
4. **First-glance test.** Screenshot the page before and after at 390px and at desktop width.
   Does the page open with the one-line value and three key points? From the first screen
   alone, can a newcomer say what the skill is and whether it fits them?
   For each diagram: is it clear at a glance, readable on a phone, and would it work as an
   image on its own? Too much text in the boxes is the usual fault.
5. Open the skill-forge PR into the repo's base branch with the before and after screenshots of
   each diagram, and list the lines a post could lift. The Site shows the explainer after its
   next catalog refresh from skill-forge `main`.
