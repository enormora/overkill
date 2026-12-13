# Benchmarking

## Position

Benchmarking is a first-class Overkill package family, not a side mode of the
ordinary test runner.

The core reason is that benchmark suites need a richer model:

- controlled workloads
- lifecycle management
- domain metrics
- calibration
- budgets

The benchmark family should stay focused on **performance and process usage**
questions.

That includes:

- runtime
- throughput
- latency percentiles
- responsiveness / jank
- process usage, including memory
- startup and cold-load cost
- bundle-size and artifact-size budgets

It does **not** mean "any numeric scoring problem." For example:

- model accuracy benchmarks
- business KPI scoreboards
- quality or relevance leaderboards

are outside the intended first-party benchmark scope unless they are clearly
framed as performance or process usage benchmarks.

## Benchmark Design Consequences

Practical benchmark suites show that many important benchmark needs are not
"microbench library" problems at all.

The concept needs to support:

- **cold-start benchmarking** as a first-class shape, not only hot loops
- **memory budgets** alongside time budgets
- **real workflow benchmarking** rather than just function timing
- **checked-in budgets** that are reviewable and enforced in CI
- **machine normalization** as an explicit concept
- **fresh import / cold module state** helpers as part of the harness
- **named workload files**
- **checked-in threshold files**
- **benchmark-specific metric schemas**
- **real local service lifecycle**
- **CLI responsiveness as a first-class benchmark kind**
- **secondary metrics that are not reducible to one median runtime**

This also implies a few non-goals for an ad hoc benchmark helper:

- median-only reporting is not enough
- project-local normalization logic should become a harness concern
- startup and runtime benchmarks should not have to masquerade as ordinary
    tests
- memory should not be limited to one simplistic RSS delta metric
- benchmark-specific reporting and artifact output should exist

That is strong evidence for Overkill's direction: benchmark suites need a
dedicated package family, not just "tests with a timer."

`@overkill-dev/bench` is included in the standard `@overkill-dev/test`
distribution so teams get benchmark support from the normal install. It must
still stay outside the root `@overkill-dev/test` import graph and ordinary
single-process microtest startup path.

Benchmarks use a dedicated CLI namespace:

```text
overkill bench run
overkill bench list
overkill bench baseline update
```

Ordinary `overkill run` and `overkill list` reject profiles whose `testFamily`
is `benchmark`. Profile names do not determine command routing.

Benchmark suites use the shared project profile registry:

```ts
export const config = defineConfig({
    profiles: {
        'cli-cold-start': {
            testFamily: 'benchmark',
            files: {
                include: [ 'source/**/*.bench.ts' ],
                exclude: []
            }
        }
    }
});
```

This lets `overkill bench run --profile cli-cold-start` select benchmark policy.
Projects may define any number of benchmark profiles. A separate CLI namespace
organizes measurement and performance baseline operations; it does not require
a separate configuration registry.

Both `bench run` and `bench list` accept `--profile <name>`. When omitted,
selection uses the sole profile whose `testFamily` is `benchmark` in the
complete registry, independent of path operands. Zero or multiple benchmark
profiles require an explicit selection; unknown names and other families are
argument errors. There is no reserved or default benchmark profile name.

Benchmark orchestration executes workload benchmarks through the regular
planning, placement, resource/runtime lifecycle, result, artifact, and reporter
pipeline. `orchestrator.bench.list` returns the resolved plan without executing
bodies or acquiring resources. `bench.run` and `bench.runWithReporterDelivery`
use structured measurement summaries and generated budget assertions. Explicit
measurement regions, native collectors, and adaptive metric budgets compose with automatic warmup, per-sample cleanup, and bounded runtime
cooldown and external-process measurement. The dedicated HTML reporter consumes recorded benchmark evidence
through the final-result lifecycle.

Benchmark profiles keep serial execution within each worker, `maxConcurrency: 1`,
and hedging off. Adaptive placement may use parallel worker lanes for eligible
artifact-size measurements; all other measurements remain serial. Timeout
defaults are collection 5000 ms, soft 40000 ms, and hard 60000 ms. Explicit
policies may adjust these limits. The soft timeout must be at or below the hard timeout.

It also confirms that Overkill should support:

- benchmark registries or service handles as resources
- PTY-aware process benchmarking
- explicit metric-specific budgets
- normalization as a first-class harness concern
- benchmark-specific artifact output and diagnostics

The benchmark-specific reporter offering should be considered settled too:

- generic reporters may still render benchmark pass/fail and summary data
- but Overkill should also ship a dedicated
    `@overkill-dev/reporter-benchmark-html` package for benchmark-oriented final
    reports

That reporter should present:

- workload/group tables
- raw and normalized metrics
- percentiles and configured summary statistics
- budget/baseline deltas
- machine/runtime comparability metadata
- visual comparison output such as distribution or workload plots

It should be a separate reporter package rather than part of
`@overkill-dev/bench`, because the benchmark package owns benchmark execution and
result semantics while reporter packages own presentation.

Ordinary runner timings are not benchmark results. [Run Timings](../architecture/run-timings.md)
can show that config loading, collection, worker startup, or resource teardown
was expensive in a concrete run, but benchmark policy, warmup, sampling,
calibration, and performance budgets remain owned by the benchmark family.

## Benchmark Definition Model

The initial `@overkill-dev/bench` package facade reuses ordinary `test`,
`skippedTest`, `suite`, `table`, `defineMacro`, and
`defineParameterizedTestBody` authoring. These constructors remain
family-neutral and do not measure performance. `benchmark(...)` adds workload,
measurement, and budget contracts. The standard
distribution includes the leaf package and exposes these constructors and
their public types through explicit `@overkill-dev/test/bench` re-exports.

The workload model now exports `workload(name, parameters)` through both bench
import paths. It creates a branded, immutable descriptor with `name`, typed
`parameters`, and a structured `id`. Parameters are copied from a plain JSON
record and deeply frozen without freezing the caller's data. Unsupported or
lossy values, accessors, cycles, non-JSON properties, canonical key collisions,
and nesting beyond the shared JSON depth limit of 64 are definition errors.
Names remain verbatim and reject blank strings and control characters.
The engine exports the shared `canonicalIdentityJson` and
`snapshotValidatedJson` operations so descriptor encoding and runner JSON
handling remain shared across installed packages.

