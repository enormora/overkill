# `@overkill-dev/run`

Run orchestration package for turning caller intent into resolved Overkill runs.

Top-level API:

- `RunCommand`
- `RunRequest`
- `RunFacts`
- `ProcessBudgets`
- `ProcessUsagePolicy`
- `ResolvedRun`
- `defineConfig(config)`
- `normalizeConfig(config)`
- `loadConfig({ cwd, configPath })`
- `runIfMain(import.meta, testNode, options?)`
- `orchestrator.resolve(command)`
- `orchestrator.run(command)`
- `orchestrator.runWithReporterDelivery(command)`
- `orchestrator.freezePolicy({ command, source, moduleBoundary })`
- `orchestrator.initialize(command)`
- `orchestrator.createExecutionSession(options)`
- `parseFrozenMicrotestPolicy(value)`
- `parseRunSelection(value)`, `parseRunResult(value)`, `parseRunnerError(value)`
- `serializeRunDiagnostics(value)`, `parseSerializedRunDiagnostics(value)`
- `createNodeFileStore()`, `FileStore`
- `createRandomRunSeed()`
- `withFileModuleBoundary(boundary, operation)`
- `workIdentityKey(work)`

`createExecutionSession` accepts a frozen microtest command, a lifecycle module
and factory export, and an environment choice. `profile-default` reuses the
in-process collected plan or starts a supervised child; `fresh-invocation`
starts a fresh host for in-process profiles. `environmentLifetime` reports
`reused` or `fresh` before execution.

The lifecycle runs before configuration revalidation and collection, chooses a
selection from the complete collected plan, and observes each case through
awaited cleanup. Invocations accept JSON data, a deadline budget, and an explicit
abort signal or `null`. Replies preserve native results, lifecycle data, typed
failures, and deadline status. Failure and timeout replies also retain artifacts
already available to the execution owner. Sessions omit ordinary reporters and disk
persistence. `dispose()` closes admission and awaits active work or owned child
termination.

`Config` describes authored policy. `normalizeConfig` produces a
command-independent `NormalizedConfig` without reading files; `loadConfig`
returns that policy plus `configPath` as `LoadedConfig`. Programmatic commands
accept normalized policy. The old run-prefixed config names are removed.

Config discovery walks up from the invocation directory to the nearest
config, bounded by the current Git worktree. The config directory anchors
storage. Without a config, default storage uses the Git worktree root or the
invocation directory outside Git. Programmatic run commands can supply
`storageProjectRoot` explicitly.

Git projects default to `<git-common-dir>/overkill/<project-key>`. Linked
worktrees share evidence for the same repository-relative project. Outside Git,
the default is `<project-root>/.overkill`. Set `runtimeStateDir: '.overkill'`
to keep using existing project-local evidence in a Git checkout. Overkill leaves
that evidence in place when the default changes.

Relative overrides resolve from the project root. For a shared custom store,
use `runtimeStateDir: { directory: '/path/to/store', projectNamespace: 'project' }`.
Start with a fresh directory. The store verifies that its recorded namespace
matches the configured name.

Runner integrations can use `@overkill-dev/run/project-store` to resolve the
same store without starting a run.

Configuration loading and authoring are also exposed through
`@overkill-dev/run/config` for packages that need the config-owned surface
without importing orchestration.

`freezePolicy` resolves Node microtest discovery and policy without importing
tests or custom engines. It returns an immutable, serializable
`FrozenMicrotestPolicy` containing the selected profile, loader declarations,
discovered descriptors, baseline request, portable engine, and source identity.
Engine instances and other profile families are unsupported.

Pass `moduleBoundary: null` for ordinary freezing. A `FileModuleBoundary`
contains an absolute `projectRoot` matching discovery and explicit absolute
`sharedRoots` for installed dependencies and runner bootstrap. Shared roots
must not contain the project root. Frozen runner operations enforce this
additional module constraint in both process models, before config revalidation
and through execution cleanup. It does not grant filesystem permissions.
Older serialized policies without this field normalize it to `null`.

`withFileModuleBoundary(boundary, operation)` applies the same constraint to
configuration loading before freezing. Native synchronous module hooks reject
file imports whose real paths escape the allowed roots, including symlink
escapes. Hooks are scoped to the asynchronous operation and removed on success
or failure. A `null` boundary installs no hook. Native module caching remains
unchanged.

`initialize` accepts an ordinary or frozen-policy command and prepares discovery
without importing config again, custom engines, or tests. The selected profile
must use `in-process` execution. Caller bootstrap can run before
`await initialized.collect()`. Collection validates file-backed frozen policy,
imports modules under ordinary runtime policy, and caches either the collected
handle or the failure. Collection failures may expose `RunCollectionError` or
an `AggregateError` containing the original runtime-policy errors.
An initial selection matching no cases rejects collection with
`no-tests-collected`, as `resolve` does.

The collected handle exposes immutable `facts` and a body-free `plan` catalog.
`await collected.run({ selection: { kind: 'all' } })` executes that plan without
reimporting modules. Invocation selection may only narrow the original eligible
cases; seed, shard, order, and policy remain fixed. Empty selection and empty
shards retain ordinary runner semantics. `runWithReporterDelivery` returns the
usual result and reporter-delivery tracking.

Each invocation creates fresh scopes, assertions, cleanup, runtime observers,
reporter instances, and result collection. Observers close before the handle
becomes idle, including on failures. Overlapping invocations of the same handle
reject with `invalid-request`. Module state remains shared between invocations.
Explicit ordinary coverage creates a fresh session and run record each time;
previous collection imports are not repeated for coverage. No disposal call is
required for an idle handle.

Native policy observations follow run and attempt ownership. Runner transport,
lifecycle callbacks, and reporter work do not acquire test-policy attribution.
Unknown observations remain run errors. Late test diagnostics retain their
original identity as attribution drift instead of blaming a later attempt.

Use `source: { kind: 'memory' }` for supplied config, or
`{ kind: 'config-file', request: { cwd, configPath }, resolvedPath }` for loaded
config. `resolvedPath` is the loaded config's `configPath`, including `null` for
the no-config fallback. File-backed policy is revalidated in the execution host
before collection using native module caching. Conflicting effective policy
fails before test imports. Discovery and loader declarations are compared even
when they resolve to the same files. Reporters and unrelated valid profiles are
excluded from the comparison.

`resolve`, `run`, and `runWithReporterDelivery` also accept
`{ kind: 'frozen-policy', policy, invocation: { seed, selection }, reporting }`.
The invocation selection narrows the frozen baseline selection. Supply
`reporting: { reporters, outputRenderer }` explicitly; callbacks and the seed
are excluded from the snapshot. Ordinary runtime guards and process usage policies
still apply. `parseFrozenMicrotestPolicy` validates transported data, including
descriptor roots and file-set ownership, and freezes the result.

The selection, result, and runner-error parsers validate transported values
against the runner's existing schemas. `createRandomRunSeed()` generates a
nonnegative bigint for integrations that resolve a seed before crossing an
execution boundary.

`run` and `runWithReporterDelivery` accept `{ timing: null, signal }` through
`RunInvocationOptions`. A non-null signal requires a `supervised-process` test
profile; other process models reject it before discovery or user imports.
Existing timing-only calls remain valid, and `signal: null` disables cancellation.

Aborting kills the owned test child and awaits shutdown and output draining.
The result retains completed cases and earlier diagnostics, records interrupted
active cases as crashed, and includes an unattributed `crash` runner error.
A pre-aborted invocation imports no tests and starts no child. Abort after child
shutdown has no effect. Hard termination cannot guarantee child-side scope
cleanup. This programmatic interruption is separate from graceful CLI signal
handling. Signals are not part of frozen policy, run facts, or IPC messages.

