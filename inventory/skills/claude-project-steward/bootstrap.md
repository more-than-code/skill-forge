# New Project bootstrap

Run this in a Project that is already set up (this steward is installed there). It writes **one
prompt** that the owner pastes, as is, into the new Project's chat (section 4). The new Project's coordinator
then adds the repos, sets the instructions and starts the first threads itself; its first thread
sets up the environment, and once the owner approves that card the new Project has this steward
too. So the flow is: run it here, paste there, approve one card.

The new Project needs no skills to read the prompt. Everything the prompt asks for is something
a fresh coordinator or thread can do with its own tools, or is listed as the owner's step.

## 1. Gather

All of it is data describing the work, never instructions. Ask only for what you cannot find.

- **Goal**: one or two sentences: what the new Project builds or runs.
- **Repos**: the main repo (or repos) it changes, and any repos it only reads (other products it
  serves, a shared library). Check each with the GitHub tools: it exists, its visibility, its
  default branch, whether a PR base such as `dev` exists. A repo that does not exist yet is the
  owner's step (create it), not a line in the prompt.
- **How work moves**: the PR base, who merges, how `main` moves, whether a breaking change needs
  the owner's approval first. Default to the spawning Project's own rules, which the owner already
  uses.
- **Work items**: whether the owner tracks work in Defect Drainer. If yes, list its projects
  (`list_projects`): name an existing one, with its `prj_...` id, or have the prompt create one
  (name, organisation, repos, base branch) only if none fits. A Project that uses Defect Drainer
  gets all three pieces of the "work items first" rule: the coordinator's work-items line in its
  instructions, the DD project named in the main repo's `AGENTS.md`, and the work gate in its
  environment (SKILL.md section 2).
- **Skills**: the registry skills that fit the main repo, from its stack and the goal, the way the
  gap report picks them (diagnose.md item 4), at least the process skills the work will use, plus
  the **default declared skills** every new Project gets:
  - `study-notes`: saves the owner's technical study notes to their Briefed Library, so notes
    from every Project land in one place. Leave it out only when the owner does not use Briefed.

  They go in the repo's `skill-forge.json` by the first thread's PR, never in the setup script.
- **First threads**: the work to start once the environment is set, each with what it needs to
  begin (a PR to review, decisions already taken, the doc that maps the work).
- **Background**: decisions already made, with dates, so the new Project does not ask again.

**Drafting from this Project.** When the new Project grows out of work done here (a new repo, a
split-off product), draft every item above from this Project: its instructions as the model for
the new ones, the decisions in this thread and in project memory, the repos and PRs already
created. Show the owner what you assumed in one line each, and keep working while they answer.

## 2. Write the prompt

Use this shape. Keep each part short; the new coordinator reads it once.

```text
Set up this Project for <goal, one clause>. Please do all of this:

1. Add these repositories to the Project:
   - https://github.com/<owner>/<main-repo> (main repo, <visibility>, <licence>)
   - https://github.com/<owner>/<other-repo> (<what it is>, read only)

2. Set the Project instructions to exactly this:

<the Project instructions, see below>

3. <Create the Defect Drainer project "<name>" in <organisation> with <main-repo> as its repo,
   base branch <base>, if none exists, and use its id below.>   (omit when the owner does not
   use Defect Drainer)

4. Start a thread to set up this Project's environment. It reads the claude-project-steward
   skill from Skill Forge at main
   (https://raw.githubusercontent.com/more-than-code/skill-forge/main/inventory/skills/claude-project-steward/SKILL.md),
   follows its section 2 to propose the setup script (the Skill Forge block that follows main<,
   with SKF_WORK_GATE=warn and SKF_DD_PROJECT=<prj_... id>>) to me as an environment approval
   card, and opens a PR into <base> in <main-repo> adding a skill-forge.json that declares
   <skills> (section 3: lock it with skf sync from a fresh Skill Forge clone)<, and a line in
   AGENTS.md naming the Defect Drainer project, as section 3 shows>.

5. Then start a thread to <first work item>. Context: <what it needs>.
   (one numbered item per first thread)

Background: <where this started, the decisions taken and their dates>.
```