The permanent low-level `engine.createWorkloadTestCase(...)` constructor takes
a non-empty list of `{ id: WorkloadId, parameters: WorkloadParameters, body: TestBody }` entries with unique
names, including Unicode normalization equivalents. It creates one logical
node; planning lowers its bodies into distinct workload `WorkId`s that share
the same `CaseId`. Each body retains ordinary resource/runtime descriptors.
Runtime expansion preserves workload identity and forms their Cartesian
product before selection and placement.

`--filter 'workload=small'` selects by resolved workload name through the
existing filter grammar. `workload(name)` from `@overkill-dev/run/filters`
builds the equivalent typed equality filter. Logical case filters select all
workloads of that case. List and human failure output identify workloads with
`[workload=<name>]`.

`benchmark(...)` uses this workload model for measurement and generated budget
assertions. Workload-aware fixtures use ordinary resource descriptors. Identity-only `{ id, body }` variants remain supported
when their resources are workload-independent.

The conceptual unit should be a **workload-oriented benchmark**, not just “function X.”

A benchmark definition should be able to describe:

- named workload dimensions such as small, medium, large
- deterministic fixture generation
- validation of generated fixtures
- resource and runtime requirements
- fixture lifecycle through ordinary resource/runtime descriptors
- warmup rules
- measurement strategy
- pre-measurement fixture preparation that is excluded from timing
- benchmark-specific cleanup that runs between or after samples
- benchmark kind metadata such as `throughput`, `responsiveness`,
    `startup`, `bundle-size`, or `browser-performance`

This is closer to BenchmarkTools benchmark groups and to real workflow benchmarking than to a simple timing loop.

The callback surface and sampling contracts are documented in the
[`@overkill-dev/bench` package guide](../../../source/packages/bench/readme.md).
Each immutable JSON workload expands with runtime variants before selection.
Resources wrap one sampling session; workload binding is an explicit resource
opt-in. Returned metrics require budgets or diagnostic declarations. Quantile
and bounded-mean intervals control precision and threshold decisions, with
checkpoint error allocation under independent, stationary observations.
Unresolved limits are incomplete measurement outcomes, not successful budgets.
Typed summaries travel through attempts, IPC, reporter events, and run records;
raw readings use bounded attachments.

External-process authoring:

```ts
import { benchmark, processMeasurement, suite, workload } from '@overkill-dev/bench';
import { withResource } from '@overkill-dev/test/resources';
import { publishFixtureResource } from '#tests/resources/publish-fixture';

export const testNode = suite('cli benchmarks', [
    benchmark('publish command', {
        kind: 'responsiveness',
        workloads: [
            workload('small', { packages: 5 }),
            workload('medium', { packages: 50 }),
            workload('large', { packages: 200 })
        ],
        measurement: processMeasurement({ instrumentation: 'node' }),
        measure: withResource(publishFixtureResource, async (context) => {
            const { resources, sample } = context;
            const run = await sample.process({
                command: [ 'node', 'dist/cli.js', 'publish', '--dry-run' ],
                cwd: resources.publishFixture.cwd,
                env: null,
                io: { kind: 'pty', name: 'xterm-256color', columns: 80, rows: 24 },
                completion: {
                    kind: 'exit',
                    readiness: { stream: 'terminal', text: 'Ready' },
                    steps: [],
                    expectedExitCodes: [ 0 ]
                }
            });

            return {
                durationMicroseconds: run.metrics.durationMicroseconds,
                startupMilliseconds: run.metrics.startupMilliseconds,
                eventLoopDelayPercentile95Microseconds: run.metrics.eventLoopDelayPercentile95Microseconds,
                eventLoopDelayMaximumMicroseconds: run.metrics.eventLoopDelayMaximumMicroseconds,
                outputBytes: run.metrics.outputBytes
            };
        }),
        diagnosticMetrics: [ 'outputBytes' ],
        budgets: {
            small: {
                durationMicroseconds: { maximum: 500 },
                startupMilliseconds: { maximum: 120 },
                eventLoopDelayPercentile95Microseconds: { maximum: 8 },
                eventLoopDelayMaximumMicroseconds: { maximum: 20 }
            },
            medium: {
                durationMicroseconds: { maximum: 900 },
                startupMilliseconds: { maximum: 150 },
                eventLoopDelayPercentile95Microseconds: { maximum: 16 },
                eventLoopDelayMaximumMicroseconds: { maximum: 30 }
            },
            large: {
                durationMicroseconds: { maximum: 3200 },
                startupMilliseconds: { maximum: 220 },
                eventLoopDelayPercentile95Microseconds: { maximum: 24 },
                eventLoopDelayMaximumMicroseconds: { maximum: 40 }
            }
        }
    })
]);
```

The important shape in this example:

- workload size is explicit and named
- fixture lifecycle is expressed through existing resource/runtime descriptors,
    not benchmark-local hooks
- the measured action is a real external CLI workflow, not a naked function
- multiple metrics are recorded from one run
- the exported value is the conventional `testNode`
- the benchmark family still composes with ordinary `suite(...)` values
- the returned object contains measured metrics only
- every returned metric is either covered by `budgets` or listed in
    `diagnosticMetrics`
- budgets are checked in as reviewable data instead of buried in ad hoc
    assertions inside `measure(...)`

`measure(...)` may return either a metric object or a promise for a metric
object. Synchronous `measure(...)` bodies are important for microbenchmarks
because the harness should not add a `Promise.resolve(...)` boundary when the
workload itself is synchronous.

Budget evaluation happens after samples are measured and aggregated. Internally,
benchmark budget checks should be represented with the same assertion protocol
used by ordinary tests, so reporters can reuse structured assertion failure
rendering. They are generated harness assertions, not user-authored assertions
inside the measurement window. They do not count toward user `plan(n)` calls,
do not satisfy ordinary no-assertion detection before measurement, and do not
let measurement code branch on pass/fail logic.

