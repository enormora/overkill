# @overkill-dev/bench

Workload measurement and performance budgets for Overkill.

Included in the standard `@overkill-dev/test` installation. Standard users
import the same authoring surface from `@overkill-dev/test/bench`; advanced
consumers can install and import `@overkill-dev/bench` directly. Bench code
stays outside root `@overkill-dev/test` imports and ordinary microtest startup.

The current facade exports the benchmark constructors, `test`, `skippedTest`, `suite`, `table`,
`defineMacro`, and `defineParameterizedTestBody`. These are the same
family-neutral constructors used by `@overkill-dev/test`, with the same
assertion, validation, and source-location behavior.

```ts
import { suite, test } from '@overkill-dev/bench';

const fixture = { entries: [ 1, 2, 3, 4, 5 ] };

export const testNode = suite('fixture validation', [
    test('contains the expected entries', (scope) => {
        scope.assert.equal(fixture.entries.length, 5);
        return scope.assert.collect();
    })
]);
```

Nodes compose with ordinary `@overkill-dev/test` suites, tables, and macros.
Creating a node does not execute its body or select a test family.

Resources declare workload dependence with a pure synchronous parser:

```ts
import { defineResource, type WorkloadParameters } from '@overkill-dev/test/resources';

const fixture = defineResource({
    name: 'publish-fixture',
    scope: 'per-case',
    requirements: [],
    dispose: null,
    workload(parameters: WorkloadParameters) {
        if (typeof parameters.packages !== 'number') {
            throw new TypeError('Expected a package count.');
        }
        return { packages: parameters.packages };
    },
    acquire({ workload }) {
        return { packages: workload.parameters.packages };
    }
});
```

`withResource` and `withRuntime` inject handles as usual. Collection and list
validate parsers without acquiring resources. Acquisition and disposal receive
the same parsed value through `context.workload`; independent resources receive
`null`. Direct `startResources` and `startRuntime` sessions accept a `workload` with
`id` and `parameters`.
The low-level identity-only `{ id, body }` form remains valid for independent resources.

Workload-dependent resources and their consumers share within their declared
scope and full workload identity. Independent dependencies retain ordinary
sharing across workloads and runtime variants. Scenario bindings, projections,
placement requirements, startup budgets, and attachment attribution use the
existing lifecycle. Executors verify original parameter snapshots against
collection. Equal canonical identities with different original parameters
cannot share a resource boundary.

Advanced DSL authors can pass `{ id, parameters, body }` entries to
`createWorkloadTestCase` from `@overkill-dev/engine`. It requires at least one
workload and unique workload names. Planning produces one executable `WorkId`
per workload, sharing the logical `CaseId`. Runtime matrices expand each
workload independently. Bodies retain ordinary resource/runtime descriptors.

Advanced DSLs can snapshot inputs with `snapshotWorkloadInput` and
`snapshotWorkloadParameters` from `@overkill-dev/engine`. Descriptor graph
binding uses `createWorkloadResourceBinding`, `bindRuntimeWorkload`, and
`resourceWorkloadIdentity` from `@overkill-dev/resources`.

Public types include `AuthoringAnnotations`, `AuthoringControls`,
`ParameterizedTestScope`, `TableDefinition`, `TableTestBody`, `Suite`,
`Table`, `TestBody`, `TestCase`, `TestNode`, `TestScope`, and
`TestScopeAssertContext`.

The `@overkill-dev/test` binary runs benchmark profiles through
`overkill bench run [paths...]` and lists their resolved plan through
`overkill bench list [paths...]`. Configure a shared project profile:

```ts
export const config = defineConfig({
    profiles: {
        startup: { testFamily: 'benchmark', files: { include: [ 'source/**/*.bench.ts' ] } }
    }
});
```

Omitting `--profile` selects the sole benchmark profile. Missing, ambiguous,
unknown, or ordinary-family selections return argument error `3`.
Both commands accept shared file, title, filter, runtime, order, seed, and shard
selection flags. Run also supports capture, precise timings, worker requests,
and diagnostic process usage. List supports locations and orphans.