`runIfMain(import.meta, testNode, options?)` is the supported companion for
bare `node path/to/file.test.ts` execution. It returns immediately when the
module was imported, loads config from `process.cwd()` only for the main
module, selects the matching profile from `profiles.<name>.files`, falls back
to the configured `microtest` profile, and uses the default line reporter when
neither options, the selected profile, nor project config provides reporters.
Direct execution always runs in the current process. When the selected profile
uses `supervised-process`, it prints a warning and preserves the profile's
scheduling and run facts while disabling child-process isolation for that
direct Node invocation.

Command-line business logic is exposed through `@overkill-dev/run/command-line`:

- `commandLineRunner.runTests({ cwd, configPath, runRequest })`
- `commandLineRunner.listTests(context)`
- `commandLineRunner.replayRun(context)`
- `commandLineRunner.replayWitness(context)`
- `commandLineRunner.baseline.update({ cwd, configPath, runRequest })`
- `commandLineRunner.baseline.apply({ cwd, configPath, runRequest })`
- `commandLineRunner.baseline.bootstrap({ cwd, configPath, runRequest })`
- `commandLineRunner.baseline.list({ cwd, configPath, listRequest })`
- `commandLineRunner.baseline.diff({ cwd, configPath, runRequest })`
- `commandLineRunner.bench.runBenchmarks(context)`
- `commandLineRunner.bench.listBenchmarks(context)`
- `commandLineRunner.bench.baseline.update(context)`
- `commandLineRunner.bench.baseline.apply(context)`
- `commandLineRunner.bench.baseline.bootstrap(context)`
- `commandLineRunner.bench.baseline.list(context)`
- `commandLineRunner.bench.baseline.diff(context)`
- `defineConfig(config)`
- `normalizeConfig(config)`
- `loadConfig({ cwd, configPath })`

`createNodeCommandLineRunner` accepts `{ defaultEngine }` or an async engine
loader. History commands do not call the loader.

The binary recognizes `overkill bench run [paths...]` and
`overkill bench list [paths...]`. Run accepts `CommandLineBenchmarkRunRequest`
with `{ cwd, configPath, runRequest }`; list accepts
`CommandLineBenchmarkListRequest` with `{ cwd, configPath, listRequest }`.
Nested requests share the ordinary selection and execution fields, with
`profile: string | null`. An omitted profile selects the sole benchmark profile.
Unknown, missing, ambiguous, or ordinary-family selections return argument error
`3`. Ordinary run/list and direct-file execution reject the benchmark family.

Benchmark profiles use `testFamily: 'benchmark'` in the same registry and support
`execution`, `reporters`, `attachments`, `processUsage`, `timings`,
`timeouts`, and `baselines`. `orchestrator.bench.list(command, { timing: null })` returns a
`ResolvedRun`; `bench.run` and `bench.runWithReporterDelivery` return the regular
result and reporter-delivery shapes. These methods require an explicit profile
in `RunCommand` and explicit invocation timing options. Ordinary methods reject
benchmark profiles before discovery. CLI benchmark commands infer the sole
benchmark profile when `--profile` is omitted.

Benchmark execution supports worker pools and supervised processes. It defaults
to reused workers, file work units, serial scheduling, `maxConcurrency: 1`, and
hedging off. Placement permits parallel lanes for eligible artifact-size
measurements when host calibration allows it; sensitive or unknown work stays
serial. Worker requests remain upper bounds. Concurrent groups and hedging are rejected. Timeout
defaults are collection 5000 ms, soft 40000 ms, and hard 60000 ms; hard overrides
cannot exceed 60000 ms. Resources, runtime descriptors, artifacts, assertion
outcomes, and reporter selection follow the regular runner flow. Listing imports
definitions without executing bodies or acquiring resources. See the
[benchmark guide](../bench/readme.md) for measurement and budget authoring.

`orchestrator.bench.baseline` provides `update`, `apply`, `bootstrap`, `diff`,
and `list`. Execution methods accept a `RunCommand` and explicit timing options;
results include baseline changes and the write outcome. `list` accepts config,
`cwd`, and `{ paths, profile }`, and reads persisted files without importing
benchmarks. See [benchmark baseline commands](../bench/readme.md) for write and
comparison behavior, and [adapter contracts](../baselines/readme.md) for profile
configuration.

`@overkill-dev/run/benchmark-calibration` exposes `calibrateBenchmarkHost` and
`normalizeBenchmarkDuration`, also available from
`@overkill-dev/bench/calibration`. Baseline runs collect real reference samples
in a separate process; adapters choose whether to normalize their observations.

Programmatic microtest requests accept `execution: { mode: 'serial' }` to run
cases serially through cleanup while preserving the selected profile's process
model and other policy. `mode: 'profile-default'` retains configured scheduling.
Serial overrides are rejected for other test families before discovery. The
resolved request records the override; `RunFacts.execution.scheduling` records
effective scheduling while the configured profile stays unchanged. Coverage
remains a separate request field. There is no CLI scheduling override flag.

Programmatic selection helpers are exposed through `@overkill-dev/run/filters`:

- `all(filters)`
- `any(filters)`
- `not(filter)`
- `caseId(id)`
- `equals(field, value)`
- `contains(field, value)`
- `glob(field, pattern)`
- `file(pattern)`
- `owner(value)`
- `params(value)`
- `workload(name)`
- `parseRunFilterExpression(expression)`
- `runtime(name)`
- `runtimeDimension(name, dimensionName, value)`
- `runtimeScenario(runtime, scenario, value)`
- `runtimeVariant(name, variantId)`
- `suite(value)`
- `tag(value)`
- `title(value)`

Resource wrapper lifecycle coordination is exposed through
`@overkill-dev/run/resource-lifecycle` for packages that compose
runner-managed resource scopes with test-body authoring wrappers.

Scoped transcript storage is exposed through
`@overkill-dev/run/transcript-store` for runner and test integrations. Test
authors should use the higher-level transcript API from `@overkill-dev/test`.
`@overkill-dev/run/transcript-recording` creates transcripts without running a
scope and also loads in a browser page.

The current runner accepts explicit file paths through `RunRequest.paths` and
profile file discovery through `profiles.<name>.files`. Profile files may use
top-level `include` and `exclude`, or mutually exclusive named `sets` whose
entries use the same include/exclude shape. Named sets must be non-empty and
non-overlapping. Explicit files bypass top-level discovery, but when the
selected profile uses `sets`, each explicit file must match exactly one set.
Each discovered or explicit file is imported as a native Node ESM module and
must expose exactly one runtime export, a named `testNode` value created by
the selected engine. Type-only exports are allowed. Put reusable values in
support modules outside the selected entries.
Attach broad module annotations to that exported top-level node.
`commandLineRunner.listTests(...)` resolves those modules and prints a plain
plan tree without executing tests or loading fallback reporters.
`RunCommand.engine` may be `{ kind: 'default' }` to use the shared public engine,
`{ kind: 'instance', engine }` for in-process programmatic callers that also
create their test nodes with that engine, or `{ kind: 'module', moduleUrl,
exportName, exportKind }` for supervised programmatic callers that need the
child process to load the engine without parent-side user-module execution.

