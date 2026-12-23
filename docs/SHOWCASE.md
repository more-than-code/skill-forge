# Skill showcases

A showcase presents one skill the way the landing page presents the product: what it is worth to
a team, how it works, the workflow, and a real run. The Site shows it on the skill's page
(`/skills/<name>`), above the install snippet and file list. A skill without one keeps the plain page.

**The Site has its own copies.** Since 2026-12-23 it reads showcases from `showcase/<skill>/` in
[skill-forge-site](https://github.com/more-than-code/skill-forge-site), in the format below, so write or change one there.
The folders in this repository are no longer read by the Site and go when the skills move out.

## Where it lives

```
showcase/<skill>/
  showcase.json            # the four sections
  <name>.png|.jpg|.webp    # images showcase.json names, each at most 512 KB
                           # (lowercase letters, digits and hyphens, e.g. home-before-after.png)
```

The folder sits beside `inventory/`, not inside the skill, like `evals/<skill>/`: `sync` never
installs it and the lock never hashes it, so adding or changing a showcase needs no version bump.
Change it in the same PR as the skill whenever the skill's behaviour changes what it says.
`skill delete <name> --yes` removes `showcase/<name>/` with the skill; a skill removed any other
way must lose its showcase folder in the same PR, or `validate` fails.

`node bin/cli.js validate` checks every folder: the name is an installable registry skill,
`showcase.json` has exactly the fields below, every named image exists and is small enough, and the
folder holds no other files. In the Site's repository `pnpm catalog` checks them, and a showcase goes
public with the Site's next release.

## showcase.json

| Field | Holds |
|---|---|
| `value` | About two lines (at most 400 characters): what the skill saves or wins for a team. Not its mechanics |
| `howItWorks.title` | The finding the diagram makes, as a sentence (at most 120 characters) |
| `howItWorks.stages` | 2 to 4 boxes drawn left to right: `name` (at most 18 characters), 1 to 4 `lines` (at most 26 each), optional `accent: true` on at most one box, the one that matters most |
| `workflow` | 2 to 6 steps (at most 200 characters each), in order, as the skill's own text lays them out |
| `inAction` | Optional. 1 to 6 items, each with a `caption` (at most 300 characters), a `source` (at most 200: what was run, on which commit, and the date) and exactly one of: `image` (`file`, `alt`), `excerpt` (at most 1500 characters, newlines kept: the tool's output as printed, or say in the caption that it is a summary) or `swatches` (1 to 16, each a `name` of at most 10 characters and a `hex` as `#RRGGBB`). `showcase.json` itself is at most 64 KB |

A showcase needs `howItWorks`, `operation` or both. The **explainer** fields below are optional and
show how a skill operates, not what it is worth; the `skill-explainer` skill writes them. Each
diagram object has a `title` (the finding, at most 120 characters) and an optional `caption` (at
most 200).

| Field | Holds |
|---|---|
| `model.layers` | The skill's mental model as a stack, top to bottom: 2 to 6 layers, each `name` (at most 36), `holds` (at most 56), `owner` (who changes it, at most 40), optional `ownerNote` (at most 44) and `accent: true` on at most one |
| `model.heads` | Optional. The two column heads, when the rows are not a stack of layers (a mapping of items to destinations, say): `name` (the left column, at most 36) and `owner` (the right, at most 24). Without it the Site uses "Layer, top to bottom" and "Who changes it" |
| `operation` | Three columns joined by connectors: `reads` (1 to 4 boxes: what the skill reads), `steps` (2 to 5, drawn inside the skill's own box) and `outputs` (1 to 4: what it hands back, named by who acts). Boxes have a `name` (at most 22; steps 24) and `lines` (at most 32 each: reads 1 to 2, steps 0 to 2, outputs 1 to 3). Every step has `where` (where it runs, at most 16, such as "on the machine"; together they are the skill's operating model) and `gate` (a decision a person makes before it, at most 30, drawn as a marker above the step). A read or output may have `step` (a step number): its connector meets that step; without one it meets the skill's name. Shown in place of `howItWorks` when both exist |
| `fit.parts` | 1 to 4 neighbours drawn around the skill: `name` (at most 26), 1 to 2 `lines` (at most 30: the relation), optional `skill: true` when `name` is a registry skill (validate checks it; the Site links it), optional `relation` (what the part is to the skill: `calls`, `called-by`, `hands-to`, `instead` or `follows`; the Site writes it on the connector) |
| `icon` | Optional, on a step, a read or an output only: one of `machine`, `cloud`, `person`, `repo`, `tracker`, `files`, `lock`, drawn from Lucide (laptop, cloud, user, git-branch, list-checks, files, lock) beside the label, never in place of it. A step's icon stands for its `where`, so steps in the same place share one; a gate always shows `person`. At most five kinds on a page |
| `tools` | Optional, on a read or output only (never a step): 1 to 3 example tools that fill that box's role, such as "GitHub", "GitLab", at most 28 characters together. Drawn as one line under the box's text ("e.g. GitHub, GitLab"), as examples, never requirements; steps stay tool-neutral |
| `useCases` | 2 to 6 cards: `ask` (what someone says, at most 100) and `get` (what they get back, at most 200) |
| `highlights` | Optional to `validate`, but every explainer page should have three (skill-explainer's first-glance rule). 2 to 3 points a visitor should take away at a glance: `title` (at most 40) and `line` (one sentence, at most 100). What the skill guarantees, in the reader's words, true of every case |

A skill page with a showcase reads in layers, so a visitor learns what the skill is and whether
it fits before any detail:

1. The skill's name, its one-line summary and `value` (one line): what it is and who it is for.
2. `highlights`, short.
3. The diagrams: model, then operation (or howItWorks).
4. Use cases, the workflow and in action, then how to install it.
5. Fit (related skills), the full description (folded) and the files.

The workflow list shows only when there is no `operation` diagram, which already lists the steps.

All text is in English (the Site shows no CJK characters; `validate` refuses them) and is shown as plain text: Markdown, HTML and links appear literally, so leave them out. The Site draws the diagram and swatches itself with its
own design tokens, so a showcase holds no SVG, CSS or script. SVG text does not wrap, which is why
the box and swatch lengths are capped. Images must be real PNG, JPEG or WebP files, not links.

## Rules

- **Facts only.** Every line traces to the skill's own text or to the run its `source` names.
  Nothing planned, no placeholder numbers, no usage or install counts until the platform records them.
- **Real samples from our own products only.** Runs on Skill Forge's own Site and repos, or on
  other products we make. Never show a third-party brand as if it used the skill. Anything made up
  is captioned "Illustrative".
- **No private data.** No customer, project, person, host or private repository names in images or
  excerpts; crop or trim them.
- **Before and after** images say which side is which in the image, the caption and the alt text, and
  `source` names the commit of each side (not "the live site" or a branch, which move).
- **Public only when shipped.** An image of unreleased work goes in only once the change it shows
  is merged where the Site's snapshot reads it.