Benchmarks use the regular resource lifecycle, assertion results, attachments,
and configured reporters. Listing imports definitions but does not run bodies,
acquire resources, instantiate reporters, or write run history.
Execution defaults to a reused worker pool with serial scheduling within each
worker. Benchmarks resolve one lane, because parallel work would distort their
readings. Worker requests and profile caps remain visible in execution
facts. Supervised execution and fresh workers are
also supported. Hedging and concurrent groups are rejected.
Default timeouts are 5000 ms for collection, 40000 ms soft, and 60000 ms hard.
Overrides must keep soft at or below hard.

## Authoring benchmarks

The constructor says what is measured:

| Constructor        | Measures                       | Where it runs                       |
| ------------------ | ------------------------------ | ----------------------------------- |
| `benchmark`        | A function, repeated and warm  | In the current process              |
| `moduleBenchmark`  | The import of a module         | In a fresh Node process per sample  |
| `commandBenchmark` | A program or command line tool | The program itself, once per sample |

```ts
import { benchmark } from '@overkill-dev/test/bench';

const entries = Array.from({ length: 10 }, (_, index) => index);

export const testNode = benchmark({
    title: 'serialize',
    run(context) {
        return context.measure(() => JSON.stringify(entries)).metrics;
    },
    budgets: { durationMicroseconds: { maximum: 100 } }
});
```

`run` describes one sample. `context.measure(...)` is its timed part and is called
exactly once. Everything around it is untimed. `run` returns the metrics. Overkill's
own readings without a limit become diagnostics. Name additional numbers without a
limit in `diagnosticMetrics`.

`context` offers `measure`, `assert`, `require`, `cleanup`, `timeline`, and `signal`,
plus `workload` and `resources` where they exist. A failed check stops the benchmark.
Narrowing through `context.require` needs an annotated parameter, for example
`run(context: BenchmarkContext<SynchronousMeasure>)`.

Replace `budgets` with `workloads` to measure several inputs. Each workload has its own
limits:

```ts
export const testNode = benchmark({
    title: 'serialize',
    workloads: [
        { name: 'small', parameters: { entries: 10 }, budgets: { durationMicroseconds: { maximum: 100 } } },
        { name: 'large', parameters: { entries: 1000 }, budgets: { durationMicroseconds: { maximum: 5000 } } }
    ],
    run(context) {
        const input = Array.from({ length: context.workload.parameters.entries }, (_, index) => index);
        return context.measure(() => JSON.stringify(input)).metrics;
    }
});
```

Workloads expand before selection and sharding. `--filter 'workload=small'` selects one
by name; a case filter selects all workloads of that case. Names preserve their
spelling and reject blank strings and control characters. Parameters are copied, deeply
immutable JSON. They reject lossy values, classes, accessors, cycles, non-JSON
properties, and nesting beyond the shared JSON depth limit of 64. Every benchmark and
every workload needs at least one limit.

`sampling`, `lifecycle`, `timeline`, `annotations`, and `controls` are optional.
`benchmark` also accepts `collectors` and `target`, and `commandBenchmark` accepts
`instrumentation`.

Pass a positive operation count before the callback, `context.measure(1000, callback)`,
when one call repeats the work. The result contains the callback's `value` and
`metrics`, including `durationMicroseconds` and `operationsPerSecond`. Synchronous
callbacks stay synchronous with synchronous collectors. Async callbacks and async
collectors return a promise which must be awaited. Resource acquisition and teardown
are outside the measured callback.

Built-in collectors are `threadCpuCollector`, `processCpuCollector`,
`memoryCollector`, `processResourceCollector`, and `runtimeHealthCollector`.
Runtime health is asynchronous, because it primes and drains its observers.
Custom collectors declare `name`, `version`, `mode`, and metric names, units,
and scopes. `prepare(context)` acknowledges readiness and returns `start`,
`stop`, and `finalize`. Register allocation release with
`context.cleanup.defer(signal => ...)` before acquisition can fail. The harness
releases registered allocations in reverse order, including partial preparation.
Collectors release their own allocations; shared resources keep their declared lifetime.

`finalize(context)` returns `context.readings(metricReadings)`. This binds the
readings to their invocation and target. For incomplete capture, return the same
envelope with `completeness: { kind: 'incomplete', reasons: [...] }`.
Missing or incomplete readings remain unavailable; required metrics cannot pass
budgets. Available readings must match the collector's declared provenance.

