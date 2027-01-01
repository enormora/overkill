# Overkill

Overkill is a test authoring and runner toolkit for explicit, composable test
trees.

Install the standard distribution:

```sh
npm install -D @overkill-dev/test
```

The `@overkill-dev/test` package ships the public `overkill` binary and the
default authoring facade. See
[`source/packages/test/readme.md`](source/packages/test/readme.md) for the
quickstart and package surface.

Contributor setup and checks are described in the [repository guide](documentation/repository-layout.md).

## ESLint testing

Install `@overkill-dev/eslint-test` to share rule definitions and named
configuration matrices between example suites and automated source/option
properties. Configuration tests add inventories, resolved policy checks, project
fixtures, and generated safety properties. See the [package documentation](source/packages/eslint-test/readme.md).

## Differential testing

Install `@overkill-dev/differential` alongside `@overkill-dev/test`.
Use `differential({ implementations, check })` as a property body to compare
named implementations on independently reconstructed inputs, with ordinary
property shrinking, witnesses, and corpora.

See the [package documentation](source/packages/differential/readme.md) for
installation, authoring, and outcome semantics.

## Linearizability checking

Install `@overkill-dev/linearizability` to check recorded concurrent histories
against a pure sequential model. `checkLinearizability(...)` supports pending
operations, an explicit work budget, and cancellation. Budget exhaustion returns
inconclusive rather than a consistency verdict.

See the [package documentation](source/packages/linearizability/readme.md) for
event logs, model transitions, and result semantics.

## Browser testing

Install `@overkill-dev/browser` and `playwright-core` to control real browsers
from integration tests. `definePlaywrightRuntime(...)` gives each attempt a new
Playwright context and page and reuses the browser process within a worker.

See the [package documentation](source/packages/browser/readme.md) for
installation, lifetimes, and browser matrices.

## Type testing

Install `@overkill-dev/type-test` to assert type relationships in your original
project with the compiler it installs. See the
[package guide](source/packages/type-test/readme.md) for runner profiles, direct
engine execution, and recorded replay.

## Contributing

Use the npm-installed Overkill packages to author and run this repository’s tests.

## Performance regression checks

Run the same command locally and in CI after `npm ci`:

```sh
npx just benchmark
```

The measured CLI, engine, and Stryker workloads use the checkout's TypeScript
sources. Type-test workloads still measure the compiler. Each reference workload
takes 20 samples, and up to 80 while its limits are undecided or its readings
are too noisy. The full matrix needs a C compiler for descendant CPU and memory
readings. Run records and attachments are under `target/overkill`. CI
builds the report's chart assets and renders the HTML after measurement. To render
a local record, replace `<run-id>` with the ID from `overkill history list`:

```sh
node build-benchmark-html.js
node source/test-support/performance/render-performance-report.entry-point.ts \
  target/performance/report.html "target/overkill/runs/<run-id>.json"
```

Use `overkill bench list --profile performance` to see the matrix and
`--filter 'workload=many-files'` to select a payload shape.

CLI workloads measure file discovery, title filtering, and plan listings with
source locations. Matching fixtures measure line, dot, and brief output against
a quiet run, plus failure diffs and GitHub Actions annotations. Separate runs
measure precise timings and coverage report generation against a matched run
with both options off.

The dot and line-progress reporters also run in a pseudoterminal. These cases
check wrapping and ANSI redraws, budget the time to first test progress, total
runtime, and child CPU and peak RSS, and retain output and checkpoint timelines
in the HTML report. The checkpoints track terminal output, before any emulator
paints it.

Regression limits live next to the workloads in `source/benchmarks`. Use the
Node version of the CI performance job and review the saved run measurements
when updating the limits. Timing thresholds use Overkill's CPU reference
workload units. Memory thresholds use bytes.

Execution matrix measurements include CPU from reaped descendants and report the
largest single-process peak RSS in bytes. A dedicated workload samples the
sum of live-process RSS. That sum can count shared pages more than once and
miss short-lived peaks. The warm engine batch also measures
CPU and elapsed time after initial execution and heap growth after explicit
GC. Overkill measures command elapsed time. The launcher and warm fixture
write supplemental metrics to per-sample evidence files. Captured command
output verifies workload behavior and provides reporter evidence. Fixture
preparation happens outside the measurement windows.
