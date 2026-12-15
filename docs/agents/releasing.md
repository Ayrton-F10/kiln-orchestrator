# Releasing

Releases go through [changesets](https://github.com/changesets/changesets). On every push to `main`, `.github/workflows/release.yml` runs `changesets/action`:

- While `.changeset/` holds unreleased changesets, it opens (or updates) the **Version Packages** PR from `changeset-release/main`. That PR bumps `package.json` and writes `CHANGELOG.md`.
- Merging that PR is the release: the next run on `main` finds no changesets and publishes to npm (`npx changeset publish`).

## Publish access

This repository publishes one package:

- `@f10-io/kiln-orchestrator`, from the repository root: Kiln orchestration, jobs, local server, dashboard, supervision, and the `kiln` CLI. Its dsh panel ships inside `dist/dsh-panel`.

Kiln consumes the upstream `@ai-hero/sandcastle` package declared in `dependencies`. That package is not part of this repository and is not published from here. Kiln pins a tested upstream version, so update the dependency and test the change before you release.

The release workflow needs one of these for `@f10-io/kiln-orchestrator`:

- an npm automation token with publish access to the `@f10-io` scope, stored as the `NPM_TOKEN` repository secret;
- npm trusted publishing for `@f10-io/kiln-orchestrator`, set to this repository and `.github/workflows/release.yml`.

The workflow publishes with provenance. If the scope or the token is missing, the Version Packages PR still opens, but the publish step fails. Set the token or trusted publisher before you merge that PR.

## Publish from this machine

The GitHub workflow is the normal path. Use the publish script when the workflow cannot publish, or for the first publish.

The script runs the preflight only, unless you pass `--publish`:

```sh
npm run publish:kiln
```

The preflight checks the package name, the npm login, the working tree, the published version, the pending changesets, and that `package.json` declares the upstream `@ai-hero/sandcastle` dependency. It stops on any problem.

To publish, run the checks, build, publish Kiln, verify the registry and install the exact version:

```sh
npm run publish:kiln -- --publish --yes
```

To publish, the script runs `npm run typecheck`, `npm test`, `npm run test:local`, and `npm run build`. It publishes `@f10-io/kiln-orchestrator`, verifies the registry version, installs the published Kiln version with `npm install --global`, and installs it in the DeepSeek Harness Web profile when that checkout is built.

| Option                       | Description                                                       |
| ---------------------------- | ----------------------------------------------------------------- |
| `--skip-local`               | Skip `npm run test:local`. This does not clear a release.         |
| `--no-install`               | Do not install the published version.                             |
| `--dsh <path>`               | DeepSeek Harness checkout for the profile install.                |
| `--otp <code>`               | npm one-time password.                                            |
| `--tag <tag>`                | npm dist-tag. Default: `latest`.                                  |
| `--allow-pending-changesets` | Publish with unreleased changesets. Use this only for a snapshot. |

The script refuses a dirty tree. Commit the Version Packages PR first, or run the script on a clean release commit.

## Before you merge the Version Packages PR

Run the local tests on the PR's branch, with Docker and Podman both running:

```sh
gh pr checkout <version-packages-pr>
npm ci
npm run test:local
```

Merge only when it passes. CI can't run these: its machines have no container engine, so `npm test` and CI never see `tests/local/`. They are the only tests that start real `docker()` and `podman()` containers, so a release that skips them ships container adapters nothing has run.

- A missing or stopped engine fails the run, with a message naming it. That is on purpose: a run that skipped an engine must not look like a pass.
- `SANDCASTLE_LOCAL_ENGINES=docker` (or `podman`) narrows a run to one engine, for working on one adapter. A narrowed run does not clear a release.
- It takes under a minute once the base image (`alpine:3.20`) is pulled. It builds its own small test images and removes them, and the containers and networks it starts, when it finishes.

## Writing local tests

Local tests live in `tests/local/` and follow the same rules as the rest of `tests/` (public API only, imported by package name; see `.sandcastle/CODING_STANDARDS.md`, "Where tests live"). Put a test there only when it needs a real engine; anything that can run without one belongs in `tests/`, where CI runs it. `vitest.local.config.ts` runs them, and `tests/local/globalSetup.ts` checks the engines and builds the shared images.

To count them toward deleting a legacy test, pass `--local` to the coverage gate: `npm run coverage:gate -- <file> --local`.
