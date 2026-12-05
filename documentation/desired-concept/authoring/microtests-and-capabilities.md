# Microtests And Capabilities

## Definition

A **microtest** is a test that runs under a strict capability model by
default, is expected to be deterministic and locally scoped, and is
optimized for the fastest feedback loop.

The defining property is the capability boundary, not size or speed. Size
and speed are _consequences_ of the boundary: a test denied filesystem
writes, network access, child processes, and addons cannot accidentally
become an integration test or a slow test.

Microtest and property bodies never execute in browser runtimes. A correctness
test requiring a browser environment belongs to the integration family,
including pure-looking functions whose purpose is to verify real-browser
behavior. Browser performance workloads belong to the benchmark family.
Browser provisioning outside the body does not make a browser test a microtest.

A test is a microtest if and only if it runs in a microtest _capability
profile_. Two tests with identical bodies but different profiles are
different tests.

See [Glossary](../reference/glossary.md) for the canonical term definitions.

## Goal

The goal is to catch accidental impurity and hidden coupling early, and to
keep the microtest tier fast enough to run constantly during development.

It is **not** to claim a secure sandbox against malicious code.

## Threat Model

Out of scope for the microtest capability model:

- defense against malicious test code (a malicious test can corrupt the
    runner's own state, exfiltrate data via permitted channels, or
    exhaust CPU)
- defense against compromised dependencies (the dependency loaded into
    the test process has the same authority the test does)
- defense against the runner itself being malicious
- container or VM-level isolation

In scope:

- prevention of _accidental_ I/O, network access, and process spawning
- detection of accidental impurity early enough to remediate
- keeping a hostile dependency from being able to silently change the
    test's observable behavior through environmental side effects

If stronger isolation is needed (untrusted code, multi-tenant CI), the
appropriate tool is a container, a VM, or a Linux user namespace, not the
microtest profile.

## Capability Defaults

The closed enumeration of capabilities Overkill recognises:

```ts
type Capability =
    'fs-read' // filesystem reads
     |
    'fs-write' // filesystem writes
     |
    'net' // any network access
     |
    'child-process' // spawning subprocesses
     |
    'worker' // creating worker threads
     |
    'addon' // loading native addons
     |
    'wasi' // WASI imports
     |
    'process-exit'; // calling process.exit
```

Capability requirements use this closed type. New capabilities require an
explicit addition to the enumeration; the runner does not recognise free-form
strings.

Strict microtest mode denies, by default:

- filesystem reads outside what Node needs to load the test program
    (`fs-read` denied except for the loader's needs)
- filesystem writes (`fs-write` denied except for runner-owned
    escape hatches; see below)
- network access (`net` denied)
- child processes (`child-process` denied)
- worker threads unless explicitly required by the runner (`worker`
    denied)
- addons (`addon` denied), WASI (`wasi` denied), and similar escape
    hatches
- premature `process.exit` (fails the run; native termination cannot be prevented)
- `console.*` usage is reported as a microtest violation when
    strict console diagnostics are enabled. `console.*` is **not**
    listed as a capability above because Node's permission model does
    not cover it; the boundary is enforced through runtime
    observability, not permission flags.

Every strict microtest violation must preserve test attribution. Denied
capabilities use the active `CaseId` recorded before the test body starts.
Strict `console.*` diagnostics use the same active case or
`AsyncLocalStorage` correlation, depending on the execution profile. If the
runner cannot determine the test, it reports an attribution-drift runner error
instead of blaming the nearest sibling case.

Attached resource descriptors are invalid for microtest profiles. First-party
authoring APIs may still create resource-bearing test values, but runner
planning rejects those values when the selected profile family is `microtest`.
Resource-bearing runtime attachments are invalid for the same reason. Pure,
resource-free runtime descriptors may be valid only when they do not request
side-effectful execution capabilities. Plain user-injected capability handles,
in-memory doubles, and ordinary function parameters remain valid.

The runner is the source of truth for this rule. Authoring helpers and
facades preserve attachment metadata for planning. Planning must reject any
collected microtest body that carries attached resource descriptors. The check
must not depend on whether the descriptor came from `withResource(...)`,
`withResources(...)`, `withRuntime(...)`, a domain preset, or another future
wrapper.

The first enforcement mechanism is Node's permission model (Node 20+):

- `--permission`
- `--allow-fs-read`
- `--allow-fs-write`
- `--allow-net`
- `--allow-child-process`
- `--allow-worker`
- `--allow-addons`
- `--allow-wasi`
- `--allow-ffi`
- `--allow-openssl-store`
- `--allow-inspector`

Source: <https://nodejs.org/docs/latest-v20.x/api/permissions.html#file-system-permissions>

How Overkill applies these flags in supervised microtest profiles:

- **Parent is unrestricted.** The parent owns reporters, output files,
    scheduling, IPC, and child supervision. Reporter writes do not require
    child write permissions.
- **Child flags are generated.** Each supervised child is spawned with a
    closed `execArgv` allowlist. Caller `NODE_OPTIONS`, env files, Node config
    files, local storage files, OpenSSL config, permission files, and inherited
    permission flags are not honored.
- **Bootstrap read is broad enough to load.** The child receives read access
    for the project cwd and runner runtime files. The child can also check the exact
    case-swapped startup path of the TypeScript runtime resolved by the installed
    ESLint rule tester or the project. The entry must be inside an allowed root,
    and the probe path must be absent or point to the same file. After collection,
    the child drops `fs.read` before any case body runs.
- **No ordinary write grants.** Microtest children receive no filesystem write
    grants for reports, snapshots, baselines, or user artifacts. Runner-owned
    exceptions such as future coverage output must be explicit.
- **Capability isolation requires `child_process`.** Worker threads
    share the parent's permission set; subprocesses can each have
    their own. Microtest workers are therefore separate Node
    processes (see [Composition Order § Execution-Time Wrapping](../architecture/composition-order.md#execution-time-wrapping)).
- **Launch path is irrelevant.** `npx overkill ...`, direct
    invocation, and any other launcher all work identically: the
    runner spawns workers explicitly with the right flags;
    inheritance is not assumed.

`in-process` microtest execution keeps its literal meaning: no new process is
spawned. Therefore it cannot be fully enforced by Node's process-scoped
permission model. Overkill treats in-process restrictions as best-effort
diagnostics only. It can observe builtin diagnostics, permission-audit channels
when the process was started with `--permission-audit`, `async_hooks` resource
creation, final `process.env` identity/value drift, and global storage drift.
It cannot guarantee prevention or recovery. Overkill does not monkey-patch
runtime methods; see [No Runtime Monkey-Patching](../decisions/principles.md#no-runtime-monkey-patching).
Native `newListener` events observe user `message` listener registration without
preventing registration. Native diagnostics observe `process.execve()` attempts.
A premature in-process exit receives a bounded synchronous diagnostic and turns
a successful exit status into failure, but no returned result or asynchronous
reporting is guaranteed. Abort and arbitrary process signaling remain native gaps.

Supervised IPC is validated in both directions, including
worker-pool host commands and responses. Unexpected IPC fails the run and
terminates the child. Parent receipt does not identify the calling test:
active attempts are recorded as interrupted, without naming a culprit.
Valid-looking messages do not authenticate their sender; deliberate runner
impersonation remains outside the accidental-impurity threat model.
A valid completion message is required even when the child exits with code zero.
Terminal completion, termination, or disconnect starts a one-second shutdown
and output-draining limit. Final attempt capture remains open during draining,
while execution remains complete. Raw pipe output attribution is best effort.
A lingering child is killed; parent-owned transport
resources are closed without terminating unrelated descendants. For reusable
worker-pool hosts, terminal completion means destruction acknowledgement,
not an ordinary task result.

Strict microtest diagnostics use three classifications:

- **Blocked.** Node denied the effect, for example fs write, network, child
    process, worker, addon, WASI, FFI, OpenSSL STORE, or inspector use in a
    supervised child. Node also denies `process.execve()` without child-process
    permission.
- **Observed.** Node exposed a signal but the effect may already have happened.
    Examples include `console.*`, process env mutation, timers, Web Locks,
    process execve, user IPC listener registration, unexpected supervised IPC,
    premature supervised termination, and async fs resource creation during load.
    Boundary observations identify affected attempts, not the origin of the effect.
- **Native gap.** Node exposes no stable non-mutating signal. Current examples
    include sync bootstrap reads inside the cwd grant, `Date`, `Math.random()`,
    sync crypto randomness, arbitrary `process.kill()`, in-process outgoing IPC
    without an owned parent, and SQLite execution. Not every send attempt reaches
    a parent application-message listener.

Node permission denials have their own runner-error subtype, `permission`.
Thrown `ERR_ACCESS_DENIED` errors and `node:permission-model:*` diagnostics
preserve Node's raw `permission` and `resource` fields, plus the normalized
Overkill capability. In strict microtest execution, a case-attributed
permission runner error gives the case verdict `runtime-policy`; the reporter
event still carries the `permission` subtype so consumers can distinguish Node
permission failures from other runtime policy diagnostics.

When Node runs with `--permission-audit`, permission diagnostics describe
effects that would have been denied in enforce mode. Restricted microtests
record those as `permission` runner errors, but audit mode does not itself
prevent the effect. Unrestricted profiles ignore audit diagnostics; successful
integration filesystem and subprocess operations remain successful through
the CLI. Audited bootstrap reads outside active attempts are allowed, matching
the capability monitor's read policy. Actual permission denials still produce
`permission` runner errors.

Imports are not violations by themselves. Executing imported code may perform a
restricted effect, and body-time dynamic import in supervised strict mode is
blocked once `fs.read` has been dropped.

Timers are intentionally narrow in microtests. `setTimeout` and `setInterval`
create `Timeout` resources and are reported as violations. `setImmediate`,
`queueMicrotask`, and `process.nextTick` remain allowed.

SQLite is a native gap in current Node versions. Importing `node:sqlite` is
allowed, and Node's permission model does not currently block or diagnose all
SQLite execution effects, including file-backed database writes.

Caveats `console.*` and symbolic links:

- `console.*` is not covered by the permission model. Strict
    microtest handling of `console.*` relies on runtime
    observability, not on permission flags.
- Symbolic links are followed even when they escape granted paths.
    The runner resolves granted paths and refuses to start workers
    if any component is a symlink to outside the run record. The
    Node documentation warns: "Relative symbolic links may allow access to
    arbitrary files and directories."

## Important Limitation

Node explicitly describes the permission model as a "seat belt" model and
notes that it is not a security boundary against malicious code. The
documentation also notes bypass caveats such as alternative file access routes
and
inherited file descriptors.

Overkill repeats that distinction clearly. The threat model section above
makes it explicit.

## Runner-Owned Escape Hatches

Some writes are necessary for the runner itself to function. These are
narrow, runner-owned, and explicit in configuration and diagnostics:

- coverage output directory (when coverage is enabled)
- diagnostic report directory (when supervised process budgets enable
    Node fatal reports)

The runner enforces that these directories are the only paths writable
under microtest profile, and surfaces unexpected writes as diagnostics.

If additional runner-owned caches are added, they should be documented as
their own explicit write exceptions rather than assumed here by default.

Baseline and snapshot workflows belong to higher-layer families, not to the
strict microtest profile.

## Per-Test Versus Per-Process Capabilities

Node's permission model is process-wide. Capabilities cannot be tightened
or relaxed per individual test running in the same process.

This means:

- tests that share a worker share its capability set
- if two tests need different capabilities, they must run in different
    workers or processes
- the orchestrator routes tests by their declared capabilities; tests
    with incompatible declarations are scheduled to separate workers

### Capability Propagation

Capabilities are _intersected_ down the suite tree: a child can only
narrow the parent's permissions, never widen them. This is strictly more
restrictive than annotation propagation, where fields like `tags` merge
by union. See [Composition Order](../architecture/composition-order.md).

## Capability Handles As The Language-Level Boundary

The Node permission model is the OS-level seat belt. The
[Capability Handles](./capability-handles.md) pattern adds a language-level boundary: a
microtest's runtime object is a typed bag of effect handles, and the test cannot
perform effects whose handles it did not receive.

Two layers of defense, complementary:

- Node permission model: denies the _low-level_ OS access
- Handle composition: denies the _typed_ effect surface

A microtest written against a narrow injected runtime such as
`{ clock, random }` literally cannot perform other effects through that
runtime, because the language types do not let it.

## Coverage Exception

Current Node V8 coverage still writes coverage reports to disk through
`NODE_V8_COVERAGE` and `v8.takeCoverage()`. That means strict microtest
mode needs a narrow exception when coverage collection is enabled.

Conceptually:

- microtests remain side-effect-restricted
- coverage output is a runner-owned escape hatch
- writes are limited to a dedicated coverage artifact directory
- supervised coverage processes receive Node's inspector permission because
    Node gates its native coverage writer behind that permission
- the exception is activated by explicit run intent and recorded in run facts
    and diagnostics

Sources:

- <https://nodejs.org/api/v8.html>
- <https://nodejs.org/dist/latest/docs/api/cli.html#node_v8_coveragedir>

## Microtest Profile Policy

`microtest` is a `testFamily`, not a closed set of public profile names.
Projects define named profiles such as `unit`, `unit-fast`, or
`mutation-smoke` and set `testFamily: 'microtest'` on each. The same profile
may run with or without coverage because `--coverage` owns activation.

Microtest profile policy may include:

- `files.include` and `files.exclude` discovery policy
- `execution.processModel`: `in-process` or `supervised-process`
- `execution.scheduling`: `concurrent` or `serial`
- `processUsage.measure`, `processUsage.budgets`, and
    `processUsage.samplingIntervalMilliseconds`
- `timeouts.softMilliseconds` and `timeouts.hardMilliseconds`
- microtest-only `coverage` policy, which customizes collection without
    activating it
- profile-specific reporters that replace global reporter defaults

The no-config built-in `microtest` profile is the small direct-run fallback.
It uses supervised concurrent execution and no discovery policy. Mutation profile
selection also counts this fallback in the normalized registry; see
[Mutation Runner Contract](./higher-test-layers.md#mutation-runner-contract).
Configured profiles are explicit project policy.

Implementation details such as exact permission flags, exact temporary
directory layout, and exact supervision mechanism are runner-internal.

Modern Node diagnostics channels provide built-in `console.log`,
`console.info`, `console.debug`, `console.warn`, and `console.error`
observability. That makes strict console policy plausible without directly
patching `console.*` itself. It is still a form of instrumentation and may
carry some overhead, so profiles should keep it explicit.

## Hang Detection And Forced Termination

Distinguish between:

- leak detection after a test finishes
- soft timeout detection while a test is still making progress
- hard forced termination of a hung test

These are not equivalent.

For example:

- never-closing servers, timers, ports, or listeners are detectable as
    leftover resources via `process._getActiveHandles()` snapshots
- a `while (true)` loop in the current thread is not reliably
    recoverable without an external isolation boundary

That means strict microtest mode does not promise hard hang recovery if
it runs in-process. If Overkill wants force-quit behavior, that is
attached to execution modes that already use a worker or subprocess
boundary.

The same boundary rule applies to process exhaustion. The default
single-process microtest profile can keep assertion formatting bounded and
report post-test or between-tick process usage diagnostics, but it cannot guarantee
that the runner will survive a synchronous allocation that kills the process.
Hard process budget enforcement requires the supervised microtest profile or
another owned process boundary. In-process microtests only enforce process
budgets on a best-effort basis with sampled and final usage diagnostics.

Concept direction:

- in-process microtests: allow soft timeouts and optional resource-leak
    diagnostics, but do not promise hard recovery from CPU-bound hangs or
    synchronous process exhaustion
- supervised microtests: allow crash-only supervision, where a watchdog
    may kill the disposable test process or worker if it wedges or exceeds
    a process budget. _This requires subprocess isolation_, since worker
    threads inherit the parent's permissions and can be CPU-stuck without
    parent recourse.
- isolated integration, browser, or benchmark modes: allow a supervisor
    to terminate a stuck worker or process

This preserves the low-overhead microtest path while still allowing
stronger guarantees in isolated execution profiles.

Crash-only supervision is acceptable in supervised profiles because
"runner terminated with hard timeout" is still better than a permanently
wedged run. The tradeoff is that partial in-memory state, cleanup, and
reporting continuity must be treated as disposable.

## Why Not Hooks

Once microtests rely on hidden setup hooks, their capability guarantees
become harder to reason about. Explicit context and runner-owned profiles
align better with the microtest definition.

Hooks also fight the capability boundary: a `beforeEach` that touches the
filesystem to set up a fixture either fails under strict capability
denials or quietly opens up the boundary. Either way, the microtest
contract becomes muddier.

Test macros ([Tests As Values § Macros And Parameterized Tests](./tests-as-values.md#macros-and-parameterized-tests)) are the recommended reuse
mechanism instead.

## Cross-References

- [Capability Handles](./capability-handles.md): language-level capability boundary
    complementing the OS-level one
- [Runtime Behavior](../architecture/runtime-behavior.md): process-wide consequences of the capability
    profile
- [Fast Feedback Loops](../architecture/fast-feedback-loops.md): fast microtest feedback loops are the
    motivation for the strict profile
- [Tests As Values](./tests-as-values.md): microtests as data; macros instead of hooks
- [Assertions And Results § Protocol Layer](./assertions-and-results.md#protocol-layer-structured-outcomes): returned outcomes mean less stack-walk
    overhead in the success path
- [Glossary](../reference/glossary.md): canonical definitions of capability profile, runner
    profile, microtest

## Sources

- [Node permissions](https://nodejs.org/api/permissions.html)
- [Node V8 coverage](https://nodejs.org/api/v8.html)
- [Node `NODE_V8_COVERAGE`](https://nodejs.org/dist/latest/docs/api/cli.html#node_v8_coveragedir)
- [Vitest in-source testing](https://vitest.dev/guide/in-source)
- [Rust `#[cfg(test)] mod tests`](https://doc.rust-lang.org/book/ch11-03-test-organization.html)
