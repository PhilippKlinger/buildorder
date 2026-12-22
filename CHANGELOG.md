# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/). Versions below 1.0.0 are pre-releases;
interfaces may change.

## [1.3.5] - 2026-12-22

### Security

- Angular starter: `parse5` 8.1.1 in the lockfile (GHSA-wp8c-jm64-5g84, high, development dependency). With 8.0.1 the `npm audit` step of the generated pipeline fails. Projects created from an earlier starter update it themselves with `npm update parse5`.

### Changed

- Workspace templates (de, en): the commit rule asks for one thing per commit, an imperative subject of at most 72 characters and a body with the reason when the subject does not explain it. Existing workspaces keep their text.

## [1.3.4] - 2026-12-21

### Security

- Secret guard: flags `.env.<name>` files such as `.env.production.local` and `.env.test`, `.envrc`, `.npmrc`, `.netrc` and `*.tfvars` by name; templates such as `.env.example` stay allowed.
- Deploy workflows: the repository variables `REQUIRED_ENV`, `READINESS_URLS` and `WEBSPACE_KEEP` are checked before they become part of a command on the server or of the lftp script; anything outside the documented characters stops the job.
- `github-checklist`: folder names in the commands are quoted so that bash and PowerShell run nothing inside them; a name that cannot be quoted safely gets a sentence instead of a command.
- `sync --apply` no longer writes through a doc file that is itself a link; it leaves the link alone and says so.

### Fixed

- Deploy readiness check: every URL of a pattern such as `{8000,8001}` or `[1-3]` has to answer, URLs may contain `&`, and only http and https are used.
- `REQUIRED_ENV` may list its names on several lines.
- README: names all third-party actions of the generated pipelines and the network steps of `init`.

### Changed

- An `.npmrc`, `.envrc` or `.env.test` without a secret is denied too; commit such a file yourself outside Claude Code.
- Repos set up before this release keep their old deploy workflow. To get the checks, copy the two changed steps of `deployment.yml` or the upload step of `deployment-webspace.yml` from this release.

## [1.3.3] - 2026-12-20

### Security

- Buildorder's own git calls in repos you did not write: git is started by its absolute path from PATH, never from the inspected folder, and a repo's own `core.fsmonitor`, signature program, `post-index-change` hook (through `diff`) and promisor remote (git 2.45 or newer) no longer run.
- A repo whose own config sets a filter command that your global git config does not hold with the same value is not read: `status` and `detect` report it, `nest` refuses, `github-plan` skips the push and the secret guard denies the commit. `review`, `secure`, `assess` and `deploy-gate` run no `git status` or `git diff` there.
- Secret guard: a commit is denied with a hint when another command runs before it, beside it or inside its message, because that command may create files the scan cannot see yet.
- `handoff` and `kickoff` no longer pre-approve file writes.
- React and Angular starters: `vite` 8.3.8 (GHSA-p4f5-76q4-ffq7), `cross-spawn` 7.1.2 (GHSA-w3gc-668g-rf8f) and `minimatch` 11.0.10 (GHSA-3924-r96c-gp9w).
- Angular starter: `semver` 7.8.6 (GHSA-rfgr-cjwv-66j6) and `css-what` 8.1.0 (GHSA-4x64-245j-54h4, GHSA-9j36-46c5-8qff, GHSA-2xp8-p559-r942).
- Django starter: Django 5.2.20 (seven advisories, among them GHSA-c7wh-8726-4mmj and GHSA-fh3p-824r-m74q).
- Go stack: Go 1.27.5 (GO-2026-7052).

### Fixed

- `standard --apply` records the deploy target in `workspace.json`, and later runs without `--deploy` keep it. Before, the generated `Dockerfile` turned every later run into a container deploy.
- A failed `git status` is reported as unknown, not as clean.

### Changed

