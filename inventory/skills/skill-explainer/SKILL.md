---
name: skill-explainer
description: Explain how a Skill Forge skill works, as diagrams on its Site page - its mental model, what it reads, its steps and what it hands back, the skills and tools it works with, and its use cases - by writing the explainer fields of showcase/<skill>/showcase.json from the skill's own text, so a visitor knows at a glance what the skill is and whether it fits. Activate when asked to illustrate, diagram, explain or visualise how a registry skill operates, to add or refresh a skill's showcase, or to polish a skill's page. Not for selling a product (landing-page) or for one-off diagrams in chat or artifacts.
---

# Skill explainer

A skill page lists a description and files; a reader still cannot tell what the skill does
when it runs. An explainer answers a visitor's first question in words, then four more with
pictures the Site draws itself:

0. **What is it, and is it for me?** (`value` and `highlights`: see "Write for the first glance")
1. **What does it assume about the world?** (`model`: a stack of layers, each with who changes it)
2. **What does it read, do and hand back?** (`operation`: reads, steps, outputs)
3. **What does it work with?** (`fit`: skills and tools around it)
4. **When would I reach for it?** (`useCases`: what someone asks, what they get)

The format, limits and order are in skill-forge `docs/SHOWCASE.md`; `node bin/cli.js validate`
enforces them. This skill is about choosing what goes in.

## 1. Read the skill, all of it

Read `inventory/skills/<name>/SKILL.md` and every companion file it points to, and any doc
it cites. Note, with the line each comes from:

- the nouns it manages (layers, files, branches, items, phases) and who changes each;
- what it reads before acting, and what it writes or proposes, split by **who acts** on each
  output (the agent now, the owner, a PR, another system);
- the steps it numbers, and the things it must never do;
- the skills, scripts and tools it names, and the verb that joins them;
- the triggers in its description.

## 2. Write for the first glance

A visitor decides in a few seconds whether the page is for them. The Site shows the page in
layers (`docs/SHOWCASE.md`): what it is, the key points, the diagrams, the detail, then related
skills and the rest. Fill each layer for its place in that order:

- **`value` says what it is and who it is for**, in two plain sentences: the situation a reader
  would recognise ("handing back a laptop"), then what the skill does about it. Mechanics come later.
- **`highlights` are the two or three things that matter most**: what the skill guarantees, in
  the reader's words. Check each against the skill's text; a highlight that is true of most
  items but not all is reworded until it is true of all.
- **Short, plain, quotable lines.** A post, a reply or a slide about the skill is cut from the
  page, so its `value` and `highlights` should read well lifted out alone, about the length of a
  short post. The page stays the full version: shorten a post from it, not the page to a post.
- **Don't overwhelm.** One idea per section; cut a line that changes nothing a reader would do.
  Detail goes lower (workflow, use cases), not into the diagrams. Three strong use cases beat
  six similar ones.

## 3. Choose the diagrams

- `operation`: always, unless the skill is a plain list of rules (then `howItWorks` alone). Reads on the left, the
  skill's numbered steps in its own box, outputs on the right grouped by who acts. Two to five
  steps: merge sub-steps rather than abbreviate them.
- `model`: only when the skill rests on a structure a reader must hold in their head (load
  layers, phases, tiers, an approval ladder). A skill with no such structure gets none; an
  invented stack misleads.
- `fit`: when the skill names other skills or tools it calls, hands off to or is called by.
  Mark registry skills `skill: true` so the Site links them. At most four; pick the ones a
  reader would otherwise confuse with it or need beside it.
- `useCases`: two to six, from the description's triggers, phrased as the user would say it.
  `get` names the concrete thing returned (a report, a PR, text to paste), not a benefit.

Each diagram's `title` states the finding ("It reads the whole setup, then hands each fix to
whoever can make it"), not a label ("Operation").

## 4. Write it

- **Facts only.** Every box traces to the skill's text. Nothing planned, no counts, no claims
  of use. If the text is unclear, quote it in the PR and ask; do not guess.
- **Plain words, the skill's own terms.** Command names and file names as written
  (`install --top-up`, `skill-forge.json`); no marketing adjectives.
- **Short labels.** A box holds a name of two or three words and at most one short line, so the
  diagram reads at a glance on a phone and as a picture on its own. The limits in
  `docs/SHOWCASE.md` are the ceiling, not the target; the explanation goes in the `caption` or
  `workflow`. Steps can be names alone. Never cut a word to fit.
- **One accent at most**, on the layer or step that matters most.
- `value` and `workflow` stay required; add `inAction` only with a real run (its `source` names
  the commit or version and date). Look for one first: run reports, Defect Drainer items filed
  after a run, PRs that cite a run. Leave it out rather than invent one, and say in the caption
  when an excerpt is a summary of a report rather than printed output.

## 5. Check and hand off

1. `node bin/cli.js validate` in skill-forge (showcases need no lock or version bump).
2. Look at every diagram, before and after: screenshot the live page and the preview at phone
   width (390px) and desktop width. Preview on the Site: in a skill-forge-site checkout,
   `pnpm catalog <skill-forge checkout>`, then `pnpm build`, and look at `/skills/<name>` in
   light and dark. For each diagram, say whether it is clear at a glance, readable on a phone,
   flows in one direction, and would work as an image on its own; too much text is the usual
   fault. A box whose text overflows is a text fix, not a layout change.
3. Open the skill-forge PR into the repo's base branch with before and after screenshots of each
   diagram, and list the lines a post could lift. The Site shows the explainer after its next
   catalog refresh from skill-forge `main`.
