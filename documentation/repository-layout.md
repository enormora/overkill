# Repository layout

Shared feature folders under `source` contain the implementation. Entry points
under `source/packages` define the published packages assembled by Packtory.
Register dynamically loaded runner modules as private roots in `packtory.config.js`.
Package entry points and the engine run-result model remain import boundaries.
Use direct source imports for other internal re-exports. Name individual type
imports and use module type queries for whole export surfaces.
Keep the complete codec exports on the run package's `property-codec` subpath.
Packtory uses those exports to link codec types shared by the run and property packages.

All generated assets, package builds, installed smoke consumers, coverage, and
runner state belong under `target`. Tests normally execute TypeScript sources
directly. `just test-integration` builds the current checkout once. Native
type-test fixtures use its SDK declarations. Isolated Stryker fixtures and
history subprocesses run its JavaScript. The hashbang fixture and separate mutation
campaigns still exercise source imports.
Package compilation is also needed for package consumers and publication.

## Repository tests

Install dependencies with `npm ci`. The published `@overkill-dev/test` package
provides test authoring, assertions, doubles, resources, and the `overkill` CLI.
Source imports identify the system under test, including fixture programs that
exercise the source runner. A change to source behavior needs no npm release to
be tested. Runtime coverage checks exercise both microtest execution modes.
One source CLI check exercises coverage flag and report wiring, and one packed
CLI check exercises the installed supervised worker and reporter.

| Profile                       | Boundary                                                                 | Command                                 |
| ----------------------------- | ------------------------------------------------------------------------ | --------------------------------------- |
| `microtests`                  | In-memory behavior, supervised execution                                 | `just test-microtests`                  |
| `runtime`                     | Programmatic runtime integration, files, compiler projects, and real I/O | `just test-integration`                 |
| `cli`                         | CLI execution and process ownership on Linux and macOS                   | `just test-cli-integration`             |
| `package-smoke`               | Freshly packed package exports, consumers, and executable startup        | `just test-package-smoke`               |
| `mutation-campaigns`          | Representative Stryker lifecycle and accuracy cases                      | Included in `just test-integration`     |
| `mutation-campaigns-extended` | Full accuracy matrix and mutation-cost evidence                          | `just test-mutation-campaigns-extended` |

Integration files live under `source/integration-tests/<profile>`. Fixtures are
excluded from profile discovery. Runtime and CLI profiles use reusable worker
pools. Runtime normally distributes by file, but the longest Stryker and compiler
files use case-level dispatch. Mutation cases also use individual work units.
Engine singleton checks use fresh workers. Pools run one case per worker, with
capacity following Node's available CPU parallelism. Microtests use the same CPU
limit for concurrent cases in one supervised process.

CI runs the runtime cases and representative mutation campaigns in one worker
pool within the Integration tests job. The pool uses the built checkout and
gives expensive case-level work more weight in the lease queue on a cold runner.
CI requests four workers in that pool, capped by the job's available CPU
parallelism. The integration step reports elapsed, user CPU, and system CPU time.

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

Type-test adapter fixtures share a compiler project when assertions can keep
their own verdicts and diagnostics. Compiler configuration and source changes
still use separate projects. The compiler checks the authored cases, not the
JavaScript driver that starts the test and collects its evidence.
History behavior checks use the real command parser and renderer in-process.
Binary checks still cover dispatch, exit codes, and inspection of recorded runs.
Recording checks also reuse the dispatcher when the runner starts an isolated
host. Rewritten in-process fixtures keep a fresh command process.
Worker-pool CLI output checks run a buffered case and an authored live case
together. Supervised output checks keep those cases separate because the child
streams have no per-case attribution during concurrent execution.

Package smoke packs the current build once with Packtory. Per-case resources
create consumers under `target/package-smoke`. Runtime resolution and compiler
checks reject dependencies found in ancestor installations. Empty export maps also
block fallback when supervised children clear their Node options. Smoke children
retain system executable paths while excluding ancestor dependency bins. Add
environment inputs explicitly when a consumer needs them.

## Mutation validation