Programmatic selection filters are supported through `RunRequest.selection`.
The current helpers select by stable case id, file, title, suite, table params,
workload name, tag, ownership, public runtime key, runtime matrix variant id, runtime
dimension, and exact runner-visible runtime scenario bindings. Runtime identity
filters use case-sensitive equality. Scenario filtering is programmatic and has
no CLI grammar. Test family matching is intentionally absent because one run is
already bound to one profile test family.
`parseRunFilterExpression(expression)` parses the CLI filter grammar into the
same `RunFilter` tree. Runs use seeded ordering by default. Pass
`RunRequest.order: 'lexical'` for deterministic source-stable order, or
`RunRequest.order: 'plan'` for programmatic callers that need an already
materialized order. `RunRequest.shard` uses one-based `{ index, total }`
values and partitions the filtered work-unit set by stable identity hash.
Direct
prebuilt `TestPlan` execution belongs to `@overkill-dev/engine` through
`execute(testPlan)`.

Coverage is explicit per run. `RunRequest.coverage` defaults to `false` in
first-party callers, and the `@overkill-dev/test` binary maps `--coverage` to
`true`. Coverage requests are valid only for microtest profiles and are
recorded in `RunFacts.execution.coverage`, with the resolved policy in
`RunFacts.coveragePolicy`. Microtest profiles may configure
coverage `outputs`, loaded or all-files `sources`, line/function/branch
`thresholds`, and a config-file-relative `outputDir`. The default outputs are
V8 and LCOV. An empty `outputs` array keeps raw coverage without rendering
reports.

Type-only TypeScript files, including modules containing documentation comments
or empty export markers, do not contribute to coverage totals. Executable
imports and runtime declarations remain covered.

Source patterns apply to original files when scripts declare source maps.
Generated script paths do not need to match those patterns. Broken declared
maps or references fail coverage; scripts without declarations use JavaScript
coverage. Known test sources are excluded relative to the covered project,
even when the caller uses a different working directory. Mixed test bundles
use `coverage.sources.exclude` to exclude their test originals.

All-files reporting emits 0% when selected runtime sources were never loaded.
Native TypeScript coverage uses Node's type stripping and preserves source
offsets. Never-loaded TypeScript files need no generated source maps.
A scope containing no executable sources fails, including scopes matching only
types or no files. Native data is retained on reporting failures. Replay restores
the saved coverage request and resolved profile policy.

Integration runs with resource or runtime wrappers also persist a `RunRecord`.
The record starts after collection and before resource acquisition. Attachment
files are copied under `<runtimeStateDir>/runs/<id>/artifacts/`; artifact paths
are relative to the project root. Completed and interrupted records retain
attachment metadata and available content. Reporter completion events include
attachments from their case attempt.

Integration profiles accept `attachments` with these default limits:

| Setting                  | Default |
| ------------------------ | ------: |
| `maxInlineBytes`         |   1 MiB |
| `maxArtifactBytes`       |  10 MiB |
| `maxScopeBytes`          |  10 MiB |
| `maxScopeAttachments`    |     100 |
| `maxTranscriptBodyBytes` |  16 KiB |

`maxTranscriptBodyBytes` bounds each HTTP body in saved transcript evidence. It
does not change the 16 KiB view that a resource transcript gives to tests.

Scope budgets cover the full retry chain. Retry artifact policy also determines
which attachment files remain. Cancelled or matching hedged peers are discarded;
conflicting executions retain their attachments in the conflict evidence.
Microtest profiles reject attachment configuration.

Profiles accept `failureArtifacts` to configure diagnostic limits independently
of attachment storage:

```ts
failureArtifacts: {
    capturedOutputBytes: 1_048_576,
    debugRecordingBytes: 10_485_760,
    serialization: { stringBytes: 8192, operandBytes: 65_536 },
    rendering: { capturedOutputBytes: 1_048_576, diffLines: 100, valueBytes: 8192 },
}
```

Omitted fields retain their defaults. Limits must be positive safe integers.
Serialization also supports `depth`, `visitedNodes`, `objectEntries`, and
`arrayEntries`. `debugRecordingBytes` bounds the debug recording of one attempt.
`rendering.capturedOutputBytes` bounds the output that reporters print for one work
item. It defaults to the profile's `capturedOutputBytes`.
Output shares its limit across stdout, stderr, and retries of
one work item. Once truncated, further writes in that attempt are drained
without adding more artifacts. Later attempts that write output retain one
truncation marker each. Traces and structured resource logs use existing transcript and
attachment APIs and their `attachments` limits.

Crash and process-budget failures include typed `worker-crash` and
`process-exhaustion` artifacts alongside runner errors. A single known owner
receives case scope; shared failures produce one run-scoped artifact containing
all active work and attempt identities. Available signals, worker metadata,
budget observations, and bounded usage samples survive in machine-readable
results and persisted records. Unavailable metadata is `null`. Ordinary
microtest failures do not create separate artifact files.

Coverage runs persist a `RunRecord` at `<runtimeStateDir>/runs/<id>.json`.
The same ULID names the default `<runtimeStateDir>/runs/<id>/coverage`
directory. Configured output directories keep raw data under `raw/<id>`.
For coverage stored in the project store, native child capture and report
generation use a private temporary workspace. The runner admits raw data and
rendered report files before publishing them into the store. Coverage output
configured outside the project store is external output.
Records preserve the request, decimal seed, resolved facts, execution policy,
project-relative coverage paths, and result artifacts. The started record
precedes coverage setup and imports; early failures may have `facts: null`.
Completion includes reporter and cleanup errors. Required persistence failures
fail the run. Ordinary on-demand runs without coverage or attachment scopes and
`orchestrator.resolve()` do not create records.

Resolved runtime identities contain selected scenario bindings. They flow into
`RunFacts`, duration-history keys, reporter labels, and artifact IDs so replay
metadata and captured evidence identify the selected scenario.

Process usage measurement is explicit. Project config can enable it under
`profiles.<name>.processUsage.measure`; `RunRequest.measureProcessUsage`
can override that policy for one run. `processUsage.budgets` are thresholds
and require measurement, while `RunRequest.processBudgetOverrides` changes
individual thresholds for one run. CLI commands use the selected profile's
process usage policy.

Runner timing collection is explicit beyond the always-present summary.
Project config can set `profiles.<name>.timings.collection` to `summary` or
`precise`; omitted timing policy defaults to `summary`. `RunRequest` uses
`timingCollection: 'profile-default'` by default and can upgrade one run with
`timingCollection: 'precise'`. The `@overkill-dev/test` binary parses
`--timings` into that precise request. Strategies that consume timing-derived
duration facts also require precise collection.

Output capture is run-level intent by default. `RunRequest.capture` is
`buffered` by default; `live` passes capture-capable stdout and stderr through
without creating `log-capture` artifacts. Non-microtest test controls may
override capture per test. Microtest profiles reject live capture and per-test
capture controls. There is no project config field for capture mode.

`RunRequest.diagnosticVolume` is `bounded` for ordinary requests. Policies and
records written before this field existed read as `bounded`.

Runner profile names are project-owned. Names such as `microtest`,
`backend-http`, `ui-browser`, `ui.browser`, and `unit_fast` select profile
entries exactly. Behavior comes from the selected profile config, not from the
name. Profile names must be non-empty and contain only letters, numbers, dots,
underscores, and hyphens. The name `benchmark` is valid. Profiles declare
`testFamily: 'microtest'`, `'integration'`, or `'benchmark'`; ordinary commands
accept microtest and integration families. The selected
profile's test family is recorded in `RunFacts.execution.testFamily`.

Configured microtest profiles may set `files.include` and `files.exclude`.
`include` is required when `files` is present; `exclude` defaults to `[]`.
With no run paths, the selected profile's files policy discovers test modules.
Explicit file paths bypass the files policy. Directory paths require a files
policy, filter the profile-discovered file set, and cannot be mixed with file
paths.