Budget coverage is strict:

- a benchmark must define at least one budget
- a returned metric with no matching budget and no `diagnosticMetrics` entry is
    a definition error
- a budget for a metric that is not returned by `measure(...)` is a benchmark
    failure
- diagnostic metrics are reported and stored, but they never decide pass/fail

Benchmark authoring should not introduce a parallel hook model. In particular,
`@overkill-dev/bench` should not add benchmark-specific `setup(...)`,
`teardown(...)`, `beforeEach(...)`, or `afterEach(...)` hooks. Work that must
happen outside the measured region belongs in existing resources, runtimes,
fixture resources, or sample cleanup/cooldown phases owned by the benchmark
harness. That keeps benchmark suites aligned with the rest of Overkill:
collection sees descriptors before scheduling, planning can lower them into
placement constraints, and execution can acquire and dispose handles through
the ordinary resource/runtime lifecycle.

Benchmark-specific fixture resources may be workload-aware when the workload is
part of planning. For example, a package-registry fixture or temporary project
fixture can be acquired for a named workload before measured samples begin, and
the benchmark body can read the injected handle through `context.resources` or
`context.runtimes`. Any per-sample reset that must occur between measurements
belongs to benchmark cleanup, not to a user-authored lifecycle hook hidden
inside `measure(...)`.

Resources opt in with `defineResource({ workload: parseParameters, ... })`.
The parser is pure and synchronous. Collection, list, and executor recollection
validate it before any acquisition. Acquisition and disposal receive the same
parsed `{ id, parameters }` through `context.workload`; independent resources
receive `null`. `defineLocalServiceResource` carries this context through startup,
readiness, and disposal. Direct sessions accept an explicit workload input.

Workload-dependent acquisition identities include the full `WorkloadId`, and
consumers inherit that distinction through dependency identities. Independent
resources keep their ordinary scope sharing across workloads and runtime
variants. Existing scenario timing, projections, placement constraints, startup
budgets, attachments, and teardown order apply. Original parameter snapshots
travel separately from canonical identity and are checked on recollection.
Conflicting original inputs cannot share one canonical workload resource boundary.

Settled decisions:

- benchmark authoring is a facade over ordinary Overkill test-node authoring
    and generated assertions, not a separate runner universe
- `overkill bench run` remains the public command namespace, but it resolves
    through the regular runner planning, placement, execution, result, and
    reporter flow
- `budgets` is the public gate field; `policy`, `assertions`, `slo(...)`, and
    `budget(...)` are not settled benchmark authoring APIs
- custom sample metrics come from the `measure(...)` return object; no
    `context.record(...)` or `context.recordMetric(...)` API is part of the
    current concept
- `diagnosticMetrics` marks returned metrics that should be reported but never
    gate pass/fail
- benchmark definitions must have at least one budget, so every committed
    benchmark produces real generated assertions
- resource/runtime descriptors carry lifecycle, fixture, service, browser,
    registry, temporary-directory, and PTY needs into planning
- host calibration discovers host capacity and noise before measured samples;
    it does not infer arbitrary per-case workload cost
- parallel benchmark placement is allowed only when the measurement strategy
    and host calibration agree it is safe
- ambient-noise handling always records metadata where available, may block on
    opt-in thresholds, and may reduce lanes or switch to serial placement
- `hostProcess` is a generic resolved execution shape from the runner's
    process model, not a benchmark measurement strategy
- forced V8 garbage collection is opt-in; supervised or hosted benchmark
    processes may enable `--expose-gc`, but the harness calls
    `globalThis.gc()` only when requested

Source:

- <https://juliaci.github.io/BenchmarkTools.jl/stable/manual/>

## Measurement Layer

The measurement layer should support:

- runtime and throughput
- memory and allocation-oriented measurements where available
- percentiles
- event timelines
- custom secondary metrics per sample
- browser-facing performance metrics where a browser runtime exposes them
- artifact-size measurements for bundle and output budgets

It should also leave room for multiple measurement strategies and metric
collectors:

- simple wall-clock timing
- CPU time
- user time and system time where the platform exposes them
- memory, allocation, heap, and resident-set measurements
- event-loop and runtime-health measurements
- I/O or handle-count measurements where they are observable
- custom counters
- external diagnosers
- process-level measurements for external command benchmarks

Tinybench is a useful reference for statistics APIs and event hooks, but it
only solves part of the problem.

Node's `node:bench` is also useful design input, especially its explicit
runner, warmup and sample events, fresh-process CLI mode, and warnings about
noise, optimization, and comparability. It is not a foundation for
`@overkill-dev/bench`: it is early-development Node API surface, requires
`--experimental-bench`, owns a runner model that overlaps with Overkill, and
does not provide the benchmark budget, calibration, placement, or artifact
model Overkill needs.

Source:

- <https://github.com/tinylibs/tinybench>
- <https://raw.githubusercontent.com/nodejs/node/main/doc/api/bench.md>

## Workload Profiling

The repository's recursive type-test workloads exercise the same consumer
assertions with Overkill and TSTyche. After building the packages with
`just _build-packages`, run the paired comparison or record CPU and allocation
profiles from the analysis child.

```sh
node source/benchmarks/run-performance.entry-point.ts tstyche target/type-comparison
node source/benchmarks/run-performance.entry-point.ts profile target/type-profiles
```

The comparison alternates tool order and starts each command with fresh caches.
It requires Overkill's median wall time to beat TSTyche by at least 5% on each
workload. TSTyche uses the pinned TypeScript 6.0.3 compiler. Overkill uses its
supported TypeScript 7.1 beta. The regular CI job checks Overkill against its
wall-time, CPU-time, and process-tree memory budgets. Profile runs record
diagnostic evidence separately from timing samples.

`bench run --cpu-profile` requests sampled CPU stacks. `bench run --heap-profile`
requests sampled JavaScript allocation stacks. These are run-level options
that apply to every eligible selected workload. The usual selection options
can narrow the run. Whole suites are valid.

