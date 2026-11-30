---
name: skill-explainer
description: Explain how a Skill Forge skill works, as diagrams on its Site page - its mental model, what it reads, its steps and what it hands back, the skills and tools it works with, and its use cases - by writing the explainer fields of showcase/<skill>/showcase.json from the skill's own text. Activate when asked to illustrate, diagram, explain or visualise how a registry skill operates, or to add or refresh a skill's showcase. Not for selling a product (landing-page) or for one-off diagrams in chat or artifacts.
---

# Skill explainer

A skill page lists a description and files; a reader still cannot tell what the skill does
when it runs. An explainer answers four questions with pictures the Site draws itself:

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

## 2. Choose the diagrams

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

## 3. Write it

- **Facts only.** Every box traces to the skill's text. Nothing planned, no counts, no claims
  of use. If the text is unclear, quote it in the PR and ask; do not guess.
- **Plain words, the skill's own terms.** Command names and file names as written
  (`install --top-up`, `skill-forge.json`); no marketing adjectives.
- **Fit the boxes.** SVG text does not wrap, so the limits in `docs/SHOWCASE.md` are hard.
  Split a line at a natural break; never cut a word.
- **One accent at most**, on the layer or step that matters most.
- `value` and `workflow` stay required; add `inAction` only with a real run (its `source` names
  the commit and date). Leave it out rather than invent one.

## 4. Check and hand off

1. `node bin/cli.js validate` in skill-forge (showcases need no lock or version bump).
2. Preview on the Site: in a skill-forge-site checkout, `pnpm catalog <skill-forge checkout>`,
   then `pnpm build` and look at `/skills/<name>` in light, dark and at 390px. A box whose
   text overflows is a text fix, not a layout change.
3. Open the skill-forge PR into the repo's base branch with a screenshot of each page. The Site
   shows the explainer after its next catalog refresh from skill-forge `main`.