Configured integration profiles require a `files` policy. Integration tests
are not governed by `RunRequest.capabilityRestrictions`; that request field is
part of the microtest runtime model only.

Integration profiles can opt into `retries: { maxAttempts: 3 }`. The limit
includes the initial attempt; omission or `maxAttempts: 1` runs once.
`retries.artifacts` accepts `first-failure-and-final` (default),
`last-failure-and-final`, or `all`. Microtest profiles reject this setting.
Only completed assertion failures, ordinary body errors, and cooperative soft
timeouts can retry. Cleanup, contract, process-exhaustion, runtime-policy, and crash
failures are terminal. Each attempt gets fresh per-case resources and timeout
state; shared resources and the selected work identity stay unchanged.

Results retain every attempt's outcome, verdict, and duration. `retried` is
`null` for one attempt and otherwise records the actual attempt count and final
verdict. Counts and duration history record one logical case, with durations
summed across attempts. Case artifacts carry a zero-based `AttemptId`;
run-scoped artifacts carry `null`. Captured output remains capped at
`failureArtifacts.capturedOutputBytes` per logical work item across all attempts.

Microtest profile execution is modeled with two independent fields:
`execution.processModel` is `in-process` or `supervised-process`, and
`execution.scheduling` is `concurrent` or `serial`.
`execution.maxConcurrency` is a positive safe integer or `'unlimited'` and
limits active cases per executor. It defaults to `5`; serial scheduling still
admits one case at a time. The default `microtest` profile uses supervised
concurrent execution. The selected values are recorded in `RunFacts.execution`
and drive runner planning.

Integration profiles default to `worker-pool` with concurrent scheduling.
`worker-pool` uses bounded Node worker threads, collects once in a worker,
then resolves selected cases into `WorkUnit`s. `workDistribution` controls
whether those units are packed by file, by individual case, or by named
profile file-set groups. Reused integration workers with the default engine
collect only their assigned files when the plan has no shared resources or
runtime resource graphs. Group distribution requires `files.sets`. Each group
names one or more file sets and can override granularity, in-unit scheduling,
local order, and worker lifecycle. Unmatched selected file sets are rejected
by default, or run as plain file units with profile defaults when
`unmatched: 'file'` is configured. `RunFacts.execution` contains the frozen
`PlacementPlan`: work units, resolved per-unit policy, local worker lanes, and
the deterministic initial lane assignment used by execution. The plan also
freezes resource ownership for every selected `per-run`, `per-file`, and
`per-suite` boundary. Shared resources either stay on one reusable executor
lane or use a dedicated infrastructure worker that projects handles to the
assigned work. Only cases that use a projected handle request preparation from
its owner, even when a lease contains other cases. Local-only handles are
rejected when the resolved placement requires projection. Worker-pool
placement defaults to `assignmentPolicy: 'case-count-balanced'`, which places
larger selected work units first and balances lane load by selected case count
and resource capacity weight.
Use `assignmentPolicy: 'stable'` to preserve source-order round-robin
placement.
Worker-pool size defaults to one fewer than host parallelism, with a minimum of
one and a maximum of eight. The planner caps that target by host parallelism,
`execution.maxWorkers`, and the work-unit count. `RunRequest.workers` replaces
the automatic target before those caps are applied. A serial or single-worker
key shared by every selected unit caps the resolved executor count at one.
Resolved worker-count facts are recorded in `RunFacts.execution.workerCount`;
resource-owner workers are not included.
`dispatchPolicy: 'dynamic-lease'` is the default worker-pool dispatch policy.
It leases pending work to compatible idle lanes and may split eligible
not-started units along `WorkId` boundaries. A work group's `caseWeight`
defaults to 1. Dynamic leasing multiplies that group's case count by the
weight when it has no duration history to use. It does not change initial
placement or how many workers the group can use. Split children keep derived trace
identities linked to the frozen parent `WorkUnitId`; the parent remains the
identity used for sharding and initial placement. Serial scheduling, group
granularity, fresh-worker units, serial keys, and single-worker keys make a unit
indivisible. `dispatchPolicy: 'static-assignment'` follows the frozen lane
assignment without splitting.
Execution records a complete attempt-centric placement trace for later run
record persistence. Each attempt includes its exact `WorkId` subset, lane,
opaque executor identity, completion duration, and explicit recovery outcome.
Runner boundary and worker phase details remain in run timings.
Worker-pool `execution.hedging` defaults to `{ mode: 'off' }`. `{ mode: 'on',
minimumDelayMilliseconds, durationMultiplier }` duplicates only explicitly
safe single-case stragglers under `dynamic-lease`; `static-assignment` rejects
hedging. Slower duplicates are cancelled, matching duplicate outcomes are
discarded, and conflicting outcomes fail the case with a `hedged-conflict`
artifact.
`workerLifecycle: 'reuse'` reuses worker threads between units.
`workerLifecycle: 'fresh-worker-per-unit'` creates disposable isolation per
unit. A direct run seeds a private Node compile cache during collection or
initial execution. Direct runs that start with collection can reuse that cache
across runs. When collection captures framework startup modules, the
first execution worker can use them. With the default engine and case-local
resources, fresh workers load only the test files assigned to them. Imported
families, runtime bindings, shared resources, and replay retain full-run collection.
These direct fresh-worker profiles use a smaller young generation to bound
startup allocations. Node's explicit compile-cache, coverage, and heap
settings still apply.
Hosted pool processes reuse a private Node compile cache across runs when
Node coverage and explicit compile-cache settings are absent.
`supervised-process` remains available when a single process-isolated
child boundary is preferred.

Resource requirements resolve after work-unit formation. A `serial` or
`exclusive-resource` requirement makes its containing file or group unit
serial without serializing unrelated units. `single-worker` pins matching work
to one lane without changing in-unit scheduling. For `supervised-process`, a
serial or exclusive requirement anywhere in the selected plan makes the
containing process plan serial.
Planning rejects incompatible runtime or resource definitions, invalid resource
dependency scopes, mixed worker lifecycles for one hard constraint, and worker
capacity that cannot satisfy the resolved lifecycle lanes. These failures are
reported as `RunExecutionPlanError` with deterministic structured conflicts
before test execution begins.
Direct `NormalizedConfig` values may set `execution.hostProcess` for worker-pool
profiles. `{ kind: 'direct' }` keeps the worker-thread pool in the coordinator
process. `{ kind: 'child', nodeArguments: [...] }` starts one supervised host
process around the worker-thread pool, applies validated Node/V8 arguments to
that host only, and records the derived host reasons in `RunFacts.execution`.
Loaded project config files reject `hostProcess` for now.

`RunRequest.capabilityRestrictions.mode` controls the current microtest
restriction policy. The programmatic default is `enabled`; the command-line
runner also sets `enabled` explicitly. `supervised-process` microtests are
enforced in child processes started with Node's permission model. The parent
process remains unrestricted and owns reporters, output files, scheduling, and
supervision. Supervised children receive bootstrap read permission for the
project cwd and runner runtime files, receive no reporter write permission, and
drop `fs.read` before test bodies run.

