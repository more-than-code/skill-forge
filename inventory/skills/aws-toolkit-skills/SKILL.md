---
name: aws-toolkit-skills
description: >
  Retired: to add an AWS Agent Toolkit skill to a project, use skill-forge-import.
---

# AWS skills for one project (retired)

Retired on 2026-12-01. The AWS Agent Toolkit skills (github.com/aws/agent-toolkit-for-aws,
Apache-2.0) are a trusted source in the Skill Forge registry. To give a project one of them,
use the `skill-forge-import` skill: it imports the chosen skill into the registry with its
source, commit and licence, and the project declares it in `skill-forge.json`
`skills.dependencies`, not as a `skills.local` copy. Skills a repo already keeps under
`.agents/skills` keep working; move them to registry imports when convenient.
