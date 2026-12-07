# NorthWrit CI inventory

Only workflows in the root `.github/workflows/` directory execute in this repository. The active workflows are [NorthWrit CI](../../.github/workflows/northwrit-ci.yml) and [container builds](../../.github/workflows/container-builds.yml). An inventory entry is not a claim that a GitHub run passed.

## Active checks

| Job | Checks | Dependencies |
|---|---|---|
| Repository | `check:repo`, `check:whitespace`, workspace audit boundary tests, branding guard and its regression tests | Node.js and Git; no application install or services |
| API | Frozen install, backend tests, production/test/contract type checks, build | Root lockfile; selected API workspace |
| Web | Frozen install, tests, lint, type check, production build | Root lockfile; selected web workspace |
| Word | Frozen install, HTTP host tests, type checks and production build | Root lockfile; selected Word workspace; reserved build-only web/add-in URLs |
| Matter acceptance (fresh and upgrade) | Disposable real Auth/API/database/worker and connected Chromium checks for matter access, source versions, draft history, comparison, recovery, DOCX export, and revocation | Root lockfile, Docker, Chromium, LibreOffice, and the pinned upgrade baseline `7fb51fe` |
| Packaged Apple Silicon acceptance | Bundled database upgrade, unsigned packaging, first launch, extraction, and workspace persistence across relaunch | Manual workflow run on Apple Silicon with Go, locked workspace dependencies, pinned native services, and a synthetic workflow catalog |

The application jobs run root npm aliases, preserving their exit status. Telemetry is disabled for verification. NorthWrit CI runs on all pull requests so GitHub can require its core jobs on `main`. Pushes to `main` use filters covering root commands and configuration, repository tooling, documentation, and application paths. All verification runs use build-only or disposable services.

### Required status checks for `main`

The active ruleset targeting `main` requires the following GitHub Actions checks. GitHub reported the rule active on December 7. [Phase 4 closeout checklist](NorthWrit-Phase-4E-Acceptance-Verification.md#phase-4-closeout-checklist)

- `Repository entry points`
- `backend`
- `frontend`
- `word-addin`
- `Matter acceptance (fresh)`
- `Matter acceptance (upgrade)`

The three container-image checks apply to changes that trigger the separate container workflow. The Apple Silicon packaging check runs on manual dispatch. GitHub keeps required checks pending when path filtering skips the workflow that reports them. [GitHub required status checks](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks)

## Container build gate

`container-builds.yml` builds API, web and Word images from the repository root on relevant pushes and pull requests. The API job also builds the worker image from the same API artifact. These checks perform no image push, deployment or publication. `northwrit-ci.yml` additionally runs source/compiled worker process tests after the API build. Its existing backend, frontend and word-addin check names are preserved while package paths change, so existing required-check names continue to resolve.

## Imported workflow disposition

The inactive workflow examples below were retired from the working tree under [ADR 0004](../decisions/0004-retire-source-reference-archive.md). They remain recoverable from Git revision `bca9d136480a4cca23c7a7d0fc53516d7233c814`. The table records adoption decisions and outstanding gates, not active automation.

| Imported file | Disposition and prerequisite |
|---|---|
| `ci.yml` | Root NorthWrit CI covers builds and ordinary tests. Coverage thresholds and additional upstream script checks are not yet adopted as root gates. |
| `word-addin.yml` | Root CI covers Word host tests, types and build. Browser/WebKit and Office-host validation require explicit integration. |
| `docker-images.yml` | Adopt when image verification is required for a build-context/import change. The adapted root `container-builds.yml` now validates affected images from the expanded repository root with pushes disabled. |
| `e2e.yml` | The root CI workflow includes the connected Phase 4 matter journey with synthetic data and real services. Broader application and live model acceptance remains separate. |
| `stack-tests.yml` | The selected matter checks run on a disposable stack. Wider cross-service and background-job coverage remains open. |
| `schema-drift.yml` | The matter acceptance jobs exercise a fresh database and an upgrade from `7fb51fe`. This covers the selected journey across both schema paths. |
| `stack-script.yml` | Adopt if lifecycle/cleanup scripts change; its fixture tests require scoped Docker resources. No cleanup sweep is invoked by root setup or test commands. |
| `security.yml` | Review audit tooling, lockfile paths and exception policy before adding a root dependency-security gate. |
| `codeql.yml` | Review supported languages, build mode, permissions and paths before enabling code scanning. |
| `gitleaks.yml` | Adapt scan scope and baseline policy before enabling a root secret-scan workflow. Keep credentials out of commits meanwhile. |
| `scorecard.yml` | Review repository identity, scheduled permissions and release settings before enabling. |
| `mutation.yml` | Retain for optional deeper regression analysis; establish runtime/cost budgets and targets before scheduling. |
| `desktop.yml` | The manual root workflow builds and exercises an unsigned Apple Silicon app. Signing and release remain separate. |
| `publish-images.yml` | Do not enable without NorthWrit registry identity, credential permissions, source labels and a reviewed release process. No publication is part of organization. |

## Verification policy

Run the smallest checks that can catch the change, as required by [application instructions](../../apps/AGENTS.md). A Dockerfile, build-context, tsconfig or cross-application import change additionally requires an affected image build. A host build does not prove that a Docker context contains all inputs.

Browser/database acceptance tests must state their environment, synthetic fixtures and authorization outcomes. Root CI does not replace the Phase 4 two-user/two-matter checks. Record known inherited failures separately from failures introduced by a change.

The [isolated source-journey runner](NorthWrit-Phase-4-Source-Journey-Verification.md) supplies the manual fresh-stack check and the matter acceptance CI jobs. Its `--work-products` and `--schema-baseline <ref>` modes cover the [4D saved-draft backend](NorthWrit-Phase-4D-Backend-Verification.md) on fresh and pinned-upgrade schemas.

## Root workspace installation

Application jobs cache `package-lock.json` and run targeted frozen installs from the root. Container contexts include root manifests, `.npmrc` and every workspace manifest before selecting an application with `npm ci --workspace <path> --include-workspace-root=false`. Root override policy applies consistently. Check names remain unchanged. Audit tooling selects the requested workspace dependency closure from the root lock; root dependency paths cannot inherit a child-path exception.

The acceptance jobs run `--acceptance` with the private `isolated-matter` Playwright fixture. The workflow defines both jobs for pull requests, pushes to `main`, and manual runs. GitHub execution and branch-protection status must be verified after the workflow is pushed. [4E connected-browser and queued-revocation package](NorthWrit-Phase-4E-Acceptance-Verification.md)