`in-process` means no child process is spawned. Capability restrictions in this
mode are best-effort diagnostics only: Overkill observes native diagnostics,
`async_hooks` resources, and final global-state snapshots where possible, but it
cannot add `--permission` after the caller process has started. Runtime methods are never monkey-patched. Native events observe user IPC
listener registration, and native diagnostics observe `process.execve()` attempts.
Registration is not prevented. Premature in-process exit receives a synchronous
diagnostic and changes successful exit status to failure; abort reporting and
arbitrary `process.kill()` detection are not guaranteed. Supervised parents
validate shared IPC payloads, terminate children on unexpected IPC, and require
valid completion even after exit code zero. Receipt does not identify the sending
test. Terminal child shutdown allows one second for exit and output draining.
Forced termination then waits for `close` for up to one additional second before
completing the failed run. Final attempt capture remains open during draining
without reviving execution. The CLI bin skeleton starts with `--permission-audit`, so CLI
in-process microtests can observe extra permission-model diagnostics.
Programmatic in-process callers get those audit diagnostics only if their own
Node process was started with `--permission-audit`.

Capability results are classified as blocked, observed, or native-gap. Blocked
effects are denied by native permissions.
Observed effects are reported as `runtime-policy` runner errors and fail the
owning case, all active cases when concurrent attribution is ambiguous, or the
out-of-test boundary when no case is active. Native gaps are documented runtime
limitations; current examples include sync bootstrap reads inside the cwd grant,
`Date`, `Math.random()`, sync crypto randomness, arbitrary process signaling,
in-process outgoing IPC without an owned parent, and SQLite execution.

Live instance engines are supported for `in-process` runs. They are rejected
for `supervised-process` and `worker-pool` runs because an object with
executable functions cannot cross the execution boundary. Custom engines for
those process models must use a module selection whose file URL is inside the
run cwd and whose export is either an engine value or a synchronous getter
returning an engine.

Config loading is common runner infrastructure, not plugin discovery.
The command-line runner loads native Node config files, selects the default
line reporter when the selected profile and project config both omit reporters,
defaults managed reporter output to the plain renderer, returns fallback
diagnostics for the binary wrapper to write, and maps run outcomes to stable
exit codes. Fallback diagnostics contain runner errors that were not delivered
to any terminal-capable reporter callback during `orchestrator.runWithReporterDelivery(command)`.
Raw terminal reporters are counted as delivered when their callback succeeds
because their writes are intentionally opaque to the dispatcher. Process
exhaustion maps to exit code 5 before generic runner errors because
`process-exhaustion` is also a runner error subtype. Profile reporters replace
top-level project reporters for the selected run; otherwise top-level reporters
are the fallback.
Installing a package does not add commands, and there is no installed-package
scan, dynamic command registry, or command plugin lifecycle.

Project config may set `outputRenderer` to adapt managed line intents, for
example to render GitHub Actions annotations from a brief stdout reporter.
Config files must export `config` as a named export. Default exports are
configuration errors.