- `handoff` asks before it writes each doc file.
- `npm test && git commit` and similar chains have to be split into two commands. If the text after `commit` is denied, use `git commit -F <file>` with a path that does not contain the word `git`, `commit` or `ci` or a folder command such as `cd`.
- Changes inside submodules are not reported.
- Needs git 2.26 or newer: with an older git, changes are not read and the secret guard denies every commit.
- Repos with their own filter config (git-crypt, `git lfs install --local`) need the same entries in your global git config.
- Workspaces set up before this release record the deploy target on the next `standard <repo> --deploy <target> --apply`.
- Generated pipelines pin newer actions: setup-node 7.2.0, CodeQL 4.39.5 and sbom-action 0.24.4. The Django and Python Dockerfiles use a refreshed Python 3.14.10 base image.

## [1.3.2] - 2026-12-04

### Security

- React starter: overrides `cross-spawn` 7.1.0 (GHSA-ghv9-86vm-4v8m) and `minimatch` 11.0.8 (GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4); `cross-spawn` 7.1.0 is a security release and skips the 14-day cooldown.
- Angular starter: overrides `cross-spawn` 7.1.0 (GHSA-ghv9-86vm-4v8m) and `minimatch` 11.0.8 (GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249).

### Changed

- Generated pipelines pin newer actions: CodeQL 4.39.4, dependency-review 5.0.1 and setup-go 7.1.0.
- Django starter: `psycopg[binary]` 3.3.9 and `ruff` 0.17.6.
- `SECURITY.md`: only the latest release is supported; fixes ship as a new patch release.
- README: `## Table of Contents` with every section, an `## Architecture` section and `## Related repositories`.

## [1.3.1] - 2026-11-13

### Fixed

- `standard` and `plan` default to the visibility recorded in `workspace.json` instead of `public`.
- `scaffold --without [<path>:]<id>=<reason>` records skipped standard items as deviations per repo.
- `scaffold` records the plan with the chosen visibility for the repos that get standards (private deviations were missing).
- `init` requires two options per check and pre-approves `Skill(buildorder:assess *)` so the call with an argument matches; `assess` runs one command per call without `cd` or chains.
- `github-plan` flags repos that would get the same GitHub name (`duplicate name`).
- `github-checklist` takes `--owner` and `--name` and gives a repo with a non-GitHub origin one sentence instead of commands.
- `standard` reports `action-pins` as "no workflows yet" when the repo has no workflows, not as unpinned actions.
- Init asks every question, confirmation and understanding check as a dialog and never ends the turn to wait, so pre-approvals keep holding.
- Init shows the exact commands of every consent (GitHub, docs repo, skill removal) inside the dialog.
- Init names `<owner>/<name>` in the consent, offers another name, checks with `gh repo view` that a new name is free and asks for names on a duplicate.
- Init runs every command from the workspace root, one per call, without `cd`, chains or temp files.
- Init passes skipped standard items to `scaffold --without`, so deviations reach `workspace.json`.
- Init shows the option modules (`web-quality`, `versioning`) in the confirmation with the recommendation, not as an interview question.
- Init settles every GitHub name before it writes the checklist and passes `--owner` and `--name` to every `github-checklist` call, including the final `--done`, so a renamed repo keeps its name.
- Init asks the understanding check and the new-project question with two real options.
- Init lists `nest` and the `safeDirectory` command among the consents that show their commands, and says what a new name in the consent does.
- `github-plan` keeps the original skip reason beside `duplicate name` (for example `duplicate name; no visibility`).
- `github-checklist` refuses `--name` and `--done` for a repo with a non-GitHub origin before it writes, and writes no ruleset without checks for such a repo.

## [1.3.0] - 2026-11-13

### Added

- Multi-repo workspaces: `scaffold` takes `--visibility` and `--with` per repo (`<path>=<value>`), with a value without `=` as the default for every code repo.
- Gap ids with a repo tag (`STD-API-01`) when a workspace has two or more code repos.
- `github-plan`: read-only plan of the repos, names and settings init would apply.
- `detect` lists repo skills (`skills.repos`) for the skill overlap choice in init.
- `status` warns about repos that are not registered in `workspace.json` (`unregistered-repo`).
- Init creates GitHub repos, pushes `main` and applies settings after one consent per repo; the docs repo is opt-in and private.
- `github-checklist --done <path>=<step>` ticks steps that are already done, one settings command at a time if needed (`settings:alerts`), and the docs repo as `.=create`.

