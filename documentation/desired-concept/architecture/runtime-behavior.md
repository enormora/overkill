# Runtime Behavior

## Purpose

This document fills in the runtime-shaped concerns most existing concept
documentation names only in passing: console capture, exit codes, signal handling,
unhandled rejections, leaked Node resources, process budgets, parallelism semantics,
sharding, monorepo discovery, terminal capability detection, watch-mode
targeting.

It is meant to be normative rather than aspirational. Each section states
the default and names the override surface where one exists instead of
leaving important runtime behavior implicit.

This document does **not** define a special CI mode. The same invocation
should mean the same thing on a developer machine and in CI; workflow-
specific choices belong in explicit commands or explicit configuration,
not environment-driven runtime branches.

## Browser Execution And Placement

Browser support uses the existing engine and orchestration path. The two modes
name the authored body's placement, not separate engines or test families:

| Mode                           | Body owner       | Browser role                                                      |
| ------------------------------ | ---------------- | ----------------------------------------------------------------- |
| Browser-executed               | Browser document | Runs the body and authored assertion recorder through the harness |
| Host-driven browser automation | Execution host   | Runs the app or explicitly requested browser-local operations     |

The execution host may be local or remote. Both modes can use the same
controller-backed browser provisioning. Browser-executed bodies do not require
an application, advanced guards, native input, or DevTools simply to execute.
Those capabilities are composed only when requested by their resources/checks.
Browser correctness tests are integration tests. Browser benchmarks retain the
benchmark family; microtest/property bodies never run in browser runtimes.

Keep these parts of the resolved plan independent:

- body placement and its importable implementation;
- browser/app/extension target and resource ownership;
- collector owner, measured target, endpoints, and required capabilities;
- process supervision, resource isolation, concurrency, and remote assignment.

A host protocol collector can observe a browser-executed body. A host-driven
body can ask for a locally timed browser operation. Neither changes body
placement. Browser/protocol capabilities are validated requirements of the
chosen adapter and target, distinct from the closed permission enumeration
used by microtest runtime policy.

### Planning And Mixed Suites

Existing runtime descriptors carry body-target requirements into ordinary
collection and placement. Record one resolved placement per executable work
item. A suite is a logical hierarchy, not a promise that every child executes
in one realm, process, page, or remote session. Integration cases may mix the
two modes within an integration suite; benchmarks may do the same within a
benchmark suite. This does not permit mixing incompatible families in a profile.

Partition work units by compatible placement, runtime/resource identity,
workload, and family variant. File/group distribution cannot put incompatible
body targets into one indivisible execution unit. Mandatory sharing/ordering
requirements that cannot be satisfied together fail planning rather
than silently dropping isolation or moving a body. A file may produce multiple
units, while reporters preserve its logical hierarchy and work identities.
Affinity keys remain soft placement preferences and do not create mandatory
co-location or planning failures.

An in-process host executes locally owned work and supervises the browser
adapter; it does not put a browser document inside Node. Supervised processes
and worker pools own controller/harness work according to declared lifetimes.
Remote assignment must establish controller, harness/result, and app reachability
separately. Existing family restrictions on process models, retries, hedging,
and resource sharing still apply. Benchmark serialization applies to the actual
measured browser/device/renderer, not merely to the local worker count.

Freeze placement and implementation identity before dispatch. Executors verify
them during recollection along with exact selected work. Scheduling may change
the eligible lane/host, but cannot silently change body placement, collector
semantics, or the selected browser target. Retain placement in run facts,
artifacts, and reproduction data. See [Artifact Identity](./artifact-identity.md).

### Module Boundaries

Same-file mixed placement is supported when the collection graph and delivered
execution graphs are compatible with their declared realms. Selection does not
prevent a module's top-level imports from evaluating. A Node-only controller
import can break browser loading; a top-level DOM import can break default host
collection. Do not infer ownership by trying imports in several realms.

For incompatible graphs, compose the logical suite from explicit module/export
references whose implementations load only in their declared execution realm.
The references carry portable inputs, not captured closures or native handles.
Collection still happens in the declared collection environment: browser-free
by default, or the one explicitly designated collection browser. This does not
introduce per-target discovery or silently merge independently generated catalogs.
Definitions must expose enough metadata there to freeze all selected work.

No automatic closure extraction, implicit serialization, or universal ban on
mixed files is part of the contract. Separating modules is recommended when
dependencies or lifecycle differ, not merely because two modes share a suite.

### Document Lifetime

Browser-executed bodies are bound to their execution document. An attempt whose
document navigates away, closes or crashes before it replies ends as `crashed`
with a `crash` error that names the test. So does an attempt whose reply is
invalid, too large, or meant for another test or attempt. Such an attempt is not
retried. Host-owned resource cleanup still runs, and an error during that cleanup
is added to a failure of the page instead of replacing it. Cleanup within the
destroyed document cannot be promised. Host-driven bodies handle app
navigation/reload journeys. Stale document events cannot complete another attempt
or authorize replay of input commands.

### One Test At A Time In A Page

A page runs one test at a time. Starting a second one while a test is running
is rejected before its body starts.

Browsers do not reveal which test caused an uncaught error. It belongs to the
running test only when no other attempt ever ran in that document. The error then
ends the test as crashed, and the document accepts no further tests. In a
document that already ran an attempt, the error is reported without an owner
and leaves the running test's verdict unchanged.

The host cannot see handles or promises inside a page. A run with
Browser-executed bodies reports its leak checks as unavailable.

Host-only resources, such as a local HTTP service or a temporary directory, can
be defined in a page. Acquiring one there fails with an error that names the
resource and the host realm.

### Browser Channels And Remote Evidence

Validate three independent routes before affected work: controller commands,
harness/results, and app/assets/APIs. A working control socket does not prove
that a remote browser can reach the local harness or scenario server. Publish
browser-reachable addresses through resources and reuse provider/tunnel
implementations rather than making bind addresses part of app configuration.

