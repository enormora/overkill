# Overkill

## Summary

Overkill is a TypeScript-first testing ecosystem for teams that want explicit behavior, strong programmatic APIs, and fewer hidden defaults. It is not an all-in-one framework pretending every kind of test is the same. It is a small core plus first-party packages for different testing modes.

The core idea is simple:

- make the execution model obvious
- make composition first-class
- avoid normalizing bad testing habits
- keep the core small enough that other tools can build on it cleanly
- pick one first-party answer per layer instead of shipping overlapping
    first-party styles

## Why It Exists

Most TypeScript test runners optimize for convenience by adding hidden behavior:

- module interception and mocking shortcuts
- global APIs
- implicit runtime setup
- process models that are fixed too early
- snapshot and reporter behavior that is hard to reason about

Overkill takes the opposite approach. It prefers explicit APIs and capability-oriented execution, even when that means slightly more ceremony.

## Who It Is For

Overkill is for teams that:

- primarily write TypeScript
- want a programmatic runner API, not just a CLI
- care about test architecture as much as test ergonomics
- want microtests to stay pure and fast
- need a path from microtests to integration, browser, snapshot, and benchmark workflows without switching mental models

It is not trying to optimize for maximum Jest API compatibility.

## Product Shape

Overkill is a monorepo with fine-grained packages as the architectural truth
and `@overkill-dev/test` as the standard user-facing distribution.

Core package families:

- `@overkill-dev/engine`: runner contracts, test definitions, frozen plans,
    execution sessions, events, results, reporter integration points, and
    the first-party injected assertion surface
- `@overkill-dev/assert`: reusable assertion-extension helpers such as
    composite assertion builders, foreign-assertion bridges, and packaged
    assertion adapters that produce imported assertion reference values
- `@overkill-dev/test`: standard user-facing package and default
    first-party authoring layer built on top of the engine. It ships the
    `overkill` binary, re-exports the standard authoring surface, and keeps
    semantic ownership in the underlying packages
- `@overkill-dev/doubles`: explicit, function-first test doubles centered on a single `testDouble()` concept
- `@overkill-dev/resources`: typed runtimes, resource composition, and execution requirements
- higher-layer runtime patterns for deterministic services, browser page
    objects, explicit attachments, and runtime scenarios
- small advanced ergonomics in `@overkill-dev/test`, such as harnesses,
    interaction transcripts, reusable multi-case macros, and async queue
    helpers
- reporter packages such as `@overkill-dev/reporter-line`,
    `@overkill-dev/reporter-brief`, `@overkill-dev/reporter-tap`,
    `@overkill-dev/reporter-json`, and `@overkill-dev/reporter-html`
- output renderer packages such as
    `@overkill-dev/output-renderer-github-actions` for adapting managed
    reporter output to CI log protocols
- `@overkill-dev/run`: orchestration for discovery, filtering, seeds, shard
    selection, sharded result merging, debug/coverage/watch intent, terminal
    workflows, and the command implementation behind the `overkill` binary
- `@overkill-dev/baselines`: shared baseline model for snapshots and performance expectations
- `@overkill-dev/bench`: benchmark-specific package family included in the
    standard distribution but not loaded by ordinary test-file imports
- `@overkill-dev/type-test`: optional native type assertions and an executable
    family for original-source compiler analysis, installed separately from the
    standard distribution
- a first-party Stryker plugin
- `@overkill-dev/eslint-test` for ESLint rule suites, configuration checks,
    fixture regressions, and generated safety properties
- `@overkill-dev/eslint-plugin` for Overkill-specific static authoring rules
- coverage as an explicit, easy-to-enable capability rather than part of
    the default run mode
- watch mode leaning on Node's built-in `--watch` wherever that is
    sufficient
- machine-readable APIs stable enough for IDE and MCP consumers
- optional JS/TS configuration files that stay small and orchestration-focused

Future package families already counted into the concept:

- browser and visual testing
    - browser-executed integration bodies and host-driven browser automation,
        built on shared resources, runtimes, baselines, artifacts, and reporters
    - provider-native controllers such as Playwright through explicit
        integrations, without a competing action/locator framework
- property-based and model-based testing
    - centered on integrated shrinking, replayable witnesses, persistent
        corpora, first-class edge cases, and finite-domain exhaustive modes
    - state-machine and linearisability layers should sit above that core,
        not replace it
- remote execution and distributed orchestration helpers
    - preserving the same stable identities, result shapes, and artifact
        contracts while allowing work to be planned or executed outside one
        local process tree

