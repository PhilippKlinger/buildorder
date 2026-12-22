# CI and releases

## Generated pipeline

The pipeline Buildorder writes into a new repo is one `ci.yml` that runs on pushes to `main`, on pull
requests and on demand. Its `ci-ok` job is the required check of the ruleset in the settings checklist.

- Stack jobs: lint, tests with coverage, build and dependency audit of the chosen stack (see [Stacks](#stacks)).
- gitleaks over the full history, zizmor over the workflows, and the pre-commit hooks.
- Dependency Review on pull requests and CodeQL for the stack's language and for GitHub Actions, in public repos
  only. Private repos skip both (paid GitHub products: GitHub Code Security, which GitHub offers only for
  organization-owned repos on Team or Enterprise Cloud) and record this as a deviation.
- Every action pinned to a full commit SHA; Dependabot keeps the pins and the stack's dependencies current.
- With the `docker-cicd` module: image build, Trivy scan (CRITICAL and HIGH with a fix available), SPDX SBOM, and
  on `main` a push to GHCR by digest with a build-provenance attestation (public repos). CD for `container` and
  `webspace` runs only once the repository variable `DEPLOY_ENABLED` is `true`.

Three actions in these pipelines are not published by GitHub: `aquasecurity/trivy-action` and `anchore/sbom-action`
(both with the `docker-cicd` module) and `golangci/golangci-lint-action` (Go stack). They are pinned like all others;
zizmor and gitleaks run as pinned tool versions (pipx, and a container image pinned by digest).

## Stacks

Five modules, each with CI jobs and a tested starter.

| Stack | CI jobs |
|---|---|
| `django` | ruff, pytest with coverage against PostgreSQL, `manage.py check --deploy` and `collectstatic`, pip-audit |
| `python` | ruff, pytest with coverage, `python -m build`, pip-audit (a library starter) |
| `go` | golangci-lint, `go test -race` with coverage, `go build`, `go mod verify`, govulncheck |
| `react` | eslint, `tsc`, prettier, vitest with coverage, `vite build`, `npm audit` |
| `angular` | `ng lint`, prettier, `ng test --coverage`, `ng build`, `npm audit` |

Other stacks get the workspace and the stack-independent CI only. The Django and Go starters expose a health
endpoint (`/healthz/` and `/healthz`) with a test; the Django starter has neither `auth` nor `admin`.

- A repo with several stacks gets the CI block of one stack; the others are named in the plan as not covered, and you
  add their checks to `ci.yml` by hand.
- Behind a reverse proxy that terminates TLS, set `DJANGO_BEHIND_PROXY=true` for the Django starter.

## Deploy targets

`container`, `paas`, `webspace` or `none`. The container image (Trivy scan, SBOM,
build-provenance attestation) and its CD come from the `docker-cicd` module.

## CI of this repo

`.github/workflows/ci.yml` runs on pushes to `main`, on pull requests, weekly and on
demand; `ci-ok` requires every job to succeed.

- `test`: the full test suite and the hook timing test on Ubuntu, Windows and macOS with Node 22 and 24.
- `validate`: `claude plugin validate --strict` for the marketplace and the plugin.
- `pre-commit`: the repo's pre-commit hooks.
- `template-pins.yml` (separate workflow): lists the actions used in the templates and lets Dependabot keep them current; `node scripts/template-pins.mjs --write` copies them into the templates. A Dependabot PR that bumps an action in `template-pins.yml` stays red until `node scripts/template-pins.mjs --write` is committed on its branch.
- `zizmor`: zizmor over this repo's workflows and over the workflows `standard` generates, then actionlint over
  the generated ones.
- `django-fixture`, `python-fixture`, `go-fixture`, `react-fixture`, `angular-fixture`: each writes that stack's
  starter and pipeline into an empty repo and runs the pipeline's core steps on it: lint, tests with coverage,
  build checks, dependency audit and, where the stack has an image, image build and Trivy.
- `gitleaks`: `gitleaks/gitleaks-action`; pull requests scan their commits; the weekly and manual runs scan the full
  history.
- `codeql`: CodeQL for JavaScript and GitHub Actions.

actionlint runs from its official release archive, pinned by version and SHA-256, because no pinned action checks
the generated workflows in the same job. A separate `scorecard.yml` runs OpenSSF Scorecard on pushes to `main`,
weekly, and publishes the result; it rates the repo and is not part of `ci-ok`.

## Releases

Since v1.0.0, the release workflow builds the archive from the tagged commit and attaches a
build-provenance attestation. Verify a downloaded archive with
`gh attestation verify buildorder-<tag>.tar.gz --repo PhilippKlinger/buildorder --signer-workflow PhilippKlinger/buildorder/.github/workflows/release.yml`.
Only the archive attached to the release is attested; GitHub's automatic source archives are not.