Synchronous collectors keep every lifecycle hook synchronous. Async collectors
may await preparation, start, stop, and finalization. All starts complete before
the operation. The harness stops started sessions and finalizes prepared sessions
once, then releases allocations, preserving operation and shutdown failures together.
Cancellation uses a fresh cleanup signal. Stop, finalization, and release share
one two-second deadline per invocation; late results cannot enter another sample.
Synchronous hooks cannot be forcibly preempted within their executing thread.

The `target` option of `benchmark` selects a `MeasurementTarget`. It supplies a synchronous local monotonic clock and
explicit cooldown and GC capabilities. Its identity declares name, version,
scope, clock domain, and semantic facts such as instrumentation, endpoints, and
reset/cache policy. Instance and document identities attribute concrete readings;
they do not enter comparison identity. Both clock endpoints must use that target's
clock domain. Cross-clock subtraction and automatic host timing substitution are
unsupported.

Without an explicit target, function regions measure the executing Node runtime.
Requested cooldown or GC must exist on the selected target before warmup starts.
`commandBenchmark` and `moduleBenchmark` reject requested target settling or GC,
because their measured processes do not expose those capabilities. Explicit
GC remains off by default; ambient host exposure does not enable it.

Targets with `normalization: 'raw'` are never compared with the CPU reference by default. Select
`'node-cpu'` only for a target compatible with that calibration model.

Lifecycle evidence records warmup/measured invocation identity, collector
completeness, target facts, errors, and separate measured/lifecycle durations.
Raw sample attachments use version 1 envelopes with per-reading invocation
and target attribution. Use `readRawBenchmarkSamples(value)` to read them.
Saved performance baselines use version 1 and key stable target and collector
facts separately from instance IDs. Use `overkill bench baseline apply` to
replace baselines whose measurement identity changed. Earlier development
formats require regeneration.
Returned plain numbers remain custom metrics with unit `number`.

CPU metrics are deltas in microseconds. Memory metrics include end snapshots
and signed byte deltas; RSS and active resource counts describe the process,
while heap data describes the current thread. Process maximum RSS is a lifetime
high-water mark, not a peak confined to the callback. Page faults, filesystem
operations, and context switches are event counts, not bytes. Unsupported
counters and empty event-loop histograms carry explicit unavailable reasons.
GC observations do not force collection or estimate allocations.

A threshold-only budget measures the median. Set `statistic` to
`{ kind: 'quantile', probability: 0.95 }`,
`{ kind: 'mean', range: { minimum: 0, maximum: 1000 } }`,
`{ kind: 'observed-minimum' }`, or `{ kind: 'observed-maximum' }`.
Supply `minimum`, `maximum`, or both; multiple budgets for one metric use an
array. Bounds are inclusive. Observed extrema describe only this finite run.
Means require finite, ordered bounds with a finite span; observations outside
that declared range invalidate measurement.

Sampling assumes independent, stationary observations. `defaultSamplingPolicy` uses
95% confidence, 5% relative precision, 128 minimum samples, and 65536 maximum samples.
`commandBenchmark` and `moduleBenchmark` use `freshProcessSamplingPolicy` with exactly
20 samples and 25% relative precision. Pass a complete `sampling` policy to override it.
`absolutePrecision` maps metric names to tolerances near zero. Checkpoints grow
geometrically and share error probability across all distinct budgeted targets
and checkpoints within each workload. Quantile estimates use linear interpolation (type 7), with
binomial order-statistic intervals; means use
bounded empirical Bernstein intervals. Diagnostic metrics do not delay stopping.
Measured samples are retained separately from warmup observations.

Warmup runs automatically: 32 invocations of `run` precede measured sampling for each
workload and runtime variant, and one invocation for `commandBenchmark` and
`moduleBenchmark`. No additional authoring is required. Warmup uses the same resources, collectors, and sample
cleanup, but its readings never contribute to measured counts, intervals, or
budgets. A fixed count does not establish optimization or statistical stationarity.

Pass a complete `lifecycle` policy to change that. `defaultBenchmarkLifecyclePolicy` and
`freshProcessLifecyclePolicy` supply starting points. Set `warmupSamples` to zero for
cold-start measurements; counts from zero through 65536 are supported.

Register invocation-owned resets with `context.cleanup(callback)`. Callbacks
may be synchronous or asynchronous, run in reverse order after every warmup
or measured invocation, and finish before the next invocation. They also run
when preparation, measurement, or metric validation fails. Registration after
cleanup starts is rejected. Preparation, cleanup, and cooldown remain outside
`context.measure(...)`. Use a resource for work that should happen once per attempt.