The integration job emits the checkout SDK and selected fixtures into
`target/integration-build` while building the benchmark browser assets. Nested
benchmark, baseline, snapshot, retry, mutation, ownership, attachment, imported
family, and replay checks use that build when available.
Attachment checks verify the current run's record and wait for both service
output streams before checking failure artifacts.
Supervised replay contracts reuse the CLI dispatcher. In-process replay of
rewritten files keeps a fresh CLI process. Missing, duplicate, and unreached
property targets reuse one captured witness per mode and replay separately.
Direct and nested model, differential, and linearizability checks share capture
and corpus runs. Each witness still replays independently through the API and
CLI.
Failure follow-up checks execute the printed command in a POSIX shell and
reuse the CLI dispatcher to inspect the saved history.
Linearizability supervision uses a fresh child with the matching checkout SDK
and checks that a blocked lane is terminated at its hard timeout.
Saved-reference tests share captures across inventory checks and verify that
limited applies leave the references intact.
Supervised benchmark baseline tests carry the updated inventory into pruning
and check that only the retired entry for the current machine is removed.
Adapter expansion and conflict checks share a saved reference. They distinguish
changes to actual samples from changes to the saved reference itself.
Reused-worker normalization checks share one saved reference across display,
budget, and raw-metric checks.
GC boundary checks use matching emitted fixtures and SDK. The normalization GC
check uses a deterministic reference, while cold imports and runtime budgets
retain their real CPU reference.
Supervised coverage checks reuse the coordinator. The covered process is still
fresh for each run, and source exclusions use the covered project's root.
Native type-test diagnostics share a compiler project while checking each
case's verdict and diagnostic ownership separately.
The leading compiler directive check resolves its own small type package.
The separate TypeScript job still performs the full check.

The standard integration gate compares representative real Stryker runs across
both process models, checks fresh-state cleanup, and reproduces the reused-state
cache limitation. The accuracy comparison shares a launcher, but each campaign
has its own project, sandbox, and Stryker workers. Use
`just test-mutation-campaigns-extended` for the full
coverage, process-model, freshness, seed, and repetition matrix and for
mutation-cost evidence. Package smoke loads the packed adapter to run one
mutant against a one-line module. Stryker fixture processes reuse a checkout-local
Node compile cache without sharing test state or sandbox files. Fixtures reuse
instrumentation for identical subject source and write a separate copy into each
sandbox. Either freshness setting uses a fresh host in supervised mode. Catalog
and dry-run fixtures exercise that route once, and the lifecycle suite also runs
real campaigns with freshness enabled. Explicit-file catalog checks verify that
edits outside the selection cannot change the run. Catalog checks reuse one
launcher per execution mode with a separate project for each selection.
Execution classifications share a dry run per mode. Timeout classifications
use a separate dry run. Each mutant still runs separately and verifies
exclusive coverage.
Fresh-host termination checks verify each exit and control mutant separately
and check that each host is reaped before continuing. One recovery dry run per
group confirms that the baseline and coverage remain intact.
Fresh in-process collection and body checks share that baseline. Static and
per-test coverage still identify each target separately.
Stryker body and collection termination checks cover all four native exits in
one campaign with three Stryker workers in the same job. Hit-limit checks share
setup in pairs.
Collection, body, cleanup, and disposal checks share a dry run. Disposal
follows restoration of the collected fixture and verifies that the closed
runner rejects another invocation. Case and profile soft timeouts share
another dry run and verify their distinct deadlines.
The reused-worker cleanup probe blocks the thread without spinning and
verifies that both delayed cleanups finish before the next mutant runs.
Diagnostic recovery retries the same failed dry run after repairing storage.
Persistence checks pair local and supervised runs in four launchers. Each
scenario uses a separate sandbox and diagnostics directory.
Structured dry runs share an adapter per execution mode. Each failed selection
must leave no baseline before a separate mixed-result selection can succeed.
The cleanup and timeout campaigns share a launcher with separate sandboxes.
Supervised reload and per-test coverage checks share one adapter. They verify
long test identities, exact cleanup hits, and catalog drift after reloading.
The isolated Stryker policy resolver discovers files without loading run history.
Continuation timeout checks size the invocation deadline from a warm dry run
and still require the earlier mutant failure to survive the timeout.
Policy startup deadlines are checked before a process model is selected. Cold
and pending startup each verify that their own resolver has exited.

`just benchmark-mutation-cost` records execution and campaign measurements using
the compiled JavaScript in `target/mutation-cost/report.html`. Measurements include Stryker reload and
worker replacement behavior. Pass `--cpu-profile` and narrow the run with
`--title` and `--filter` to profile the workload's Node driver separately from
measurement. The resulting profile does not include work done in descendant
processes. Execution-session samples report fresh-host CPU at lifecycle entry and
through invocation completion. The small execution-session workload caps fresh
host CPU through completion at 1.5 s. Reused hosts report no fresh-host reading.
Campaign and execution wall timings are diagnostic. The adapter startup
benchmark caps cold import CPU at 650 ms for both Stryker roles and checks that
neither loads the execution coordinator or replay schemas before use. The CI
performance job enforces CPU and wall-time thresholds for the shared worker-pool
and compiler workloads.

The performance job also runs `just benchmark-runner-regressions`. It checks
thread CPU for resource-constraint lookup on a fresh 2,048-case plan and scoped
coverage source selection with 256 unrelated TypeScript scripts and a cached map.

Shared fixtures in `source/test-support` use the test-support lint preset,
which permits fixture casts and literal sample data. Author suites and cases
in test files. Use macros for reusable authoring in test support files. Child fixtures with exact
output assertions retain permission auditing and disable Node's `PERM0004`
startup warning.