These are not just vague possibilities. The current concept already assumes
their constraints when it talks about stable identity, layered runtimes,
structured artifacts, package-contributed execution requirements, and
reporter neutrality.

## Testing Modes

Overkill deliberately treats different testing modes as different things.

### Microtests

Microtests are small, local, and side-effect-restricted by default. In the first-party concept they should not casually read files, write files, talk to the network, spawn processes, or mutate global environment outside clearly granted exceptions.

The intent is not security isolation. The intent is catching accidental impurity early and keeping microtests fast and predictable.

The default DSL should still support strong reuse through test macros, with
parameterized helpers only as specialized tools built on the same model, so
users do not fall back to hooks or hidden shared setup just to avoid
repetition.

The preferred first-party authoring shape should be tests-as-values:

- exported suite trees
- direct-file execution through `overkill run foo.test.ts`
- explicit `runIfMain(import.meta, testNode, options?)` support for
    `node foo.test.ts`
- trivial machine-readable discovery

Module-load registration DSLs are still valid ideas, but they should not be
co-equal first-party answers at the same layer.

Its assertion model should be explicit:

- `scope.assert` for ordinary assertions recorded into the test result
- `scope.require` for gating assertions that short-circuit and support
    TypeScript
    narrowing
- `return scope.assert.collect()` as builder-mode syntax sugar
- optional custom assertion references for domain-specific types such as
    `Result` or `Maybe`, imported where tests need them

### Integration-Style Tests

Integration-style tests are allowed to use richer runtimes, I/O, snapshots,
and external processes. They need stronger orchestration, more expressive
fixtures, and often more than one reporter.

In practice, the main first-party support here should be:

- typed runtime/resource factories
- deterministic local service scenarios
- explicit attachments and transcripts
- runtime dimensions that feed identity and baselines

They may also justify controlled retries and richer failure artifacts in ways that microtests should not.

### Browser Tests

The two modes describe where the authored body runs:

- **Browser-executed**: the integration or benchmark body runs inside a browser
    document, using the Overkill-owned harness and browser-compatible imports.
- **Host-driven browser automation**: the body runs on the execution host and
    uses provider-native controllers such as Playwright.

Both use shared provisioning and may combine browser-local and host-owned
collectors. A controller can observe a browser-executed body; a host-driven
benchmark can time a browser-local function without including transport.
Compatible placements may share a suite or file within the same family.
Browser correctness tests are integration tests; microtest/property bodies
never execute in browser runtimes. Browser performance remains in the benchmark
family. Execution strategy negotiates isolation and scheduling without silently
changing body placement or measurement semantics.

