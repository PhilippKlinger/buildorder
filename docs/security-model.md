# Security model

The hooks are guardrails, not a guarantee. They catch common mistakes in the commands an agent runs; a command
written to get around them gets around them, and they are no sandbox. Permissions, `settings.json` and the sandbox
stay your decision: Buildorder writes no Claude Code settings file. The hooks act only inside a Buildorder
workspace (a folder with `.claude/workspace.json` at or above the path); elsewhere they stop after that lookup.

## Boundary guard

Runs on Write and Edit tool calls. It denies a doc-map file (the names in `guards.docsOnlyNames`)
at the root or in `docs/` of a code repo, and any path in `guards.protectedPaths`. It does not see files that a
shell command writes, and files with the same name deeper in a repo, such as templates, are allowed.

## Secret guard

Runs on `git commit` through the Bash or PowerShell tool. It scans the added lines of the staged and
unstaged changes of tracked files, and the untracked files when a `git add` runs before the commit in the same
command. It flags secret files by name (`.env` and `.env.<name>` except templates such as `.env.example`, `.envrc`,
`.npmrc`, `.netrc`, `*.tfvars`, private keys, `*.pem` and similar) and a fixed list of patterns
(private keys, AWS, GitHub, Slack and Google keys, `sk-` API keys, Django `SECRET_KEY`, quoted passwords and
tokens), and shows the findings masked. It fails closed: when git output cannot be read, the command does not
show which repo the commit goes to, or something other than a leading `cd`, `git add` or another commit runs
before the commit or inside its message (it may create files the scan cannot see yet), the commit is denied with a
hint for a form it can read.

## Git in repos you did not write

A copied project can bring its own git config, and git starts the programs it
names. Buildorder switches off `core.fsmonitor`, signature checks and index rewrites for its own calls and fetches no
missing objects of a partial clone (needs git 2.45 or newer). It reads no changes in a repo
whose own config sets a filter command (`filter.*`, `lfs.extension.*`) that your global git config does not hold with
the same value: `status` and `detect` say so, `nest` refuses and the secret guard denies the commit. If you trust the
filter, add the same entries to your global git config; for Git LFS, `git lfs install` does that. Changes inside
submodules are not reported. Hooks, filters and commit signing of a repo still run when
`standard --apply` commits in it.

## Known limits

- The `if: Bash(git *)` filter does not see `/usr/bin/git`, `git.exe` or `sh -c`.
- The text after `commit` must have a known form: words, quoted strings, a heredoc or a PowerShell here-string, then
  redirects such as `2>&1` or `< file` and at most one `| tail`, `| head` or similar without quotes. Other forms are
  denied. `git commit -F <file>` works with a plain or quoted path that does not contain the word `git`, `commit` or
  `ci` or a folder command such as `cd`.
- The switches for git in repos you did not write cover Buildorder's own calls. When a skill has Claude run `git status`
  or `git diff` (`review`, `secure`, `deploy-gate`), git follows the repo's config; only filter commands are checked before.
- Shell aliases, git aliases and disguised commands are not recognised.
- Only `commit` is scanned, not `merge`, `cherry-pick` or `am`, nor tools that commit without the word `git`.
- Secret files are flagged by name alone, so an `.npmrc`, `.envrc`, `.env.test` or `.env.defaults` without a secret is
  denied too; commit such a file yourself outside Claude Code.
- A secret assigned without quotes (`DB_PASSWORD=value`) is not found, and a value that contains a placeholder
  word such as `example` or `your_` is ignored.
- `onFailure: block` needs `node`: without it, every `git` command through these tools is denied in every project
  where the plugin is enabled.
- Commits made outside Claude Code are not seen; the pre-commit gitleaks hook and the CI gitleaks job cover those.

## GitHub access and data

- `/buildorder:init` creates GitHub repos, pushes `main` and applies settings only after your consent for each repo.
  Anything your `settings.json` denies stays denied (`deny` always wins); init then falls back to the checklist with
  ready commands that you run. It never pushes another branch.
- Before it creates anything, init reads `gh auth status`, `gh api user` and `gh repo view <owner>/<name>` (read only, each after your permission).
- `/buildorder:deploy-gate`, `/buildorder:deps` and `/buildorder:ci-fix` make read-only `gh` calls, each after your
  permission. For a failed run, excerpts of the CI log enter the model's context.
- No telemetry. Buildorder's own steps send data only when `/buildorder:radar` fetches the fixed public Claude Code pages
  (WebFetch), in the GitHub step of `/buildorder:init` (the `gh` reads, creating the repo, the push and the settings, see
  above) and through the `gh` commands of `/buildorder:deploy-gate`, `/buildorder:deps` and `/buildorder:ci-fix`
  (`deploy-gate` may also run `git fetch`), each after your permission. What Claude Code itself sends to the model is not covered by this.