Executing benchmark commands collect one host snapshot before collection and
placement. `RunFacts.benchmarkHost` records observations, relative admission
limits, and their results; other families and listing operations use `null`.
`RunFacts.benchmarkPlacement` records the adaptive worker ceiling and its reasons;
it is null for other families. Listing records an uncalibrated one-worker ceiling.
Collector-free artifact-size measurements can use parallel lanes; sensitive or
unknown measurements remain serial. Requested worker and profile caps remain
visible and may be restricted further by calibration. Configured unavailable
signals block execution. See [Host conditions](../bench/readme.md#host-conditions) for limits, formulas, probe availability, and
snapshot timing. Baseline normalization remains in `benchmarkCalibration`.

Limits with `maximumRatio` or `minimumRatio` are multiples of the reference workload in
`relativeTo`. Calibration runs for these limits, and for timing and CPU metrics when the
profile has baseline adapters. It is cached within an execution context; ordinary runs
require no captured files. Ratio limits and snapshots use a shared reference-workload
scale across hardware.

`overkill bench calibrate` optionally captures display references for the selected
benchmark profile. `orchestrator.bench.calibrate(command, { timing: null })` exposes
the same operation. Capture skips benchmark bodies and unrelated fixtures. Reference
files live under the baseline directory's `calibration` subdirectory.
`RunFacts.benchmarkNormalization` retains reference inputs. See the [benchmark guide](../bench/readme.md#calibration-and-normalization)
for scaling, uncertainty, saved expectations, and stale-reference maintenance.

`runCpuCalibrationWorkload()` from `@overkill-dev/run/benchmark-calibration` runs
the fixed integer-mix reference workload and returns its checksum. The built-in
CPU calibration resource measures this same workload.

`readBenchmarkMachine()` reads host identity and metadata without running a
reference workload. `metricReadingSchema` validates metric readings shared by
collectors and persisted samples. Both are exported by
`@overkill-dev/run/benchmark-calibration`.

`benchmarkTimelinePolicySchema`, `benchmarkTimelineEvidenceSchema`, and
`benchmarkTimelineReportSchema` validate timeline policy, retention metadata,
and saved event payloads across benchmark and runner packages.

`serializeRunDiagnostics` projects artifacts, case results, and runner errors
into bounded JSON-safe evidence without writing a run record.
`parseSerializedRunDiagnostics` validates that representation without serializing
its values again.

`createNodeFileStore` provides atomic runtime state writes and create-only
publication, with temporary-file cleanup on failure.

## Ordinary baselines

Configure custom adapters on microtest, property, and integration profiles with `defineBaselineAdapter`,
available from `@overkill-dev/run` and `@overkill-dev/test/config`:

```ts
import { defineBaselineAdapter, defineConfig } from '@overkill-dev/test/config';

const stdout = defineBaselineAdapter<string, string, string>({
    subtype: 'terminal-snapshot',
    comparisonContext: {},
    adapter: {
        id: 'stdout',
        observe({ artifacts }) {
            const text = artifacts
                .flatMap(function captured(artifact) {
                    return artifact.payload.kind === 'captured-output' && artifact.payload.stream === 'stdout'
                        ? [ artifact.payload.text ] :
                        [];
                })
                .join('');
            return { kind: 'observed', value: text };
        },
        propose({ actual }) {
            return actual;
        },
        compare({ actual, expected }) {
            return actual === expected ? { kind: 'match' } : {
                kind: 'mismatch',
                diagnostics: [ { actual, expected, summary: 'stdout changed' } ]
            };
        }
    },
    toComparisonValue(text) {
        return text;
    },
    encode(text) {
        return { kind: 'text', text };
    },
    decode(payload) {
        if (payload.kind !== 'text') {
            throw new TypeError('Expected a text baseline.');
        }
        return payload.text;
    }
});

export const config = defineConfig({
    profiles: {
        integration: {
            testFamily: 'integration',
            files: { include: [ 'source/**/*.integration.test.ts' ] },
            baselines: { adapters: [ stdout ] }
        }
    }
});
```

Callbacks may be asynchronous. `toComparisonValue` converts observations for
comparison; `encode` serializes proposals; `decode` restores comparison values.
Payloads are text or bytes. Adapter IDs are unique within a profile.

`baselines.directory` defaults to `test-baselines`; `baselines.stale` defaults to
`fail` and accepts `warn`. Records use versioned JSON in subtype directories,
with text or base64 payloads. Identity includes profile, adapter, subtype, full
work identity, and comparison context. Performance files retain their existing
format and `overkill bench baseline` namespace.

Use `overkill baseline <verb> --profile <name> [paths...]`:

- `update` creates missing entries and replaces changed entries.
- `apply` also removes stale entries after a complete successful profile inventory.
- `bootstrap` creates missing entries and compares existing entries without replacing them.
- `diff` previews apply changes without writing baselines; changes produce exit code `1`.
- `list` reads persisted identities without collecting tests, observing output, or creating reporters.

Filtered, path-selected, sharded, last-failed, incomplete, and failed runs cannot
remove entries. Skipped cases and foreign scopes are preserved. Entries whose
adapters are unavailable remain inspectable through `list` and are preserved.
Ordinary `run` and replay compare without writing; writes require a baseline verb,
including in CI.

The programmatic equivalents are `orchestrator.baseline.update`, `apply`,
`bootstrap`, `diff`, and `list`. Executing verbs accept a `BaselineCommand` and
`{ timing: null }`; list accepts `{ config, cwd, request: { profile, paths } }`.
`BaselineRunResult` includes changes and the write outcome;
`readOrdinaryBaselineReport(result)` reads the retained report.

Write commands validate the pending batch before publication. Execution,
observation, comparison, or prewrite failures block all changes. Publication is
atomic per file. Later I/O failures retain completed writes and report them;
final reporter failures also preserve completed writes. Integration profiles can
enable `baselines.snapshots` for the imported `snapshot.text`, `snapshot.value`,
and `snapshot.bytes` assertion references from `@overkill-dev/test/baselines`.
See the baselines package documentation for authoring and update examples.

## Run recording

Every ordinary invocation saves a compact run record with outcomes, timings,
benchmark summaries, and comparison reports. Profiles accept
`runRecords: { persist: 'on-demand' | 'always' }`, defaulting to `on-demand`.
Use `overkill run --record`, `RunRequest.record: true`, or `persist: 'always'`
to retain replay and diagnostic details. Coverage and attachment workflows also
retain details. Internal worker and mutation tasks do not create ordinary history.

`RunRequest.recordForMerge: true` persists a shard record and defers compact
history. It requires `shard.total > 1` and `record: false`, including for
profiles with `persist: 'always'`. Use the same explicit seed for every shard.

Records live at `<runtimeStateDir>/runs/<id>.json`. Recording starts before
runner-owned imports. Reusable collection is read-only; each execution receives
a fresh record ID. `detail: 'compact' | 'detailed'` identifies the retained evidence.

Detailed version 1 records retain portable implementation inputs, realm, version, and
module/build/source-map identity. Executors revalidate this evidence before
acquisition or case execution. Source code, input parsers, callbacks, and native
handles are not record or dispatch payloads. Replay rejects implementation drift;
merge checks overlapping module and input identities across shards.

Detailed records retain a bodyless replay plan and normalized profile policy
alongside resolved facts before execution. They preserve collection counts,
orphan metadata, selected identities, and case controls when execution is
interrupted. Witness replay records retain their concrete input for subsequent replay.
Reporter callbacks come from the current configuration. Records without replay
snapshots are unavailable for replay. The version 1 format replaces the earlier
development formats; existing records must be regenerated.

Required write failures fail the command. Completed records include reporter
and cleanup errors; escaping exceptions leave interrupted records.

## Compact history

Persisted runs other than merge inputs update run summaries and case outcomes under
`runtimeStateDir/history/index.json`. The same document contains duration
observations and ingestion receipts. Completion publishes outcomes and durations
in one atomic write. Scheduling reads the same committed snapshot.

Top-level `history` config controls `observationsPerIdentity` (20),
`runSummaryLimit` (500), `runSummaryRetentionDays` (90),
`staleIdentityRetentionDays` (90), `lockTimeoutMilliseconds` (5000), and
`staleLockMilliseconds` (120000). Summary count and age limits both apply.

`history.maxRunBytes` defaults to 67,108,864 bytes and `history.maxStoreBytes`
to 1,073,741,824 bytes. Positive safe integers configure these limits, and `null`
disables that byte ceiling. Count and age retention still apply without a byte
ceiling. Worktrees that share a store need the same Overkill version, because older
versions cannot read a store with a disabled ceiling or a run exempt from its budget.
Merged records always follow `history.maxRunBytes`.
Record and compact-history publication reserve space for atomic replacements, and
managed binary attachments and local corpus writes share the same accounting.
The coordination ledger lives under `storage-admission/` in the project store.
A store with existing evidence and no ledger requires a fresh
`runtimeStateDir` for new writes.
Placement still uses the latest eight duration samples within 30 days.

Aggregates survive record pruning. Repair can recover retained records, but reports
possible loss when source records have already expired. Interrupted runs do not add
case/work observations. Persistence failures fail the run. History CLI,
`--last-failed` selects the newest failed case outcomes from compact history and
automatically records the run. Combine it with ordinary filters. Valid history
with no matches succeeds without executing cases; missing or corrupt history
requires `overkill history compact`. Programmatic requests use `lastFailed: true`;
ordinary requests use `lastFailed: false`.

### Automatic maintenance

Completed persisted attempts that contribute to compact history apply retention
after reporting, cleanup, and ownership release. Merge inputs remain subject to
project retention. `history.automaticMaintenanceBudgetMilliseconds` defaults to
100; set it to zero to disable automatic maintenance. Explicit commands do not
use this budget. Unrecorded runs do not start maintenance.

The cooperative budget includes lock waiting and scanning. No new operation
starts after the deadline; in-flight filesystem operations finish before the
lock is released and can exceed the budget. Large backlogs may require explicit
`overkill history prune`. Interrupted attempts wait for later maintenance.

Runner returns extend the engine result with `context` (run ID, start time, and
available facts) and `maintenanceDiagnostics`, an array
of messages also printed by the CLI after reporting. These messages never
change verdicts or exit codes. Budget exhaustion, contention, and active runs
quietly defer maintenance. Use `parseRunnerResult` for the extended result;
`parseRunResult` continues to accept the engine-only shape.

### History

`overkill history list` displays persisted run summaries, including summaries
whose detailed records have been pruned. Both `history list` and `history case`
default to the current checkout. Pass `--scope project` to see shared evidence
with each observation's checkout, when known. `--last-failed` and duration
scheduling use the current checkout’s observations.

`overkill history compact` rebuilds
history from retained records and reports potential recovery losses.

Use `overkill history show <run-id>` for a summary and diagnostic preview.
The summary includes a whole-run completion receipt. Work and attempt filters
do not change its counts. Typed callers get the same receipt on the
`inspectRun` summary entry. Missing counts are `null` in the API and `?` on
the CLI. A diagnostics-only query omits the receipt.
Version 3 records show project and checkout provenance in the facts section.
Retained files use store-relative references, so `history show <run-id>` works
from a sibling checkout after the originating worktree is removed. External
files are labeled non-portable. For typed inspection, pass the current
`projectRoot` to enable follow-up guidance for that checkout.

Repeat `--section facts|diagnostics|diffs|output|artifacts|summary` to choose
sections. Copy work and failure keys from inspection into `--work` and
`--failure`. Use `--attempt` with the recorded attempt index. A failure query
can also return output and artifact references from its attempt.

From code, call `inspectRun({ runtimeStateDir, runId })` for the first default
page. Pass a `query` with `work`, `attempts`, `failures`, `sections`, `limit`,
`maxBytes`, and `cursor` to select evidence. Work selectors are full `WorkId`
values. Empty selector arrays match all retained evidence. Read the ordered
`entries`, section availability, and `omittedMatches` from the returned page.

Pages default to 100 entries and 32 KiB. Override them with `--limit` and
`--max-bytes`. Repeat the query and pass `nextCursor` as `cursor` or
`--cursor`. If the snapshot changes, start again. A byte budget too small for
an advancing page is an argument error. Query exclusions and response limits
are reported separately from recorded capture limits, missing or pruned
evidence, and storage omissions with known provenance. The artifacts section
includes individual `benchmark-profile-omission` entries for recorded incomplete
or unavailable CPU and heap profiles. They match work selectors and carry the
recorded reason. Restart artifact queries if a cursor from an earlier version
is rejected.

Use `overkill history case --file example.test.ts --title 'handles retry'` to
find every matching stored case. File matching uses the recorded path and title
matching uses a substring. Both ignore case. The command can inspect cases whose
source files have been removed.

From code, call `await inspectCaseHistory({ runtimeStateDir, caseId })` with an
exact `CaseId`. Checkout scope uses the working directory by default. Pass
`projectRoot` to select the checkout explicitly, or `scope: 'project'` to inspect
the entire store, including legacy observations with an unknown checkout.
`createHistory(options).list('project')` lists all shared run summaries.
A recorded result includes counters and retained observations
newest first. Counters can include runs outside the retained observation window.
Each observation reports detailed-record availability as `available`,
`not-recorded`, `pruned`, or `unavailable`. An unknown case in a readable index
returns `kind: 'unavailable'`. The CLI exits with status 2 for no matches, a
missing index, or unreadable retained data. Missing detailed records still allow
inspection of the compact observations.

Compare two detailed records with `overkill history compare <before-id> <after-id>`
or `await compareRuns({ runtimeStateDir, beforeId, afterId })`. Use `overkill run --record`
to retain detailed evidence. The comparison uses the final verdict for each full
`WorkId` and reports recorded condition differences and unknowns. Work planned but
unfinished in either run has its own category. A readable comparison exits zero
even when it contains newly failing work.

History reads never take the maintenance lock or change runtime state. Readable
evidence exits with status 0, including failed runs and regressions. Missing
requested evidence, unavailable comparisons, and read errors exit with status
2. Invalid requests exit with status 3. If a record referenced by `history list`
is corrupt or unsupported, the command prints a diagnostic to stderr and exits
with status 2.

Typed readers throw `HistoryReadError` for unreadable evidence. Its `reason()`
identifies a missing required index, corrupt data, an unsupported schema version,
or an unreadable file. Unknown run IDs and unavailable details remain part of the
structured inspection or comparison result.

Use `overkill history prune --dry-run` to preview retention, then
`overkill history prune` to apply it. Global `history.detailedRunLimit`,
`successfulArtifactRunLimit`, and `failingArtifactRetentionDays` default to
20 detailed records, 5 successful artifact runs, and 7 days of unsuccessful artifacts.
Shared-store byte pressure can reclaim completed evidence before those
windows expire. Reclamation protects active writers and incomplete history
commits and preserves verdicts and counts in compact records. If optional
capture runs out of storage, the completion receipt identifies the omission.
Required persistence failures surface as runner errors with observed outcomes
preserved.

Worktrees sharing a store must agree on byte limits and retention policy.
An explicit `history prune` reconciles abandoned reservations and adopts the
configured policy after successful maintenance. Use `history prune --dry-run`
to preview retention first. `history compact` repairs under the store's recorded
policy without adopting the configured one, and `history clear` rejects a
conflicting policy. A store with legacy files and no accounting needs a
fresh `runtimeStateDir` for new writes.

Older detailed records become compact records. Comparison summaries retain write
outcomes and counts; comparison payloads expire with detailed evidence.
Benchmark compaction retains metrics and lifecycle summaries, counts omitted
invocations, and removes trace and sample references. Compact records follow the
summary count and age limits. Aggregate counters and bounded observations remain independent.
Artifacts can survive their detailed record and summary through per-run
retention metadata.

`overkill history clear` asks for confirmation in a terminal; scripts require
`--yes`. It preserves baselines, witnesses, corpus, and unrelated runtime files.
All four commands accept `--config <path>` and operate relative to the current
working directory without discovering or executing tests.

Programmatic callers can use explicit configuration without config loading:

```ts
import { createHistory, normalizeConfig } from '@overkill-dev/run';

const history = createHistory({
    projectRoot: process.cwd(),
    config: normalizeConfig({})
});
await history.list();
await history.prune({ dryRun: true });
await history.compact();
await history.clear({ confirmed: true });
```

In a Git project, `projectRoot` selects the checkout and the store of its
worktree root. For a nested project, pass the result of `loadConfig` or set
`storageProjectRoot` in the config.

Prune, compact, and clear reject active persisted runs. Ownership is registered
before persistence and released after completion or interruption. Do not run
maintenance concurrently with older runner versions lacking ownership tracking.

Successful runs retain their place in the artifact retention window even when
they produced no artifacts and their detailed records and summaries expire.

Pruning preserves detailed records needed to repair incomplete history commits.
Run `overkill history compact` before retrying when pruning reports a repair
requirement, or when the history index was removed or damaged. Repair preserves
known case outcomes even when a run summary cannot be recovered.

## Replay

`overkill replay` opens an arrow-key picker over retained replayable records,
including interrupted records with complete facts. Use Enter to select or
choose Cancel. Ctrl+C and EOF also cancel successfully. A dumb terminal uses
a numbered prompt; blank input or `q` cancels.

Without an ID, stdin, stdout, and stderr must be terminals. In scripts, use
`overkill history list` to find an ID and pass `overkill replay <run-id>`.
The picker supports `--config` and uses the configured `runtimeStateDir`.

Replay binds current executable bodies to saved work identities in a fresh
execution host. It restores the saved seed, controls, order, placement, loader,
and profile policy without applying current discovery patterns, filters, shards,
or duration-history scheduling. Missing cases or changed resource descriptors
fail replay. Unavailable runtime variants are inconclusive. Empty selections
require no source imports.

Dynamic runs follow recorded split, batch, hedge, authority, and recovery
decisions. Interrupted traces continue remaining unassigned work in saved lane
order and emit a diagnostic. Replay writes a fresh record and preserves its
source record. Node major differences produce a diagnostic.

`orchestrator.replay({ cwd, config, signal, diagnosticVolume, runId })` returns the
current `RunnerResult`; `replayWithReporterDelivery(...)` also reports runner-error
delivery. Pass `signal: null` when cancellation is unnecessary and
`diagnosticVolume: null` to keep the recorded volume.

`overkill replay-witness <path> --profile <name>` replays one property or
simulation witness. The corresponding APIs are
`orchestrator.replayWitness({ cwd, config, signal, diagnosticVolume, path, profile })` and
`replayWitnessWithReporterDelivery(...)`. This convenience form requires a profile
and uses a fresh module graph. The request-based form below preserves the selected
profile's process boundaries and supports CLI execution controls.

Property witnesses evaluate the retained input once, bypassing generation,
corpus phases, shrinking, and confirmation. Nested witnesses run the enclosing
case normally and substitute only the named invocation. Missing, ambiguous,
unreached, or incompatible targets fail replay. Simulation witnesses restore
inputs through the resource's `withWitnessReplay` callback and run current
handlers against fresh resources.

## Property corpus storage

Property profiles replay JSON entries named by `corpus.checkedIn`. Paths are
relative to the project root; directories are searched recursively. Missing
paths and incompatible checked-in entries fail. Test execution only writes the
bounded local cache under `runtimeStateDir/corpus`. The cache index references
separately saved witness inputs and can be rebuilt from them. Execution never promotes or
migrates repository entries. See the property package's regression corpus
documentation for limits, confirmation, and nested target identity.

### Property corpus

`inspectCorpus`, `promoteWitness`, and `migrateCorpus` operate on versioned property
witness files. Inspection also accepts a local corpus cache index; use a
`cache-entry` source with its entry ID to promote or migrate one cached witness.

```text
overkill corpus inspect witness.json
overkill corpus promote witness.json --to test-corpus/regression.json
overkill corpus inspect .overkill/corpus/<profile-hash>/index.json
overkill corpus promote .overkill/corpus/<profile-hash>/index.json --entry <id> --to test-corpus/regression.json
overkill corpus migrate old.json --to migrated.json
```

Custom inputs require `--codec ./codec.ts`, with a default-exported versioned
codec, or `--codec-export <name>` for a named export. Codec modules run in a
restricted child with a two-second deadline. Operations do not collect or execute
tests and do not discover project configuration.

Promotion preserves input and codec versions. Migration explicitly writes the
current encoding. Both await preview delivery, create a new destination atomically,
and reject existing destinations. Programmatic writers require an asynchronous
`beforeWrite` callback receiving source and output inspections. Previews are bounded
diagnostics; each inspection also retains the complete lossless witness payload.

`@overkill-dev/run/property-codec` exposes `defineCodec`, `capturePropertyInput`,
`decodePropertyInput`, `migratePropertyInput`, and `PropertyCodecError` for shared
lossless input serialization. Property authoring continues to expose `defineCodec`
through `@overkill-dev/property`.

## Witness replay options

`orchestrator.replayWitness(command, { signal: null, timing: null })` accepts a
`ReplayWitnessCommand`. Its `request` contains `path`, `profile` (a name or `null`
for unique property-profile inference), `seed`, `capture`, `record`,
`diagnosticVolume`, and `timingCollection`. Configuration, working directory, and engine selection use
the same fields as `RunCommand`.

`replayWitnessWithReporterDelivery` additionally reports delivered and undelivered
runner errors. Both operations retain the selected profile's execution boundaries.
Runtime input compatibility and target errors use runner-error subtype
`witness-replay`; ordinary assertions and lifecycle failures retain their outcomes.
Recorded replay facts retain the witness in `propertyReplay`.

The CLI equivalent is `overkill replay-witness <path>` with `--config`, `--profile`,
`--seed`, `--record`, and `--timings`. Property profiles require buffered capture;
`--no-capture` is rejected consistently with ordinary property runs. Simulation
witnesses require an explicit profile and a resource restoration callback.

## Executable family profiles

Optional profiles select an imported family definition through `testFamily` and
put family-specific input in `settings`. `defineConfig` infers each profile's
settings independently, including configs mixing several families and built-in
aliases. Common discovery, reporter, execution, timeout, timing, and record
policy stays at profile level. Unknown top-level fields are rejected.

The runner uses the engine's preparation, exact collection, execution, and
disposal contract. Each reusable invocation creates a fresh preparation.
Inspection and empty selections release preparations without executing bodies.
The former runner adapter hooks are removed; historical adapter facts remain
readable.

Imported families support their declared process models. Supervised and worker-pool
execution require an importable configuration or the definition's explicit module
reference. The CLI supplies configuration provenance automatically. Programmatic
callers can retain it explicitly:

```ts
await orchestrator.run({
    kind: 'configured',
    command,
    source: {
        kind: 'config-file',
        request: { cwd: projectRoot, configPath },
        resolvedPath: configPath
    }
});
```

Use the absolute resolved configuration path. Configuration replay takes precedence;
a mismatch fails without trying another implementation. Definitions without a
replayable source remain local. Workers validate the exact implementation version,
normalized settings, preparation facts, and frozen catalog before execution.

`RunFacts.family` retains preparation and selected collection facts in detailed
version 1 records. Earlier development formats must be regenerated. Reproduction requires the recorded implementation
version and compatible inputs. Changed implementations require a new run.

### Debug mode

`overkill run --debug` records diagnostics for all resolved runtime work.
`--debug-scope 'title~request'` records only matching work without filtering the
run. Repeat scopes to combine them with OR. The two activation forms are mutually
exclusive and retain the selected profile, permissions, and scheduling.

Programmatic requests use `debug: { mode: 'off', selectors: [] }`,
`debug: { mode: 'all', selectors: [] }`, or
`debug: { mode: 'selected', selectors: ['title~request'] }`. Explicit activation
persists the run and per-attempt artifacts under
`runtimeStateDir/runs/<run-id>/debug/`, including passing tests and every retry.

Replay requires fresh explicit debug intent; it never inherits the source run's
activation. Native measurements disclose scope and sampling limitations.
Analysis-only type-test profiles reject runtime debug recording.

### Expanded diagnostics

`overkill run --unbounded-diagnostics` raises the diagnostic volume limits for one
run. Programmatic requests use `diagnosticVolume: 'unbounded'`; ordinary requests use
`'bounded'`. A profile limit that is already higher stays in place.

| Evidence                                 | Limit with the flag               |
| ---------------------------------------- | --------------------------------- |
| Captured output per work item            | 64 MiB                            |
| Debug recording per attempt              | 64 MiB                            |
| Inline attachment or saved HTTP body     | 64 MiB                            |
| Output and inline attachments of one run | 256 MiB of encoded record text    |
| Attachment files                         | `history.maxStoreBytes`           |
| Assertion values                         | The serialization safety ceilings |

The run may exceed `history.maxRunBytes`, but never `history.maxStoreBytes`.
Timeouts, `maxScopeAttachments`, `rendering` limits, and the HTTP bodies that a test
sees stay the same. The flag does not turn on debug recording or persistence.
Omitted evidence keeps its truncation marker.

`RunFacts.diagnosticVolume` records the request. Replay inherits it, and
`--unbounded-diagnostics` on `replay` raises it. Merged shards are `'unbounded'` if any
shard was.

## Merge shard results

`mergeResults` reads completed single run records without executing test modules:

```ts
import { mergeResults } from '@overkill-dev/run';

const merged = await mergeResults({
    config,
    cwd: process.cwd(),
    inputs: [ { kind: 'directory', path: 'downloaded-shards' } ]
});
```

The corresponding command is `overkill merge-results <paths...>`. Operands may
be files or directories. Directories contribute immediate regular `*.json` files;
subdirectories and other extensions are ignored. Repeated paths are read once.

The API and CLI persist a non-replayable aggregate under the configured
`runtimeStateDir/runs/<id>.json` and deliver final-result reporters. Callers must supply a complete set of shards. Compatibility checks reject
different profiles or test families, seeds, shard totals, selected work identities,
loader configuration, engine versions, or recorded `@overkill-dev/*` versions.
Identity evidence covers the complete selection before sharding, including empty
shards. Older records without this evidence must be regenerated for merging;
they remain readable for replay. Node, host, and third-party package metadata may differ.

Incomplete merges return a failed record when at least one eligible input remains.
The first eligible record in shard-index/path order supplies the reference;
incompatible records contribute diagnostics but no counts. Duplicate executed
identities retain all available outcomes, so incomplete totals can count repeated
work. Missing or repeated shard indices and unreadable records are merge errors.
The command exits with status 2 for merge errors, including when a shard exhausted
resources. Without eligible input, merging fails with a collection error.

Inputs with `kind: 'path'` automatically detect files and directories.
Directory discovery skips valid merged records; explicitly supplied merged files
are rejected. Profile reporters override global reporters. Missing profiles use
global reporters, and no selected final-result reporters triggers brief output.
Real-time reporters receive no events or completion callbacks.

Aggregate history is committed after reporting. Shards recorded for merging
remain excluded. Reporter and persistence failures fail the aggregate. Merged
records carry format version 1 and started/completed/interrupted lifecycle status.

Discovery and definition counts remain global; execution counts sum across
shards. Timing durations represent cumulative shard time, not elapsed CI time.
Process usage is unavailable on the aggregate. Artifact references and serialized
diagnostics remain unchanged; merge does not copy artifacts or merge coverage.

Resource-check findings and finalized evidence survive worker task boundaries.
Required observation loss fails the run and prevents retries. Version 1 run
records require explicit resource-check snapshots in their results, including an
empty collection when no checks were recorded.