Eligibility depends on the execution target and available capture support.
Use Node's native V8 profilers in the execution worker or benchmark-owned
Node child running the workload. Start and stop capture for each workload on
a reused worker. Concurrent execution targets can produce independent
profiles under the existing scheduling policy. Browser workloads and other
executables require target-specific profilers. Workloads without a supported
target still run and report why capture was unavailable.

Finish the ordinary measurements first. Then run one diagnostic pass per
requested profile kind with fresh resources, the same workload selection, and
its authored lifecycle. If both kinds are requested, capture CPU first and heap
second. A completed workload with failing budgets can still be profiled.
Incomplete measurements and unsupported or interrupted captures report a reason
without changing the original verdict.
Use bounded capture windows after warmup and bound artifact sizes. Associate
each native `.cpuprofile` or `.heapprofile` with its workload, target, and
capture window. Preserve source locations and report incomplete captures.
External viewers such as `0x` can render CPU flame graphs from the native
profiles.

Profiles are diagnostic artifacts. Samples from the profiling pass do not
enter budget evaluation or performance baselines. Scalar CPU time, heap
growth, and peak RSS can drive budgets when their scope supports attribution.
Heap profiles identify allocation sites. RSS includes process-wide usage
when workers share a process.

## Budget Layer

Overkill should separate measurement from budgets.

Budget examples:

- median must remain below a checked-in budget
- p50/p95/p99 must stay within explicit bounds
- p99 latency may regress only within tolerance
- responsiveness metrics must remain within a calibrated range
- results may be normalized relative to a calibration workload
- cold-start and steady-state benchmarks may use different budgets
- bundle output must stay below a checked-in size budget
- browser paint / interactivity metrics must stay within explicit limits

This budget layer is where CI gating semantics belong. Reporters explain the
outcome; budgets decide what counts as failure. The budget layer is still built
on Overkill's assertion protocol internally, so benchmark failures remain
ordinary structured failures to reporters and machine consumers.

## Latency-Sensitive Budgets

Latency-sensitive testing belongs inside the benchmark family rather than
beside it as a separate testing model.

The settled direction is:

- measurement captures latency, responsiveness, and related metrics
- budgets evaluate those measurements against explicit service-level or
    workflow-level budgets
- the same benchmark/reporting infrastructure carries the result

Typical examples:

- p50/p95/p99 latency ceilings
- event-loop stall budgets
- interaction latency or jank budgets in browser-facing workloads
- startup responsiveness budgets for CLIs or services

So the distinction should stay clear:

- benchmarks measure behavior
- budgets decide whether measured behavior stays within declared
    latency/service budgets

## Execution Strategy

Benchmarks should be allowed to influence execution strategy strongly, because measurement reliability is often more important than raw throughput.

Typical benchmark preferences may include:

- forcing worker count to `1`
- preventing unrelated workloads from running concurrently
- isolating process state between workloads
- reusing expensive resource/runtime state only where it does not contaminate
    measurements
- forking fresh processes for cold-start benchmarks
- preserving one warmed process for steady-state measurement
- launching a browser with a controlled runtime profile
- isolating browser benchmark runs from unrelated system noise where
    possible
- using a host process when custom Node or V8 flags are needed
- reducing or disabling benchmark parallelism when the measurement strategy or
    host calibration says parallel execution would contaminate results

Overkill should therefore distinguish benchmark shapes such as:

- cold-start
- steady-state
- external-process
- throughput-oriented
- latency-oriented
- browser-performance
- bundle-size

These should be modeled as execution constraints contributed to orchestration, not as ad hoc benchmark-only hacks.

Benchmark commands should be implemented on top of the regular runner
pipeline. `overkill bench run` remains the public command because benchmark
configuration, baselines, and reports are distinct enough to deserve their own
namespace. Under that command, benchmark authoring compiles to ordinary
Overkill test nodes plus benchmark metadata, then the runner resolves the same
kind of plan, placement, execution, result, and reporter flow used by other
families.

