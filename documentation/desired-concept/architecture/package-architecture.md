# Package Architecture

## Architectural Rule

Fine-grained packages are the source of truth. `@overkill-dev/test` is the
standard user-facing distribution, but it composes those packages rather than
replacing the ownership model.

This is intentionally closer to the real modularity of Buster and the framework-builder ambition of Folio than to a single monolithic runner with private internals.

## Core

`@overkill-dev/engine` should define the stable contracts for:

- test definitions
- executable test plans
- execution requirements and scheduling constraints
- run sessions
- structured events
- structured results
- reporter adapters
- programmatic integrations

It should not assume one assertion library, one snapshot format, or one benchmark model.

For tiny projects, this layer should already be usable directly. A consumer
can import `createSuite`, `createTestCase`, `createTestPlan`, and `execute`
from `@overkill-dev/engine`, build a suite, freeze it into a `TestPlan`, and
call `execute(testPlan)` to receive a `RunResult` without pulling in the
higher-level DSL. Direct-file self-running entrypoints belong to
`@overkill-dev/run` because they use runner config, profile selection, run
facts, and default reporters.

Those primitives should also be the only way to create valid engine
`TestNode`s. Shape-compatible plain objects are not enough: engine-branded
node values are required so identity-sensitive features such as orphan
detection and run counts remain exact across first-party and third-party
adapters alike.

The layer split should stay explicit:

- `@overkill-dev/engine` owns execution of an already-resolved plan
- `@overkill-dev/run` owns turning human or programmatic run intent into that
    plan
- `@overkill-dev/test` owns the standard user-facing distribution and ships
    the thin `overkill` binary wrapper

The CLI must not become a privileged control surface. Any meaningful
run-intent flag should also exist as a typed programmatic field on the
semantic owner package. In practice that means:

- CLI flags that shape planning or orchestration map to `@overkill-dev/run`
    request fields
- the public `overkill` binary is packaged by `@overkill-dev/test`, but its
    command semantics are implemented by `@overkill-dev/run`
- engine consumers can still bypass CLI, configuration loading, discovery,
    and `@overkill-dev/run` entirely by constructing a `TestPlan` and calling
    `execute(testPlan)` directly

Recommended public split:

```ts
import { execute } from '@overkill-dev/engine';
import { defineConfig } from '@overkill-dev/test/config';
import { suite, test, testDouble } from '@overkill-dev/test';
import {
    list,
    loadConfig,
    mergeResults,
    replay,
    replayWitness,
    resolveRun,
    runIfMain,
    run,
    watch
} from '@overkill-dev/run';
```

Conceptually:

- `defineConfig(config)` preserves typed project policy without requiring a
    file. Standard users import it from `@overkill-dev/test/config`; custom
    orchestrators may import the same underlying capability from
    `@overkill-dev/run`
- `loadConfig(request)` loads project policy from a file when a caller asks
    for that explicitly
- `resolveRun(command)` returns a frozen `ResolvedRun`
- `run(command)` is shorthand for planning plus execution
- `RunCommand` carries explicit run inputs plus configuration and the engine
    selection used to validate imported test nodes. Module engine selections are
    loaded inside the process that imports user modules; supervised runs do not
    import custom engine modules in the parent process
- `execute(testPlan)` is the lower-level engine entrypoint once planning is
    already done, and it returns a `RunResult`
- `runIfMain(import.meta, testNode, options?)` is the runner-owned self-running
    entrypoint for one already-authored `TestNode`; it wraps the node in an
    execution root, loads config from `process.cwd()`, selects the direct file's
    profile, and uses default reporters when none are configured

## Default Test Authoring

`@overkill-dev/test` should be the single preferred first-party high-level
authoring layer and the standard package most users install. It should favor:

- exported suite values
- direct-file execution through `overkill run path/to/file.test.ts`
    without requiring a mandatory self-run helper in the common case
- flat tests
- explicit grouping only where needed
- test macros as the primary reuse model
- typed test scope
- `scope` as the preferred documentation name for the injected test scope
- async support
- no hook-centric lifecycle model
- a small advanced ergonomics layer for harnesses, interaction recording,
    reusable multi-case macros, and async queue helpers
- explicit resource and runtime wrappers for tests that need typed context
    beyond the base test scope

The root import is the ordinary test-file hot path:

```ts
import { suite, test, testDouble } from '@overkill-dev/test';
```

It should expose authoring helpers plus lightweight doubles:

- `test`
- `skippedTest`
- `suite`
- `table`
- `defineHarness`
- `defineMacro`
- `defineParameterizedTestBody`
- `runIfMain`
- current lightweight doubles APIs and doubles assertion references:
    `testDouble`, `rule`, `matches`, protocol double factories, `doubleUsage`, and their
    public types

It should not expose configuration loading, reporters, resources, benchmark
APIs, baseline APIs, custom assertion builder APIs, or command implementation
APIs. Those belong behind explicit subpaths or leaf packages so ordinary
microtest imports stay small.

Property authoring belongs behind `@overkill-dev/test/property`, which
re-exports the surface owned by `@overkill-dev/property`. Its primary
`property({ title, generator, test })` constructor returns an ordinary
property-family test node; `gen` supplies fluent generator composition.
Generation and shrinking dependencies stay outside the root microtest import.

Tables or parameterized-case helpers may still exist, but they should be
framed as specialized helpers built on the macro/value model rather than as
a second competing first-party reuse philosophy.

The preferred DX should be:

- a test file exports a conventional value such as `testNode`
- the canonical direct-file command is `overkill run path/to/file.test.ts`
- `runIfMain(import.meta, testNode, options?)` is a fully supported companion path for
    users who want bare `node path/to/file.test.ts`
- bare `node` execution should not be promised to auto-discover a
    conventional exported suite value without that explicit helper unless
    Overkill deliberately adopts a loader or import-hook mechanism, which
    the current concept rejects

The root authoring helpers should not bake in a suite family. Runner
profiles own family selection, capability policy, process model, capture
support, and profile-scoped validation. Ordinary test files should import
`test`, `suite`, `table`, and related helpers from `@overkill-dev/test`.

When a test needs typed runtime context, the preferred shape is explicit
descriptor attachment:

```ts
import { test } from '@overkill-dev/test';
import { withRuntime } from '@overkill-dev/test/resources';
import { apiRuntime } from '#tests/api-runtime';

export const testNode = test(
    'loads user',
    withRuntime(apiRuntime, (scope) => {
        scope.assert.equal(scope.runtimes.api.database.loadUser('42').id, '42');
        return scope.assert.collect();
    })
);
```

`withRuntime(runtime, body)` attaches the runtime descriptor to the authored
test body. The runtime may be a leaf runtime, a runtime matrix, or a graph
returned by `composeRuntimes(...)`. It does not receive already-acquired
handles. Collection reads the descriptor before scheduling, lowers resource
scopes and execution requirements into the run plan, expands matrices, and
execution injects acquired handles into `scope.runtimes.<runtimeName>` when
the runtime declares resources.

Microtest rejection is runner-owned and descriptor-based. The runner should
reject microtest cases when collected body metadata contains resource
descriptors, regardless of whether those descriptors came from
`withResource(...)`, `withResources(...)`, a resource-bearing
`withRuntime(...)`, an adapter facade, or a future wrapper. A pure runtime
descriptor with no resources is not rejected for the resource-side-effect
reason.

For direct resources, `withResource(resource, body)` keeps the common
single-resource case small, while `withResources(resources, body)` gives
multiple resources explicit public keys:

```ts
import { test } from '@overkill-dev/test';
import { withResource, withResources } from '@overkill-dev/test/resources';
import { scratch } from '#tests/resources/scratch';

export const testNode = test(
    'writes the export file',
    withResource(scratch, (scope) => {
        scope.assert.match(scope.resources.scratch.path, /overkill/);
        return scope.assert.collect();
    })
);

export const secondTestNode = test(
    'writes the report file',
    withResources({ dir: scratch }, (scope) => {
        scope.assert.match(scope.resources.dir.path, /overkill/);
        return scope.assert.collect();
    })
);
```

Nested first-party body wrappers normalize to one planning-visible descriptor
set before the runner builds the plan. Public direct resource keys under
`scope.resources` must be unique, and public runtime names under
`scope.runtimes` must be unique. Resource keys inside different runtime
scopes remain namespaced by their runtime name.

Project-local aliases such as `#tests/api` or `#tests/browser` may still
re-export ordinary helpers, runtimes, resources, macros, and assertion
references. They are worthwhile only when they add domain value beyond the
root package import. They should not be required only to select a runner
profile.

Generic facade creation is not the primary extension model, but
`createTestFacade(...)` remains useful for typed ergonomic presets and
compatibility adapters. A facade may bind one runtime graph, bind direct
resources, and map the final scope into project-owned convenience properties.
It must not select a test family. Runner profiles own family selection,
capability policy, process model, and capture validation.

When a project does define a custom facade, it may publish that surface through
a stable project-local alias such as `#tests/custom-authoring`. The alias names
the custom authoring surface. It does not replace the root `@overkill-dev/test`
import for ordinary tests and does not select a runner profile.

Valid facade use cases are concrete:

- compatibility adapters that intentionally expose a familiar test surface
    while lowering to Overkill nodes, such as a Vitest-like or Playwright-like
    migration package
- domain presets that give a named import a consistent typed surface, such as
    an ESLint rule-test preset that bundles rule-case helpers, parser-service
    resources, and rule-specific assertions
- adapter-owned auto behavior where the import itself is the policy boundary,
    such as `apiTest` always attaching an HTTP transcript recorder and rollback
    transaction resource

Facades should not become the profile-selection mechanism, a global assertion
method registry, or a general hidden-fixture container. They exist to package a
settled authoring surface.

Example facade shape:

```ts
import { createTestFacade } from '@overkill-dev/test';
import { browserAppRuntime } from '#tests/browser-app-runtime';
import { scratch } from '#tests/resources/scratch';

export const { test } = createTestFacade({
    runtime: browserAppRuntime,
    resources: { dir: scratch },
    mapScope(scope) {
        return {
            dir: scope.resources.dir.path,
            frontendUrl: scope.runtimes.app.frontendServer.url,
            page: scope.runtimes.browser.page
        };
    }
});

export const testNode = test('loads the page', (scope) => {
    scope.assert.equal(scope.page.url(), scope.frontendUrl);
    return scope.assert.collect();
});
```

`mapScope(...)` runs after facade-level runtime and resource handles are
added. It may add convenience properties derived from those facade bindings,
but it must not overwrite core scope keys such as `assert`, `require`, `plan`,
`collect`, `cleanup`, `signal`, `runtimes`, `resources`, or `parameters`.
Known collisions are rejected by TypeScript, and dynamic mapper results are
validated at runtime before the mapped scope is composed.
Per-test descriptor wrappers still compose into the final body scope after the
facade mapper runs, so body-specific handles remain available to the body but
are not mapper inputs. Facade-bound resources attach descriptors to every
authored executable test that uses the facade, but acquisition happens only
for selected executable planned cases. Skipped, filtered, or excluded cases do
not start resources.

## Assertions

The first-party assertion layer should live in `@overkill-dev/engine`, not in
`@overkill-dev/test`. The concept still needs a clear home for:

- `plan()`-style guarantees
- assertion count tracking
- richer mismatch reporting
- serializer hooks for baseline systems
- built-in assertion vocabulary
- imported assertion references for domain-specific assertion vocabularies
    such as `Result` / `Maybe`

Overkill should not expose a broad “mount any third-party matcher library
into `scope.assert`” surface. The extension boundary should stay narrower:

- `@overkill-dev/engine` owns the assertion model, built-ins, counting rules,
    public low-level `AssertionNode` protocol, injected `scope.assert` /
    `scope.require`, and assertion reference execution
- `@overkill-dev/assert` owns reusable helpers for defining assertion
    extensions, such as composite-assertion builders and foreign-assertion
    bridges
- `@overkill-dev/test` may re-export selected assertion references, but it
    does not own assertion semantics or custom assertion availability
- adapter packages may wrap foreign throwable-style assertion libraries
    through the normalized bridge described in
    [Assertions And Results](../authoring/assertions-and-results.md)

This is the right place for focused adapter packages such as:

- `@overkill-dev/aws-cdk`

That package should bridge `@aws-cdk/assertions` into imported Overkill
assertion references without making generic third-party assertion interop part
of the core model.

## Doubles

