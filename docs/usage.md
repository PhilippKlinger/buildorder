# Usage

## Setup with `/buildorder:init`

Install the plugin at user scope (the default of `claude plugin install`). To turn it off for one project,
disable it there with `/plugin` (project scope).

Run `/buildorder:init` in an empty folder (new project in one of the [five stacks](pipeline.md#stacks)) or in a folder with one or more existing git repos.
It does the following:

1. Checks the folder and runs a short interview (at most 8 shared questions, plus at most 3 per code repo).
2. Shows the plan and writes only after your confirmation.
3. Creates the workspace (a private git repo for the docs) with its doc-map and the GitHub settings checklist.
4. New project: writes the standard pipeline and a tested starter into the repo in one commit.
   Existing project: leaves the repo unchanged and turns missing items into backlog tasks.
5. Pushes nothing unless you consent per repo (see [GitHub step](#github-step)).

If you run it inside the existing repo itself, init offers to move the repo into a subfolder first, so the
folder can become the workspace; it moves nothing without your OK. Afterwards, open a new session so the hooks
load, and start with `/buildorder:kickoff`. After updating the plugin, run `/buildorder:sync` to bring the
workspace files up to the installed version, and `/buildorder:radar` to see what is new in Claude Code.

### Several repos

A folder with several git repos becomes one workspace. `--visibility` and `--with` can be repeated: a value without `=` is the default for every code repo, `<path>=<value>` applies to one repo (a repo without code gets a value only this way) (for example `--visibility private --visibility shop/web=public`). With two or more code repos the gap ids carry a tag from the folder name (`STD-API-01`, `STD-WEB-01`; the whole path if two folders share a name, and a number if the tags are still equal); with one code repo they stay `STD-01`.

Adding a repo to a finished workspace is not supported yet.

### Skill overlap

If `detect` finds personal or repo skills (`<repo>/.claude/skills`) that overlap with Buildorder's skills, init asks once how to handle each. It never changes repo skills, and removes a personal or workspace skill only after your explicit consent.

### GitHub step

After the workspace exists, init shows what it would create (`github-plan`, read-only) and asks once per repo: yes, no, or settings only (for a repo that is already on GitHub). Only after a yes it creates the repo, pushes `main` and applies the settings; otherwise you get the checklist. The docs repo is created only if you ask, and always private.

The calls it makes are listed in the [security model](security-model.md#github-access-and-data).

### Options

The modules `versioning` and `web-quality` are options (class `option`). You choose them in the init confirmation; init passes the chosen options on to `plan`, `scaffold` and `standard`.

`scaffold --without [<path>:]<id>=<reason>` records a skipped standard item per repo, and
`github-checklist --owner <login> --name <path>=<name>` writes the real owner and names into the checklist.

Skill pre-approvals hold only within one turn: after a declined step or a pause, reads ask once more. Init therefore
asks every question as a dialog and shows the commands of each consent inside it.

## Skills

| Skill | Purpose |
|---|---|
| `/buildorder:init` | Guided workspace setup |
| `/buildorder:kickoff` | Session start: warnings, last handoff, repo state, task proposals |
| `/buildorder:handoff` | Session end: git state, docs update, handoff file |
| `/buildorder:assess` | Static assessment of one repo, findings ranked P0 to P3 |
| `/buildorder:review` | Code review with the project's own criteria (reports only) |
| `/buildorder:secure` | Security and data protection audit (reports only) |
| `/buildorder:scout` | Sharpens a plan before building: names blind spots, asks one question at a time, writes a brief or spec with acceptance criteria; with Superpowers installed, Superpowers generates the brief and `scout` checks it |
| `/buildorder:web-quality` | Static check of a web frontend for performance, SEO and accessibility; needs the `web-quality` module; reports only |
| `/buildorder:deploy-gate` | Go/no-go check before a deploy (clean pushed state, CI of HEAD, production compose file, variables); needs the `docker-cicd` module; reports only, never deploys |
| `/buildorder:deps` | Triage of open Dependabot pull requests: release notes, CI state, merge order; reports only, merges nothing |
| `/buildorder:ci-fix` | Diagnoses failed GitHub Actions runs: names job, step and log line, proposes a fix branch; applies nothing |
| `/buildorder:sync` | Lists what the installed templates would add or update in `CLAUDE.md` and the doc-map; writes after your OK and never overwrites a file you changed |
| `/buildorder:radar` | Reads the official Claude Code sources for news since the last run and proposes at most three changes; changes no files except the run date in `.claude/workspace.json` |

## Hooks

- Boundary guard: keeps workspace control files out of code repos.
- Secret guard: scans the changes before `git commit` and denies on findings.
- Prompt hints: adds keyword hints and suggests `/effort high` for debugging, security or release work.
- Compaction guard: after a compaction, asks to re-sync from the handoff before continuing.
- Handoff reminder: when commits are newer than the handoff file.
- Version drift: on release prompts, warns when the latest tag and the version files disagree (`versioning` module).

What the two guards check and what they miss: [security model](security-model.md).