Cooldown is off by default. Set `lifecycle.cooldown` to
`defaultRuntimeCooldownPolicy` to wait for two consecutive 50 ms windows with
event-loop utilization at most 10%, bounded by 1000 ms. Explicit runtime
policies configure `maximumEventLoopUtilization` in `[0, 1]` and
`timeoutMilliseconds` above 100 ms and at most 60000 ms. Busy windows reset the
consecutive count. Cooldown runs after each successful invocation's cleanup,
including the final invocation, and stops on case cancellation. It observes
the executing event loop rather than host-wide CPU, memory, or thermal state.

A budget passes when its interval is wholly inside its bounds, fails when the
interval establishes a violation, and continues sampling while it overlaps a
threshold. Every inferential target must also meet precision. Missing or
unavailable budgeted metrics fail normally. Unresolved intervals or precision
at the sample limit produce an incomplete result and a measurement error,
preserving established failures. The existing case timeout also applies.

Resource and runtime wrappers surround the entire sampling session, so fixtures
are acquired once per attempt, surrounding warmup and measured sampling.
`workload: parseParameters` opts a resource into workload-specific acquisition
and cache identity. Acquisition and disposal receive parsed parameters and
identity through `context.workload`; independent resources receive `null` and
keep their existing sharing rules. Runtime matrices multiply the workload plan.
`withResource` and `withRuntime` infer the benchmark context, also when nested:

```ts
export const testNode = benchmark({
    title: 'query',
    run: withResource(databaseResource, async (context) => {
        const measured = await context.measure(async () => context.resources.database.query('select 1'));
        return measured.metrics;
    }),
    budgets: { durationMicroseconds: { maximum: 500 } }
});
```

Results and attempts contain nullable `benchmark` summaries with policy,
sample count, metric provenance, budget estimates, intervals, and decisions.
Reporters receive `benchmark-progress` and the final summary on `test-end`.
Raw readings use bounded `benchmark-samples` attachments, with explicit omission
when retention limits or a missing attachment coordinator prevent recording.
Versioned `lifecycle` evidence records warmup counts and summaries, sample
cleanup counts and failures, and runtime cooldown observations. Warmup readings
use separate `benchmark-warmup-samples` attachments under the same retention
limits. Completed readings survive cleanup or cooldown failure; sampling stops
with incomplete evidence and failures block baseline writes. Cooperative
interruptions retain confirmed prefixes; hard termination retains the last
delivered progress snapshot. Historical results without lifecycle evidence
decode it as `null`.

Browser collectors remain a later milestone.
Cold-module imports and opt-in benchmark timelines use the same sampling and
result pipeline described below.
Benchmark HTML reports show warmup and lifecycle evidence separately from
measured distributions and budgets, and are available through
`createBenchmarkHtmlReporter` from `@overkill-dev/test/reporters`.

Performance baseline commands use adapters configured in the benchmark profile:

| Command                             | Behavior                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `overkill bench baseline update`    | Create missing expectations and replace changed expectations.                                           |
| `overkill bench baseline apply`     | Update expectations and remove stale expectations after a complete successful inventory.                |
| `overkill bench baseline bootstrap` | Create missing expectations; compare and preserve existing expectations.                                |
| `overkill bench baseline diff`      | Preview apply changes without writing baselines; exit `1` for any change.                               |
| `overkill bench baseline list`      | List persisted expectations across machine classes without importing benchmarks or running calibration. |

Execution verbs accept the same selection flags as `bench run`. List accepts
paths, `--profile`, and `--config`. Ordinary `bench run` compares expectations
without writing them. Comparison failures exit `1`; storage, observation, or
calibration failures exit `2`. Explicit writes are permitted in CI.

Writes begin only after all selected cases and observations succeed. Bootstrap
comparison failures block every write. Filtered or sharded apply runs preserve
stale files; complete apply preserves skipped cases and other machine classes.
Update and bootstrap fail on stale expectations in a complete inventory.
Each file is written atomically. A later write or reporter failure preserves
already completed writes, recorded in the run's `performance-baselines` JSON
attachment and the programmatic command result.

