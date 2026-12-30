# Repository layout

Shared feature folders under `source` contain the implementation. Entry points
under `source/packages` define the published packages assembled by Packtory.
Packtory follows every literal `import()`, so lazily loaded modules need no entry in
`packtory.config.js`. Register a private root only for a module that is started from a
computed URL or whose exports are called by name, such as a worker task.
Package entry points and the engine run-result model remain import boundaries.
Use direct source imports for other internal re-exports. Name individual type
imports and use module type queries for whole export surfaces.
Everything one test needs to run lives in `source/test-backbone`, which the engine
and the in-page edition share. `source/in-page` holds page-only code and
`source/platform` the Node and page implementations of the platform adapter.
`just lint-in-page-dependencies` rejects Node modules, the engine, the runner, and
reporters in anything a page loads. Microtests that need a platform install the
Node one. Code a page loads must not import a name directly
that the engine's main entry also exports. Packtory links such a name to the
shortest specifier, which would load the whole engine. Use the engine's
`test-backbone` or `resource-binding` entry instead. Package smoke bundles the
in-page entries to catch this.
Every module ships in exactly one package. Packages that share a module declare the
owner in `bundlePeerDependencies`, and Packtory links their imports to it. The pack fails
when a module ships twice or a declared package is never used. Ownership follows the
layers `engine`, `simulation`, `resources`, `baselines` and the reporters, `run`, and then
the packages on top. Give a shared module to the lowest layer that has its dependencies.
Packages without a `packageInterface` expose their modules automatically. For the others,
add the shared module itself as a root and export it. Packtory does not find a type that an
entry point re-exports by name. It does follow `export *`, which is why the run package's
`property-codec` subpath uses it for the codec types shared with the property package.

All generated assets, package builds, installed smoke consumers, coverage, and
runner state belong under `target`. Test recipes execute TypeScript sources
directly. Package compilation is needed for package consumers and publication.

## Repository tests

Install dependencies with `npm ci`. The published `@overkill-dev/test` package
provides test authoring, assertions, doubles, resources, and the `overkill` CLI.
Source imports identify the system under test, including fixture programs that
exercise the source runner. A change to source behavior needs no npm release to
be tested. Runtime coverage checks exercise both microtest execution modes.
One source CLI check exercises coverage flag and report wiring, and one packed
CLI check exercises the installed supervised worker and reporter.

| Profile          | Boundary                                                      | Command                                |
| ---------------- | ------------------------------------------------------------- | -------------------------------------- |
| `microtests`     | Deterministic in-memory behavior                              | `just test-microtests`                 |
| `properties`     | Generated invariants using Overkill's property family         | `just test-properties`                 |
| `types`          | Type assertions checked with the pinned compiler              | `just test-types`                      |
| `runtime`        | Real Node, compiler, and Stryker interactions                 | `just test-integration`                |
| `native-process` | PTY interaction and process reaping on Linux and macOS        | `just test-native-process-integration` |
| `browser`        | Playwright runtimes in real Chromium, Firefox, and WebKit     | `just test-browser`                    |
| `package-smoke`  | Exports, resolution, and execution of freshly packed packages | `just test-package-smoke`              |

Runtime excludes its fixture directory and dispatches expensive compiler and
Stryker cases individually. Package engine singleton checks use fresh workers.
Worker pools run one case per worker. Microtests execute concurrently in one
supervised process.

The `browser` profile needs the engines of the pinned Playwright version. Install
them with `npx playwright-core install chromium firefox webkit`. Browser tests have
their own TypeScript project, because Playwright's types need the DOM library.

Keep microtest inputs explicit, including time, randomness, environment, paths,
and platform values. Use small inline fixtures and controlled in-memory doubles.
Import larger fixtures only when the exact data is part of the contract, such
as historical serialized evidence. Exercise edge cases at the API that owns
them. Higher-level tests use representative inputs to exercise wiring and cover
failures specific to their boundary.

Author generated invariants with `@overkill-dev/test/property` under
`source/property-tests`. The property command uses seed `42` and runs in CI
alongside microtests.

CI runs microtests once with native coverage using
`just test-microtests-with-coverage`. Coverage includes production TypeScript and
excludes tests, executable entry points, integration fixtures, and test support.
Type tests run separately with `just test-types`. Compilation, static analysis,
and ESLint are separate checks: `just compile`, `just lint`, and `just eslint`.

Prefer inferred types. Add annotations only when TypeScript or ESLint requires
them, including TypeScript's explicit annotation requirement for assertion
narrowing. Use tables for input matrices, macros for reusable test construction,
and custom assertions for shared domain checks. Do not pass a full test scope to
helpers. Pass precise fixture capabilities when needed. Tables carry input data;
separate tests cover distinct behaviors. Memory-only fixtures need no disposal
unless disposal itself is under test. Name suites and their children so they read together without repeating
the subject.

Package smoke packs the current build once with Packtory. Per-case resources
create consumers under `target/package-smoke`. Runtime resolution and compiler
checks reject dependencies found in ancestor installations. Empty export maps also
block fallback when supervised children clear their Node options. Smoke children
retain system executable paths while excluding ancestor dependency bins. Add
environment inputs explicitly when a consumer needs them.

## Mutation validation

Runtime compares real Stryker campaigns across both process models and all
coverage modes, checks fresh-state cleanup and reused-state caching, and
verifies mutation phase measurements. Package smoke loads the packed adapter
to run one mutant.

The `performance` profile collects `source/benchmarks/**/*.bench.test.ts`
against the checkout's TypeScript sources. Run it with `npx just benchmark`,
the same recipe CI uses.
Workload parameters describe the payload and preparation runs outside sampling.
The native run record retains measurements and budget verdicts. Render HTML
from that record after the run.

Shared fixtures in `source/test-support` use the test-support lint preset,
which permits fixture casts and literal sample data. Author suites and cases
in test files. Use macros for reusable authoring in test support files. Child fixtures with exact
output assertions retain permission auditing and disable Node's `PERM0004`
startup warning.