Browser integration guidance targets the fully rendered application.
Overkill does not offer framework-specific component mounting or a dedicated
component-testing DSL. Users can supply their own rendering setup through
ordinary browser tests, including JSX/TSX modules when supported by their build
integration. See the
[browser testing product boundary](./authoring/higher-test-layers.md#browser-testing-product-boundary).

### Benchmarks

Benchmarks are not “tests with a timer.” They model workloads, fixtures, setup, controlled runtimes, additional metrics, and checked-in budgets. They deserve their own package family.

### Type Tests

The optional `@overkill-dev/type-test` package provides a native analysis family.
TypeScript checks the original project, and Overkill owns assertion recognition,
structural equality, case selection, and reporting. The runner and public engine
use the same family.

They matter because TypeScript-first projects need to catch regressions in:

- inference
- overload behavior
- conditional types
- declaration-level API ergonomics

## Execution Strategy

Execution strategy should not be hard-coded by any one package. Different layers may place different demands on the run:

- `@overkill-dev/resources` may introduce resource-sharing or isolation requirements
- `@overkill-dev/doubles` should remain cheap enough for in-process microtests and should not force isolation by itself
- `@overkill-dev/bench` may want strict single-worker execution for measurement stability
- browser or integration packages may prefer worker pools, file-level isolation, or one-process-per-runtime strategies

The concept should therefore treat execution strategy as a negotiated run plan built from package-provided requirements and constraints, with orchestration resolving the final plan.

Remote execution is not a default mode, but it should be treated as a real architectural direction from the start, especially for browser and integration-heavy workflows.

## Reporter Model

Reporters should support two distinct modes:

- real-time reporters that observe start, progress, and completion events
- final-result reporters that only consume the finished run result

This matches the existing code direction and keeps HTML or file-writing reports from pretending they need streaming output when they do not.

When multiple reporters are configured, Overkill should conceptually distinguish output sinks such as:

- raw stdout and stderr
- managed stdout and stderr line intents
- files or directories
- in-memory or machine-consumable event streams

The preferred direction is for orchestration to detect obvious sink conflicts,
especially multiple reporters trying to own the same raw stream or multiple
managed primary reporters for the same stream. Managed supplemental reporters
may cooperate with one managed primary reporter through output intents, which
the runner renders through a single configured output renderer.

The core should preserve the necessary detail for different reporter styles without forcing one presentation:

- human-first terminal summaries
- structured machine payloads
- richer artifact-oriented HTML or file reports

## Baselines

Overkill uses **baseline** as the umbrella term for checked-in artifacts that are compared during runs and only updated intentionally.

Baseline subtypes include:

- content snapshots
- visual or terminal snapshots
- performance baselines and budgets

The shared workflow matters:

- baselines are stored in version control
- changes are reviewed
- updates are explicit
- stale baselines are detectable

The semantics still differ. Performance baselines need thresholds, normalization, and drift rules that ordinary content snapshots do not.

## Standard Distribution

Fine-grained packages remain first-class, but users should not need to
assemble many packages before getting a normal TypeScript test runner.
The standard install package is `@overkill-dev/test`.

The standard distribution includes the Node-first stack:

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

The standard distribution is a packaging convenience, not the architectural
source of truth. The root `@overkill-dev/test` import is reserved for the
authoring hot path and lightweight doubles. Other standard features are
available through explicit subpaths such as `@overkill-dev/test/config`,
`@overkill-dev/test/reporters`, `@overkill-dev/test/assert`,
`@overkill-dev/test/bench`, `@overkill-dev/test/property`, `@overkill-dev/test/resources`, and
`@overkill-dev/test/baselines`.

Optional packages stay separate installs when they are domain-specific,
heavyweight, or aimed at a narrower audience. That includes browser and
browser-benchmark packages, model/differential/linearizability
packages, the native type-test family, mutation integrations, ESLint and AWS CDK
adapters, contract adapters, accessibility adapters, and similar focused
integrations.

Installing an optional package does not mutate the CLI. Optional packages
integrate through explicit imports, typed profiles, resource factories,
reporters, baseline adapters, or authoring helpers.

## Test Data And Identity

Overkill should treat test data and identity as shared concepts rather than ad-hoc strings.

That includes:

- annotations for selection and reporting
- controls for execution knobs
- facts and observed results from execution
- stable test and case identities
- runtime and workload identities
- artifact identities derived from those parts

These concepts connect selection, reproducibility, reporting, baselines, and benchmark policies.

## Tooling Openness

Overkill should stay open to external tooling from the beginning.

That includes:

- type-test adapters
- mutation testing through Stryker
- explicit coverage tooling
- editor or IDE integrations
- MCP servers and other machine-consumers

The engine and orchestration layers should preserve the machine-readable data these integrations need rather than assuming terminal output is the only product surface.

## Defaults

The concept currently assumes:

- modern Node, with Node 26 as the preferred baseline
- ESM-first package shape
- TypeScript focus rather than general JavaScript coverage
- single-process concurrent execution by default for ordinary microtests
- Node-first process budgeting, with hard attribution requiring supervised
    process boundaries
- seeded randomized order by default, with lexical order as an explicit
    opt-out
- stable identity and selection annotations as first-class concepts
- coverage is off by default, but should be easy to enable through explicit tooling
- watch mode should lean on Node's built-in `--watch` behavior by default
- no hooks in the default microtest story
- no hidden module interception in the core story
- orchestration resolves execution strategy from explicit constraints instead of burying it in one runner default

## Relationship To Existing Tools

Overkill takes ideas from many systems without copying their whole world:

- Playwright fixtures show that typed runtime composition can scale
- Deno shows direct module-based registration can stay simple
- Bun validates seeded randomization as a normal runner feature
- Go shows the enduring value of flat, table-driven testing
- Rust shows that a runner can support both panic/throw style and explicit result style
- ZIO Test and Swift Testing show useful trait/aspect models for cross-cutting behavior

The goal is not novelty for its own sake. The goal is to assemble a cleaner testing model for TypeScript.

## Sources

Key sources used across the concept documentation:

- Node permissions: <https://nodejs.org/api/permissions.html>
- Node V8 coverage: <https://nodejs.org/api/v8.html>
- Playwright fixtures: <https://playwright.dev/docs/test-fixtures>
- Deno test registration: <https://docs.deno.com/api/deno/~/Deno.test>
- Bun test runner: <https://bun.sh/docs/test>
- Go subtests: <https://go.dev/blog/subtests>
- Rust testing model: <https://doc.rust-lang.org/rust-by-example/testing/unit_testing.html>