A loaded application does not prove that its traffic used the client tunnel.
Verify which process opens the connection. With Playwright, `run-server` tunnels
application traffic for Chromium and Firefox, while `launchServer` does not.
A guard proxy is contacted from the browser host, so it must be reachable there.
The [browser capability proofs](../research/browser-capability-proofs.md#remote-sessions)
cover a separate process on one machine; separate machines are not validated.

Fence messages by run, assignment, session, target/document, work, and attempt;
benchmark evidence also names phase/invocation. Use explicit message sequence/
completion identity so duplicate or stale messages cannot complete another
attempt. Reject frozen catalog/module/build drift. Validate and bound payloads
before ordinary engine/reporting delivery; native handles and callback closures
do not cross this channel.

Disconnection cannot imply success, authorize replay of input/navigation, or
silently switch to observation-only. Reconnection is usable only where a
validated sequence/completeness contract preserves required evidence and the
original deadlines; never retry side-effecting commands merely because their
acknowledgment is missing. Otherwise report infrastructure/incomplete affected
work and retire owned sessions with bounded cleanup. Preserve last received
evidence and errors. Generic shard merging cannot repair missing channel events.

## Console Output Capture

Tests routinely call `console.log`, `console.error`, `process.stdout.write`.
The runner must decide what happens to that output.

Default policy:

- owned-boundary runs may capture stdout and stderr writes from inside a
    test body and attribute them to the running test
- same-process runs should not promise universal transparent capture of
    every stdout/stderr write path
- captured output is preserved as a structured failure artifact (see
    [Failure Artifacts](../authoring/failure-artifacts.md)); the current
    runner-facing payload uses JSON-safe UTF-8 text with byte length,
    capture time, stream, and truncation metadata
- in the default reporter, captured output is **suppressed** for passing
    tests and **printed** for failing tests immediately after the failure
    summary
- capture has a default cap (e.g. 1 MiB per test) beyond which output is
    truncated with a marker; the cap is configurable

Override surfaces:

- `--no-capture` - pass stdout and stderr through live for capture-capable
    profiles instead of creating captured-output artifacts
- instrumented profiles may observe `console.*` through Node diagnostics
    channels even in same-process runs
- per-test control `{ capture: 'live' }` - opt out for one capture-capable
    test or subtree
- reporter-level configuration, such as `createLineReporter({ verbose: true })`,
    chooses to print captured output for passing tests as well

There is no first-party project config field for capture mode. Capture is
either run-level intent or authored controls on capture-capable tests.
Microtest profiles reject `--no-capture` and reject authored capture controls;
capture mode never grants permission to write console or raw process output
inside a strict microtest boundary.

When strict console diagnostics are enabled, `console.*` is a runtime policy
violation. It is reported as a runner error with `runtime-policy` subtype and
the same attribution rules as other out-of-band runtime events. A reporter must
be able to say which active test emitted the denied console call, or that
attribution is unknown.

Capture must respect orderings within a test. Captured chunks are timestamped
at capture time so reporters can render them interleaved with assertion
events.

Important distinction:

- boundary capture is the preferred default when the runner owns the worker
    or subprocess
- same-process console observability may use Node diagnostics channels in
    modern Node
- arbitrary raw `process.stdout.write(...)` observation still requires
    stronger interception if a profile wants it

## CLI Surface

The full CLI reference (subcommands, flags, and their canonical homes)
lives in [`cli.md`](../reference/cli.md). Behavior of CLI options that bind
specifically to runtime concerns - parallelism, watch mode, debug,
sharding - is documented in this doc; [CLI Reference](../reference/cli.md) cross-links into it.
Selection itself is annotation-driven: tags are a first-class annotation
field, and tag filtering happens through `--filter` expressions such as
`tag=fast` or `!tag=flaky` (see [Test Data And Selection](./test-data-and-selection.md)).

## Runtime Selection

Runtime matrices expand during planning before resource acquisition. Runtime
selection then filters the planned cases by public runtime keys, variant ids,
and dimensions.

Runtime composition allows one planned case to contain multiple runtime
matrices. Planning expands the selected variants as a Cartesian product, with
each matrix name as a public runtime key and each variant object key as a stable
variant id. Leaf runtimes contribute one fixed runtime identity.

Programmatic filters should include:

- `runtime(name)`: match planned cases that include a public runtime key
- `runtimeVariant(name, variantId)`: match a matrix variant id
- `runtimeDimension(name, dimensionName, value)`: match a runtime dimension
- `runtimeScenario(name, scenarioName, value)`: match a resolved runner-visible scenario binding

The CLI exposes the common cases through repeated `--runtime` flags:

```sh
overkill run --runtime browser
overkill run --runtime browser:chromium
overkill run --runtime browser.engine=chromium --runtime app
```

Repeated runtime selectors combine with AND and compose with `--filter`.
Selectors match public runtime keys, not inner runtime names reused inside a
matrix. Filtering happens before acquisition, so unselected matrix variants and
filtered cases do not start resources.

Scenario filters are programmatic. Runtime CLI sugar does not currently encode
scenario bindings.

## Exit Codes And `process.exit`

Default exit codes for the `overkill` CLI:

| Outcome                              | Exit code |
| ------------------------------------ | --------- |
| All tests pass and no runner errors  | 0         |
| At least one test failed (assertion) | 1         |
| At least one runner error            | 2         |
| Configuration / argument error       | 3         |
| No tests collected                   | 4         |
| At least one process exhaustion      | 5         |
| Runner crashed (internal bug)        | 70        |

When multiple completed-run outcomes apply, the most specific non-zero code
wins in this order: process exhaustion, runner error, no tests collected,
test failure. Process exhaustion is checked before generic runner errors
because `process-exhaustion` is also a runner error subtype.

When a runner, configuration, or argument error has a cause, its message states
the reason. Reasons from nested causes follow in order, for example
`Failed to load test module: users.test.ts: Setup failed: database is offline`.

Before exiting, the binary writes command-line fallback diagnostics to
`stderr`. `@overkill-dev/run` returns diagnostics for runner errors that were
not delivered to any configured terminal-capable reporter callback during the
tracked CLI run. A terminal-capable reporter is one whose effective sink
declarations include `stdout-*` or `stderr-*`. Raw terminal reporters are
counted as delivered when their callback succeeds because their writes are
opaque to the dispatcher. Fallback diagnostics do not create a separate outcome
category; they use the same non-zero exit code the underlying error would
already require.

Premature process termination is a runner-level failure. Supervised execution
requires a valid completion result; exit code zero does not establish success.
The parent records exit code, signal, and affected attempts without claiming to
know which process method caused termination. Interrupted attempts are `crashed`.

In-process execution observes the native `exit` event while restricted work is
unfinished. It reports synchronously and changes a successful exit status to
`1`, preserving nonzero status. It cannot stop termination, return a result, or
reliably report aborts. Node permissions do not prevent `process.exit()`.

Overkill never monkey-patches process methods. See
[Microtests And Capabilities](../authoring/microtests-and-capabilities.md) for
native observation, IPC validation, and the one-second terminal shutdown limit.

A test profile may opt out of capture-on-exit if the SUT genuinely needs to
test process-exit behavior; that test should run in an isolated subprocess
where `process.exit` is observable as the subprocess exit code.

## Environment Variables

`process.env` is shared mutable process state. Direct mutation inside a test
body makes same-process tests order-dependent, especially under concurrent
execution. Overkill should treat ambient environment mutation as invalid in
microtests and controlled in higher-layer profiles.

Default policy:

- tests may read `process.env`
- microtests must not assign to or delete from `process.env` during execution
- supervised collection permits deleting only keys that were absent at child
    launch and have never been assigned in that child
- integration-style tests that need environment changes should use an
    environment resource or per-worker process configuration
- environment resources must restore previous values when their scope ends

This is intentionally separate from the capability enumeration. Node's
permission model does not govern `process.env`, and Overkill can enforce this
as runtime state policy even before capability-restricted execution exists.

## Zero-Test Runs

A run that collects zero tests is a **failure** by default. This catches
typos in patterns, broken filters, and accidentally-empty test sets.

There is no general `allowEmpty` escape hatch. Keep known workflow outcomes
distinct: an empty shard succeeds with `planStatus: 'empty-shard'`; a readable
`--last-failed` history with no matching cases succeeds as a recorded
`empty-selection`. Ordinary no-match discovery/filter mistakes still fail.
See [Run Counts](./run-counts.md#summaryplanned) and
[Compact History](./reproducibility.md#compact-history) for those explicit workflows.

## Unhandled Rejections And Uncaught Exceptions

Async failures are messy. The runner's policy:

- any unhandled rejection or uncaught exception emitted **during** a
    test's `run` is attributed to that test as a **runner error** (see
    [Failure Artifacts](../authoring/failure-artifacts.md)) and aborts the
    current execution boundary
- any such error after the last test has finished but before the run
    completes is attributed to the run itself
- async work that was created by a finished test but fires after that test
    ended is reported as `attribution-drift`, with the original test identity
    preserved in the cause rather than blamed as an active failure
- any such error from the runner's own machinery is a runner crash

Detection uses `process.on('unhandledRejection')` and
`process.on('uncaughtException')` plus a per-test correlation via
`AsyncLocalStorage` (see [Platform-First Implementation Notes](./platform-first-implementation-notes.md)). The
hooks are installed for every owned execution boundary: local collection,
in-process execution, supervised children, worker-pool host processes, and
worker-pool workers. The runner records the hook failure first, marks active
cases in that boundary as `crashed`, and then emits the usual terminal
events/results without relying on raw process output. A late
`rejectionHandled` event does not retract a recorded hook failure.

Tests that intend to test rejection paths use the assertion library's
explicit support (`scope.assert.rejects(() => promiseReturningCall(), { message: /expected/ })`)
rather than relying on the global hooks.

## Signal Handling And Cancellation

`SIGINT` (Ctrl-C) and `SIGTERM` policy:

- first signal: graceful cancellation. The runner emits an `AbortSignal`
    at the run scope. Each running test sees its `AbortSignal` flip; tests
    are expected to respect it. Reporters flush partial results.
    Resources are disposed in reverse acquisition order.
- second signal within 5 seconds: hard termination. Workers are killed.
    Partial results are flushed if reachable, otherwise the run exits
    with a runner-error result.
- third signal: immediate `process.exit(130)`.

Cancellation propagates via `AbortController` chains, in keeping with
[Platform-First Implementation Notes](./platform-first-implementation-notes.md). Tests that ignore the abort
signal cannot be force-killed in-process; supervised profiles can kill the
worker (see [Microtests And Capabilities § Hang Detection And Forced Termination](../authoring/microtests-and-capabilities.md#hang-detection-and-forced-termination)).

Programmatic `run` and `runWithReporterDelivery` additionally accept
`RunInvocationOptions` with an explicit nullable `signal` alongside timing.
Non-null signals require a supervised test profile and request hard interruption
of its owned child, rather than the graceful CLI signal sequence above.
The runner terminates and awaits child shutdown, preserves completed results
and earlier diagnostics, and records an unattributed `crash` runner error.
Interrupted active cases are crashed. Pre-aborted invocations start no child
and import no tests; abort after child shutdown has no effect. Hard interruption
cannot guarantee child-side scope cleanup. Cancellation signals remain outside
serialized requests, policy, facts, and IPC data.

## Process Crash Handling

When a worker process dies mid-test (segfault, OOM, native-addon crash):

- the test that was running is recorded as a runner error with an
    explicit `crash` cause
- tests already enqueued to that worker are reassigned to other workers
- the worker is replaced from the pool
- if crashes exceed a budget (default 3 within a run), the run aborts
    with a runner error to prevent infinite-replay loops

The crash report includes the captured output, the worker's exit signal,
core-dump pointer where available, and the test identity that was active.
This complements [Microtests And Capabilities](../authoring/microtests-and-capabilities.md)'s discussion of crash-
only supervision.

## Leftover Child Processes

A test must end the child processes it starts. It can pass `scope.signal` to
them, or start them in a resource whose `dispose` ends them.

- after a test and its per-case resources finish, a child process that the test
    started and that still keeps the worker alive is killed. The test gets the
    verdict `runtime-policy`, and the error names the command. Other tests
    continue
- a child of a resource belongs to the resource until its disposal. If it is
    still running then, the test that disposed the resource is responsible
- a child released with `unref()` may outlive its test, because tools such as
    bundlers keep a helper process for later calls
- when a worker ends for any reason, including a hard timeout, every child
    process it started is killed, whether released with `unref()` or not
- a child that cannot be killed stops the run, since later results are no longer
    trustworthy

Killing a child process never hides the failure. Ownership covers processes the
worker starts directly through `node:child_process`. Their own children receive
no signal.

## Process Budgets

Process usage measurement observes how much process memory and runtime state a
run used. Process budgets are thresholds over that data. They are part of
runtime policy, not benchmark budgets: a benchmark asks "how much did this
workload use?", while a process budget asks "did this test exceed the ceiling
for this profile?"

Process usage is distinct from runner timing. Process usage answers "how
much memory or runtime state was used?", while [Run Timings](./run-timings.md)
answers "where did wall time go during orchestration and execution?"

Resources are acquired dependencies with a lifecycle. Process usage measures
the executing Node processes. Active-resource metrics describe Node runtime
resources from `process.getActiveResourcesInfo()`, not acquired dependencies.

Overkill uses Node runtime APIs first. The default implementation should not
shell out to `ps`, read `/proc`, install native addons, or require cgroup
management. Useful built-ins include:

- `node:child_process` for disposable supervised workers
- `process.memoryUsage.rss()` for cheap resident-memory samples
- `process.resourceUsage()` for completion-time process usage
- `process.constrainedMemory()` to derive defaults from host or container
    constraints when Node can see them
- `process.getActiveResourcesInfo()` for active-resource diagnostics
- `node:v8` heap statistics for JavaScript heap context
- `process.report` and `--report-on-fatalerror` for fatal diagnostic reports
- V8 memory flags such as `--max-old-space-size` for child process heap
    ceilings

### Metrics

First-party process budgets should start with metrics Node can observe or
influence portably:

- `javaScriptEngineHeapBytes` checked by a child process heap ceiling and
    telemetry
- `residentSetBytes` sampled with `process.memoryUsage.rss()` while the worker
    event loop can run
- `residentSetGrowthBytesPerSecond` derived from consecutive resident-set
    samples
- `activeResourceCount` and `activeResourceTypes` from
    `process.getActiveResourcesInfo()`
- `libuvHandleCount` from diagnostic reports when available

Avoid calling any of these `allocationRate`. With Node APIs alone, Overkill
can measure resident growth and heap pressure, not total allocator churn.

Open file descriptor budgets are Node-first but not universal. In strict
microtests, filesystem writes and most accidental file access are already
blocked by the capability profile. In profiles that allow file access,
Overkill may count file resources it owns or observes through Node handle
diagnostics, but it should not claim a complete cross-platform descriptor
count unless Node exposes one.

### In-Process Microtests

An `in-process` microtest profile has no parent process or sidecar that can
outlive the test body. Therefore:

- assertion value serialization and diff construction are always bounded
- active test identity is emitted before the body starts
- run-level process usage may be sampled between turns of the event loop when
    explicitly enabled
- post-test heap, resident set, and active-resource deltas may be reported in
    verbose or debug output
- configured process budgets are enforced on a best-effort basis when
    measurement is enabled

Single-process microtests do not produce a hard `process-exhausted` kill
for a CPU-bound loop or a synchronous allocation that prevents the event loop
from reaching the sampler. If the process dies, the last streamed active test
identity is useful evidence, but the runner process may not survive to turn it
into a complete `RunResult`.

When an `in-process` microtest profile configures process budgets, orchestration
checks sampled usage while the event loop can run and checks the final usage
snapshot after the run. A final-only breach is reported as a post-test
diagnostic because the active test can no longer be attributed reliably.

### Supervised Execution

Microtest profiles with `execution.processModel: 'supervised-process'` and
other owned-boundary profiles enforce process budgets through disposable
child processes:

- the parent assigns one active case to a worker at a time
- the worker sends an `active-case` event before evaluating the body
- the worker streams process usage samples while its event loop can run
- the parent records the latest active `CaseId`, file, and display name
- the parent kills the child with `process.kill(pid, 'SIGKILL')` when a
    streamed sample breaches policy
- the parent replaces the worker and records the active case with verdict
    `process-exhausted`

For JavaScript heap pressure, the worker is also spawned with a V8 heap limit
derived from the budget. This helps catch cases where allocation outruns the
sampler but stays inside the V8 heap. The parent still owns attribution
because it already recorded the active case before the body started.

Node-only enforcement is not a perfect host-level memory sandbox. A native
addon, external-memory allocation, or platform behavior that escapes V8 heap
limits can still outrun in-process telemetry. Overkill should state the
enforcement mode in the failure artifact:

- `v8-heap-limit` for a child process killed or aborted by V8 heap pressure
- `sampled` for a parent decision based on worker telemetry
- `post-test-diagnostic` for single-process or completion-only evidence

### Reporting

A process budget breach is neither an assertion failure nor a timeout. It is
reported as:

- test verdict `process-exhausted`
- runner error subtype `process-exhaustion`
- a `ProcessExhaustion` artifact containing the metric, budget, observed
    value, enforcement mode, sampling interval, worker id, and active case

The default human message names the test file, test title, metric, budget,
observed peak, and enforcement mode. Verbose mode may report peak process
usage even when no budget was exceeded, so growth is visible before it becomes
a ceiling.

## Leaked Promises, Timers, And Handles

Detection:

- single-process execution can compare active resource type snapshots before
    and after a test, using supported Node runtime introspection
- AsyncLocalStorage-instrumented Promise tracking flags unconsumed pending
    Promises whose parent test has completed
- serial execution can attribute active-resource growth to the current case
- concurrent execution can still attribute Promise leaks to a case, but
    active-resource growth is reported at run level because multiple cases may
    overlap

Exclude infrastructure resources only with positive ownership evidence. Native
timer reference state can establish an active infrastructure timer; its allowance
must not hide a test timer of the same type. Resource-type snapshots do not
identify arbitrary handles. Growth that could belong to infrastructure remains
a run-level error when ownership cannot be established safely.

After the test body returns or throws, the runner aborts `scope.signal`, runs
registered `scope.cleanup(...)` callbacks, drains one microtask checkpoint,
and then validates declared in-flight tasks and observed leaks.

If an observable fatal error or timeout ends an in-process attempt while its
body is still pending, the runner closes the scope and awaits registered cleanup
without waiting for that body. Cleanup runs once under the original attempt's
policy. Later body settlement cannot repeat cleanup or change delivered results.
Closed scopes reject new cleanup callbacks and in-flight tasks. Native process
termination may prevent cleanup entirely.

Resource growth from a closed, foreign, or unknown attempt remains a run-level
error, even during serial execution. It cannot be attributed to the current case
merely because both allocations have the same native resource type.

Leak diagnostics are reported as runner errors with subtype `runtime-policy`.
A case-attributed leak gives that case verdict `runtime-policy`; a run-level
leak remains attached to the run. This is the leak-vs-hang split named in
[Microtests And Capabilities](../authoring/microtests-and-capabilities.md):
leaks complete and are diagnosable, while hangs require timeout policy.

`RunResult.leakDiagnostics` states for pending promises and active resources
whether the run checked them, or why it could not. A run without leak errors is
leak-free only where the check is `observed`. A merged run is `observed` only if
every part that ran tests observed it. Browser pages can check neither. A process
that ended early did not report its checks, so they are unavailable too.

## Timeouts

Tests have two timeout layers: a **soft timeout** that the test body
sees as an aborted `AbortSignal` (cooperative cancellation), and a
**hard timeout** that the runner uses to kill or abandon a wedged
worker (only available in supervised profiles).

Defaults by family:

| Test family   | Soft timeout                      | Hard timeout                                                  |
| ------------- | --------------------------------- | ------------------------------------------------------------- |
| `microtest`   | 0.5 s                             | 1 s when supervised; not enforceable for CPU-bound in-process |
| `integration` | 5 s                               | 7 s when the profile owns a worker or process boundary        |
| `property`    | 1 s                               | 2 s when supervised                                           |
| `benchmark`   | 40 s                              | 60 s; explicit profiles may lower both limits                 |
| `type-test`   | family preparation/check deadline | requires a terminable compiler boundary                       |

The type-test family does not invoke case bodies, so its deadlines cover compiler
preparation and checking rather than an `AbortSignal` passed into a body. Family
definitions declare supported timeout behavior; in-process cancellation cannot
guarantee interruption of synchronous compiler work.

Rationale for the tight numbers: tests should be categorised
correctly. A microtest that needs more than 500 ms is misclassified;
an integration test that needs more than 5 s is doing real
network I/O it should not be doing. The hard timeouts on supervised
profiles give just enough headroom (~30–40% of soft) for
`AbortSignal`-aware cleanup to actually run before the watchdog kills
the worker.

Override surfaces:

- per-test control: `{ timeoutMilliseconds: 500 }` shortens the soft
    timeout for one test (cannot extend past the profile's soft timeout)
- profile configuration overrides set the soft and hard defaults for the
    whole run

Soft-timeout mechanics:

- the timeout starts after the executor admits the case and reports its start,
    immediately before the body attempt; time spent waiting for a concurrency
    slot is excluded from both timeout and duration
- the test receives an `AbortSignal` linked to the run scope plus a
    per-test deadline; firing the signal is the runner's first
    cancellation step
- elapsed monotonic time is checked after the body settles, so a synchronous
    body that blocks timer delivery still fails when it reaches its deadline
- a test body that does not respect the signal continues running
    until the hard timeout fires (when available) or the worker is
    abandoned at run completion
- a test that exceeds the soft deadline is a **test failure**, not a
    runner error: the outcome is `fail` with a synthetic `FailedCheck`
    summarising `"exceeded soft timeout <deadline>"`. CI gates
    uniformly on test failures (exit code 1). The runner is never the
    culprit for a slow test - using a slow endpoint or doing extensive
    I/O in a profile that should not is a test-author error.

Hard-timeout mechanics:

- only available in profiles that own a worker or subprocess
    boundary (supervised microtests, integration runs with workers,
    benchmark execution, or resource-backed simulation runs)
- the boundary watchdog tracks the earliest deadline among active cases and
    is rescheduled as cases start and finish
- while no case is active, the collection timeout applies instead: before the
    first case, between cases, and after the last case until the result arrives.
    This work grows with the number of selected cases, so a limit meant for one
    case does not fit
- both limits apply to every test family, in supervised processes and worker
    pools. Supervised analysis keeps its single hard deadline from assignment
- a separate pool task that disposes shared resources is limited by the
    collection timeout. One that sets them up also loads the test files, so it
    gets the collection timeout plus the hard timeout
- the watchdog terminates the worker when a deadline is reached; active
    tests are recorded as `crashed`
- crash-budget rules (`Process Crash Handling`) apply

In-process modes intentionally lack hard termination - see
[Microtests And Capabilities § Hang Detection And Forced Termination](../authoring/microtests-and-capabilities.md#hang-detection-and-forced-termination) for the rationale and supervised-profile alternative.

## Test Debug Mode

Debug mode is the opt-in switch that keeps per-test diagnostic data
(timeline, handle events, module loads, heap snapshots, active-handle
deltas) and emits it as a structured artifact regardless of outcome.
Activation is always explicit (`--debug` or `--debug-scope`) and never affects
the verdict.

The full specification covers activation, `TestDebugArtifact` shape, storage,
reporter interaction, overhead, retry/replay behavior, and the
interpretation patterns the artifact surfaces, and lives in
[Test Debug Mode](../authoring/debug-mode.md).

## Process Model And Scheduling

Execution has separate axes for process boundary, worker lifecycle, work
distribution, assignment policy, and in-worker scheduling.

`processModel` describes the boundary:

| Process model        | Description                                    | Families                                 |
| -------------------- | ---------------------------------------------- | ---------------------------------------- |
| `in-process`         | The runner process executes the selected plan  | `microtest`, `property`                  |
| `supervised-process` | A parent process supervises a disposable child | `microtest`, `property`, `integration`   |
| `worker-pool`        | N bounded executor slots run assigned work     | `integration`, browser-oriented profiles |

`runIfMain(...)` preserves this boundary. Direct-file invocation is an input
mode, not a process model.

`worker-per-file` is not a process model. It is a resolved execution shape:

```ts
{
    processModel: 'worker-pool',
    workerLifecycle: 'fresh-worker-per-unit',
    workDistribution: { mode: 'file' }
}
```

The same mechanism can express worker-per-case or worker-per-group by changing
the work distribution. `worker-pool` means Overkill owns bounded executor
capacity. It does not imply that a worker is reused.

`hostProcess` is also not a process model. It is a resolved execution shape for
worker-pool runs where the runner inserts one supervised host process between
the coordinator and the worker-thread pool:

```ts
{
    processModel: 'worker-pool',
    hostProcess: {
        kind: 'child',
        reasons: [ 'node-arguments' ],
        nodeArguments: [ '--expose-gc' ]
    }
}
```

The public profile still says `processModel: 'worker-pool'`. `hostProcess:
{ kind: 'direct' }` means the coordinator owns the worker-thread pool directly.
`hostProcess: { kind: 'child', nodeArguments }` means planning inserts the
supervised host process. Empty `nodeArguments` is still meaningful when the run
needs host-level isolation without Node flags. This is a generic runner shape,
not a benchmark-only mechanism. It is useful for benchmarks, profiling,
debugging, and other supervised worker-pool runs that need process flags
without applying those flags to the parent coordinator.

`hostProcess` does not make worker-thread execution process-fatal-safe. A
native abort, process out-of-memory failure, or forced process exit still takes
down the hosted pool process. The benefit is containment away from the
coordinator plus a place to pass host-level flags, gather host-level metadata,
and restart or dispose the whole hosted pool according to runner policy.

For the Node substrate, `worker-pool` uses worker threads. The coordinator
stays in the runner process, collection happens once in a worker thread, and
execution workers re-import assigned files to recover executable test bodies.
Collection output belongs to the authoritative collection worker; bootstrap
output from execution re-imports is suppressed so collection logs are not
duplicated.

Worker-thread pools can account for per-worker JavaScript heap and active
process usage samples, but resident set size is process-wide in Node. RSS budgets
therefore apply to the aggregate pool process and are attributed to all active
cases when the sample cannot identify a single owner.

Worker-thread failures, termination, and hard timeouts are recoverable at the
worker-task boundary. Process-fatal failures such as native aborts or whole
process OOMs are not recoverable inside a parent-hosted worker-thread pool;
use `supervised-process` when process-fatal containment is required.

`workerLifecycle` describes what happens after a worker finishes one
assigned work unit:

| Worker lifecycle        | Description                                  |
| ----------------------- | -------------------------------------------- |
| `reuse`                 | The worker may receive another work unit     |
| `fresh-worker-per-unit` | The worker exits after exactly one work unit |

`workDistribution` describes how selected work is packed before placement:

| Work distribution | Description                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `file`            | One unit per source file within each compatible placement/runtime/workload/family-variant partition |
| `case`            | One unit per selected executable case within its resolved partition                                 |
| `group`           | Named file-set groups decide the initial shape within compatible partitions                         |

Resource scopes lower into lifecycle and placement constraints before work
units are assigned:

| Resource scope      | Lifetime boundary                       | Placement effect                                     |
| ------------------- | --------------------------------------- | ---------------------------------------------------- |
| `per-run`           | One owner for the selected run          | Does not force all work onto one worker              |
| `per-file`          | One owner for each source file          | Keeps cases for that file on one logical worker lane |
| `per-suite`         | One owner for each file plus suite path | Keeps that suite branch on one logical worker lane   |
| `per-case`          | One owner for one case                  | No sharing placement requirement by itself           |
| `shared-per-worker` | One owner for one executor worker       | Keeps reuse local to a worker                        |

`per-run` resources require explicit handle projection because the owner may
live outside the consumer execution context. `per-file` and `per-suite`
resources may use the same projection hooks when ownership and consumption
cross a worker or process boundary. Local `per-case` and `shared-per-worker`
resources inject their acquired handle directly.

Execution requirements add scheduling pressure:

- `serial` and `exclusive-resource` pin matching work to one logical lane
- `single-worker` pins matching work to one logical lane without implying
    serial in-case execution
- `capacity-weight` contributes to lane load balancing
- `affinity-key` is a soft placement preference after required spreading and
    load balancing
- `fault-domain` spreads matching work across lanes where possible
- `startup-budget-milliseconds` is budget metadata for acquisition policy

Resource lowering does not change work-unit granularity. If a file or group
unit contains work with a `serial` or `exclusive-resource` requirement, the
whole containing unit resolves to serial scheduling. Other units remain
eligible for parallel lanes. When every selected unit shares one serial or
single-worker key, the worker-pool executor count resolves to one lane even if
automatic sizing, `execution.maxWorkers`, or `--workers` allowed more.

Logical lane assignment is the scheduler contract. Worker-pool profiles that
reuse workers should map a logical lane to a stable executor while work needing
that lane remains live; fresh-worker profiles may satisfy the same placement
by controlling which unit gets a fresh executor.

`scheduling` describes how cases are started inside an executor or
indivisible group:

| Scheduling   | Description                                                       |
| ------------ | ----------------------------------------------------------------- |
| `concurrent` | Admitted tests' async work may interleave through a sliding limit |
| `serial`     | One selected case runs at a time                                  |

`execution.maxConcurrency` controls the concurrent admission limit per
executor. It defaults to `5`. A completed case immediately frees its slot for
the next queued case. Set it to `'unlimited'` to admit every selected case
without a bound. With a worker pool, the maximum number of active cases is the
number of active executors multiplied by this per-executor limit.

Default ordinary microtests use `supervised-process` with `concurrent`
scheduling. `in-process` remains available for deliberately cheaper local
profiles.

Rationale for the microtest default:

- microtests should surface accidental coupling early; a concurrent
    default is better at exposing hidden dependence on ambient global state,
    fake timers, console ordering assumptions, and resource ownership leaks
- supervised execution gives crash and hard-timeout attribution while
    concurrent scheduling still allows unrelated async work to overlap
- strict serialization remains useful, but it is a debugging and
    determinism tool rather than the default shape for the suite
- tests that genuinely require serialization should declare it through
    resources or a serial profile, rather than relying on an implicitly
    serialized suite

Selection rules:

- the runner profile names default process model and scheduling
- resource execution requirements ([Higher Test Layers § Resource Factories](../authoring/higher-test-layers.md#1-resource-factories-as-the-main-higher-layer-primitive)) can
    upgrade the execution plan, for example exclusive resource forces serialization within
    its scope)
- programmatic microtest requests may strengthen scheduling with
    `execution: { mode: 'serial' }`; `mode: 'profile-default'` retains the
    configured scheduling
- the serial override preserves the configured process model, capabilities,
    process usage policy, and timeouts; it is rejected for other test families before
    discovery
- resolved request intent records the override separately from the unchanged
    profile; `RunFacts.execution.scheduling` records the effective scheduling

Grouped distribution requires named profile file sets (see
[Configuration § Recommended File Story](./configuration.md#recommended-file-story)).
A group references one or more file-set names and may override
granularity, scheduling, order, and worker lifecycle for that group.

Default group behavior is intentionally conservative:

- `granularity: 'group'` makes one indivisible unit per group within each
    compatible body-placement/runtime/workload/family-variant partition;
    mandatory sharing/ordering requirements that prevent this partitioning fail
    compatibility rather than merge incompatible targets
- `scheduling: 'profile-default'` means concurrent profiles still run cases
    concurrently inside the group unless the group opts into serial execution
- `order: 'profile-default'` means the profile's run order still applies
- `workerLifecycle: 'profile-default'` means sensitive groups can opt into
    fresh workers without forcing that lifecycle onto unrelated work
- `unmatched: 'reject'` means a grouped distribution must account for every
    selected file set unless it explicitly opts into `unmatched: 'file'`

Groups affect placement only. They do not create a new test identity and do
not add a selection/filter dimension. Resolved `WorkUnit`s record the concrete
order, scheduling, and worker lifecycle used for execution. Group-local order
may reorder that group's units or in-unit work, but the selected profile order
still owns the global placement slots.

## Execution Order

Execution order is a scheduling concern, not a property of source-file
layout. The default scheduler is **seeded random order**:

- after collection, annotation and control propagation, filtering, work-unit construction,
    and sharding, selected work units are ordered by a recorded seed
- if the user does not pass `--seed <value>`, the runner chooses one,
    prints it through first-party human reporters, and writes it into
    `RunFacts` and the final `RunRecord`
- rerunning with the same seed and the same selected work-unit set reproduces
    the same order
- resources or execution constraints may force local serialization, but
    they do not silently disable seeded ordering for unrelated tests

Why randomize by default:

- fixed lexical order hides order-dependent tests for too long
- a seed gives reproducibility without giving up the ability to shake out
    unwanted coupling
- the randomization happens at plan time, so IDEs, replay, and failure
    artifacts can all report the exact realized order

Override surfaces:

- programmatic `RunRequest.order: 'plan'` preserves the already resolved
    `TestPlan` order
- `--seed <value>` selects a specific shuffle seed
- `--order seeded` explicitly requests seeded order
- `--order lexical` disables shuffling and uses deterministic source-stable
    collection order
- direct `runIfMain(...)` uses seeded order with a generated seed and exposes
    both through `RunFacts`
- runner profiles may choose stricter scheduling only where the test
    family actually requires it (for example benchmarks)

Default worker count is `Math.min(Math.max(availableParallelism() - 1, 1), 8)`
for worker-pool modes. An explicit `--workers N` replaces that automatic
target. The planner then caps the target by host parallelism, the profile's
`execution.maxWorkers`, the available work-unit count, and plan-wide hard lane
constraints. `--workers` is invalid for profiles that do not use a worker pool.
Mixed `reuse` and `fresh-worker-per-unit` plans require at least one lane for
each lifecycle. `RunWorkerCountFacts.resolved` counts executor lanes;
infrastructure-only resource-owner workers are not executor lanes.
Worker-pool placement defaults to case-count balancing: the planner places
larger work units first, combines selected case count with resource capacity
weight, and uses seeded order as a deterministic tie-breaker and lane-local
execution order. Capacity weight affects placement load and lifecycle lane
allocation. It does not create workers or reject work.
`assignmentPolicy: 'stable'` is the compatibility policy for profiles that
need source-order round-robin placement instead; capacity weight still informs
mixed-lifecycle lane allocation.

## Sharding

`--shard <i>/<n>` selects one-based shard `i` of `n`. Sharding partitions the
selected work-unit set deterministically by stable `WorkUnitId` (see
[Artifact Identity](./artifact-identity.md)). Two shards never share a work
unit and the union covers everything. The partition is reproducible across
runs given the same identities and `xxh3-64-canonical-json-v1` hash contract.

Sharding composes with selection: filters apply first, sharding applies to
the selected work units. Indivisible groups therefore stay on one shard.
Profiles that need finer CI balance should choose file or case granularity
for those groups.

A shard that owns no selected work is a successful empty shard, not a
no-tests-collected error. Results mark this as `planStatus: 'empty-shard'`;
true empty selections remain `planStatus: 'empty-selection'`.

Baseline CI mode should not assume that the CI system provides a native
"collect once, distribute exact test plan" primitive. Instead, each shard
performs deterministic self-planning:

- every shard imports and collects the same candidate test set
- every shard applies the same filters, seed handling, ordering, and
    planning rules
- every shard executes only its own partition from `--shard <i>/<n>`

This works with ordinary matrix/parallel-job features in systems such as
GitHub Actions, GitLab, CircleCI, and Buildkite because it only requires
shard identity, not a CI-native planner.

Result collection then happens in two layers:

- **baseline shard mode**
    - each shard is one independent Overkill run
    - each shard produces its own exit code and local reports/artifacts
    - any failing shard fails its CI job, so the overall workflow fails
- **optional merge-results mode**
    - each shard runs with `--record-for-merge` and a shared explicit seed
    - each shard persists a completed `RunRecord` with populated `result` and
        defers compact-history contributions to the merge
    - a later `overkill merge-results ...` step validates those records,
        writes a non-replayable merged `RunRecord`, and delivers that merged
        result to final-result reporters

The merged overall result is complete only when every expected shard record is
present, readable, compatible, and contains disjoint executed work identities.
Merge errors outrank ordinary test failures for the aggregate status because
the full suite was not observed. The merged record still preserves ordinary
test failures, runner errors, and shard lineage so reports can show both the
incomplete merge and the test outcomes that were available.

CI integration: GitHub Actions, GitLab, CircleCI, and similar matrix systems
map directly to `--shard`. Richer workflows may additionally run an explicit
merge step such as `overkill merge-results ...` to produce one combined
JSON/HTML report. The CI system still owns artifact upload/download; Overkill
does not copy shard artifacts into the merged record. Coverage merging remains
part of the coverage model, not this result merge workflow.

## Multi-Process Execution

Multi-process execution does **not** decentralize discovery authority.
The coordinator owns file-set resolution, group resolution, collection,
test data resolution, runtime/workload expansion, filtering, work-unit
construction, sharding, ordering, and `RunFacts` freeze before any assigned
test body runs.

The process that imports user modules depends on the boundary:

- local and compatible worker strategies may import files in the
    coordinator during collection
- supervised strategies that must avoid parent-side user-module execution
    collect inside a supervised child and send the coordinator a minimal
    bodyless collected plan
- hosted worker-pool strategies import user modules inside the host process and
    its workers, not inside the coordinator
- the coordinator maps that collected plan into assignments by stable
    `WorkId`, then the child reuses executable references inside its own
    process

For `runIfMain(...)`, Node performs one unavoidable bootstrap evaluation of
the entrypoint before the helper can start the coordinator. Isolated
collection then re-imports the conventional exported `testNode` and compares
its complete normalized plan with the plan supplied to the helper. A mismatch
is a collection failure before `run-start`. `overkill run <file>` avoids the
bootstrap evaluation in the coordinator.

This has two important consequences:

- workers never "register more tests later"
- sharding is over the coordinator's frozen work-unit set, not over
    whatever a worker happens to discover locally

Assignment depends on execution strategy:

- `concurrent-in-process`
    - one process owns the whole frozen plan
    - cases launch inside that process subject to resource constraints
- `worker-pool`
    - the orchestrator assigns `WorkUnit`s to N executor slots
    - `workerLifecycle` decides whether a worker is reused or replaced after
        each unit
    - `workDistribution` decides whether units are built by file, case, or
        group
- `hostProcess`
    - the coordinator starts one supervised host process for the worker pool
    - the host owns worker-thread creation, worker-pool flags, and host-local
        metadata collection
    - the coordinator still owns collection authority, `RunFacts`, placement,
        reporter routing, and final result assembly
- `single-worker-serial`
    - one dedicated worker/process executes the whole frozen plan in order

The worker input is therefore not "go discover tests." It is:

- the frozen run identity (`runId`, seed, selected shard, ordering)
- assigned work-unit and work identities
- runtime / capability / timeout requirements
- resolved host-process facts and Node/V8 arguments when the worker pool is
    hosted
- reporter and artifact routing metadata

Workers re-import code to obtain executable test-body references, but that
re-import is execution-time plumbing, not a second discovery authority.

The frozen `PlacementPlan` is the initial assignment. A runtime
`PlacementTrace` records what actually happened as an unbounded attempt log.
The plan also freezes shared resource ownership. A reusable executor lane owns
boundaries that stay lane-local. Boundaries that span fresh workers use a
dedicated infrastructure worker and projected handles. The coordinator tracks
logical `WorkId` completion so `per-file` and `per-suite` owners can dispose as
soon as their selected consumers finish, while `per-run` owners remain alive
through run teardown.
Each assignment attempt names its exact non-empty `WorkId` subset, lane,
opaque executor-instance id after start, completion duration, and whether it
was initial work, recovery, or a hedge. Interruptions and recovery decisions
are explicit, including partial retries and abandoned work.
Detailed spawn, ready, import, teardown, resource lifecycle, and runner phase
durations are owned by [Run Timings](./run-timings.md); placement trace only
records assignment, per-attempt duration, and recovery facts.
If a reused worker crashes, only its active unit follows retry/recovery
policy. Units planned for that lane but not started can move to eligible
replacement lanes and the trace records that repair.

Advanced policies are concepted now but not required for the first worker
pool implementation:

- `duration-history-balanced` is a plan-time assignment policy that uses
    compact `WorkId` duration history as explicit placement input, falling back
    to case counts when history is missing, stale, or inapplicable and failing
    with a repair hint when history is corrupt
- `dynamic-lease` is an execution-time dispatch policy layered on top of the
    frozen initial placement plan
- resource-aware placement lowers resource scopes into serial keys,
    capacity weights, affinity keys, and fault domains before assignment
- host-process placement may require that all worker-pool lanes for a run share
    one host process so Node/V8 arguments, host metadata, and host-level cleanup
    stay coherent

`assignmentPolicy` and `dispatchPolicy` should stay separate concepts in the
future public model. Assignment decides the initial lane plan before execution.
Dispatch decides whether the coordinator follows that plan statically or leases
pending work dynamically during execution. This keeps `dynamic-lease` from
pretending to be just another initial placement algorithm.
Project config accepts `static-assignment` and `dynamic-lease`, normalizing
omitted worker-pool dispatch to `dynamic-lease`.

`order` is a placement priority, not a total wall-clock start-order guarantee
for parallel worker-pool runs. It seeds work-unit ordering, breaks placement
ties, and decides lane-local priority. Strict runtime order exists only where
serial scheduling, `single-worker`, exclusive resources, group indivisibility,
or other hard constraints require it.

## Dynamic Scheduling Concepts

Dynamic scheduling is an advanced worker-pool execution concept. It must not
weaken the frozen-plan model:

- collection, runtime/workload expansion, filtering, sharding, work-unit
    construction, and initial placement still finish before test bodies run
- the frozen `PlacementPlan` remains the authority for selected work,
    sharding, reproducibility, and initial lane eligibility
- dynamic decisions apply only to not-started work or to explicit hedged
    duplicate execution
- hard constraints always win: serial keys, `single-worker`, exclusive
    resources, fault-domain spread, worker lifecycle, runtime and workload
    compatibility, host-process coherence, and capability requirements
- every dynamic decision is written to `PlacementTrace`

### Duration History

Duration history is a projection of the shared compact index at
`runtimeStateDir/history/index.json`, not a requirement to persist every
hot-path run as a full `RunRecord`. It uses the originating checkout's
observations; another worktree's samples do not silently seed scheduling.

The index stores recent duration observations keyed by checkout and `WorkId`. Each
observation also carries diagnostic metadata: profile, process model,
scheduling, test family, and worker lifecycle when present. Metadata explains
where the sample came from; it does not decide identity or eligibility. This
allows supervised and in-process runs to warm history that a later worker-pool
profile can use.

Planning aggregates matching samples into the current `WorkUnit` shape. It uses
the median of the last 8 observations newer than 30 days for each `WorkId`.
When at least 50 percent of current work has fresh history, missing work uses
the median known current duration and units are balanced by estimated duration.
When coverage is lower, history is missing, history is stale, or no current
`WorkId` matches, `duration-history-balanced` falls back to the same
selected-case-count balancing used by `case-count-balanced`.

Actual IO, parse, schema, or unsupported-version errors for the duration
history file are hard runtime-state errors. A missing file is a normal cold
start. Run facts record only the duration-history inputs used by
`duration-history-balanced`, not samples learned after the run.

### Runtime Reprioritization

`dynamic-lease` may reorder only pending eligible work. It may use duration
estimates, observed lane availability, completed work, process usage, and
warm-lane data to pick the next unit. It must not preempt, cancel, or
retroactively move active work; those are cancellation, retry, crash recovery,
or process-exhaustion policies.

Reprioritization changes the pending queue, not the frozen plan. The trace must
show which unit actually started on which lane so reports and replay do not have
to infer runtime choices from the initial placement.

### Pending-Unit Splitting

`dynamic-lease` may split only a not-started work unit, and only along existing
`WorkId` boundaries. A split child keeps a derived dynamic unit identity linked
to the frozen parent `WorkUnitId`; the parent remains the sharding and initial
plan identity.

Splitting is automatic under `dynamic-lease` when the pending parent is
eligible. Eligibility requires more than one `WorkId`, a non-`group` unit,
concurrent in-unit scheduling, reusable workers, no serial or single-worker
placement keys, and more than one currently compatible lane. File units that
belong to named groups may split when the group resolved to file granularity
and the same eligibility checks pass. Group-granularity units remain
indivisible.

Each split child contains exactly one `WorkId`, recomputes resource constraints
for that `WorkId`, and uses the existing dynamic priority rules. Duration or
capacity priority still wins; parent work order is only the stable tie-breaker.
Crash-requeued partial units are recovery work, not not-started parents, so
they are not split by this policy.

Splitting is invalid when the parent unit is indivisible because of group
granularity, strict order, serial or single-worker constraints, resource
sharing, worker lifecycle policy, or runtime/workload incompatibility. Running
work is never split. If running work needs to stop, that belongs to timeout,
crash recovery, cancellation, retry, or process-exhaustion policy.

### Hedging

Hedging starts a duplicate execution of an eligible slow unit on another
compatible lane. It requires stronger eligibility than ordinary
reprioritization or batching: the work must be explicitly idempotent or have
disposable isolation strong enough that duplicate execution cannot corrupt
external state or artifacts.

Worker-pool hedging is an explicit dynamic-lease policy. `mode: 'on'` requires
both `minimumDelayMilliseconds` and `durationMultiplier`; `static-assignment`
rejects hedging because frozen lane assignment owns execution order. A unit is
a straggler when elapsed time reaches the larger of the minimum delay and the
duration-history estimate multiplied by the configured multiplier. With no
duration estimate, the minimum delay is the threshold.

Duplicate safety can come from test controls or resource/runtime requirements.
`idempotent` work may run on reusable workers. `disposable-isolated` work may
hedge only when the execution envelope provides disposable isolation, currently
fresh worker per unit. An explicit `forbidden` test control clears duplicate
safety for that case.

The current dynamic worker-pool hedges only active single-case units. Pending
eligible work has priority over hedging, and hard constraints still win:
serial keys, single-worker keys, exclusive resources, lifecycle mismatch, and
incompatible lanes prevent a hedge. Reporter events for hedge-eligible cases
are buffered until arbitration chooses an authoritative result or records a
conflict.

The first completed valid execution may become authoritative only if no other
duplicate has produced conflicting evidence. If a duplicate completes with a
conflicting outcome before cancellation fully takes effect, the case fails with
a hedged-conflict artifact that records the disagreement. Slower duplicate
artifacts that were cancelled or completed consistently are trace or debug data.

### Compatible Batching

Compatible batching is an execution envelope optimization. It does not create a
new logical `WorkUnit`, `WorkId`, result, or artifact identity. Each batched
member keeps its own identity, result, artifacts, duration facts, and replay
visibility.

Units may batch only when their execution envelope is identical: runtime,
workload, worker lifecycle, scheduling, capability envelope, resource
constraints, timeout policy, host-process needs, and artifact routing. A subset
relationship is not enough for the baseline concept because it creates hidden
precedence and validation rules.

The dynamic worker-pool may batch pending reusable-worker units as an internal
lease optimization. Batching is not a CLI or config mode. A batch shares only
the worker task boundary and selected import work: every member still executes
as a separate unit with its own start, completion, timeout window, result, and
artifact flow. Fresh-worker-per-unit work is not batchable.

A dynamic batch is capped by fair share: one idle compatible lane should not
consume the whole compatible pending set while other compatible lanes can also
pull work. Trace data records the batch envelope separately from member unit
lifecycle events.

### Warm-Lane Affinity

Warm-lane affinity is a soft tie-breaker for reused workers. It may prefer a
lane that already imported the same path neighborhood, owns compatible
shared-per-worker resources, or recently ran the same runtime/workload shape.

It never pins work by itself and must run after hard constraints,
fault-domain spread, capacity pressure, and fairness. A warm lane that would
violate a constraint, overload a lane, or defeat required spreading is not
eligible.

The dynamic worker-pool applies warm-lane affinity only within the exact
highest-load pending candidate group for a lane. It looks ahead at no more
than twice the current lane count, scores only reusable-worker candidates, and
falls back to queue priority when no warm score wins. Scores are intentionally
weighted toward specific locality: exact file, immediate non-root directory,
affinity key, then runtime/workload shape. A worker crash clears that lane's
warm state because the replacement worker has no imported modules or local
worker-scoped handles from the crashed worker.

### Trace And Replay

Dynamic scheduling modes are replayed from trace, not recomputed from timing.
The trace needs enough information to restore:

- runtime reprioritization decisions
- split parent and child identities
- batch envelopes and member units
- hedged duplicate starts, cancellations, authoritative completions, and
    conflicts
- lane assignment, reassignment, duration, and recovery decisions

Recorded attempts govern dispatch and authoritative outcomes even when current
completion order changes. An interrupted prefix continues remaining unassigned
work in saved unit and lane order without new adaptive decisions and emits a
diagnostic. Replay validates trace references and lifecycles before execution.

## Remote Execution

Remote execution is not a default mode, but the concept should still define
its shape.

The core rule is the same as for local multi-process runs:

- collection authority belongs to the coordinator
- the coordinator freezes `RunFacts`
- remote workers execute assigned plan items without independent discovery or
    plan mutation; execution re-import/recollection only validates frozen work
    and implementation identities, never adds or removes selected cases

Minimal remote-execution sketch:

1. The coordinator resolves the full plan locally.
2. The plan is partitioned into remote work units.
3. Each work unit contains:
    - work identities
    - ordering / seed data
    - required runtime adapters and capability envelope
    - artifact upload policy
4. A remote worker checks that it can satisfy the requested environment.
5. The worker imports the assigned test code, executes only the assigned
    plan items, and streams structured events/results back.
6. The coordinator merges remote results into the same final `RunRecord`
    shape used for local runs.

The important architectural consequences are:

- remote execution belongs above `@overkill-dev/engine`, in orchestration /
    coordinator packages
- stable `CaseId`, serializable `RunFacts`, and structured events are what
    make remote work possible, with `WorkId` and `WorkUnitId` describing the
    executable assignment; terminal output alone is not enough
- artifact identity cannot depend on which machine executed the case
- capability and runtime requirements must be declarative enough for a
    coordinator to decide placement before execution starts

Remote execution should therefore be thought of as "another executor behind
the same frozen-plan protocol," not as a separate discovery model.

## Terminal Capability Detection

Moved to [CLI Reference § Terminal Capability Detection](../reference/cli.md#terminal-capability-detection) - those rules
(color, animation, progress UI, terminal width) are CLI- and
reporter-scoped, not runtime concerns.

## Configuration Layering

How project policy composes across a monorepo (root configuration,
package-level extension, the `--config` flag, and the boundary
against ordinary CLI selection flags) is documented in
[Configuration § Configuration Layering](./configuration.md#configuration-layering).

## Watch-Mode Targeting

Watch mode should stay simple by default and lean on Node `--watch`.

Default behavior:

- a watched rerun reruns the selected suite again
- no custom module-graph logic is assumed in the default concept

If Overkill later adds smarter related-test reruns, that should be treated as
an optional enhancement rather than the baseline promise.

## Source Maps In Failure Stacks

With Node's built-in type stripping, ordinary TypeScript source locations
should already be good enough in the common path. Overkill should not assume a
custom source-map story unless a specific transform path requires it.

Assertion source locations use up to 32 call sites from Node. Type stripping
preserves line and column alignment, and Node resolves source maps when enabled.
Overkill does not install or invoke `Error.prepareStackTrace`. Application
error stacks are separate evidence and are omitted when available only through
a formatter or accessor.

## Encoding And Locale

The runner forces `LC_ALL=C.UTF-8`-equivalent behavior internally for
deterministic sort and number formatting in reports. User code is not
affected. Test output is captured as bytes; rendering decodes as UTF-8.

## Network And Filesystem Defaults

Microtest profiles own the strict capability model. That model is not a
general runner abstraction and does not apply to integration profiles.

By profile ([Microtests And Capabilities](../authoring/microtests-and-capabilities.md) enumerates):

- microtest: deny FS write, deny net, deny child process, deny worker
- integration: no microtest capability restrictions; filesystem, process, and
    local service use are modeled through explicit resources and runtimes
- benchmark: no microtest capability restrictions, with single-worker
    serialization where the benchmark profile requires it

Temporary directories are explicit resources, not automatic integration
defaults. A test or runtime that needs scratch space attaches a temporary
directory resource with a stable role name; each acquired handle receives a
unique directory path. The resource can write initial files, which may depend on
the workload, before the directory is used. Resource disposal owns normal cleanup. Debug retention
and failure artifact retention are separate runner policies.

## Cross-References

This document is the runtime counterpart to several others. Cross-links:

- [Microtests And Capabilities](../authoring/microtests-and-capabilities.md) - capability profiles, hang
    detection, supervision
- [Failure Artifacts](../authoring/failure-artifacts.md) - output capture, runner-error vs test-failure
    distinction
- [Test Data And Selection](./test-data-and-selection.md) - selection rules sharding composes with
- [Fast Feedback Loops](./fast-feedback-loops.md) - watch mode and cache behavior
- [Run Timings](./run-timings.md) - runner overhead and execution-boundary
    timing diagnostics
- [Platform-First Implementation Notes](./platform-first-implementation-notes.md) - `AbortSignal`, source maps,
    `AsyncLocalStorage`
- [Package Architecture](./package-architecture.md) - execution strategy decisions live in
    `@overkill-dev/run`; this doc names the resulting runtime defaults

## Resolved Edge Policies

- unhandled async errors are attributed to the originating test when the
    runner can correlate them through owned task or async-resource context;
    otherwise they are run-level runner errors labeled as unattributed async
    leaks. The runner should not guess and blame a sibling test by timing
    alone.
- leaked resources are runtime-policy errors and fail the run in every
    profile. [Leftover Child Processes](#leftover-child-processes) defines the
    cleanup for child processes.
- monorepo cross-package fixture sharing is only valid through explicit
    run-scope or shared resource definitions. It is never inferred from
    package layout or discovery.
- sharding for dynamic test generation works by collecting once, freezing
    the resolved identities, and partitioning that collected set. Overkill
    should not independently recollect dynamic test trees on each shard and
    hope they match.

## Benchmark Runner Integration

Benchmark profiles enter the same collection, placement, resource/runtime,
execution, result, attachment, and reporter flow through `orchestrator.bench`.
Worker-pool placement applies a run-wide benchmark safety ceiling after
filtering and work-unit sharding. Collector-free artifact size measurements may
use parallel lanes when host evidence permits it; other measurements resolve
one lane. Scheduling within each worker remains serial. Supervised execution
also admits one case at a time. Fresh workers and hosted pools retain their ordinary lifecycle
semantics. Microtest permission restrictions do not apply to benchmark bodies.
Listing imports definitions without bodies, resource acquisition, reporter
creation, or persisted run history. `RunFacts.benchmarkPlacement` retains the policy ceiling and reduction reasons.
The ceiling never overrides resource or worker-lifecycle constraints; incompatible
plans fail before execution. See [Benchmarking § Execution Strategy](../authoring/benchmarking.md#execution-strategy).