### Changed

- The web-quality rule lists every repo that chose the module.
- `settings.json` `deny` always wins; init then falls back to the checklist.
- A public repo gets Dependabot alerts and secret scanning with push protection before its first push; the ruleset follows the push.
- Removing an overlapping personal or workspace skill moves its folder to `skills-backup/` instead of deleting it.
- `scaffold` refuses a second `--visibility` default without a path.

## [1.2.0] - 2026-11-13

### Added

- Option modules, added with `--with <module>` on init.
- `versioning` module with the hook `version-drift`: warns on release prompts when the latest tag and the version files disagree.
- `template-pins.yml`: keeps the actions used in the templates current through Dependabot.
- `web-quality` module with the skill `/buildorder:web-quality`: static check of a web frontend for performance, SEO and accessibility; reports only.

### Changed

- `/buildorder:review` and `/buildorder:secure` warn when started outside the repo folder.
- `/buildorder:deploy-gate` handles the deploy target `none` and a mismatch between target and files.
- `/buildorder:deps` and `/buildorder:ci-fix` continue when you decline a `gh` call.
- `/buildorder:assess` runs one command per call.
- The gap list names what it looked for.

### Fixed

- React starter: `minimatch` override 11.0.1.
- Buildorder's own root Dependabot config keeps the Django image on the Python line its Django LTS supports; generated Django projects still get Python minor PRs.

## [1.1.0] - 2026-11-13

### Added

- `/buildorder:scout`: sharpens a plan before building and writes a short brief or a spec with acceptance criteria.
- `/buildorder:deploy-gate` (needs the `docker-cicd` module): go/no-go check before a deploy; reports only and never deploys.
- `/buildorder:deps`: triage of open Dependabot pull requests with a proposed merge order; merges nothing.
- `/buildorder:ci-fix`: diagnoses failed GitHub Actions runs and proposes a fix branch; applies nothing.

## [1.0.0] - 2026-11-12

### Added

- Four more stack modules, each with a tested starter and its part of the mandatory pipeline: `go` (golangci-lint,
  race tests with coverage, govulncheck, a distroless image), `python` (a library starter with ruff, pytest with
  coverage, pip-audit and a build; libraries get "no Docker" proposed), `react` and `angular` (lint, formatting,
  tests with coverage, build, `npm audit`; deploy as a webspace artifact or an unprivileged Nginx image).
- `/buildorder:sync` and `sync <workspace> [--apply]`: lifts a workspace to the installed version. It adds missing
  files, updates only files that are still exactly what buildorder wrote, and reports every file you changed as
  `skip-modified`. It never writes inside a code repo or to `settings.local.json`.
- `/buildorder:radar` (with a read-only reader agent): reports what is new in the official Claude Code changelog,
  releases and docs since the last run, filtered for your workspace, as at most three proposals. A finding about
  buildorder itself comes as issue text for you to paste into the GitHub form; nothing is filed automatically.
- Release attestation: every published release gets `buildorder-<tag>.tar.gz` with a build-provenance attestation,
  verifiable with `gh attestation verify`.
- A test that every tracked text file is valid UTF-8.

### Changed

- `/buildorder:init` and the README list all five stack modules, ask for the release style of an existing project,
  phrase statements about data before `assess` as hints, and list the GitHub settings files under the final step.
- The README no longer marks buildorder as a pre-release, states that there is no telemetry, names the radar's one
  write (the run date in `.claude/workspace.json`), lists golangci-lint for `go` and shows the full attestation
  check including `--signer-workflow`.
- `github-checklist --repo owner/name` accepts only valid GitHub owner and repository names and only when exactly one
  repo of the workspace has no GitHub origin.
- The Python starter sets `pythonpath = ["src"]`, so a plain `pytest` works without an editable install.

### Fixed

- The init skill contained two invalid UTF-8 bytes; they are replaced.
- The radar no longer prints a `gh issue create` command with web-derived text in quotes (backticks or `$(...)`
  would run when pasted); it prints the texts as plain blocks and offers `gh issue create --web`. The reader agent
  follows links only under the official Claude Code GitHub and docs addresses.
