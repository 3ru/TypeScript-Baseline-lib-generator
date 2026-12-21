# TypeScript Baseline Lib Generator

Catch JavaScript API calls that are too new for your Baseline target. `typescript-baseline-lib` gives your editor and TypeScript compiler a set of built-in types selected by [Baseline](https://web.dev/baseline) browser support data.

TypeScript's `ESNext` lib can accept APIs that your supported browsers cannot run. This package selects declarations from TypeScript using per-API data from `web-features`. By default, it includes Baseline Widely available APIs: those supported across the Baseline core browsers for at least 30 months.

With this configuration, TypeScript accepts `.at()` but reports an error for `Promise.try()`:

```ts
["a", "b"].at(-1);
Promise.try(() => 42);
```

Use it to check browser code or shared JavaScript modules before shipping. It checks API types; it does not transform syntax or load polyfills.

## Get started

The package supports stable TypeScript 7 releases (`>=7 <8`). Install both packages:

```sh
npm install --save-dev typescript@^7 typescript-baseline-lib
```

For JavaScript built-ins without browser or Node.js globals, start with this `tsconfig.json`:

```json
{
  "compilerOptions": {
    "noLib": true,
    "strict": true,
    "noEmit": true,
    "types": ["typescript-baseline-lib"]
  }
}
```

Run the check:

```sh
npx tsc
```

This package replaces TypeScript's standard JavaScript libs. Do not combine it with `lib` or standard `es*` declarations. For browser globals, an existing tsconfig, or a separate CI check, follow the [Usage Guide](docs/USAGE.md).

Try the [demo](https://github.com/3ru/baseline-checks-demo) to check JavaScript APIs with TypeScript and ESLint in your editor and CI.
Its [example PR](https://github.com/3ru/baseline-checks-demo/pull/1) changes one line to use `Set.prototype.difference()` and intentionally fails both checks.

## Choose a target

| Target | Use it when |
| --- | --- |
| `typescript-baseline-lib` | You want the Widely available snapshot in the installed package. |
| `typescript-baseline-lib/year/2024` | You want APIs that became Newly available by the end of 2024. |
| `typescript-baseline-lib/allow/promise-try` | You load a suitable polyfill and need its types alongside the root target. |

Year targets are complete alternatives to the root target. Choose one completed year from 2020 onward; do not combine it with the root or an `allow/*` entry. A year fixes the cutoff, while the installed package fixes the declaration snapshot. Pin the package version and commit your lockfile for repeatable checks.

An `allow/*` entry adds types only. Load the matching polyfill before using the API. The [allowlist](registry/allowlist.json) defines the public entries, and their paths remain valid after an API becomes Widely available. See the [polyfill example](docs/USAGE.md#i-polyfill-one-api-outside-the-rolling-target) for setup.

## Scope

The package covers JavaScript built-ins and the `arguments` object. It does not filter DOM or Worker APIs, check syntax support, or prove that code will run in every browser. Additional ambient declarations can expose APIs outside the selected target.

The generator can only select APIs modeled by TypeScript declarations. Its [generation report](derived/current/generation.json) records declaration coverage and known gaps. Helper types needed by TypeScript are kept separately from runtime API availability.

For syntax and Web API checks, use [eslint-plugin-baseline-js](https://github.com/3ru/eslint-plugin-baseline-js) alongside this package.

## Work on the generator

This repository generates the npm package from pinned stable TypeScript declarations and `web-features` data. The same inputs produce the same declarations.

Consumer tests run both the stable `tsc` and the pinned development `tsc` from `typescript-next`. Testing the development build does not extend public support. Separate integration tests use a pinned checkout of TypeScript `main`.

The long-term goal is native `--lib baseline` support in TypeScript. For the current package, use the configuration above. See [Contributing](CONTRIBUTING.md) to run the generator and tests, or [Operations](docs/OPERATIONS.md) to update its inputs.
