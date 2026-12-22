# Buildorder

An open-source Claude Code plugin: project rules for your AI agent, hooks that check its commits, and a CI pipeline for new projects.

[![ci](https://github.com/PhilippKlinger/buildorder/actions/workflows/ci.yml/badge.svg)](https://github.com/PhilippKlinger/buildorder/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/PhilippKlinger/buildorder/badge)](https://scorecard.dev/viewer/?uri=github.com/PhilippKlinger/buildorder)
[![License](https://img.shields.io/github/license/PhilippKlinger/buildorder)](LICENSE)

## Table of Contents

- [Overview](#overview)
- [Getting started](#getting-started)
- [How it works](#how-it-works)
- [Skills](#skills)
- [CI and security](#ci-and-security)
- [Documentation](#documentation)
- [Related repositories](#related-repositories)
- [License](#license)

## Overview

- **Project memory:** rules, backlog, decisions and the last handoff live in one workspace, and `/buildorder:kickoff` starts each session from them
- **Checked commits:** a hook scans the agent's changes before `git commit` and denies the commit when it finds a key, a token or an `.env` file
- **CI from the first commit:** new Django, Python, Go, React and Angular projects start with tests, linting, dependency audit and secret scan
- **Existing projects stay as they are:** what is missing becomes a backlog task, not a change to your code

Claude Code's built-in `/init` writes a `CLAUDE.md` for a codebase. `/buildorder:init` sets up the workspace around it: project docs, hooks and, for new projects, the pipeline.

This is what the agent gets back when it tries to commit an AWS key and an `.env` file:

```text
buildorder: possible secrets in the staged or unstaged changes of this commit, so it was blocked:
- .env is a secret file (never commit it)
- src/storage.js:3 AWS Access Key AKIA...
Remove them or move them to an environment variable or a gitignored file, then commit again.
```

## Getting started

You need Claude Code, Node.js 22 or newer and git 2.26 or newer; the GitHub CLI `gh` is optional.

1. Install the plugin:

   ```text
   /plugin marketplace add PhilippKlinger/buildorder#v1.3.5
   /plugin install buildorder@buildorder
   ```

2. Run `/buildorder:init` in an empty folder or in a folder with your existing git repos. It asks a few questions, shows the plan and writes only after you confirm.
3. Open a new session so the hooks load, and start with `/buildorder:kickoff`.

`#v1.3.5` pins the release; without it, the marketplace follows `main`.

## How it works

Skills guide the agent, a Node.js CLI does the deterministic work such as repo detection and scaffolding, and hooks check commits and file writes before they run. The project docs live in a git repo of their own, next to the code repo.

```mermaid
flowchart LR
  dev["Developer"]
  cc["Claude Code"]
  bo["Buildorder plugin<br/>skills, hooks, CLI"]
  subgraph wsf["Workspace folder"]
    docs["Docs: CLAUDE.md, doc-map, workspace.json<br/>(private git repo)"]
    repo["Code repo<br/>(own git repo, ignored by the docs repo)"]
  end
  gh["GitHub<br/>Actions, rulesets"]
  dev -->|"prompts, confirms"| cc
  cc -->|"runs skills and hooks"| bo
  bo -->|"writes and reads"| docs
  bo -->|"writes the pipeline, checks commits"| repo
  dev -->|"pushes, applies the settings checklist"| gh
  repo -->|"CI on push and pull request"| gh
```

## Skills

| Task | Skills (`/buildorder:…`) |
|---|---|
| Start and end a session | `kickoff`, `handoff` |
| Assess a repo, sharpen a plan | `assess`, `scout` |
| Review code, security and web quality | `review`, `secure`, `web-quality` |
| Handle Dependabot PRs, failed CI runs and the check before a deploy | `deps`, `ci-fix`, `deploy-gate` |
| Update the workspace, follow Claude Code news | `sync`, `radar` |

## CI and security

- **Generated pipeline:** lint, tests with coverage, build, dependency audit, gitleaks and zizmor, with every action pinned by commit SHA; CodeQL and Dependency Review in public repos
- **Hooks:** guardrails against common mistakes, not a sandbox; the [security model](docs/security-model.md) names what they do not catch
- **Consent and data:** no telemetry; GitHub repos, pushes and settings only after your OK for each repo
- **This repo:** tests on Ubuntu, Windows and macOS with Node 22 and 24, CodeQL, gitleaks and zizmor; release archives carry a build-provenance attestation

## Documentation

| Document | Content |
|---|---|
| [Usage](docs/usage.md) | Setup in detail, several repos, options, all skills and hooks |
| [CI and releases](docs/pipeline.md) | Generated pipeline, stacks, deploy targets, verifying a release |
| [Security model](docs/security-model.md) | What the hooks check, known limits, GitHub access and data |
| [Changelog](CHANGELOG.md) | Changes per release |

## Related repositories

None; Buildorder stands alone.

## License

[MIT](LICENSE). Security reports: see [SECURITY.md](SECURITY.md).