Runs using performance baselines perform a real CPU reference calibration in a
separate process with the benchmark Node arguments and sanitized environment.
Recorded metadata identifies the machine class and preserves reference samples.
This legacy adapter context remains separate from automatic metric normalization.
Adapters receive normalized benchmark samples; normalized expectations can match
across machine classes. `normalizeBenchmarkDuration` from
`@overkill-dev/bench/calibration` remains available for custom artifacts that use
the legacy context. Avoid applying it again to already normalized samples.

## External processes and terminals

Use `commandBenchmark` for commands on Linux or macOS. Each warmup and measured
invocation must await exactly one `context.measure(...)`. Commands run directly without
a shell, in a fresh owned process group.

```ts
import { commandBenchmark } from '@overkill-dev/test/bench';

export const testNode = commandBenchmark({
    title: 'CLI startup',
    async run(context) {
        const measured = await context.measure({
            command: 'node',
            arguments: [ 'cli.js' ],
            completion: {
                kind: 'ready',
                marker: { stream: 'stdout', text: 'Ready' }
            }
        });
        return measured.metrics;
    },
    budgets: { startupMilliseconds: { maximum: 500 } }
});
```

Only `command` is required. Defaults are pipes, exit code 0, the current
`workingDirectory`, and the inherited `environment`; an environment record replaces it.
The result contains `completion`, `output`, `metadata`, and `metrics`.

`completion.kind` selects exit, readiness, or the final scripted interaction.
Exit completion accepts `expectedExitCodes`, `readiness`, and `steps`.
Interaction completion accepts `readiness` and requires a nonempty script
ending with `expect` or a named `interaction`. Steps support `write`, literal
`expect`, `interaction`, pipe `close-input`, and terminal `resize`. Interaction steps use
`name`, `input`, and `marker` and expose
`interaction.<name>.durationMicroseconds`.

Use `io: { kind: 'pty', name: 'xterm-256color', columns: 80, rows: 24 }` for a
terminal. Terminal markers select `stream: 'terminal'`; pipes select `stdout`
or `stderr`. Matching preserves ANSI sequences and continues beyond retained
output limits. First output and explicit readiness are separate metrics.

Every command that runs to its exit reports usage from the operating system,
whatever language it is written in:

- `cpuTotalMicroseconds`: user and system time of the command, all its threads, and
    every child process that it waited for
- `peakResidentSetBytes`: resident memory of the largest single process among them

A reading is unavailable, with its reason, instead of too low:

- The command left processes running in its process group.
- The measurement ended before the command did (`ready` and `interaction`).
- The command needed no more memory than the small Node process that launches it. On
    Linux a program inherits the peak of its launcher, so smaller peaks are unknown.
- Node has no FFI support, or its permission model denies it. Overkill asks the
    operating system through the experimental `node:ffi`.

Processes that leave the process group, such as daemons, are not counted.

`instrumentation: 'node'` requires the command executable to be Node. Its probe
reports child CPU, memory, and event loop readings with a separate observation
window. CPU totals and peak RSS cover the child lifetime; event loop observation
starts when the probe loads. Delay readings stay unavailable until an event loop
observation exists. Without instrumentation these child readings are not offered.
Wall time starts at target launch and ends at the selected checkpoint; teardown is outside
that interval. Cancellation and completion terminate the owned process group,
with forced termination after a bounded grace period.

Runner results retain bounded output, phase, completion, and probe metadata as
process evidence. HTML case details include that evidence. Process benchmarks
run serially under existing benchmark host checks and sampling policies.

## Workload profiling

Pass `--cpu-profile` or `--heap-profile` to `overkill bench run` to collect
sampled CPU stacks or JavaScript allocation stacks for every eligible selected
workload. The normal selection flags narrow both the run and its profiles.

```sh
overkill bench run --cpu-profile --heap-profile --filter 'workload=small'
0x --visualize-cpu-profile path/to/retained.cpuprofile
```

After ordinary measurements finish, each requested profile kind runs in its
own diagnostic pass with fresh resources and the configured warmup. Capture
targets the executing Node worker, supervised process, cold-module child, or an
external process with `instrumentation: 'node'`. The capture window targets
one second and at most 32 invocations, or one invocation for an owned child.
Blocked code remains subject to runner timeouts. Profiles do not participate in
budget or baseline evaluation.

