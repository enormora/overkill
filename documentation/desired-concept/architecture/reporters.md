# Reporters

## Position

Reporters consume structured run data and produce human-readable or
machine-readable output. They are a **stable extension contract**:
first-party reporters and third-party reporters meet the same shape,
and the engine never bakes presentation choices into its core types.

This doc names the contract. [Package Architecture § Reporters](./package-architecture.md#reporters)
covers the package-family rationale; this is the interface.

## First-Party Reporter Set

The current first-party reporter set should be treated as part of the
settled concept:

- `@overkill-dev/reporter-dot`
    - real-time, raw stdout
    - minimal progress output for local or CI runs where compactness matters
- `@overkill-dev/reporter-brief`
    - real-time, managed stdout primary
    - sparse progress, final counts, and compact failure diagnostics for
        token-conscious agent and CI logs
- `@overkill-dev/reporter-brief` final-result factory
    - final-result, managed stdout primary
    - compact summary output for merged results and other final-only
        workflows
- `@overkill-dev/reporter-line`
    - real-time, raw stdout
    - default human reporter for ordinary test runs
- `@overkill-dev/reporter-tap`
    - real-time, raw stdout
    - TAP-compatible stream for existing tooling ecosystems
- `@overkill-dev/reporter-json`
    - final-result
    - canonical machine-readable run result
- `@overkill-dev/reporter-html`
    - final-result
    - generic artifact/failure report for ordinary test families
- `@overkill-dev/reporter-benchmark-html`
    - final-result
    - benchmark-specific report with metric tables, comparisons, baseline
        deltas, machine metadata, and plotting-oriented output

The benchmark HTML reporter should show at least:

- benchmark groups and workloads
- recorded raw metrics
- normalized metrics when calibration is in use
- percentiles and other configured summary statistics
- budget/baseline deltas and pass/fail policy outcomes
- machine/runtime metadata relevant to comparability
- visual comparison output such as distributions or workload comparison
    plots

## Two Lifecycles

Reporters declare which lifecycle they participate in. The split
already exists in [Package Architecture](./package-architecture.md) and is settled.

```ts
type Reporter = RealTimeReporter | FinalResultReporter;

type DefinedReporter = (context: ReportingContext) => Reporter;

type ReportingContext = {
    readonly relativizeLocationPath: (location: KnownSourceLocation) => string;
};

type RealTimeReporter = {
    readonly dispose: (() => void | Promise<void>) | null;
    readonly kind: 'real-time';
    readonly name: string;
    readonly sinks: ReadonlyArray<SinkDeclaration>;
    onEvent(event: ReporterEvent): void | Promise<void>;
    onFinish: ((report: RunReport) => void | Promise<void>) | null;
};

type RunReport = {
    readonly context: {
        readonly id: string | null;
        readonly startedAt: string | null;
        readonly execution?: 'started' | 'completed' | 'interrupted' | 'not-started' | 'unknown';
        readonly facts: Readonly<Record<string, unknown>> | null;
    };
    readonly result: RunResult;
    readonly failureFollowUp?: readonly FailureFollowUp[];
};

type FinalResultReporter = {
    readonly dispose: (() => void | Promise<void>) | null;
    readonly kind: 'final-result';
    readonly name: string;
    readonly sinks: ReadonlyArray<SinkDeclaration>;
    onResult(report: RunReport): void | Promise<void>;
};
```

`RealTimeReporter` receives events as the run produces them; suitable
for terminal renderers, IDE integrations, MCP servers. `onFinish` is
`null` when the reporter does not emit a final summary block.

`FinalResultReporter` is invoked once with the completed `RunResult`;
suitable for HTML reports, JSON dumps, archive writers.

A reporter cannot be both: pick the lifecycle that matches your data
shape. If you need both behaviours, ship two reporters that share an
implementation.

For example, `@overkill-dev/reporter-brief` may expose one factory for
real-time progress and one factory for final-result summaries. That keeps the
reporter lifecycle contract explicit while letting both factories share
formatting code.

Project config, direct execution options, and package exports register
`DefinedReporter` factories, not reporter instances. The runner creates a
fresh reporter instance for each run delivery and passes the same
`ReportingContext` to every reporter and output renderer in that delivery.

Reporter instances are single-use. The runner calls `dispose` exactly once when
it is present, including after reporter validation failures and thrown
execution paths. Cleanup uses the same 100 ms reporter callback timeout as
event and result delivery.

## Property Evidence Progress

The engine emits awaited `property-progress` events carrying a complete
`PropertyCaseEvidence` snapshot plus case, work, attempt, definition locations,
and suite path. Events precede subsequent candidate evaluations and use normal
reporter delivery and error handling. Snapshots surround each trial body and follow
trial cleanup, with phase transitions and terminal completion also published.
Line, dot, and brief reporters print one compact summary per invocation, including
successful properties. Summaries include phase counts, decimal run and property
seeds, input coverage observations, exhaustive traversal state, and shrink diagnostics.
Supervisors retain received snapshots for
native terminal results, marking active shrinking as interrupted. Delivery before
hard process termination is best effort.

## Reporter Events

```ts
type ReporterEvent =
    { kind: 'resource-check-progress'; snapshot: ResourceCheckSnapshot; } |
    {
        kind: 'run-start';
        facts: RunFacts;
        root: { name: string; annotations: TestAnnotations; };
        startedAt: string;
    } |
    { kind: 'suite-start'; suitePath: ReadonlyArray<string>; } |
    { kind: 'test-start'; case: CaseId; workId: WorkId; attempt: number; } |
    { kind: 'test-progress'; case: CaseId; workId: WorkId; attempt: number; note: string; } |
    {
        kind: 'test-end';
        completion: 'retry' | 'final';
        case: CaseId;
        workId: WorkId;
        attempt: number;
        outcome: TestOutcome | null;
        verdict: TestVerdict;
        durationMicroseconds: number;
    } |
    { kind: 'suite-end'; suitePath: ReadonlyArray<string>; } |
    { kind: 'runner-error'; error: RunnerError; } |
    { kind: 'run-end'; result: RunResult; };
```

Each event carries enough structured data that a reporter never has
to parse another reporter's output. Event identity is via `kind`;
new event variants are an additive change.

Attempt numbers are zero-based within one logical work item. A retry completion
is diagnostic, not a completed case: it must not advance final counts or emit
a final failure annotation. Only `completion: 'final'` contributes to final
progress. Recovered cases remain visible through attempt history and retry
summaries; reporter errors still independently fail the run.

Live test events require explicit work identity and a nonnegative, zero-based
attempt index. Missing identity is rejected before reporter delivery. Runtime
completion must match active selected work; duplicate or stale completion is a
runner protocol error and cannot settle attachments or advance progress.

Every test/evidence event identifies the executable `WorkId`, not only its
logical `CaseId`. Runtime, workload, family, and body-placement variants may
share a case. Reporters retain that identity through progress, retries, artifacts,
and final counts rather than merging variants by display title or arrival order.

`run-start.root` carries the execution root name and resolved annotations for display.
The root is not a suite path segment. `suite-start` and `suite-end` identify
visible groupings by `suitePath`. Tables contribute path segments because
they are named groupings in the resolved plan and in `RunResult.bySuite`.

`test-progress` is intentionally low-detail - just an opaque `note`
string. Reporters that want richer progress data attach the
`TestDebugArtifact` (when `--debug` is on) rather than expanding this
event.

## Sinks And Conflict Resolution

A reporter declares the sinks it intends to write to:

```ts
type SinkDeclaration =
    { kind: 'stdout-raw'; } |
    { kind: 'stderr-raw'; } |
    { kind: 'stdout-managed-primary'; } |
    { kind: 'stderr-managed-primary'; } |
    { kind: 'stdout-managed-supplemental'; } |
    { kind: 'stderr-managed-supplemental'; } |
    { kind: 'file'; path: string; } |
    { kind: 'directory'; path: string; } |
    { kind: 'memory'; } |
    { kind: 'stream'; provided: WritableStream; };
```

Resolution rules at run start:

- a raw stream sink owns the underlying stream directly and conflicts with
    every other raw or managed reporter for that same stream
- a stream may have at most one managed primary reporter
- managed supplemental reporters may share the same stream with the managed
    primary and with other managed supplemental reporters
- raw and managed reporters never share one stream
- `file` and `directory` sinks are always exclusive; two reporters
    pointing at the same exact declared path is a configuration error
- `memory` and `stream` sinks are always per-reporter-private

Direct engine execution validates this subset before emitting
`run-start`. The orchestration layer (`@overkill-dev/run`) computes
the conflict graph from declared sinks before starting any worker.

Managed stream reporters do not call `process.stdout.write` or
`process.stderr.write` themselves. They return line intents:

```ts
type OutputLineIntent = {
    readonly annotation: OutputIntentAnnotation | null;
    readonly kind: 'stdout-line' | 'stderr-line';
    readonly role: 'primary' | 'supplemental';
    readonly text: string;
};

type OutputIntentAnnotation = {
    readonly location: SourceLocation | null;
    readonly severity: 'error' | 'notice' | 'warning';
    readonly title: string | null;
};

type OutputRenderer = {
    render(intent: OutputLineIntent): string;
};

type DefinedOutputRenderer = (context: ReportingContext) => OutputRenderer;
```

Returned intents are only part of the type contract for reporters whose
literal `sinks` tuple contains `stdout-managed-*` or `stderr-managed-*`.
Reporters that declare only raw, file, directory, memory, or private stream
sinks are side-effect-only: their reporter methods return only `void` or
`Promise<void>`. Managed reporters may still return `void` for callbacks that
have nothing to print.

The runner applies one `DefinedOutputRenderer` to managed output intents. The
default renderer is plain text and returns `intent.text`. Renderers are pure
line formatters: they do not write to streams and must return one physical line
without newline characters. This lets a CI renderer such as
`@overkill-dev/output-renderer-github-actions` turn located failure diagnostics
into workflow annotations while ordinary lines remain readable in the same
stdout log.

Merged-result delivery is final-result only. `overkill merge-results` reads
completed shard run records and produces a merged `RunResult`; it does not
replay or synthesize the original event stream. Configured real-time reporters
are ignored for the merge command. If no final-result reporter is configured
for the merged profile, the command uses the first-party brief final-result
fallback. A recorded profile need not still exist in the current configuration;
when absent, global reporter configuration supplies the fallback list.

## Registration

Project configuration and programmatic execution register `DefinedReporter`
factories. The runner creates a fresh instance for each delivery. Factories may
opt into synchronous run-fact validation through the object form of
`defineReporter({ createReporter, validateRunFacts })`; the existing function
form remains valid. Orchestration validates the selected profile before
collection or worker startup. Direct engine execution validates supplied run
facts before execution.

Top-level config reporters are profile fallbacks. Profile-specific reporters
replace the top-level list for that selected run. They are not merged, and
reporter sink conflict validation only considers the effective reporter list.

Config should prefer explicit imported values, for example:

```ts
import { defineConfig } from '@overkill-dev/test/config';
import {
    createGithubActionsOutputRenderer,
    createLineReporter
} from '@overkill-dev/test/reporters';

export const config = defineConfig({
    outputRenderer: createGithubActionsOutputRenderer(),
    reporters: [ createLineReporter() ]
});
```

There is intentionally no implicit third-party reporter discovery by naming
convention and no package-name lookup magic in the settled concept.

`@overkill-dev/test/reporters` may re-export built-in reporter factories so
standard users do not need to import each built-in reporter from its leaf
package by default. The current standard distribution exports
`createLineReporter`, `createLineTreeReporter`, `createLineProgressReporter`,
`createBriefReporter`, `createBriefFinalResultReporter`, `createDotReporter`, `createGithubActionsOutputRenderer`,
and `createBenchmarkHtmlReporter`. Each factory also ships in its leaf package.

## Multi-Reporter Composition

Multiple reporters may run in the same execution. The orchestration
layer:

- delivers each event to every real-time reporter in registration
    order
- serializes delivery **per reporter**: a reporter never receives
    event `n+1` until its `onEvent` for event `n` has settled (or hit
    the timeout). Async reporters therefore provide natural
    backpressure and preserve event order within that reporter
- awaits async event handlers but with a per-handler timeout
    (default 100 ms; longer is a reporter bug, the run continues)
- isolates errors: a reporter throwing or rejecting does not
    affect other reporters or the run result. The error is surfaced
    as a `runner-error` event with subtype `reporter` to _other_
    reporters
- delivers `RunResult` to every final-result reporter exactly once
    after run completion

The serialization guarantee is **per reporter**, not global. A slow
reporter does not block sibling reporters from observing the same
event, but it does delay its own next callback. Reporter authors who
need throughput should buffer internally and return quickly rather than
holding the event pipeline open.

## Scheduling And UI Ownership

The orchestration layer owns **event delivery**, not UI rendering
policy. Its responsibility ends at producing ordered `ReporterEvent`s,
enforcing sink conflicts, and applying the per-reporter timeout/backpressure
rules above.

The reporter owns how it turns those events into a live UI:

- a terminal reporter may render inline on the same event loop
- an IDE or web reporter may buffer events and repaint on its own cadence
- a heavyweight live UI may forward events to a separate worker,
    subprocess, or external process that owns the animation loop

The default concept does **not** introduce a dedicated UI thread/process
for live reporters. That would add overhead to the cheapest microtest
path even when the user only wants plain stdout. If a reporter truly
needs an isolated render loop (for example a benchmark dashboard or a
richer TUI), that is a reporter implementation choice above the stable
reporter contract, not a runner-wide default.

A reporter that needs full ownership of a stream, such as a TAP reporter
writing to stdout, declares a raw stream sink. A reporter that can express its
output as isolated lines declares a managed primary or supplemental stream
sink and returns output intents.

## Default Line Reporter Rendering

`@overkill-dev/reporter-line` is the default human terminal reporter package.
It provides three presentation variants:

- `createLineReporter` renders the real-time event stream in completion order
- `createLineTreeReporter` renders the final logical result tree
- `createLineProgressReporter` renders compact live progress followed by the
    same final logical result tree

The default `createLineReporter` behavior is:

- passing tests render one compact line with the case identity and duration
- failing tests render a compact header, then one detail block for each
    structured failure in `outcome.failures`
- assertion failures render every failed check, not only the first check
- body errors render the normalized name, message, and a capped dimmed stack
- test-contract failures render the contract summary
- captured stdout and stderr need a separate output concept and are not part
    of the first failure-rendering pass
- the final summary includes compact run timing data from `RunResult.timings`
    when available

The failure header intentionally omits the first assertion summary:

```text
✗ users › parses display name (12 ms)
```

The useful failure text belongs in the detail blocks below the header. Value
rendering is focused in the first pass: primitives render exactly, strings
show a grapheme-window mismatch with a JavaScript code-unit index and an
canonical Unicode equivalence note when relevant, and arrays or objects add shallow
identity-oriented hints. Terminal output is capped to keep local failures
readable; machine-readable reporters still receive the structured result.

## Failure Follow-Up

First-party line and brief diagnostics include concise references to available
failure artifacts and runner-provided rerun guidance when execution context is
known. They reuse the existing source locations, structured diffs, and witness
commands rather than introducing another diagnostic representation.
Brief failure output includes a bounded expected/actual or diff excerpt when
available and useful to explain the failed check, with explicit truncation.

Orchestration supplies structured follow-up intent with profile, file, selection,
runtime/workload identity, and seed where applicable. CLI rendering quotes paths
and filter operands for POSIX `sh`. Completion callbacks receive the guidance
once retention has settled. A rerun command requires a selector that identifies
one work item in the original expanded collection. If a selector is broader,
the diagnostic names its scope and omits the command. Unrepresentable family variants or missing configuration are not replaced
with an apparently exact command. Direct engine consumers without runner context
still receive failure evidence without invented CLI guidance.

Retained-run inspection reuses brief diagnostic formatting and labels evidence as
historical. It identifies missing or pruned artifacts and offers rerun guidance only
when the retained context supports it. Inspection never re-executes a test to
reconstruct missing output. Existing witness guidance takes precedence when replay
of a concrete failing input is available; a generic rerun does not reproduce that
input automatically. Incomplete witnesses never receive replay commands.

## Dot Reporter Rendering

`@overkill-dev/reporter-dot` is a compact raw stdout reporter for local and CI
runs where progress density matters. It is an explicit reporter
package, not an implicit `@overkill-dev/run` default.

It emits one mark per completed test and runner error:

- pass: green `figures.tick`
- fail: red `figures.cross`
- skip: cyan `°`
- inconclusive: cyan `?`
- runner error before finish: red `figures.warning`

The reporter uses `yoctocolors` for color behavior and does not add custom
`NO_COLOR`, `FORCE_COLOR`, or `TERM` parsing. It uses `is-interactive` to
decide whether cursor-control reflow is allowed.

Normal progress writes are O(1): each completed test appends one mark. In
interactive output the reporter keeps the mark history, listens for terminal
resize, and redraws the full progress block only on resize. Resize redraw is
O(n) in completed marks. In non-interactive output it streams marks and
disables cursor reflow.

On finish, the progress block is persisted, then the reporter prints a compact
summary and short detail lines for failed tests, inconclusive tests, and
runner errors. Failed assertion detail lines include the primary source
location when the failed check has one. If a `runner-error` arrives after
finish, it prints `Runner error: <message>` below the summary.
The finish summary also includes compact run timing data.

## Brief Reporter Rendering

`@overkill-dev/reporter-brief` is the first managed stdout primary reporter.
It is designed for logs that should stay useful to humans while spending very
few tokens in AI-agent contexts.

It renders:

- one run-start line
- sparse progress lines, currently every 100 completed tests, with `?` as the
    denominator when the plan count is unavailable
- no per-test passing lines
- one compact line per top-level failure cause
- one final count line with discovered, planned, executed, passed, failed,
    skipped, inconclusive, and compact timing data

Failure lines include source location when a structured failure has one.
Located failure intents carry annotations so renderers can adapt them for CI
systems without the reporter knowing platform-specific command syntax.

The final-result factory, `createBriefFinalResultReporter()`, renders final
structured failure causes and runner errors, followed by the same count,
evidence, and timing output. It consumes only the completed result and emits
no start or progress lines. Recovered retry failures are excluded from final
failure diagnostics. Inconclusive and native-terminal cases retain counts and
available runner errors without an additional per-case diagnostic format.

### Repeated Diagnostics

Both brief factories group identical, complete diagnostics within one run.
The real-time factory renders the first occurrence immediately, suppresses
repeated detail, and reports final occurrence counts. The final-result factory
renders each group once. Group order follows first occurrence in the delivered
data; members retain their full work and attempt identities. Counts describe
diagnostic occurrences, not additional failed cases.

Equality includes failure kind, assertion source, summary, expected/actual
values, structured diff, and other diagnostic content. Work identity, attempt
identity, and occurrence timing are membership data, not diagnostic equality.
Matching messages or hashes alone are insufficient. Compare the complete
diagnostic representation after any hash lookup. Missing or truncated evidence
that could conceal differences prevents grouping. Grouping asserts repeated
diagnostic content, never a shared root cause.

Grouped output includes bounded member references and an explicit omitted-member
count. When detailed evidence was retained, inspection can enumerate all members;
otherwise say that detail is unavailable. No extra persistence is activated by
grouping. Retained-run inspection using brief formatting reuses these rules.
Retain at most 1 MiB of additional grouping state. When full, render further
diagnostics normally within rendering limits rather than guess equality.

This is the brief presentation contract, without a configuration switch.
Line and dot behavior is unchanged. HTML may collapse repeated details while
keeping individual entries accessible. JSON, typed results, events, and run
records preserve individual failures and attribution within their capture,
serialization, and storage limits. Shared formatting code
may implement grouping, but the engine does not merge failures.

### Completion Receipt

The final brief summary makes selected work, completed work, unfinished work,
and verdict counts assessable together with execution completion and diagnostic
completeness. Reuse the existing count and result contracts; see
[Run Counts](./run-counts.md#completion-receipt). A compact success line must not
hide unfinished work, runner errors, or omitted evidence.

### Bounded Text And Agent Consumption

Brief remains concise human-readable text. JSON remains the separate structured
reporter for programmatic consumers; neither format is assumed inherently more
token-efficient. Render verdicts, counts, source locations, and distinguishing
mismatches before optional stacks and large values. Explicitly identify omitted
detail and any available inspection reference. Rendering never restores data
discarded by capture or serialization.

Existing selection, batching, replay, and typed results remain the execution
surface. Inspection is read-only; suggested reruns
are not automatic follow-up actions. Reporting adds no changed-only execution,
result reuse, or source-dependency tracking.

## Timing Output

First-party human reporters render the stable run timing summary. When precise
timings were collected, timing-aware human reporters additionally render the
five slowest retained overhead spans whose duration strictly exceeds 500
milliseconds. They omit the offender block when no span crosses that threshold.
Full timing detail remains structured data for machine-readable reporters.

Timing presentation follows [Run Timings](./run-timings.md). Reporters should
not invent their own timing categories or recompute runner overhead from raw
events.

## Source Location Rendering

Reporter-facing locations use one shape:

```ts
type SourceLocation =
    {
        readonly column: number | null;
        readonly file: string;
        readonly kind: 'known';
        readonly line: number | null;
    } |
    { readonly kind: 'unknown'; };
```

Reporters and output renderers should not implement their own project-root
path policy. They receive `ReportingContext` and use
`context.relativizeLocationPath(location)` for known locations. Unknown
locations are omitted from formatted output.

Failed checks expose a non-empty `sourceLocations` chain. The first entry is
the primary location for compact output. Later entries represent forwarding
or expansion context and may be rendered by detailed reporters.

The project root is the canonical real current working directory captured
during run discovery or direct `runIfMain()` startup. Paths below that root are
rendered relative to the root; paths outside the root, relative paths, and
unknown locations keep their original display behavior.

## Reporter Errors

A reporter that throws synchronously, rejects, or exceeds its
per-handler timeout produces a `RunnerError`:

```ts
{
    subtype: 'reporter',
    message: '<reporter-name>: <reason>',
    cause: <original error>,
}
```

The error is logged to the orchestration layer and propagated to
_other_ reporters via a `runner-error` event so they can render it.
The faulting reporter is _not_ removed from subsequent events; the
runner trusts it again until it fails again. (Removal would
encourage silent reporter death; visible repeated errors are
preferable.)

`run-end`, `onResult`, `onFinish`, and `dispose` failures are recorded as
reporter runner errors. `run-end` errors are added to the `RunResult` before
final-result reporters and real-time `onFinish` callbacks receive it.
`onResult` and `onFinish` callbacks remain concurrent. Their failures are
added to the returned `RunResult`; sibling final-result reporters and real-time
`onFinish` callbacks are not called again with a second result. Real-time
reporters may still receive best-effort `runner-error` events for those
failures after their finish output. `dispose` failures are cleanup failures:
they are added to the returned `RunResult`, but reporter delivery is already
shutting down, so they are not sent back through reporters.

## What This Doc Is Not

- not a concrete reporter (terminal, JSON, HTML, TAP) - those are
    separate packages with their own documentation
- not a guarantee that every event includes every conceivable
    field; reporters that need richer data declare it through
    additional artifacts (debug, witness, baselines), not by
    expanding events
- not a recommendation to write a custom reporter - first-party
    reporters cover the common cases; third-party reporters exist
    for specialised pipelines

## Compatibility

Not every reporter is meaningful for every run family. Reporters may declare
compatibility requirements over the resolved run facts or result shape.

Examples:

- generic reporters such as `dot`, `line`, `tap`, `json`, and generic
    `html` can attach to ordinary test-family runs
- `benchmark-html` requires benchmark result data and benchmark-specific
    metrics

If a configuration attaches an incompatible reporter, orchestration should
reject it before execution with a configuration error rather than attempting
to render nonsense.

## Cross-References

- [Package Architecture § Reporters](./package-architecture.md#reporters) - the package-family stance
- [Runtime Behavior § Console Output Capture](./runtime-behavior.md#console-output-capture) - how reporters
    interact with captured stdout/stderr
- [Run Timings](./run-timings.md) - timing summary and precise timing output
- [Failure Artifacts](../authoring/failure-artifacts.md) - the artifacts reporters consume
- [Types Index](../reference/types-index.md) - `RunFacts`, `RunResult`, `TestOutcome`,
    `RunnerError`, `CaseId`, `TestDebugArtifact`

## Benchmark HTML Rendering

`createBenchmarkHtmlReporter({ outputFile })` from
`@overkill-dev/reporter-benchmark-html` or `@overkill-dev/test/reporters` requires
a benchmark profile and writes one offline HTML file atomically. Relative paths
resolve when the factory is called. Tables remain readable without JavaScript;
embedded ECharts views provide workload selection, zoom, and tooltips.

The report presents workload/runtime metrics, retained-sample histograms and
empirical box summaries, workload comparisons, recorded budget intervals and
thresholds, adapter-declared baseline point/range charts, and recorded
machine/process metadata. Descriptive sample quantiles are not confidence
intervals. Missing raw samples disable distribution views with an explicit
reason. The HTML embeds chart-ready summaries and bounded timeline events. Timeline views filter by case,
phase, sample, and clock domain. Budget tables and tooltips show signed estimate-minus-bound deltas
and percentages; zero or missing bounds have no percentage delta.

Benchmark producers retain versioned run metadata and baseline comparison
artifacts. Baseline adapters may declare chart values, units, reference ranges,
and raw/normalized scale labels through `describeMetrics`. Comparison policy and
normalization remain adapter-owned. Existing adapters and legacy reports retain
structured diagnostics without invented chart metadata. Chart metadata errors
are infrastructure errors after valid baseline operations; completed writes
remain visible. The reporter retains the 100 ms callback timeout.

Normalized benchmark reports preserve raw readings and separately show normalized
summaries and converted display budgets. Chart groups distinguish the calibration
workload, version, machine class, and reference source. Budget decisions retain the
original fixed reference basis and include calibration uncertainty. Saved JSON
results retain the underlying actual and reference samples for inspection.
