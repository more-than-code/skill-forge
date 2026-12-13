# Adapter: GitHub as the code host

Fills the core's **code host** role. Read it with the core [SKILL.md](../SKILL.md). GitLab,
Bitbucket and other hosts work the same way through their own compare and pull request APIs.

- **Is it pushed, from the cloud side** (step 1, when the object is missing locally):
  `GET /repos/<owner>/<repo>/compare/<remote-branch>...<local-sha>`. `identical` or `behind`
  means pushed; a 404 for the sha, `ahead` or `diverged` means not.
- **Rescue branches** (step 3): `rescue/<branch>` on the repo's own remote. Never the default
  branch or a protected integration branch; the owner merges by pull request.
- **Doc and asset moves** (steps 2 and 3): one pull request per repo, from a named branch into
  the repo's base branch. Say in the plan line whether the repo is public or private.
- **Check from the cloud** (step 4): each `rescue/` branch's head sha matches what the machine
  pushed, and each pull request is open.
- **Remote URLs**: print them without credentials (`https://github.com/<owner>/<repo>`, never a
  URL with a token in it).