The CLI reports artifact paths and reasons for unavailable or incomplete
captures. Native files use the run's ordinary artifact storage and retention
policy, with a 10 MiB per-file ceiling and the diagnostic attachment limits.
Use `readBenchmarkProfileReport` from `@overkill-dev/run` for structured results.

## Cold-module imports

`moduleBenchmark` gives each warmup and measured invocation a fresh Node process and
user-module graph. A second import in the same process would be cached and measure
nothing. Import timing starts inside the child after its bootstrap and finishes when
`import()` settles. Process startup, IPC, and teardown are excluded. Filesystem and
operating-system caches are not cleared.

```ts
import { moduleBenchmark } from '@overkill-dev/test/bench';

export const testNode = moduleBenchmark({
    title: 'import application',
    async run(context) {
        const url = new URL('./application.ts', import.meta.url);
        const imported = await context.measure({ kind: 'import', url });
        return imported.metrics;
    },
    budgets: { durationMicroseconds: { maximum: 50_000 } }
});
```

Each invocation must await exactly one successful import. The URL must use
`file:`; Node supplies ESM, CommonJS, and supported TypeScript loading.
`workingDirectory`, `environment`, and `nodeArguments` are optional. Explicit Node
arguments configure the child independently of the runner. Module exports are not
transported.
The harness terminates the process group after import completion, including
handles opened by imported modules.

Metrics include import `durationMicroseconds`, `operationsPerSecond`, separate
`processStartupMilliseconds`, and `outputBytes`. Startup is observed from the
launch request to child import readiness, including helper startup and IPC.
Retained process evidence records the URL, Node version and arguments, import
duration, startup, output, and import failures. Module measurements stay serial
and use the existing Linux/macOS process cancellation and deadline policy.

## Benchmark timelines

Set `timeline: { maximumEvents: 4096 }` on any benchmark to record a bounded timeline.
Recording is off by default.

`context.timeline.mark(name)` records an instant. `context.timeline.span(name,
callback)` records a named interval and returns the callback's value or promise,
preserving synchronous execution and failures. Calls are inert when recording
is off. Names must be nonblank and contain no control characters.

Timelines include invocation phases, measurement regions, sample cleanup, forced
GC, cooldown, runtime GC observations, process checkpoints, and authored events.
Events retain warmup/measured phase, zero-based sample index, source, raw
microsecond timestamps, outcome, and clock domain. Child clocks have separate
origins and are not presented as synchronized with the executing runtime.
Recording and authored instrumentation may add overhead to measured work.

Limits are positive integers up to 65536 events per attempt; attachment byte
limits also apply. Excess events are omitted with explicit counts and do not
change budget decisions. Cooperative failures retain partial evidence. Hard
termination may leave no timeline attachment; pending or unavailable evidence
remains explicit. Historical results decode absent timeline evidence as `null`.

`readBenchmarkTimeline(result, test)` reads retained evidence without rerunning
work. Offline HTML reports provide workload, phase, sample, and clock selectors,
an interactive timeline, and static event tables.

Bare direct engine execution retains summaries and generated budget results.
Without a runner attachment coordinator, raw samples and timelines report explicit
omission reasons; `readBenchmarkTimeline` returns `null`. Runner execution retains
owned attachments for inspection after JSON serialization.

## Host conditions

Every executing benchmark run records a host snapshot before collection and
placement. `bench list` and baseline `list` do not collect host observations.
The snapshot records capacity, load, memory availability, Node/V8 versions,
OS details, and available platform pressure signals. Every reading identifies
its source, scope, unit, and availability. Free memory is not memory pressure.

Benchmark profiles may reject known-bad conditions with relative limits:

```ts
host: {
    limits: {
        maximumCpuBusyPercent: 80,
        minimumAvailableMemoryPercent: 10
    }
}
```

Limits default to `null`, disabling each check. Equality passes. A violated
limit or an unavailable configured signal stops the run before collection,
resources, samples, or baseline writes, with a `measurement` runner error.
Unconfigured unavailable signals remain diagnostic. There is no automatic retry.