`@overkill-dev/doubles` should be a separate first-party package rather than an assertion side feature.

It should favor:

- one primary concept such as `testDouble()`
- explicit dependency injection rather than patching object methods or modules
- TypeScript-first function signatures
- call history and result inspection with strong direct instance introspection
- simple behavior configuration for common cases
- rule-based or answer-based behavior for advanced cases
- configuration-object-driven advanced behavior rather than a second fluent API

It should avoid:

- object or module replacement as the design center
- mandatory sandboxes or restore registries
- Sinon-style category sprawl where users must choose between multiple overlapping concepts

The conceptual split is:

- `@overkill-dev/doubles` owns programmable function doubles
- `@overkill-dev/engine` owns built-in assertions and the injected assertion
    context
- `@overkill-dev/assert` owns reusable assertion-extension helpers
- `@overkill-dev/doubles` owns doubles-specific assertion references under
    `doubleUsage`
- `@overkill-dev/test` owns default authoring composition only
- doubles-specific assertions may be contributed by `@overkill-dev/doubles`
    when an engine-backed assertion context explicitly opts into them

This keeps the creation of doubles separate from how tests assert on them.

Related first-party ergonomics above the doubles layer may include:

- harness helpers for dependency-heavy units

Generic interaction transcript recording belongs in `@overkill-dev/test`
because it composes doubles, assertion extensions, and authoring ergonomics
without changing package ownership of any one layer.

## Runtimes

`@overkill-dev/resources` should own:

- typed context composition
- typed resource composition
- runtime matrices
- explicit setup and teardown patterns
- execution-affecting requirements such as isolation, sharing, and lifecycle scope
- reusable runtime factories
- explicit artifact attachment from resources or runtimes
- deterministic service and browser runtime composition

The first implementation slices cover descriptors, context composition, and
explicit runtime sessions. `defineResource(...)` and `defineRuntime(...)`
create typed values. Resources declare `scope`, `requirements`, dependency
descriptors, `acquire`, and `dispose`. `startRuntime(...)` acquires declared
dependencies before dependents, shares one handle per descriptor in a session,
and disposes acquired resources once in reverse dependency order. Resource
callbacks receive declared dependency handles through `context.dependencies`.
Descriptors can declare a pure synchronous `workload` parser. Planning binds
validated workload parameters without acquisition. Workload-dependent resources
and their consumers share by scope and full workload identity; independent
dependencies keep existing sharing. Acquisition and disposal receive the parsed
input through `context.workload`. Direct sessions accept explicit workload input.
Shared native handles are allowed during their resource lifetime and checked
again after disposal by the existing leak diagnostics.
Runtime context types are derived from the runtime's `resources` object keys,
while resource `name` stays the stable identity for future scheduling,
reporting, and artifact work.

A runtime is a named execution context descriptor. Most runtimes are a typed
collection of resources plus requirements and dimensions, but resources are
not mandatory. A resource-free runtime can still be useful when the runner
needs a named variant before scheduling:

- `node-runtime` with dimensions such as `{ node: '26', module: 'esm' }`
- `browser-engine` with `{ engine: 'chromium', headless: 'true' }` before a
    later browser resource is attached by a package
- `contract-target` with `{ provider: 'payments', version: 'v2' }` to feed
    identity, selection, baselines, and replay metadata
- `benchmark-workload` with `{ workload: 'cold-start' }` plus a
    `single-worker` requirement but no acquired handle

In that shape, the runtime contributes identity and planning data. It does
not itself imply side effects. Side effects enter through resources and their
acquisition/disposal callbacks.

Runtime descriptors also declare the authored body's execution target. Browser
modes are Browser-executed and Host-driven browser automation. Target metadata
is not an acquired browser/controller handle, and must be readable during the
declared collection phase without importing target implementations.

A runtime declares `browser-document`, `host`, or no target. Only a runtime that
drives a browser from the host declares `host`. Runtimes without a target use no
browser and combine with every other runtime. Planning fails, and names both
runtimes, when a test combines `host` with `browser-document` or attaches two
runtimes that provide a document. It also fails for a document target on a
benchmark, a property or a referenced body, and for an attached resource whose
scope is not `per-case`. Such a test never falls back to the host. Browser
engines/versions are independent runtime dimensions, not synonyms for body
placement.