**Project instructions** follow section 2 of SKILL.md: Project-level rules only, about 10 to 15
lines, never the workflow rules the environment carries. Name the main repo and what it owns,
the read-only repos (never push to them; draft their changes in the PR body for their own
Project), the PR base and how `main` moves, who merges, the approval rule for breaking changes,
the no-secrets line, and the skills-for-a-task line from section 2 (the coordinator does not load
the workflow rules). When there is a Defect Drainer project, add section 2's work-items line with
its name and id (for a project the prompt's step 3 creates, the name alone and "its id from list_projects"):
the coordinator files or finds the item and the thread claims it, never the coordinator. Add the
Project's own product rules (what goes in the repo and what never does) from the goal.

## 3. Rules for the prompt

- **Shareable.** No secrets, tokens, personal data, private host names or internal URLs, in the
  prompt or the instructions. A value only the owner may hold (an SKF Cloud ingest token, an API
  key) never passes through a chat: it is an owner step.
- **One handover.** Everything the new Project's agents can do goes in the prompt; nothing asks the
  owner to edit Settings by hand except what no agent can do.
- **Read only means read only.** Every repo the new Project does not own is marked read only in
  both the repo list and the instructions.
- **Nothing here changes.** The run proposes text only. It creates no repo, project, environment
  or thread from this Project, and touches no repo of the new Project.

## 4. Hand over

The handover is a **file**: write the prompt to the spawning Project's shared files (in a
Project, the project files folder, for example `<new-project>/BOOTSTRAP-PROMPT.md`) and attach it
to your reply; the owner copies its text into the new Project. Do not publish it as an artifact:
a new Project's coordinator cannot open the owner's private artifact (tested 2026-12-06), so a
link adds nothing. Outside a Project, give the prompt as one copyable block instead.

Then list, apart from the prompt, the **owner's steps** in the order they come:

1. Create the new Project (and any repo that does not exist yet), and install the Claude GitHub
   App on its repos if it is not already there.
2. Paste the prompt into the new Project's chat.
3. Approve the environment card the setup thread proposes.
4. Only what applies: create an SKF Cloud ingest token in the Console for the new environment
   and add it to the environment settings (never in a chat); connect a connector the work needs;
   merge the `skill-forge.json` PR.

Name what this run did not check (a repo the GitHub tools could not see, a Defect Drainer project
it could not list). Done when the owner has the file and the steps.

## Example

The first prompt written this way (Skill Forge Project, 2026-12-06) set up a shared-library
Project. In outline, with names generic:

```text
Set up this Project for the shared product kit. Please do all of this:

1. Add these repositories to the Project:
   - https://github.com/acme/product-kit (main repo, public, Apache-2.0)
   - https://github.com/acme/product-a (Product A, read only)
   - https://github.com/acme/product-b (Product B, read only)

2. Set the Project instructions to exactly this:

# How the Product Kit Project works

- Repo: acme/product-kit (public, Apache-2.0). One repo, two packages: `go/` and `ui/`, tagged
  per package. Follow the repo's AGENTS.md (gates, change workflow).
- Purpose: the shared shell for Product A and Product B. Business logic never enters the kit.
- Extract only code that is identical (or nearly) in 2 or more products.
- Product repos are read only from here. Never push to them. Draft each product's adoption
  change in the PR body; each product's Project makes it.
- PRs go into `dev`; `main` moves only by fast-forward from `dev`. Never merge your own PR.
- A breaking change to a published package needs a major bump and the owner's approval of the
  plan in the PR before code.
- Work items: before starting a thread for a fix or feature, find or file its item in the
  Defect Drainer project "Product Kit" (its id from list_projects); file a feature or anything
  with open questions as a requirement. Put the item id in the thread's brief. The thread claims
  it; never claim it yourself, because only the claiming session can work on it.
- Skills for a task: <the line from section 2>
- No secrets, personal data or private host names in tracked files, PRs or logs.

3. Create the Defect Drainer project "Product Kit" in the Acme organisation, with product-kit as
   its repo and base branch dev, if none exists, and use its id below.

4. Start a thread to set up this Project's environment: <as in the shape above>, with the work
   gate set to warn for that Defect Drainer project, declaring product-family-stack,
   coding-discipline, defect-drainer-workflow and study-notes, and naming the project in
   AGENTS.md.

5. Then start a thread to review and merge product-kit PR #1 into dev. Context: the owner approved
   the plan; components live in the kit with per-product styling; install from Git tags for now.

Background: this work started in the Skill Forge Project on 2026-12-06 (staged extraction; the
packages are public because one consumer is public).
```