| Limit                              | Percentage meaning                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `maximumCpuBusyPercent`            | Busy CPU-time delta divided by total CPU-time delta across visible logical CPUs                          |
| `maximumHostLoadPerCpuPercent`     | One-minute host load divided by visible logical CPU count, multiplied by 100; may exceed 100             |
| `minimumAvailableMemoryPercent`    | Process-available bytes divided by the smaller known physical/process memory capacity, multiplied by 100 |
| `maximumLinuxCpuStallPercent`      | Linux CPU PSI `some.avg10`                                                                               |
| `maximumLinuxMemoryStallPercent`   | Linux memory PSI `some.avg10`                                                                            |
| `maximumLinuxIoStallPercent`       | Linux I/O PSI `some.avg10`                                                                               |
| `minimumDarwinCpuSpeedPercent`     | Darwin CPU speed limit                                                                                   |
| `minimumDarwinCpuSchedulerPercent` | Darwin CPU scheduler limit                                                                               |

Percentages must be finite and between 0 and 100, except host load, which has
no upper bound. Unknown process memory constraints use physical capacity as
the denominator and retain the unknown constraint reading. Available parallelism
is recorded separately from logical CPU count; host load does not claim to
measure container CPU utilization. Windows load average is unavailable.

Linux reads `/proc/pressure/{cpu,memory,io}`. Darwin uses read-only
`sysctl -n kern.memorystatus_vm_pressure_level` and `pmset -g therm` probes.
Missing tools, denied access, malformed data, and timeouts are explicit.
Other platforms retain portable observations and unsupported signal states.

The observer uses a 250 ms window. The complete pass has a 1000 ms deadline,
reduced by a shorter collection timeout; platform probes have a 250 ms deadline
within that cap. Incomplete windows have unavailable CPU-busy readings.
Observers and probes stop before execution. Runtime-health and process metrics
describe the runner process, not a workload's executing runtime. Node arguments
in the snapshot belong to that observer; execution host arguments retain their
ordinary execution facts.

`RunFacts.benchmarkHost` contains the snapshot, configured limits, and check
results. Reporter `RunReport.context.facts` provides the same host, placement,
and normalization context. `RunFacts.benchmarkCalibration` retains the adapter CPU
reference. These describe execution of the consumer's benchmark workload;
they do not measure Overkill's own performance.
The snapshot describes its recorded moment; collection and fixture startup may
change conditions afterward. Sampling does not recheck host conditions.

### Adaptive placement

`RunFacts.benchmarkPlacement` records policy `conservative-size-only-v1`,
`maximumWorkers`, and bounded `limits` with reason and ceiling pairs. Only
measurements of artifact sizes may run in parallel. The constructors above measure
time, so they make the selected run serial. Filtering and sharding happen before this decision.