The runner may resolve `hostProcess` when a benchmark or profile needs
process-level control around worker threads. The public `processModel` can
still be `worker-pool`; the extra host process is resolved execution detail
owned by the generic runner process model. Benchmark execution may use it to
pass `--expose-gc` or other Node/V8 options without requiring the parent runner
process to carry those options. See
[Runtime Behavior § Process Model And Scheduling](../architecture/runtime-behavior.md#process-model-and-scheduling).

Parallel benchmark execution is allowed only when safe. The benchmark strategy
contributes an initial capacity shape, such as single-core CPU work,
multi-core wall-clock work, external-process work, or I/O-oriented work. A host
calibration pass then records available parallelism, load, memory pressure,
runtime metadata, and platform-specific noise signals. If the strategy and
calibration agree that independent benchmark cases can run without material
contamination, the runner may use multiple lanes. Otherwise it runs serially or
with reduced lanes and records that placement decision in benchmark metadata.

The conservative placement policy trusts `kind: 'bundle-size'` as the meaning
of custom returned metrics. It permits parallel lanes only with no collectors
and no `durationMicroseconds` or `operationsPerSecond` budget or diagnostic.
Metric units and names do not establish workload independence. Other kinds,
collectors, and missing benchmark summaries impose a run-wide one-worker cap.
The decision uses only filtered, sharded work; per-worker scheduling stays serial.

For eligible work, let `P` be observed available parallelism, `C` the logical
CPU count, and `D` the larger of `C * cpuBusyPercent / 100` and available
one-minute load. The CPU ceiling is `max(1, floor(P - D - 1))`, reserving one
CPU for coordination. Required counts, CPU-busy percentage, and available-memory
percentage must be valid and available; otherwise placement resolves one worker.
Zero available memory, observed Linux CPU/memory/I/O stalls, or Darwin speed or
scheduler limits below 100 percent also resolve one worker. Unsupported native
signals and unavailable load remain diagnostic. This policy estimates neither
per-case memory demand nor arbitrary workload cost.

The ceiling further restricts ordinary worker sizing, requests, profile caps,
resource constraints, and work-unit count. Original worker-count inputs remain
recorded. Mixed worker lifecycles that cannot fit still fail plan compatibility
before resources or measurements. Supervised execution remains serial. Listing
omits host observation and records an uncalibrated one-worker ceiling.

`RunFacts.benchmarkPlacement` records policy `conservative-size-only-v1`, its
maximum worker count, and bounded reason/ceiling pairs. It is null for other
families. Reporter run context retains this decision; failures before completed
placement use null. Placement is
frozen before execution and observations are not repeated between samples.

Noise handling has three levels:

- every benchmark run records noise metadata when available
- profiles may opt into blocking thresholds for known-bad host conditions
- high-noise calibration may automatically reduce benchmark parallelism or
    switch to serial placement before measured samples begin

Node APIs are the first source for portable host metadata and process usage,
such as `os.availableParallelism()`, `os.loadavg()`, `os.freemem()`,
`process.cpuUsage()`, `process.resourceUsage()`, and process memory APIs.
Platform probes such as POSIX or Darwin tools may add detail when they are
available, but their source and unavailable state must be recorded explicitly
so reports do not pretend every host supplied the same data.

The host pass runs once before collection and placement. It records
its timestamp and duration in `RunFacts.benchmarkHost`, alongside configured
limits and check results. It describes that observation window; collection and
fixture startup may change host conditions afterward. There are no per-sample
rechecks or settling retries.

Profiles configure `host.limits` using hardware-relative percentages for CPU
busy time, load per logical CPU, available memory, Linux PSI stall time, and
Darwin CPU speed/scheduler limits. Limits are disabled by default. Equality
passes; violations and unavailable configured signals stop execution with a
measurement runner error before resources, samples, or baseline writes.
Unconfigured unavailable readings remain diagnostic. Absolute delay thresholds
and an aggregate low/medium/high noise heuristic are not part of this policy.

Node APIs supply portable evidence. Linux PSI and read-only Darwin pressure
probes add native detail without equating their meanings. Runtime-health and
process collectors describe the runner observer, not workload measurements.
The observer uses a 250 ms window; the complete pass is bounded by 1000 ms or
the shorter profile collection timeout, with platform probes capped at 250 ms.
All observations stop before execution. `bench list` and baseline `list` omit
the pass. Reporter run context retains available host and placement evidence
on successful and rejected runs.
Host placement calibration and metric normalization remain separate.

Warmup, calibration, cleanup, and cooldown are distinct phases:

- warmup prepares the measured code path and records warmup observations
- host calibration estimates current host capacity and noise before placement
    and measured samples
- cleanup resets benchmark-owned state between samples where needed
- cooldown waits for configured runtime or platform signals to settle, with
    hard caps to avoid hiding hangs

Warmup defaults to 32 invocations of the existing `measure(...)` callback for
each workload attempt. It needs no additional authoring. Lifecycle options may
change that count, including zero for cold-start workloads. Warmup observations
are retained separately and do not enter measured counts, confidence intervals,
or budget evaluation. Fixed-count warmup does not prove optimization has settled
or establish the independent, stationary observation assumption.

`sample.cleanup(callback)` registers benchmark-owned resets for the current
invocation. Callbacks run in reverse order after both warmup and measured
invocations, including failures, before any next invocation. Ordinary
`context.cleanup(callback)` remains attempt-scoped. Resource/runtime descriptors
surround the entire attempt; registration introduces no separate lifecycle hook
model. Preparation, sample cleanup, and cooldown stay outside measured regions.

Cooldown is opt-in through lifecycle policy. The built-in runtime policy waits
for two consecutive 50 ms event-loop utilization windows at or below its limit.
Its supplied default allows 10% utilization and caps each wait at 1000 ms;
explicit policies may change the utilization limit and deadline. The deadline
must exceed 100 ms and cannot exceed 60000 ms. Busy windows reset the consecutive
count. Case cancellation and ordinary attempt deadlines still apply. This signal
describes the executing runtime, without repeating host calibration or changing
frozen placement. It does not prove global quiescence or thermal recovery.

Validated readings survive sample cleanup or cooldown failure. Such failures
stop further sampling, retain incomplete evidence, and block baseline writes.
Warmup summaries and raw attachments remain separate from measured evidence.
Progress, attempts, IPC, saved results, and HTML reports carry versioned lifecycle
evidence; older results retain an explicit absent lifecycle. These defaults and
public APIs refine the phase model above.

Forced V8 garbage collection is opt-in. Benchmark profiles configure
`garbageCollection: 'off' | 'after-sample'`, defaulting to `off`. Authored
lifecycle policy adds `garbageCollection: 'off' | 'after-sample' | 'profile-default'`.
Omitted lifecycle policy inherits the profile default. Explicit benchmark policy
overrides the profile, including disabling collection for cold-start workloads.

Requested collection runs once after all sample cleanup callbacks and before
cooldown, after both warmup and measured invocations. It stays outside measured
regions. Failed invocations still attempt collection after cleanup unless
cancelled; original failures and any collection failure remain visible.
Unavailable or failed requested collection is a measurement error, stops further
sampling, retains incomplete evidence, and blocks baseline writes.

Supervised benchmark children expose GC at startup because collection precedes
selection. Worker-pool execution resolves a child host with `--expose-gc` only
when selected, sharded, non-skipped work requests collection. Existing host
arguments survive; conflicting GC-disable arguments reject resolution. The
coordinator never enables or invokes GC automatically. Direct engine execution
cannot request harness GC through ambient exposure alone. Explicit generic
host arguments remain supported independently of automatic benchmark policy.

Lifecycle evidence retains resolved policy and completed/failed GC counts
through progress, attempts, saved results, and HTML. The containing run record
owns its persistence version.

## Calibration And Normalization

Built-in duration, throughput, and native CPU metrics normalize automatically
against `cpuCalibration()`. Byte and count metrics remain raw. Use `rawMeasurement`
to opt out, or `calibratedMeasurement` to select representative reference workloads
and proportional or inverse scaling for other domains. `defineCalibrationResource`
supports custom workloads and ordinary resource dependencies. Calibration runs
before benchmark warmup and is cached within an execution context.

Budgets use reference-workload units: a proportional value is the measured value
divided by the local calibration median. Equivalent work can share one budget
across machines. Saved expectations retain that budget basis. Optional captures
from `overkill bench calibrate` change display units without changing the gate;
ordinary runs require no captured files. Performance adapters receive normalized
benchmark samples while persisted artifacts retain raw observations.

Results retain raw and normalized summaries, actual and reference calibration
samples, factors, machine metadata, and explicit measurement failures. Budget
intervals include calibration uncertainty and checkpoint spending. Comparisons
require compatible workload identities, versions, units, and execution arguments,
with independent, stationary observations. Normalized snapshots match across
machine classes. Portability depends on the reference representing the measured
work; calibration cannot remove arbitrary host interference.

Full baseline inventories detect stale calibration references. Baseline diff/apply
preview and remove them, preserving filtered, sharded, skipped and foreign scopes.
See the [benchmark guide](../../../source/packages/bench/readme.md#calibration-and-normalization)
for authoring, capture, persistence, and reporting behavior.

## Cold Imports And Timelines

`moduleMeasurement()` supplies cold-module imports in fresh processes, timing
the import after bootstrap and retaining startup separately. `timelineMeasurement`
opts an existing strategy into bounded harness/runtime events and authored
`sample.timeline.mark` and `sample.timeline.span` instrumentation. Both compose
with existing normalization and sampling. The package guide specifies their
interfaces, process ownership, clock domains, and retention behavior.

## External Process Benchmarking

Process strategies support Linux and macOS with a fresh owned process group per
warmup or measured invocation. Explicit exit, readiness, and interaction
checkpoints define the wall interval; teardown follows outside it. Pipe and PTY
output is bounded, with literal marker matching independent of retention.
Optional Node instrumentation reports child readings and its observation window.
Runner artifacts retain process observations for HTML case details.

External-process benchmarking includes:

- process spawning
- cwd isolation
- environment control
- stdout and stderr capture
- PTY-aware execution for CLI workflows
- prepare and cleanup commands that are not part of the timing window
- command-parameter scans and workload matrices
- repeated fresh-process execution for cold-start measurements

This is critical for real tool benchmarking and should not require ad hoc custom harnesses.

## Event Loop And Runtime Health

Some performance metrics describe the health of the runtime itself rather than the
throughput or latency of a specific workload. These apply to any JavaScript runtime -
Node servers, workers, and browser pages alike - and should be a first-class metric
family rather than something only the browser layer cares about.

Examples:

- event-loop lag / blocking duration
- GC pause counts and durations
- heap allocation pressure and resident size

These are emitted by the workload runtime (`perf_hooks` in Node, equivalent browser
APIs in a browser page) and recorded as additional metrics on the same benchmark run,
not as a separate benchmark shape.

## Browser And Frontend Performance Benchmarks

Browser-facing performance benchmarks should be considered an important
extension of the benchmark family, not a separate unrelated product.

Examples:

- frame pacing / jank
- FPS-related rendering smoothness
- first paint / first contentful paint style metrics
- interaction responsiveness
- bundle or output size budgets that influence page performance

### Body Placement And Collector Capabilities

The two browser modes are **Browser-executed** and **Host-driven browser
automation**. They describe the benchmark body's execution, not the metric
source. Keep body placement, measured target, collector owner, required
capabilities, and measurement endpoints separate in the resolved strategy.

| Workload                                          | Body placement                 | Measurement and collector                                                     |
| ------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------- |
| Browser function microbenchmark                   | Browser-executed               | Realm-local clock around the function; return readings after measurement      |
| Navigation/request budget                         | Host-driven browser automation | Controller drives navigation; supported network collector observes the target |
| Browser-local work with network/rendering metrics | Browser-executed               | Browser body plus host-owned protocol collectors, admitted before work begins |
| Locally timed function from a host journey        | Host-driven browser automation | Explicit browser-local measured operation; clock endpoints inside the browser |

A function microbenchmark is still in the benchmark family, never the microtest
family. In-browser execution does not preclude DevTools/BiDi collection. A
controller may provision and observe both modes. Conversely, host-driven
automation can cover both local function timing and app journeys, but timing
the host's `page.evaluate(...)` call measures transport/serialization as well.
Choose an explicit browser-local strategy when those costs must be excluded.
There is no automatic metric equivalence or silent strategy substitution.

One benchmark suite and file may contain cases with both body placements.
Use ordinary `benchmark`, `workload`, runtime wrappers, `sample.measure`,
`sample.cleanup`, budgets, and baselines. Runtime descriptors carry body-target
requirements; measurement strategies declare collector/target requirements.
The planner validates their composition per work item and separates incompatible
placement buckets. It does not change a body placement because a collector
happens to live on the host. This does not mix benchmark and integration
families in one profile or make a file a shared browser-session boundary.

The module graph must work in the declared collection and execution realms.
Keep a shared declaration module portable; use explicit module/export references
for incompatible host/browser implementations. No automatic closure extraction
or serialization is implied. Splitting files can improve readability, but is
required only where an actual module/lifecycle constraint makes inline mixing
incompatible. See [Browser Execution And Placement](../architecture/runtime-behavior.md#browser-execution-and-placement).

### Sampling And Measurement Admission

Use one sampling lifecycle across placements. Resources own browser/controller/
collector lifetimes; the shared benchmark engine owns warmup, samples, cleanup,
budgets, and outcomes. Extend the common measurement contract for asynchronous
collector readiness, start/stop, target markers, and finalization rather than
adding a second browser sampling loop. Ready acknowledgments precede measured
work. Retain warmup/measured phase and invocation identity for every reading.

The common collector API uses `prepare(context)`, `start(context)`,
`stop(context)`, and `finalize(context)`. Preparation registers allocation
release before acquisition can fail; finalization returns a reading envelope
with invocation, target, and completeness. Sync and async collector contracts
remain separate. Stop, finalization, and release share a fresh two-second
cleanup deadline per invocation. `withMeasurementTarget(target, strategy)`
binds explicit target clocks and cooldown/GC capabilities. Stable target
semantics and collector versions enter comparison identity; concrete instance
and document IDs remain attribution facts. Lifecycle evidence and raw sample
attachments retain these facts. Raw sample envelopes and saved performance
baselines start at version 1. Baselines include stable measurement comparison
identity; changing that identity requires an explicit baseline update.

Existing synchronous measurement regions retain their synchronous path; async
collector readiness must not add Promise boundaries inside a tight measured
loop. Cooldown probes and explicitly requested GC apply to the measured runtime,
not automatically to the Node host. Unsupported required target cooldown/GC
capabilities fail compatibility. Never replace browser GC or target settling
with a host-only operation or silently enable forced collection.

Each invocation has one preparation/readiness, measured interval, stopping,
and finalization sequence. If only some collectors become ready, do not start
the workload; clean up everything already acquired. Cancellation requests
stopping, then uses a separate bounded cleanup signal to stop/finalize all
started collectors exactly once, retaining the original error and cleanup
errors. Caller-owned resources keep their declared lifetime; a collector cannot
dispose a shared browser simply because its own readiness failed.

Finalize and attribute readings before aggregation. Late, duplicate, wrong-
document, or previous-invocation readings cannot populate the current sample.
Unknown ownership remains incomplete lifetime evidence, not a discarded bad
sample followed by a passing budget. Required collector failure invalidates the
measurement. Optional diagnostic unavailability is reported explicitly; cleanup
or transport failures still retain their infrastructure classification. No
unrequested diagnostic rerun replaces the original measured outcome.

Distinguish collector startup/shutdown wall time from the actual measured
interval. Browser-local timings use a realm-local clock; cross-clock metrics
require supported conversion/correlation with stated uncertainty. A returned
number without the requested provenance is not a replacement for the metric.
Required unavailable, incomplete, overflowed, or unattributable readings cannot
satisfy budgets. Readiness, control loss, and finalization failures remain
infrastructure evidence rather than fabricated zero samples.

Declare measured target scope, collector/tool version, endpoints, reset/cache
state, and instrumentation as semantic comparison identity. Keep concrete
session/process IDs and per-run completeness separate. Host CPU calibration
does not automatically normalize browser/remote-target timings merely because
a metric is named `durationMicroseconds`; browser measurements remain raw unless
an explicitly valid normalization model is chosen.

Mixed placement does not imply concurrent samples. Resolve isolation against
the actual browser/device/renderer/GPU/desktop owner and shared backend state.
Local worker count alone cannot establish remote target isolation. Existing
benchmark serial sampling, hedging restrictions, cleanup, and opt-in diagnostic
rerun policies apply to both modes. Heavier instrumentation defines a distinct
measured variant rather than silently replacing a lighter baseline.

### Package Ownership

- a dedicated package above `@overkill-dev/bench`:
    `@overkill-dev/browser-bench`
- browser-executed benchmark bodies or host-driven journeys through Playwright
    or another explicit browser controller
- with metric collection via browser APIs, WebDriver BiDi where it is
    sufficient, DevTools Protocol surfaces where deeper engine-specific
    metrics are needed, or Lighthouse-style analysis where appropriate

The package split should be:

- `@overkill-dev/bench` owns the generic workload, measurement, budgets,
    baseline, and reporting contracts
- `@overkill-dev/browser-bench` consumes shared browser resources and runtimes
    and owns page-flow measurement strategies, browser-specific metric
    collectors, and browser-specific artifact integration

Concept sketch for `@overkill-dev/browser-bench`:

- benchmark author uses ordinary `benchmark(...)` and `workload(...)` with
    browser resources/runtimes and a browser measurement strategy
- that workload may represent cold page load, route transition, typed
    interaction flow, or repeated render/update loop
- the package composes shared browser resources for the controlled runtime and
    page/session lifecycle around that workload
- metrics may come from portable browser surfaces first, with deeper
    engine-specific adapters layered where needed
- artifacts may include traces, screenshots, filmstrips, performance-event
    timelines, and raw metric dumps attached to the benchmark result
- budgets remain expressed through the shared benchmark model: explicit
    budgets for paint timing, interaction latency, jank, bundle weight, or
    other measured dimensions

This keeps browser benchmarking inside one benchmark family while still
giving it a real package boundary and room for browser-specific mechanics.

Authored workloads may create workers and measure startup-to-result or
worker-local computation without a dedicated worker execution placement.
Record those boundaries separately; main-thread round trips include messaging
and cannot stand in for computation-only measurements. Cross-realm timestamps
require explicit compatible clocks or conversion.

The benchmark layer should therefore be **adapter-agnostic** at the concept
level:

- prefer portable metric/event capabilities, including supported BiDi surfaces,
    where their semantics and coverage meet the requested measurement
- CDP where richer Chromium-specific performance metrics or tracing are
    required
- Lighthouse-style adapters where page-flow auditing is the better fit

The important conceptual point is that these are still **performance and process
usage** benchmarks. They belong in the benchmark family.

Relevant platform/tooling influences:

- WebDriver BiDi
- Chrome DevTools Protocol performance metrics
- Chrome DevTools performance analysis workflows
- Lighthouse user-flow / timespan style page-performance measurement

Browser action-to-result latency starts at the correlated browser input event
and ends at an explicitly authored DOM condition or application mark. This
measures application response, not physical pixel presentation. Host command
duration, including controller waiting and remote latency, and supported
rendering/presentation evidence remain separate metrics. If input timing cannot
be established, the application-latency metric is unavailable rather than
silently replaced by host timing.

Portable and explicitly engine-specific browser collectors are both supported
directions. Preserve their source, target, algorithm, and environment provenance.
Unsupported required metrics cannot satisfy their budgets.

### Browser Collector Catalog

Maintain adapters for these metric groups, with explicit browser/protocol/tool
compatibility rather than promising every metric on every target. Collector
location does not constrain the benchmark body's placement.

| Metric group                         | Source/capability                                                | Meaning and boundary                                                                                                                    |
| ------------------------------------ | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Function execution                   | Browser-local clock                                              | Local measured region; exclude result transport unless explicitly requested                                                             |
| User/application marks               | Supported browser timing APIs                                    | Named app intervals, with document/clock identity                                                                                       |
| Input and authored effect            | Correlated native input, browser events/marks/DOM condition      | Distinguish input responsiveness, final app result, and presentation                                                                    |
| Navigation and paint                 | Navigation/paint/LCP APIs or validated protocol collector        | Defined FP/FCP/LCP endpoint; document-scoped, not automatically reset by SPA routes                                                     |
| Resource timing                      | Browser resource entries                                         | Buffered resource observations with frame/cross-origin/completeness limits, not every network request                                   |
| Request accounting                   | Supported controller/protocol events                             | Starts/completions/failures/bytes/cache before an explicit endpoint; redirects/workers/SW and background traffic require declared scope |
| Main-thread and callback pacing      | Long-task/long-animation-frame observations, animation callbacks | Thresholded stalls and callback intervals, not direct physical/compositor frame counts                                                  |
| Rendering, CSS animations, scrolling | Supported native input, engine tracing/profiling                 | Layout/style/paint/compositing and movement/completion evidence with engine/window provenance                                           |
| Memory                               | Supported browser/engine/process collectors                      | Heap, page estimate, RSS, allocations, sampled peak, and endpoint delta are distinct quantities                                         |
| CPU                                  | Supported engine/process/worker attribution                      | Browser/renderer/worker scopes are distinct from Node harness CPU; shared-process totals do not establish exact worker use              |
| Named external audits                | Resource-owned audit integration                                 | Versioned findings/numeric observations, kept distinct from direct timings and field-user evidence                                      |

For network budgets choose an explicit endpoint such as FCP, finalized LCP, or
an app mark, and state whether requests must start or complete before it.
ResourceTiming and controller request accounting are different strategies.
Declare frames/workers/SW, redirects, cached responses, failures, buffer loss,
and cross-origin coverage. Harness/control traffic has its own role and cannot
silently become application request evidence. A required missing count is not
zero. Do not offer retired first-meaningful-paint terminology as a current
Lighthouse metric.

Do not equate DOM visibility or animation callbacks with pixels reaching a
display. CSS compositor animations may stay smooth while the main thread stalls;
animation completion does not prove smoothness. Record foreground/visibility,
refresh assumptions, and headed/headless state; do not assume a universal
16.67 ms frame interval. Touch/scroll input and active instrumentation belong
in measurement identity where they change the workload.

CPU/memory results retain actual target ownership, process sharing, method, and
sampling interval. Endpoint heap delta is not peak usage or allocation rate.
Do not silently enable forced GC or isolation headers to obtain a metric.
Unavailable supported-attempt data remains unavailable, with completeness
evidence; it does not become a low-usage result.

Browser benchmark workloads declare their retained/reset browser and application
state policy explicitly, using supplied presets where suitable. The state
policy participates in measurement identity. A fresh page alone does not imply
a cold context, process, cache, or backend.

Heavier diagnostic reruns after browser benchmark failures are opt-in. They
retain the original failed result and have separate measurement/attempt identity;
they do not replace the measured failure.

Sources:

- <https://www.w3.org/TR/webdriver-bidi/>
- <https://chromedevtools.github.io/devtools-protocol/tot/Performance/>
- <https://developer.chrome.com/docs/devtools/performance/overview>
- <https://www.w3.org/TR/resource-timing/>
- <https://www.w3.org/TR/long-animation-frames/>

## Baselines

Performance baselines are snapshot-like in workflow but stricter in meaning.

Useful stored data may include:

- machine metadata
- workload identity
- median and percentile thresholds
- calibration context
- exact metadata expectations
- range-based budget semantics
- benchmark shape (`cold-start`, `steady-state`, `external-process`, etc.)
- measurement strategy identity
- browser/runtime metadata for frontend benchmarks
- bundle-size budget metadata

## Reporting

Benchmark reports should be:

- readable in CI
- machine-readable for automation
- specific about the failing benchmark, workload, metric, and threshold
- explicit about whether results are raw, normalized, or not comparable
- clear about warmup, sample count, and process model

## Adopted Concepts

Overkill is deliberately borrowing selected benchmark concepts rather than
copying one existing benchmark ecosystem wholesale.

The benchmark model described here adopts ideas such as:

- grouped and parameterized workloads
- warmup / measurement phase separation
- explicit execution profiles for different benchmark shapes
- diagnoser-style secondary metrics beyond wall-clock runtime
- machine-readable benchmark results with machine metadata
- first-class external-process benchmarking

The attribution-heavy source list lives in [Research Landscape § Influences](../research/research-landscape.md#influences). This document
keeps only the product-level concepts that materially shape the benchmark
family.

Overkill should not copy all of these tools, but it should absorb their best
ideas into one coherent benchmark model.

## Influences

JMH provides the strongest reminder that a benchmark harness must actively help users avoid misleading results.

## Sources

- <https://github.com/openjdk/jmh>

## Retained Reporting Evidence

Benchmark runs attach versioned machine/process metadata to the final result.
Performance baseline reports retain actual and expected observations, the
existing adapter comparison outcome, proposed changes, completed writes, and
optional typed chart metrics. The reporter reads this evidence without rerunning
adapters or introducing comparison policy. Saved legacy reports remain readable.

`ChartedPerformanceBaselineAdapter.describeMetrics` receives the calibrated
actual observation and nullable existing expectation. Each declared metric has a
name, unit, raw or explicitly described normalized scale, nullable actual value,
and missing, point, or bounded-range reference. Values must be finite; ranges
require at least one ordered bound. Adapters receive normalized benchmark samples
and describe any additional transformation of other artifacts.
Presentation errors fail infrastructure reporting after valid baseline writes.
