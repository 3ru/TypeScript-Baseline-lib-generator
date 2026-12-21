# Operations

This document explains the daily operation of the repository. The design follows `microsoft/TypeScript-DOM-lib-generator`.

The generator repository is the canonical source. Git stores generated artifacts so that reviewers can examine each change.

Bot pull requests import upstream data. Release jobs stage distribution separately from generation.

## Canonical inputs

The generator reads only these four inputs:

1. The stable `typescript` package supplies the `lib/*.d.ts` files used to generate the npm package. TypeScript 7 stores these files in `@typescript/typescript-<os>-<arch>`.
2. The installed `web-features` package supplies `data.json`.
3. `registry/compat-management.json` supplies the ledger for special compat rows.
4. `manifests/baseline-js.json` supplies the pinned toolchain and dataset snapshot.

Before the generator reads the lib files, it compares their file count and content hash with `libSource` in the manifest.

The generator needs the stable `typescript/ast`, `typescript/fs`, and `typescript/sync` APIs. The updater checks for these exports before installation. Static checks and consumer tests run with both the stable compiler and the development build pinned as `typescript-next`.

## Determinism and fail-closed layers

Identical inputs produce byte-identical artifacts on each supported operating system. Each layer stops before it can emit an incorrect declaration file.

- The dataset layer rejects snapshot-name mismatches, duplicate compat keys, and unknown `web-features` statuses.
- The lib-source layer requires the pinned content hash and file count.
- The classification layer rejects unmanaged keys, stale registry entries, and resolution-kind changes. A strict JSON Schema validates the registry.
- The generation layer rejects excluded declarations in the output. It also compiles the complete output as a self-test.
- The packaging layer installs staged and packed packages. It compiles consumer fixtures with the `tsc` binaries from both `typescript` and `typescript-next`.

The npm package supports only stable TypeScript 7 releases (`>=7 <8`). Tests with the development build do not extend public support. The development build does not supply declarations or add Baseline year targets to the npm package.

## Toolchain pins

`npm run update:typescript-toolchain` resolves the `latest` and `next` tags of `typescript` and pins both versions in [`package.json`](../package.json). It also updates the pins in `manifests/baseline-js.json`:

- `snapshot` records both compiler versions.
- `libSource` records the stable platform package and one content hash. The update requires identical files on Linux, macOS, and Windows.
- `typescriptSource` records the exact `microsoft/TypeScript` `main` commit used by proposal preparation and integration tests. Proposal artifacts use declarations from that checkout, not from the installed npm packages.

## Update workflows

Weekly Update refreshes `web-features` and the generated declarations. TypeScript Toolchain Update refreshes both compiler pins and the upstream source pin, then tests the upstream integration. Both open a PR when inputs change. Neither publishes a package. An unchanged snapshot can finish successfully without creating a PR.

These workflows manage the npm pins. Dependabot updates only GitHub Actions.

To check current `main`, run these commands from the repository checkout:

```sh
gh workflow run weekly-update.yml --ref main
gh workflow run typescript-update.yml --ref main
```

Both update workflows use the job's short-lived `GITHUB_TOKEN`. Enable **Allow GitHub Actions to create and approve pull requests** under **Settings > Actions > General**. The workflows open PRs but never approve or merge them. Review the diff and approve any pending workflow runs before merging. See [GitHub's token behavior](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow).

## Failed updates

Weekly data and TypeScript toolchain updates save an `update-diagnostics` workflow artifact, including command logs, `summary.md`, and `summary.json`. The job summary shows the failed step, candidate input pins, and added, removed, or changed compat keys. Reports use the input dataset even if generation fails; existing derived files are not evidence that the candidate passed.

For registry drift, inspect each named compat key and its upstream declaration before changing `registry/compat-management.json`. Keep missing declarations separate from newly implemented declarations. Do not relax the checks just to make an update pass.

When a TypeScript release adds a member that only the source checkout declared, set the group's `expectedResolutionKinds` to `["member"]` and remove its `microsoft/TypeScript` override. If only some keys changed, split the group first. Update the evidence and any test declarations that now duplicate the published types.

For a TypeScript layout change, update the integration adapter and its fixtures. Keep proposal generation pinned to the recorded commit. Run `npm run validate`, then run `npm run test:typescript:gate` against that commit before retrying the toolchain workflow.

Failed update jobs do not create pull requests. After merging a fix, start a new run on `main` using the commands above. GitHub's [Re-run jobs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) uses the original commit, so it can repeat a failure that is already fixed on `main`. Use it for a transient failure that does not require a repository change.

Diagnostic collection does not change the release gates or publish a package.