Collector ownership and measured target are separate requirements. The same
browser provisioning can execute a body, serve a host-driven app journey, or
support host-owned instrumentation of an in-browser body. Browser packages own
provider adapters; resources own lifetimes; the shared executor dispatches body
placements; the benchmark package owns sampling and budgets. No browser test
family, controller-independent action DSL, or parallel sampling engine is added.
See [Browser Execution And Placement](./runtime-behavior.md#browser-execution-and-placement).

Runtime matrices are code-first descriptors. `defineRuntimeMatrix(...)`
declares one public runtime name and a closed set of variant ids:

```ts
const browserRuntime = defineRuntimeMatrix({
    name: 'browser',
    shared: { ignoreSSLErrors: true },
    variants: {
        chromium: chromeRuntime,
        firefox: firefoxRuntime
    }
});
```

The matrix name owns the public scope key, so every variant above exposes
`scope.runtimes.browser`. Variant object keys are stable ids for reporting,
result attribution, and runtime selection. Existing runtimes may be reused as
variants when their public resource keys and dimension keys match. Variant
factories may consume `shared` config, but `shared` is not injected into test
scope unless a runtime or resource exposes it.

`composeRuntimes(appRuntime, browserRuntime)` combines runtimes into one
runtime graph. It has no own name and no direct resources argument. Public
runtime keys come from child runtime or matrix names. Duplicate runtime names
fail. If more than one matrix appears in the graph, planning expands their
variants as a Cartesian product.

Scenario slot names are lifted through composed runtime graphs in the same
public-name model. Duplicate scenario slot names fail. The runner keeps the
owner path internally so a public scenario binding such as
`runtime.scenario({ api: 'payments-500' })` can still reach the resource that
declared the `api` scenario slot inside a nested graph.

Acquire-timed scenario bindings are forwarded to acquisition and disposal and
form part of the resource cache key. Request-routed bindings are forwarded to
`exposeHandle(...)`, so they reuse one acquired owner handle. Dependent cache
keys include dependency handle identity and split when they consume distinct
request-routed views.

Cross-realm resources keep one portable declaration with explicit references
to owner and consumer implementation modules. Reading metadata does not import
those implementations. Existing wrappers compose the declaration, rather than
requiring duplicate profile bindings. Simple same-realm resources may retain
inline callbacks. Cross-realm placement must validate implementation availability
and the consumer projection before execution; native handles and closures do
not become serializable merely because the descriptor is portable.

Runtime and resource wrappers are composable values:

```ts
withRuntime(appRuntime, withResources({ dir }, withRuntime(browserRuntime, body)));
```

Nested wrappers are normalized before planning. Duplicate public runtime or
resource keys fail during collection or planning.

`@overkill-dev/resources` owns the package-neutral resource and runtime model:
resources, runtime descriptors, runtime matrices, runtime composition, scenario
metadata, and simulation resource adapters. `@overkill-dev/test/resources`
exposes authoring wrappers such as `withRuntime(...)`, `withResource(...)`, and
`withResources(...)`. These wrappers attach descriptors to authored tests; they
do not acquire handles at module load. Collection reads the attached
descriptors before scheduling. The runner then owns lifetime selection,
worker/process placement, acquisition, injection, teardown, artifact
attribution, and replay metadata. Microtest profiles reject collected resource
descriptors before body execution.

`@overkill-dev/resources` should be generic enough to serve multiple higher-level families:

- `@overkill-dev/test` for ordinary test scope
- `@overkill-dev/bench` for temp dirs, registries, calibration resources, PTYs, and external processes
- browser packages for browser servers, contexts, pages, and device matrices

This package family is the main place for supporting:

- deterministic local service fixtures
- temporary registries and external-process harnesses
- browser-executed test runtimes
- page-object-oriented browser fixtures where an adapter layer chooses that
    shape
- accessibility or compliance helpers that attach artifacts
- runtime scenarios and dimensions
- simulated HTTP server resources created from `@overkill-dev/simulation`
    definitions

Both browser modes are first-party integration/benchmark workflows through
provider adapters, with no attempt to replace Playwright's native action API.
Microtest/property bodies never execute in browser runtimes. Accessibility,
document/semantic/SEO checks use imported assertions/macros and optional tool
resources over this shared model, as specified in
[Accessibility And Page Audits](../authoring/higher-test-layers.md#accessibility-and-page-audits).

### Portable Implementation References

Bodies, resource owners/consumer projections, and resource observers use the
same explicit module-reference contract across execution realms. A reference
names an absolute `moduleUrl` and `exportName`; family references retain their
existing compatible shape. The owning descriptor also declares the execution
realm, input schema, and implementation/build identity. Resolve relative project
inputs against the explicit project root before freezing facts, not a worker's
ambient working directory. Do not infer modules from package/factory names.

Reading metadata must not import implementation modules or acquire resources.
Validate selected realm support and portable inputs before admitting effects.
Native handles, functions, captured closures, cyclic objects, and non-finite
numbers are not transport metadata. Same-realm inline bodies/resources remain
valid where their ordinary contract permits them.

The chosen loader/harness maps the logical module URL/export to its actual
delivered graph with frozen build identity and source-map provenance. Executors
validate the named export, version/build, inputs, and selected work before use.
Changed graphs require fresh preparation/collection; do not silently reuse a
catalog or substitute another implementation. Late module-load failures remain
setup/infrastructure failures, not invented body assertions. Body references
do not introduce distributed discovery or automatic closure extraction.

### Resource-Owned Checks And Observers

`withResourceChecks(resource, observer)` composes an observer into an existing
resource descriptor, alongside `withFailureArtifacts`. The observer receives
the actual owner handle; consumer projections need not expose it. Cross-realm
observers use portable implementation references; inline callbacks are limited
to compatible same-realm execution. This is a shared resource capability, not
browser-specific test hooks or another assertion language.

Observer installation registers partial cleanup through `context.cleanup.defer`.
It returns `prepare` and `finalize` callbacks. Finalization drains the adapter's
documented delivery boundary before checking completeness. Installation has a
2-second budget; owner closure has one 2-second budget shared by preparation,
disposal, finalization, and observer cleanup. Earlier supervision deadlines win.
Direct sessions expose retained ledger snapshots through `resourceChecks()`.
Direct execution and supervised workers retain the same structured snapshots.
Persistent authenticated owner channels checkpoint findings, deliver stop requests,
and acknowledge attempt finalization before retry eligibility. Lost channels
retain received evidence and make unfinished observation incomplete.
`ledger.requestStop` records either a structured failed check or an observation
error before requesting cancellation; those failure domains remain separate.

An observer can record checks, record observation/enforcement errors, request
cancellation, prepare live evidence, finalize its interval, and dispose its
own listeners/infrastructure. Installation follows acquisition and precedes
dependent/consumer admission. It cannot observe earlier acquisition effects.
Protected factories therefore allocate without starting observed activity,
install guards, then start; launch modes with already-active pages/workers need
an earlier validated boundary or reject required startup coverage.

Failed or partial installation admits no consumer. Release installed listeners
and enforcement infrastructure exactly once, clean up acquired owners normally,
and retain installation plus cleanup errors together. An interrupted installation
cannot become a successful unobserved session.

Use a durable resource-owned ledger independent of body assertion recorders
and resettable transcripts. Preserve resource, run, work, attempt, and target
ownership; a host callback's current async context does not identify browser
activity. Shared observers partition attributable attempt evidence from lifetime
evidence. Unknown/late ownership never becomes whichever sibling is active.

For attempt-owned resources the lifecycle is:

1. Allocate/acquire and install observation before consumer activity.
2. Record findings durably; on fail-fast record the cause before requesting
    cancellation and bounded retirement of affected work.
3. After the body settles or supervision closes the attempt, prepare available
    provisional evidence needing live handles. If termination made required
    finalization impossible, retain incomplete evidence rather than claim success.
4. Run consumer cleanup and dispose the observed resource while observation
    remains active for supported close-time activity.
5. Drain documented delivery/fence boundaries, verify expected counts, finalize
    completeness, and preserve body/cleanup/transport/capture errors together.
6. Dispose observers exactly once, then choose retry eligibility, promote
    required evidence, and publish the final attempt outcome.

Use a fresh bounded cleanup signal when the body signal has aborted. Never
detach listeners merely because cancellation was requested. Required lost or
unfinished observation prevents success. Hard retirement requires a responsive
supervisor outside the blocked body; same-thread execution cannot preempt an
arbitrary synchronous loop.

Shared resource owners retain their existing declared scope. Finalize an
attempt's fenced ledger slice before that attempt's outcome without disposing
the shared owner early; finalize lifetime evidence at owner closure. Ambiguous
late events remain shared/run evidence and incomplete affected verification.
Benchmark ledgers additionally retain warmup/measured phase and invocation
identity; delayed events cannot be assigned to the currently active sample.

Engine-managed sessions merge failed resource checks into ordinary outcomes
as `resource-check` failures without affecting body plans or assertion counts.
All failed resource checks are terminal for automatic retries. `RunResult.resourceChecks`
retains owner/run identity and separate attempt/lifetime snapshots; lifetime
failures fail the run without inventing case failures or changing case counts.
Infrastructure/capture errors
stay separate. Closing a standalone session with failed checks throws structured
findings while preserving other body/cleanup errors; no event callback delivers
failure by an out-of-band throw. Direct callers and runner-managed execution
use the same observer lifecycle. See
[Assertions And Results](../authoring/assertions-and-results.md#resource-owned-checks)
and [Integration Resource Evidence](../authoring/failure-artifacts.md#integration-resource-evidence).

Capability-handle or “world” style architecture remains compatible with this
package family, but Overkill should not ship a first-class production-facing
`@overkill-dev/world` package in the current concept because consumer production
code should not need Overkill dependencies.

## Orchestration

`@overkill-dev/run` should own:

- typed command intent and dispatch implementation for the `overkill` binary
- file discovery
- filtering
- seed handling
- runner profiles
- baseline write verbs (`update`, `apply`, `bootstrap`, `diff`)
- process-level orchestration
- worker-pool management
- remote work-unit planning and coordinator-side execution placement
- resolution of execution strategy from package-provided constraints
- supervision policies for isolated workers or subprocesses
- selection and test-data-aware run planning
- watch-mode orchestration where explicit runner behavior is needed beyond raw Node `--watch`

It should also expose the canonical programmatic mirror of CLI run intent.
The `@overkill-dev/test` binary parser maps argv to this API; it is not a
second capability layer.
`@overkill-dev/run` should not declare `bin: overkill`; the binary is shipped
by `@overkill-dev/test` and delegates to `@overkill-dev/run`.

Recommended shape:

```ts
await run({
    config,
    request: {
        baselineUpdateMode: 'none',
        capture: 'buffered',
        coverage: true,
        debug: { mode: 'selected', selectors: [ 'users > round-trip' ] },
        execution: { mode: 'concurrent-in-process' },
        measureProcessUsage: null,
        order: 'seeded',
        paths: [ 'source/**/*.test.ts' ],
        profile: 'microtest',
        record: false,
        processBudgetOverrides: null,
        processUsageSamplingIntervalMilliseconds: null,
        seed: { value: 42n },
        selection: { filter: { field: 'tag', kind: 'equals', value: 'fast' }, kind: 'filter' },
        shard: { index: 1, total: 4 },
        verbose: false
    }
});
```

Equivalent programmatic entrypoints should exist for the other major CLI
verbs too:

- `list(request)` - mirror of `overkill list`
- `watch(request)` - mirror of `overkill run --watch`
- `replay(runId, options?)` - mirror of `overkill replay`
- `replayWitness(path, options?)` - mirror of `overkill replay-witness`
- `history.list(options?)`, `history.prune(options?)`,
    `history.compact(options?)`, and `history.clear(options?)` - mirrors of the
    history subcommands
- `mergeResults(command)` - validate completed shard `RunRecord`s,
    write a non-replayable merged `RunRecord`, and deliver final-result
    reporters
- `baseline.update(request)`, `baseline.apply(request)`,
    `baseline.bootstrap(request)`, `baseline.diff(request)`,
    `baseline.list(request)` - mirrors of the baseline subcommands
- `bench.run(request)`, `bench.list(request)`,
    `bench.baseline.update(request)`, `bench.baseline.apply(request)`,
    `bench.baseline.bootstrap(request)`, `bench.baseline.diff(request)`,
    and `bench.baseline.list(request)` - mirrors of benchmark-specific
    commands

This is also the logical layer for choosing ordinary runner profiles.
Ordinary `run` and `list` reject the benchmark family regardless of profile name:
benchmarks use the `overkill bench` namespace because their primary output is
measurement data, budget evaluation, and benchmark-specific artifacts.

It is also the semantic home for first-party configuration-file loading and
`defineConfig(...)` support. Standard users import the helper through
`@overkill-dev/test/config`.

It should also understand first-class runtime and resource factories as run
inputs, not just file discovery. Higher layers often construct their real
environment through these factories before the case body runs.

Execution strategy should be modeled as resolved planning, not a fixed trait of one package. Different packages may influence:

- maximum concurrency
- preferred worker count
- process vs in-process execution
- file-level or case-level isolation
- runtime sharing boundaries
- serialization requirements for measurement reliability

In all of these modes, discovery authority stays centralized. The
orchestrator freezes `RunFacts` and then assigns already-known plan items to
local workers, subprocesses, or remote executors. When an execution boundary
must own user-module imports, it sends the orchestrator a minimal collected
plan instead of executable test bodies.

The public in-process lifecycle is `orchestrator.initialize(command)`, then
`initialized.collect()`, then `collected.run({ selection })` or
`collected.runWithReporterDelivery({ selection })`. Initialization precedes user
imports, allowing caller bootstrap before collection. Collection caches success
or failure. Invocations narrow the fixed eligible catalog and preserve order,
seed, shard, and runtime policy. Each invocation owns fresh scopes, observers,
reporters, and results; module state stays shared. Overlapping invocations of
one handle reject. An idle handle owns no runtime observers.

Supervision and termination policy should also be execution-strategy-dependent:

- in-process runs may support leak diagnostics and cooperative timeouts
- supervised disposable microtest runs may support crash-only recovery
- isolated worker or subprocess runs may support hard termination by a supervisor

The engine should not pretend that all timeout behavior is equally enforceable in every execution mode.

## Reporters

Reporter support should be modeled as a package family rather than one catch-all package.

Examples:

- `@overkill-dev/reporter-dot`
- `@overkill-dev/reporter-brief`
- `@overkill-dev/reporter-line`
- `@overkill-dev/reporter-tap`
- `@overkill-dev/reporter-json`
- `@overkill-dev/reporter-html`
- `@overkill-dev/reporter-benchmark-html`
- `@overkill-dev/reporter-opentelemetry`
- `@overkill-dev/output-renderer-github-actions`

Multiple reporters should be attachable to one run.

The core should expose the reporter contract; individual reporters should live in separate packages so projects can depend only on what they use.

The current first-party reporter set should be treated as settled:

- `dot` for minimal real-time progress output
- `brief` for sparse managed stdout output suitable for AI-agent and CI logs
- `brief` final-result output for merged results and other final-only
    summaries
- `line` as the default human terminal reporter
- `tap` for TAP-oriented integrations
- `json` as the canonical machine-readable result dump
- `html` as the generic artifact/failure report
- `benchmark-html` as the benchmark-specific final report with
    metric-oriented presentation

The benchmark-specific HTML reporter is justified because benchmark suites
need presentation that generic test reporters do not: workload comparisons,
percentiles, baseline deltas, machine metadata, and plotting-oriented output.
That reporter should therefore remain a separate reporter package rather than
being hidden inside `@overkill-dev/bench`.

Output intent and output renderer types belong in `@overkill-dev/engine`
because reporters return those values through the reporter contract. The
plain renderer ships from `@overkill-dev/engine` and is the `@overkill-dev/run`
default. Platform-specific renderers live in narrow packages when they carry
platform syntax or release cadence. `@overkill-dev/output-renderer-github-actions`
is the first such package; it converts located diagnostics into GitHub
workflow commands without using the Checks API.

There should not be a broad `@overkill-dev/report` or
`@overkill-dev/reporters` package as a semantic owner. Reporter factories can
still be re-exported from the standard distribution for user convenience, but
the leaf packages remain the ownership boundary.

Reporter loading should stay explicit and JS/TS-native:

- configuration imports reporter factories/instances directly
- `@overkill-dev/test/reporters` may re-export built-in reporter factories
    for the standard distribution
- there is no implicit package-name discovery or naming-convention scan for
    third-party reporters
- reporter selection is configuration-only, not a duplicate CLI surface

Reporter compatibility should also be explicit. A reporter may declare that
it only supports certain run families or result capabilities, and
orchestration should reject incompatible configurations before execution
rather than producing a meaningless report.

Lifecycle, sink, delivery, and backpressure semantics live in
[Reporters](./reporters.md). This doc only owns the package-family stance.

## Baselines

`@overkill-dev/baselines` should define the common concepts for:

- locating baseline artifacts
- collecting current output
- comparing against stored expectations
- explicit update workflows
- stale artifact detection

It should support subtype-specific adapters rather than forcing all baselines into plain string equality.

## Test Data, Identity, And Extensions

Cross-cutting concepts such as annotations, controls, facts, observed results,
stable identity, and extension contracts should be shared across the package
family rather than reinvented independently in each layer.

This is especially important for:

- selection and filtering
- artifact naming
- stale-baseline detection
- reproducibility
- configuration-driven attachments such as reporters or baseline adapters

### Extension Surfaces

The most important extension types Overkill should support are:

- reporters
- baseline adapters
- serializer adapters
- custom assertions
- resource and runtime factories
- benchmark metric collectors
- benchmark budget adapters
- orchestration helpers
- browser and workflow integrations

Extensions should compose through stable contracts, not through private
runner patch points. That means:

- reporters consume structured events or finished results
- resource packages contribute explicit runtime or execution constraints
- baselines contribute identity, collection, comparison, and update
    semantics
- benchmark packages contribute workloads, measurements, and budgets

Overkill does not need a giant global plugin container to be extensible.
Installing a package does not mutate the `overkill` CLI, widen global
configuration types, or register commands by naming convention. Stable
package-level APIs, stable contracts in `@overkill-dev/engine`, and
orchestration-level composition in `@overkill-dev/run` are enough for many
integration stories without inventing a heavy plugin runtime. See
[Configuration § Configuration Versus Plugins](./configuration.md#configuration-versus-plugins)
for how configuration-driven attachment composes with direct programmatic
registration.

### Third-Party Ecosystem

The same openness should make it straightforward for third parties to
build:

- IDE integrations
- MCP servers
- remote execution coordinators
- type-test adapters
- ESLint rule-test adapters
- mutation-testing adapters
- browser-runtime adapters
- accessibility or compliance fixtures
- interaction-transcript collectors for transports such as HTTP or
    browser requests

## Configuration

Configuration belongs above the engine.

The conceptual split is:

- `@overkill-dev/engine`
    - programmatic options only
- `@overkill-dev/run`
    - optional configuration files, discovery, orchestration defaults
- high-level packages
    - package-specific programmatic registration surfaces

Config should stay low-surface and orchestration-focused. It should be
able to wire in:

- reporters
- baseline adapters
- mutation integrations
- the native type-test family
- browser adapters or benchmark measurement strategies

## Integrations

Some integrations are part of the product shape even though they are not
engine features.

Optional execution families use the public engine contract in
[Executable Test Families](./test-families.md). Definitions supply their
implementation; the engine does not advertise an unavailable optional executor.

The clearest current example is:

- `@overkill-dev/type-test`, an optional native assertion and compiler-analysis
    package supplying an executable family through the public engine contract;
    the runner consumes the same definition. No compiler dependency belongs in
    the engine or ordinary authoring imports. See
    [Native Type-Test Integration](../authoring/testing-models.md#package-and-family-selection)
- `@overkill-dev/stryker-runner`, a first-party Stryker `TestRunner` plugin
    above the runner; see [Mutation Runner Contract](../authoring/higher-test-layers.md#mutation-runner-contract)
- a first-party ESLint rule-testing adapter package rather than baking
    `RuleTester` compatibility into the core authoring layer; bound definitions
    share configuration matrices and examples between ordinary example suites
    and generated properties
- a separate `@overkill-dev/eslint-plugin` for static enforcement of
    Overkill-specific authoring conventions
- an easy-to-enable coverage story based on explicit tooling rather than built-in default behavior
- watch-mode support that reuses Node's built-in behavior where possible
- easy third-party IDE or MCP integration through stable machine-readable APIs
- remote execution as an architectural consideration for browser and
    integration-heavy workloads

What this means conceptually:

- the engine should preserve stable identities, structured results, and machine-readable execution events
- orchestration should make focused test selection and reruns possible
- orchestration should make coverage enablement explicit rather than silently always-on
- the architecture should allow external type-checking engines to participate in selection and reporting
- adapter packages should be able to compile external test-case DSLs into
    ordinary Overkill suites and cases rather than forcing those DSLs into
    the engine or default authoring surface
- static tooling packages should be able to trace Overkill bindings across
    re-exports, helper presets, and package families rather than only matching
    one hard-coded import form
- Node's built-in watch behavior should be reused instead of reinvented by default
- machine-consumable APIs should be stable enough for editors, MCP servers, and remote workers
- remote workers should consume frozen work units rather than recollecting
    tests independently
- the integration should live above the engine rather than turning mutation testing into a core runner concern

## Benchmarking

`@overkill-dev/bench` should be a distinct package family. It needs its own
subpackages for:

- workload definitions
- measurement strategies
- budgets
- calibration
- process and PTY execution
- benchmark reporters

## Builder Layer

Overkill should preserve an explicit builder-oriented layer for higher-level packages. This is where the Folio influence matters most: first-party and third-party packages should be able to assemble specialized test APIs from lower-level execution, runtime, and reporting contracts rather than forking the whole runner.

Conceptually this layer sits above `@overkill-dev/engine` and below finished
user-facing distribution or DSL packages.

The important constraint is that Overkill should not ship multiple
first-party DSLs at the same level. The builder layer exists so third
parties can do that if they want to.

## Package Boundaries Matrix

This is a single-page lookup of which package owns each concept.
Each concept has one canonical package; satellite packages may consume
or extend the contract but do not redefine it.

| Concept                                                           | Canonical package                                                      | Notes                                                                                                                                                          |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test definitions, suites, cases                                   | `@overkill-dev/engine`                                                 | The `TestNode`/`TestCase`/`Suite` shapes; see [Tests As Values](../authoring/tests-as-values.md).                                                              |
| Standard user-facing distribution                                 | `@overkill-dev/test`                                                   | Normal install package; composes the standard stack without taking over semantic ownership.                                                                    |
| Public `overkill` binary packaging                                | `@overkill-dev/test`                                                   | Thin wrapper that delegates command behavior to `@overkill-dev/run`.                                                                                           |
| `TestOutcome` ADT (engine result protocol)                        | `@overkill-dev/engine`                                                 | `Pass`/`Fail`/`Skip`/`Inconclusive`; see [Assertions And Results § Protocol Layer](../authoring/assertions-and-results.md#protocol-layer-structured-outcomes). |
| Test verdict derivation (crashed, presentation mapping, ...)      | `@overkill-dev/run`                                                    | Verdicts derived from `(outcome, runner-error?)`.                                                                                                              |
| `RunRequest`, `RunFacts`, `ResolvedRun`, and `RunRecord`          | `@overkill-dev/run`                                                    | `RunFacts` shape sketched in [Reproducibility](./reproducibility.md).                                                                                          |
| `TestPlan`                                                        | `@overkill-dev/engine`                                                 | Executable in-process case plan consumed by `execute(testPlan)`.                                                                                               |
| `AssertionNode`, `TestFailure`, `FailedCheck`, `Diff`             | `@overkill-dev/engine`                                                 | Engine owns assertion-node evaluation, failure schema, and the first-party assertion behavior on top.                                                          |
| Injected `assert` / `require` builder API                         | `@overkill-dev/engine`                                                 | The engine owns the injected assertion surface directly.                                                                                                       |
| Assertion reference helpers (`defineCompositeAssertion`, bridges) | `@overkill-dev/assert`                                                 | Reusable helpers create imported assertion reference values consumed by the engine-owned assertion context.                                                    |
| Test doubles (`testDouble`, `when`, helpers)                      | `@overkill-dev/doubles`                                                | See [Doubles](../authoring/doubles.md).                                                                                                                        |
| Typed runtime / resource composition                              | `@overkill-dev/resources`                                              | Lifecycle scopes, execution requirements, runtime matrices, runtime composition, scenario metadata, and simulation resource adapters.                          |
| Browser runtimes                                                  | `@overkill-dev/browser`                                                | Optional install; one package for both browser modes. `definePlaywrightRuntime(...)` exposes native Playwright handles.                                        |
| Discovery, filtering, runner profiles                             | `@overkill-dev/run`                                                    | Reads configuration, freezes `RunFacts`, and produces `ResolvedRun`.                                                                                           |
| Direct-file `runIfMain(...)` execution                            | `@overkill-dev/run`                                                    | `@overkill-dev/test` lazily re-exports it; engine consumers use `createTestPlan(root)` and `execute(testPlan)` directly.                                       |
| Selection filter grammar                                          | `@overkill-dev/run`                                                    | Specification in [Test Data And Selection](./test-data-and-selection.md).                                                                                      |
| Sharding                                                          | `@overkill-dev/run`                                                    | Stable identity-hash partitioning.                                                                                                                             |
| Reporter event stream contract                                    | `@overkill-dev/engine`                                                 | The `ReporterEvent` ADT.                                                                                                                                       |
| Reporter rendering                                                | `@overkill-dev/reporter-*`                                             | Each presentation choice is its own package.                                                                                                                   |
| Sink declarations and conflict resolution                         | `@overkill-dev/run`                                                    | Computed before workers start.                                                                                                                                 |
| Capability profile model                                          | `@overkill-dev/run`                                                    | Profile names; permission boundary applied at worker spawn.                                                                                                    |
| Capability handle pattern (`AppRuntime`, …)                       | user code / adapter package                                            | No first-party `@overkill-dev/world`; see [Capability Handles](../authoring/capability-handles.md).                                                            |
| Baseline subtypes (snapshot, visual, perf)                        | `@overkill-dev/baselines`                                              | Shared identity and stale detection.                                                                                                                           |
| Baseline verbs (`update`/`apply`/…)                               | `@overkill-dev/run`                                                    | Verbs sit at the runner layer; semantics from `@overkill-dev/baselines`.                                                                                       |
| Benchmark workloads, measurements, budgets                        | `@overkill-dev/bench`                                                  | Above the engine; contributes execution requirements and generated assertions.                                                                                 |
| Coverage instrumentation                                          | `@overkill-dev/run`                                                    | V8 native; microtest-only; opt-in.                                                                                                                             |
| Witness file format                                               | `@overkill-dev/engine`                                                 | Schema in engine; producers/consumers across families.                                                                                                         |
| Failure artifacts (storage + schema)                              | `@overkill-dev/engine` (schema) + `@overkill-dev/run` (storage policy) | Storage layout owned by orchestration.                                                                                                                         |
| Test data propagation rules                                       | `@overkill-dev/engine`                                                 | Annotation set merge and control replacement.                                                                                                                  |
| Configuration loading                                             | `@overkill-dev/run`                                                    | Reads root `overkill.config.ts`; engine has no configuration.                                                                                                  |
| Standard configuration helper re-export                           | `@overkill-dev/test/config`                                            | User-facing import path for `defineConfig(...)`; custom orchestrators may import from `@overkill-dev/run`.                                                     |
| Runtime/resource authoring wrappers                               | `@overkill-dev/test/resources`                                         | `withRuntime(...)`, `withResource(...)`, and `withResources(...)` attach descriptors for runner-aware lifecycle and scheduling.                                |
| Root test authoring import                                        | `@overkill-dev/test`                                                   | `test`, `skippedTest`, `suite`, `table`, `defineMacro`, `runIfMain`, and explicitly reviewed lightweight doubles only.                                         |
| Throwable compatibility authoring                                 | `@overkill-dev/test/compatibility`                                     | Explicit alternate authoring import for `throwingTest`; excluded from the root hot path.                                                                       |
| Assertion reference execution                                     | `@overkill-dev/engine`                                                 | Engine owns callable assertion references, counting, `require` behavior, and result normalization.                                                             |
| CLI command semantics, terminal capability detection              | `@overkill-dev/run`                                                    | Owns typed command behavior behind the `@overkill-dev/test` argv parser and binary wrapper.                                                                    |
| Test debug mode artifact                                          | `@overkill-dev/run`                                                    | Activation, storage, retention; see [Test Debug Mode](../authoring/debug-mode.md).                                                                             |
| Reporter packages (`@overkill-dev/reporter-line`, ...)            | `@overkill-dev/reporter-*`                                             | Stable contract from `@overkill-dev/engine`; presentation owned per-package.                                                                                   |

## Standard Distribution

Most users should install one package:

```text
npm install -D @overkill-dev/test
```

That package is the standard distribution. It should depend directly on the
standard stack so users do not need to align package versions by hand:

- `@overkill-dev/engine`
- `@overkill-dev/run`
- `@overkill-dev/assert`
- `@overkill-dev/doubles`
- `@overkill-dev/resources`
- `@overkill-dev/baselines`
- `@overkill-dev/bench`
- `@overkill-dev/property`
- standard first-party reporters
- explicit microtest coverage support

The standard distribution should not hide real package boundaries. Leaf
packages remain documented for advanced direct use, custom orchestrators, and
third-party integration authors.
New leaf-package exports do not appear at the root import automatically. Each
root export needs explicit review against the ordinary test-file hot path.

### Public Entry Points

The root import is for ordinary test files:

```ts
import { suite, test, testDouble } from '@overkill-dev/test';
```

Everything outside the authoring hot path uses an explicit subpath:

```ts
import { defineConfig } from '@overkill-dev/test/config';
import { createLineReporter } from '@overkill-dev/test/reporters';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { throwingTest } from '@overkill-dev/test/compatibility';
```

Subpaths may re-export standard-stack packages for user ergonomics. They do
not transfer semantic ownership away from those packages.
Subpaths expose the public APIs of their owning packages.

### In-Page Entry Points

A browser page loads a separate, smaller edition of the authoring packages.
The engine, runner, and reporters stay on the server. Both sides share the test
backbone: everything one test needs to define itself, run its body, clean up,
and produce a result.

Authored files keep their usual imports. A browser harness maps each public
name to its in-page name with an import map or a bundler alias, using the
`inPageModules` table from `@overkill-dev/browser`. `./in-page` subpaths are for
harnesses, not for authored imports. The in-page entries of `@overkill-dev/test`
and its `resources` subpath export the same names as their Node entries.

`@overkill-dev/browser/in-page` is the harness API inside the page. Its
`runPageTest` runs one planned test. Page behavior is specified in
[One Test At A Time In A Page](./runtime-behavior.md#one-test-at-a-time-in-a-page).

A platform adapter supplies what Node and a page do differently: values that
follow a running test, call sites, proxy and promise checks, turn waiting, and
warnings. Every entry point that can run tests installs its own platform.
Installing both kinds in one realm throws. Modules reachable from an in-page
entry may import neither Node modules nor the engine, runner, or reporters.

### Load Boundaries

Installed package set is not the loaded module graph.

The protected hot paths are:

- root import from `@overkill-dev/test`
- single-process microtest execution

The root import may load only the default authoring APIs, minimal engine
construction code, and lightweight doubles. It must not load
`@overkill-dev/run`, argv parsing, configuration loading, reporters,
resources, baselines, benchmark measurement code, coverage tooling, browser
support, or optional adapters.

The `overkill` binary should use command-selected modules: its argv parser
resolves the command name and shared `--config`, then delegates to the matching
method on the fixed `commandLineRunner` namespace exposed by
`@overkill-dev/run/command-line`. Config loading and ordinary run orchestration
are common command-line infrastructure; benchmark, baseline, coverage, and
reporter-heavy modules stay behind selected command or reporter boundaries.
There is no package scanning, generated command registry, or dynamic command
extension in the current concept.

### Optional Packages

Optional packages stay separate installs when they are domain-specific,
heavyweight, or aimed at a narrower audience. Examples:

- browser and browser-benchmark packages
- model, differential, and linearizability packages
- `@overkill-dev/type-test`
- mutation integrations
- OpenTelemetry timing export
- ESLint, AWS CDK, contract, accessibility, and similar domain adapters

Optional packages integrate through explicit imports: typed profiles,
runtime/resource factories, reporters, baseline adapters, and authoring
helpers. They do not mutate the CLI by being installed, and they do not widen
top-level configuration through module augmentation in the current concept.
