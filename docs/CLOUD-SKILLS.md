# How skills reach a cloud thread

A skill can reach a Claude Project thread in a few ways. They differ in when they run, what they read, whether the next
thread has the skill too, and how the Console counts it. This page explains each one, how to take a skill away again,
and where to look when one is missing.

It is about cloud threads. For Claude Code on your own computer, read [LOCAL-SETUP.md](LOCAL-SETUP.md). For why both work
the same way, read [One source, one path](HARNESS.md#the-approach-one-source-one-path).

"Environment" on this page is the Claude cloud environment your threads run in. The Console's environments are entries that
stand for such a place: see [What an environment is](CLOUD-USAGE.md#what-an-environment-is).

![When skills reach a cloud thread. When the environment is built, it installs the skills your repositories list and the steward. When each new thread starts, those are updated, the skills on the project's own list are added, and what the project removed goes. During the thread, only when asked: a session install, for this thread only, or get_skill, which reads a skill without installing it. The Console counts the first two as Declared, a session install as Session install, and does not count get_skill.](cloud-skills/when-skills-arrive.svg)

## The ways, side by side

| Way | When | Which skills | Who gets it | In the Console |
|---|---|---|---|---|
| [Environment build](#when-the-environment-is-built) | The setup script runs | Those in each repository's `skill-forge.json`, and the steward | Every thread | Declared |
| [Thread start](#when-a-thread-starts) | Each new thread | The same, updated, and those on the project's own list | Every new thread | Declared |
| [Top-up](#in-a-running-thread) | The agent runs it in a thread | Declared skills that are missing here | This thread; others get them at their own start or the next build | Declared |
| [Session install](#in-a-running-thread) | Someone asks for it | Any live skill: Skill Forge's own, third-party, or your organization's own | This thread only | Session install |
| [`get_skill`](#in-a-running-thread) | The agent calls it | Any live skill it may read, your organization's own included | This conversation only; nothing is installed | Not counted |

**Which one to use:**

- A repository's own work needs the skill: list it in that repository's `skill-forge.json`, by pull request.
- The skill is about the project or its owner, or is private to your organization: put it on the project's list, on the
  Console's Project page or with the `update_project_skills` MCP tool.
- One task needs it once: ask for a session install, or let the agent read it with `get_skill`.

## When the environment is built

A Claude Project has a cloud environment with a setup script. The script runs when the environment is first used, after
someone changes the script or the allowed hosts, and when the platform's saved copy expires, after roughly two days
([Claude's documentation](https://code.claude.com/docs/en/cloud-environments)). The result is saved, and new threads start
from that copy without running the script again.

- **Reads:** the `skill-forge.json` of every repository in the Project, and the list of extras in an older
  script (`SKF_SKILLS`), if there is one. The current script has no lists
  ([the setup script](CLOUD-THREADS.md#the-setup-script)).
- **Installs:** those skills and `claude-project-steward`, which looks after the setup. Each is the newest version that
  every repository's range accepts.
- **Does not read the project's list or your organization's private skills.** Both need the environment's SKF Cloud
  token, and the platform sets an environment's variables only after the setup script has run. They arrive at the thread
  start instead. Don't work around this by putting the token in the script.
- **Takes away:** nothing by itself. A rebuild starts clean, so a skill nobody lists any more is not there afterwards.

## When a thread starts

The setup leaves a hook that runs at the start of every new thread, before the agent's first turn. It does not run
when you return to a thread that is already open.

- **Reads:** Skill Forge's `main`, the published skills in SKF Cloud, the `skill-forge.json` of each repository as it was
  cloned, and, when the environment has an SKF Cloud token, the project's list with its private skills and rules in
  one request.
- **Updates** each installed skill to the newest version its ranges accept.
- **Adds** declared skills that are missing ([below](#the-check-for-missing-skills)).
- **Adds your organization's own skills** if an owner or admin has pressed **Allow skills** beside the environment's
  token on the Console's Tokens page. Without it they are left out, and the Project page says so.
- **Takes away** a skill that came off the project's list, one the project removed, and one that was retired
  ([below](#what-is-taken-away)).
- **Keeps** a skill whose files someone edited, and everything it has when SKF Cloud can't be reached. A thread always
  starts.
- **When SKF Cloud is down**, takes the project's list, private skills, rules and settings from the last signed copy that
  a thread of the project kept in the project's shared folder, and tells the agent how old it is
  ([PROJECT-SKILLS.md](PROJECT-SKILLS.md#when-skf-cloud-is-down)).

### The check for missing skills

Every start compares what is installed with **both** lists: each repository's `skill-forge.json` and the project's list.

| Missing skill is on | What happens |
|---|---|
| The project's list | It is installed at that start |
| A repository's `skill-forge.json` | It is installed at that start when anything else changed since the last build or start, and always in a thread that has a third-party skill or one of your organization's own. Otherwise the hook stops early and only names the skill as missing; a top-up then adds it |

Whatever is still missing after that is named to the agent with the reason, and the agent tells you in its first reply.

### What is taken away

| Skill | When it goes |
|---|---|
| Taken off the project's list | At the next thread start, unless a repository or the setup script also asks for it, or someone edited it |
| No longer in a repository's `skill-forge.json` | **Not at a thread start.** It goes when the environment is next built. To have it gone sooner, press **Remove** beside it on the Project page |

The difference is on purpose. The project's list is one answer from SKF Cloud, so a name gone from it was taken off. The
repositories' lists are files on the machine, and one may be absent or unreadable at that moment, so the hook never
removes a skill because of them. Until the next build the doctor lists the skill as left over
(`D-skill-repo-leftover`).

## In a running thread

Nothing installs by itself after the start. These happen when someone asks, or when the agent finds a declared skill
missing.

- **Top-up:** `node ~/.claude/skill-forge/skf-cloud.mjs install --top-up` adds what a repository or the project's list
  declares and this thread lacks. It replaces and removes nothing.
  Each declared skill it leaves out is named with the reason, except one the project removed. If your organization's skills
  were off for this environment and are allowed now, it adds them too.
- **Refresh:** the same command with `--refresh` in place of `--top-up` does by hand what the hook does at a thread start.
- **Session install:** the agent copies one skill into this thread (`skill-forge-import`, section 9). No list changes,
  so no other thread has it, and the thread's own later refresh leaves it alone. The command is
  `node ~/.claude/skill-forge/skf-cloud.mjs session-install <skill>`. It works for Skill Forge's own and third-party
  skills with no token, and for your organization's own by the full name (`<organization>/<skill>`), once **Allow
  skills** is pressed for the environment. Skills that only make sense on a person's own computer are refused.
- **`get_skill`:** a tool of the Skill Forge connector. It puts a skill's text into the conversation and nothing on
  disk, so it needs no token on the environment. It works with what the connected person may read. The agent has to
  read the skill again in a new conversation.

A newly installed skill can take up to about 90 seconds to appear in a running thread.

## When a change takes effect

| You do this | It applies |
|---|---|
| Add a skill to the project's list, or take one off | At the next new thread. A skill taken off stays if a repository or the setup script also asks for it |
| **Remove** a declared skill on the Project page | At the next new thread, for this project only. No repository file changes, and **Undo** brings it back |
| Add a skill to a repository's `skill-forge.json` | Once merged into the branch threads clone: usually at the next new thread, at the latest when the environment is next built. Top-up adds it now |
| Take a skill out of a repository's `skill-forge.json` | When the environment is next built |
| Publish a new version | At the next new thread, if the ranges accept it. `^0.2.0` accepts 0.2.5 but not 0.3.0 |
| Press **Allow skills** for an environment | At the next new thread. In a running thread, a top-up adds those on the project's list or in a repository now |

## How the Console counts it

**The Project page** lists what each environment reported at its last thread start or top-up. *From* says who asks for the
skill: the project's own list, a repository by name, or the environment. A session install is not on this page.

**The Skills page** counts loads: each time an agent opened a skill to use it. The *Source* filter shows how the skill had
got there:

| Source | Means |
|---|---|
| Declared | A repository, the project's list or the environment asks for it, and Skill Forge installed it |
| Session install | Installed for that thread only |
| External | Skill Forge did not install it: skills built into Claude or added to your account, a plugin's, or one committed in a repository |

- **The project's list counts as Declared.** There is no separate source for it; look at *From* on the Project page.
- **`get_skill` is not counted anywhere on these pages.** Neither is a skill file the agent only reads. If a skill proves
  useful that way, declare it, and its use is counted from then on.
- **A skill nobody loaded has no source.** Find those with *Show*: "Declared, never loaded".
- Loads are sent only from Project threads whose environment has an SKF Cloud token ([CLOUD-USAGE.md](CLOUD-USAGE.md)).

## When a skill is missing

1. The Project page says why beside the skill: not allowed for this environment, waiting for approval, or outside a
   repository's range.
2. In the thread, ask Claude to run the doctor: `node ~/.claude/skill-forge/skf-cloud.mjs doctor`. It names each problem
   and who fixes it.
3. `~/skf-setup.log` shows what the environment build and this thread's start each installed, skipped or removed.

Two skills with the same short name can't both be installed. The environment's comes first, then the project's, then the
repositories' in order of name; the other is refused, and both the doctor and the start of the thread say so.

## Checked against

The installer (`bin/skf-cloud.mjs`), SKF Cloud and Claude's documentation on 2026-12-24, and the log of one real thread
that day: the build installed the repositories' skills and the steward and made no read of the project's list; at the
thread's start the hook updated the steward and added the six skills on the project's list. The rows on a repository's
list, both adding and dropping a skill, were run with the released installer in an empty folder.

For every variable and command, read [CLOUD-THREADS.md](CLOUD-THREADS.md); for the project's list and private skills in
detail, [PROJECT-SKILLS.md](PROJECT-SKILLS.md); for the thread-start hook, [THREAD-REFRESH.md](THREAD-REFRESH.md).
