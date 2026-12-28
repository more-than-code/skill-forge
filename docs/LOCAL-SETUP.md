# Skill Forge on your own computer

One command, run once per computer (Mac, Windows or Linux), keeps the skills and rules of your
projects' repositories current in local Claude Code sessions and sends their usage to SKF Cloud.
Cloud threads don't need it: they get the same from their environment ([CLOUD-SKILLS.md](CLOUD-SKILLS.md)). Why both work the
same way: [One source, one path](HARNESS.md#the-approach-one-source-one-path).

![Set up your computer once: run one command in your terminal, sign in and press Allow in your browser, then start Claude Code in your project. One more command removes it.](local-setup/set-up-once.svg)

Status: live since 2026-12-24 and tested on a real Mac. **Not yet tried on a real Windows computer**, so this guide is
not on the Site yet ([Tested so far](#tested-so-far)).

## Set up

You need [Claude Code](https://code.claude.com/docs/en/setup), Git, and Node.js 18 or newer
([nodejs.org](https://nodejs.org)). No administrator rights. You also need to be able to sign in to SKF Cloud, which is by
invitation for now.

**Either paste this to Claude Code on your computer:**

````text
Set up Skill Forge on this computer for me.

1. Run `node --version`. If Node.js is missing or older than 18, give me the link https://nodejs.org, ask me to
   install it and stop. Do not install it yourself.
2. Run the command below once, exactly as it is, with a time limit of at least 6 minutes. It opens my browser.
   Tell me to sign in there, check the computer's name, pick my organization and press Allow.
3. Tell me in plain words what it printed. Never open or print ~/.skill-forge/config.json: it holds my sign-in.

node -e 'const f=require(`fs`),p=require(`path`),c=require(`child_process`);(async()=>{let d;try{if(typeof fetch!==`function`)throw Error(`It needs Node.js 18 or newer: https://nodejs.org`);const r=await fetch(`https://raw.githubusercontent.com/more-than-code/skill-forge/main/bin/skf-cloud.mjs`,{redirect:`error`,signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(`HTTP `+r.status);const t=await r.text();if(!t.includes(`async function runSetup(`))throw Error(`the published version has no setup yet`);d=f.mkdtempSync(p.join(require(`os`).tmpdir(),`skf-setup-`));const s=p.join(d,`skf-cloud.mjs`);f.writeFileSync(s,t);const e=c.spawnSync(process.execPath,[s,`setup`],{stdio:`inherit`}).status;process.exitCode=e===null?1:e}catch(x){console.log(`Skill Forge is not set up. `+x.message);process.exitCode=1}finally{if(d)f.rmSync(d,{recursive:true,force:true})}})()'
````

**Or run the command yourself** in Terminal (Mac, Linux), PowerShell or Git Bash (Windows; not the old
Command Prompt):

```sh
node -e 'const f=require(`fs`),p=require(`path`),c=require(`child_process`);(async()=>{let d;try{if(typeof fetch!==`function`)throw Error(`It needs Node.js 18 or newer: https://nodejs.org`);const r=await fetch(`https://raw.githubusercontent.com/more-than-code/skill-forge/main/bin/skf-cloud.mjs`,{redirect:`error`,signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(`HTTP `+r.status);const t=await r.text();if(!t.includes(`async function runSetup(`))throw Error(`the published version has no setup yet`);d=f.mkdtempSync(p.join(require(`os`).tmpdir(),`skf-setup-`));const s=p.join(d,`skf-cloud.mjs`);f.writeFileSync(s,t);const e=c.spawnSync(process.execPath,[s,`setup`],{stdio:`inherit`}).status;process.exitCode=e===null?1:e}catch(x){console.log(`Skill Forge is not set up. `+x.message);process.exitCode=1}finally{if(d)f.rmSync(d,{recursive:true,force:true})}})()'
```

Your browser opens on SKF Cloud. Sign in, check the computer's name, pick the organization and press
**Allow**. Then start a new Claude Code session in one of your project's repositories.

| Later | Command |
|---|---|
| See what is set up | `node "$HOME/.claude/skill-forge/skf-cloud.mjs" setup --status` |
| Renew the sign-in (it lasts 180 days), or switch organization | `node "$HOME/.claude/skill-forge/skf-cloud.mjs" setup` |
| Remove everything | `node "$HOME/.claude/skill-forge/skf-cloud.mjs" setup --remove` |

Allow replaces the computer's earlier sign-in at once. If a renewal stops after that, the new sign-in is kept and the
command says what is left to do: run it again.

The browser has to be on the same computer, so a computer you reach only over SSH can't be set up yet. A
computer belongs to one organization at a time.

## What it does

![Each session checks for updates first: when a session starts, your project's skills and rules come from Skill Forge Cloud to your computer. After each turn, the skills used, models and token counts go back. Your prompts, the answers and file paths are never sent.](local-setup/each-session.svg)

**At the start of a session** in a repository with a `skill-forge.json`, it reads Skill Forge's `main`, asks SKF
Cloud which project the repository belongs to, and updates that repository's own `.claude/skills` and
`.claude/rules`. They are listed in `.git/info/exclude`, so git shows no change.

- A skill moves to the newest version `skill-forge.json` accepts; an exact version stays. The file is never changed.
- A copy someone edited is kept and named. So are copies the repository tracks. An older copy in your home folder is
  only reported, because it serves every repository on the computer.
- The project's rules, your organization's own among them, come along only when neither the repository nor your own Claude files already carry Skill Forge
  rules. New rules apply from the next session.
- A repository in no project still gets the skills it declares, and nothing else.
- A repository whose `.claude/skills` is the link `skf sync` commits (to `.agents/skills`) gets its skills there, as
  long as `skf sync` has not installed them in this copy. Where it has, it manages them and setup leaves the
  repository alone; running `skf sync` later does the same: the skills it manages are its own from then on, and the
  project's stay as they are until `setup --remove`. A skill of the repository's own is never touched. A link to
  anywhere else is left alone too. On Windows, Git writes the link as a file unless links are on (Developer Mode and
  `core.symlinks`): the session says so in one line and installs nothing.
- Offline, or with the sign-in ended, the session starts with what is there and one line says so.

**After each turn**, it sends what cloud threads send ([CLOUD-USAGE.md](CLOUD-USAGE.md)): token counts, models and skill
loads. Never prompts, answers or file paths. Only sessions you drive yourself, and only the turns made in a repository of
one of your projects. For any other repository, SKF Cloud is asked once a day at most whether it belongs to a project, and
gets nothing else.

Today that is the terminal. VS Code and the desktop app update skills too, but send usage only once each has been checked
live (`LOCAL_ENTRYPOINTS` in `skf-cloud.mjs`).

### Compared with a cloud thread

The parts around the skills are the harness ([HARNESS.md](HARNESS.md)). Your computer gets the parts that keep skills current
and record their use, not all of it:

| Part | Cloud thread | Your computer |
|---|---|---|
| Skills and rules updated at session start | yes, for the whole environment | yes, for the repository you open |
| Usage sent after each turn | yes | yes, from the terminal |
| Project steward skill | yes | yes |
| Subagents | yes | no |
| Work gate (changes need a claimed work item) | if the project turns it on | no |
| Check of the setup | `doctor` | `setup --status` |

## What it writes

| Where | What |
|---|---|
| `~/.claude/settings.json` | three hooks (`SessionStart`, `Stop`, `SessionEnd`), beside yours |
| `~/.claude/skill-forge/` | the script, a copy of main's in `cache/`, logs without the sign-in |
| `~/.skill-forge/config.json` | the sign-in and the repositories served |
| `<repo>/.claude/skills` (or `.agents/skills`, where that is a link to it), `rules`, `skill-forge` | the installed copies and their record, hidden from git |

The sign-in can send usage and read the settings of projects you can open, and your organization's private skills and rules once an
owner or admin allows it. On Mac and Linux only you can read the file (mode 0600); on Windows it sits in your user folder,
which Windows limits to your account. It is never printed, logged or put in a repository.

`setup --remove` takes all of it out, in every repository it served, and ends the sign-in in SKF Cloud. Edited copies stay
and are named. If SKF Cloud can't be reached, it removes everything here and gives the page where you end the sign-in.

## Tested so far

| Where | What ran | Result |
|---|---|---|
| A real MacBook, 2026-12-24, against the live SKF Cloud | Setup and sign-in; a new session installed 8 skills and 2 rules in a clone whose `skf sync` link was removed first, a second one changed nothing; usage from a terminal session arrived under the right project; private skills arrived once an owner allowed them | passed; the two problems it found (DD `1hsc`, `fhat`) are fixed since |
| GitHub's Mac, Windows and Linux machines, against a stand-in server | The automatic tests of setup, updates, usage and removal | passed |
| A real Windows computer | | not run yet |

`setup --remove` has not been run on a real computer yet.

Spec and approval (Joe, 2026-12-24): skill-forge-cloud issue #201, DD
`DEF-20261217-local-workstations-send-no-install-state-v8eg`.

## For a repository's maintainer

The repository's own hook ([REPO-SKILL-INSTALL.md](REPO-SKILL-INSTALL.md)) can offer the setup to people whose computer
isn't set up, at most once a day per computer:

```sh
skf-cloud.mjs ensure --write-hook --offer-setup --repo <repo folder>
```

It is off by default, so a public repository asks no stranger to sign in. On a computer that is set up, the repository's hook
does nothing. A hook written before this feature still runs there; it changes nothing the setup has already installed.

## Contract

Main's script serves every computer that is set up, at its next session start, so these stay backward compatible:

- the hook command `node "$HOME/.claude/skill-forge/skf-cloud.mjs" setup --hook` (all three events, told apart by
  `hook_event_name`), and `setup --hook --main <commit>` with the hook's input on stdin, which the kept copy uses to run
  main's. The commit is an argument, never a variable, so a repository's settings cannot choose it;
- `async function runSetup(` and `async function runSetupHook(` in the script: the command and the kept copy refuse a script
  without them;
- `~/.skill-forge/config.json` (`version` 1);
- a repository's `.claude/skill-forge/state.json`, shared with `ensure`; `setupKey` is what the last complete update saw.

Hooks ignore every `SKF_*` variable of the session, because a repository's settings can set them: the addresses are the ones
recorded at setup (`SKF_CLOUD_URL`, `SKF_BASE` and `SKF_REGISTRY_GIT` as they were then).

With SKF Cloud, on the ingest host:

| Call | Answer |
|---|---|
| OAuth code flow with PKCE, dynamic registration, revocation (product-kit `oauth/authserver`); redirect `http://127.0.0.1:<port>/callback` | an ingest token (`skfi_`) that belongs to the computer |
| `GET /ingest/v1/workstation` | `{ v: 1, computer: { name }, organization: { name }, expires_at, tokens_url }` |
| `project-skills`, `usage`, `installs`, `/skills/v1/org` and `/skills/v1/org-rules` with the header `SKF-Repository: <owner>/<name>` | as for an environment, for that repository's project |
| the same, for a repository in no project the person can open | 403 `{ "error": "repo_not_in_project" }` |

An install report covers every repository of the project served on the computer, since a report replaces the one before it.