- `sync` compares `.claude` and `.git` path segments case-insensitively on every platform and refuses a target that
  resolves outside the workspace through a link.
- The release workflow checks out the tag as `refs/tags/<tag>`.
- `standard` names a second detected stack as "not covered" only when a stack module is in use.
- No handoff reminder for init's own commit; `standard --apply` refreshes only its own repo entry in
  `workspace.json`; a repo with a second supported stack gets it named as not covered.

## [0.2.0] - 2026-11-12

### Added

- README in full: quickstart, how buildorder differs from the built-in `/init`, what CI checks, the security model
  with the known limits of the hooks, and a context diagram.
- `github-checklist` writes `docs/github-settings.md` in the workspace docs language (German or English); the `gh`
  commands are identical in both.

### Changed

- `/buildorder:init` now says that the Django starter has neither `auth` nor `admin` and recommends "no personal
  data, no login" unless the idea says otherwise.
- buildorder's own CI: zizmor and gitleaks run through their official actions (gitleaks pinned to 8.30.1), and a
  weekly OpenSSF Scorecard run was added.

### Fixed

- `standard --apply` refreshes `isCode` and `stacks` of the repo entry in `workspace.json`, so a starter commit no
  longer leaves the empty-repo state behind.
- The deploy templates explain the `uses: $/...` self-repository call (runner 2.336.0 or newer) in a comment above
  the line, so it no longer reads like a typo.

## [0.1.1] - 2026-11-12

### Fixed

- `nest` now works on Windows when Claude Code runs in the folder; it no longer fails because a watch handle on `.claude/` blocks the folder rename.
- The Django image no longer ships known, fixed HIGH vulnerabilities: Debian security updates run at build time and pip is no longer needed at runtime. buildorder's CI now scans the fixture image with Trivy.

## [0.1.0] - 2026-11-12

First pre-release.

### Added

- Repository: Claude Code marketplace and plugin manifests, CI on three operating systems and Node 22 and 24,
  security policy and MIT license.
- CLI (`buildorder.mjs`): `detect` (folder finding and deploy-target evidence), `nest` (moves a repo into a
  workspace subfolder), `status`, `scaffold`, `verify`, `finalize`, `github-checklist`, `standard` and the
  read-only `plan`.
- Workspace: doc-map templates in English and German (`CLAUDE.md`, handoff, sprint, backlog, backlog archive,
  decisions, assumptions), `.claude/workspace.json` as control file, and the GitHub settings checklist with a
  ruleset file. The workspace root becomes a private git repo for the docs, with the code repos and local
  Claude settings ignored. Nothing is sent to GitHub.
- Standard: a model of mandatory, standard and optional items; generated CI with `ci-ok` gate, gitleaks,
  Dependency Review, CodeQL, zizmor workflow lint, SHA-pinned actions, Dependabot and pre-commit. Deselecting an
  item requires a reason, which is recorded.
- Standard, docker-cicd module: container image with Trivy scan, push by digest, SBOM and build-provenance
  attestation, plus CD for the chosen deploy target.
- Stack module `django`: lint, tests with coverage, build and dependency audit jobs, plus a tested starter
  project with Dockerfile.
- Hooks: boundary guard (keeps workspace control files out of code repos), secret guard (scans the staged diff
  before `git commit`), keyword context hints and effort hints on prompt submit, compaction guard, and a
  handoff reminder on stop.
- Skills: `/buildorder:init`, `kickoff`, `handoff`, `assess`, `review` and `secure`.

[1.3.5]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.3.5
[1.3.4]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.3.4
[1.3.3]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.3.3
[1.3.2]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.3.2
[1.3.1]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.3.1
[1.3.0]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.3.0
[1.2.0]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.2.0
[1.1.0]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.1.0
[1.0.0]: https://github.com/PhilippKlinger/buildorder/releases/tag/v1.0.0
[0.2.0]: https://github.com/PhilippKlinger/buildorder/releases/tag/v0.2.0
[0.1.1]: https://github.com/PhilippKlinger/buildorder/releases/tag/v0.1.1
[0.1.0]: https://github.com/PhilippKlinger/buildorder/releases/tag/v0.1.0