Host capacity can reduce the ceiling further. The runner reserves one CPU and
subtracts the larger of observed busy CPU equivalents and available one-minute
load. Missing required evidence, zero available memory, native Linux stalls,
or Darwin CPU throttling resolve one worker. Existing opt-in host limits still
block rejected hosts. Ordinary worker and resource caps remain authoritative.
See [Execution Strategy](../../../documentation/desired-concept/authoring/benchmarking.md#execution-strategy)
for the exact formula and signal policy.

Listing does not observe the host and records an uncalibrated one-worker cap.
Supervised runs stay serial. Incompatible mixed worker lifecycles remain plan
errors. Placement is frozen before samples; host conditions are not rechecked.

Forced GC defaults to off. Set profile `garbageCollection: 'after-sample'` or
benchmark lifecycle `garbageCollection: 'after-sample'` to request one synchronous
collection after every warmup and measured invocation, after sample cleanup and
before cooldown. Lifecycle `off` overrides an enabled profile; `profile-default`
inherits it. Supplied lifecycle objects must include this field.

GC runs outside measurement and requires supervised or hosted benchmark execution.
The runner supplies child flags and resolves a host when selected worker work needs
GC. Direct engine execution with requested GC fails even if the caller exposes GC.
Failed invocations still collect after cleanup unless cancelled. Collection failure
retains incomplete readings and blocks baseline writes. Lifecycle evidence records
resolved policy and collection counts; historical results retain absent GC evidence.

### Calibration and normalization

A limit states its unit:

- `maximum` and `minimum` use the unit of the metric, for example microseconds or
    bytes. They compare the raw readings.
- `maximumRatio` and `minimumRatio` are multiples of the reference workload in
    `relativeTo`. They hold on fast and slow machines.

```ts
import { cpuCalibration } from '@overkill-dev/bench';

const budgets = {
    processMaximumResidentSetBytes: { maximum: 90_000_000 },
    durationMicroseconds: { maximumRatio: 2, relativeTo: cpuCalibration() }
};
```

Here `durationMicroseconds` may take twice as long as the CPU reference workload.
`operationsPerSecond` scales inversely, so a faster machine does not make
`minimumRatio` easier to reach. Every other metric scales proportionally. A ratio
without `relativeTo`, `relativeTo` without a ratio, and mixing both kinds in one limit
are type errors. A list can hold limits of both kinds for one metric. All ratio limits
of one metric in a benchmark share the same calibration resource. Use
`defineCalibrationResource` for work that a CPU reference does not represent, such as
storage. Only positive, finite calibration readings in the declared unit are accepted.

Calibration runs only when it is needed: for metrics with a ratio limit, and for
duration, throughput, and native CPU metrics that have a limit or are listed in
`diagnosticMetrics` when the profile has baseline adapters.
Limits in the unit of the metric always compare raw readings, even when calibration ran.

Earlier versions read `maximum` and `minimum` of duration, throughput, and native CPU
metrics as multiples of the CPU reference, and provided `calibratedMeasurement` and
`rawMeasurement` to change that. To migrate, replace `{ maximum: 75 }` with
`{ maximumRatio: 75, relativeTo: cpuCalibration() }`. Remove `rawMeasurement(...)` and
keep its limits. Move the resource passed to `calibratedMeasurement` into `relativeTo`.

Optionally run `overkill bench calibrate` to capture display references for the
selected profile and machine class. Commit the generated `calibration/*.calibration.json` files under
the profile's baseline directory. Capture acquires calibration dependencies and
samples their workloads, without running benchmark bodies or unrelated fixtures.
Listing does not acquire calibration resources.
Capture selection prefers the current machine, then compatible captures from other
machines. Incompatible workload versions or Node arguments fall back to canonical
units. Saved expectations still require comparable calibration inputs.

`defineCalibrationResource` accepts `workload` with `name` and `parameters`, `version`,
`unit`, `dependencies`, and `run`. `run` calls `context.measure(...)` once and returns one
`MetricReading`. Its context offers `dependencies`, `attachments`, `signal`, and
`cleanup`. `sampling` and `lifecycle` are optional. Calibration absolute precision uses
the `reference` key in `sampling.absolutePrecision`. Change `version` when the
reference workload changes. Calibration samples are cached within an execution
context and collected before benchmark warmup in the executing process. Reused
workers keep the same reference across batches of one run and refresh it for a new
run. Direct serial engine execution also shares one reference per calibration
workload across the selected cases and refreshes it for the next execution.
Normalized runs use serial placement.

Saved performance expectations supply their selected display reference when available. Otherwise,
an optional checked-in capture supplies display units, falling back to canonical
reference-workload units. Matching adapters must agree on the reference. Unchanged expectations keep their
saved reference when fresh calibration readings arrive.
The original canonical budget basis is retained with saved expectations, so changing
display references cannot relax the gate. Adapters receive normalized
`benchmark-samples`; other artifacts retain their original contents. Adapter
proposals and comparisons remain adapter policy. Version 3 normalized expectations
match across hardware by calibration identity and scaling. Legacy expectations
remain readable and machine scoped.

Budget inference includes uncertainty in both calibration medians, with confidence
allocated across budget targets and sampling checkpoints. Absolute precision applies
to limits in the unit of the metric. Mean support bounds stay in raw units. Calibration precision can limit a run even when workload readings are
stable. Insufficient, invalid, or incompatible evidence fails measurement and blocks
baseline writes. Comparisons require compatible workload identities, versions,
units, and execution arguments. Portability depends on representative reference
work; a CPU reference cannot compensate for unrelated storage or network behavior.
Inference retains the independent, stationary observation assumption.

Results retain raw summaries, calibration samples, reference selection, factors,
normalized summaries, and converted display budgets. JSON and HTML preserve both
scales. `RunFacts.benchmarkNormalization` records reference inputs. Direct engine execution
also supplies automatic calibration context.

Capture and baseline cleanup emit a `calibration-references` report, readable with
`readCalibrationReferenceReport`, including completed paths after partial writes.
A full inventory detects stale references. `overkill bench baseline diff` previews
removals and `overkill bench baseline apply` removes them. Filtered, sharded, skipped,
foreign-profile, and foreign-class references are preserved.
