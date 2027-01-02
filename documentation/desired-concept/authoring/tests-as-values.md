# Tests As Values

## Position

Tests-as-values should be the **preferred first-party high-level authoring
mode** in Overkill.

Most JS test runners, including Jest, Vitest, Mocha, AVA, and `node:test`, treat the act
of calling `describe(...)` and `test(...)` as a side effect of _loading the
module_. The runner imports the file; the imported file mutates a hidden
registry; later the runner walks the registry. The test definitions are not
addressable until the file has been evaluated.

This works, and it has historical reasons (xUnit, RSpec, etc.). It is also
the source of several recurring problems:

- "discover only" without "execute" requires running the whole import
    graph
- ordering of `describe` / `test` calls becomes load-bearing in subtle
    ways
- conditional registration (`if (env) test('only on linux', ...)`) is
    hidden from external tools
- IDE outlines, MCP servers, mutation testers, coverage UIs all need to
    re-evaluate the file or run a parser to see the test list
- parallel collection from many files races over the same global registry

The alternative, validated by `elm-test`, Haskell `tasty`, ZIO Test, and
ScalaCheck: **tests are values**. A test file _exports_ a value describing
its tests. The runner imports the module, walks the value, and decides what
to execute.

This is the authoring-layer expression of [Principles § Data Over Side Effects](../decisions/principles.md#data-over-side-effects): tests are returned as data, not registered via the act of
loading the module. It should be treated as the first-party answer at
the high-level authoring layer, not as a discarded side experiment.

## What It Looks Like

```ts
import { suite, table, test } from '@overkill-dev/test';

export const testNode = suite('users', [
    test('build', (scope) => {
        scope.assert.equal(buildUser('Ada').name, 'Ada');
        return scope.assert.collect();
    }),

    test('validates', (scope) => {
        scope.assert.fail(buildUser(''), 'empty name');
        return scope.assert.collect();
    }),

    table({
        title: 'round-trip',
        cases,
        caseTitle(parameters) {
            return `should round-trip ${parameters.kind}`;
        },
        test(scope) {
            scope.assert.equal(
                parse(serialize(scope.parameters.input)),
                scope.parameters.expected
            );
            return scope.assert.collect();
        }
    })
]);
```

The named export `testNode` is a `Suite`, a plain data tree. The runner imports
that value and hands it to orchestration:

```ts
const mod = await import(file);
const tree: TestNode = mod.testNode;
await run(tree);
```

Discovered test entry modules expose exactly one runtime export, `testNode`,
owned by the selected engine. Discovery rejects missing or invalid roots and
additional runtime exports. Every invalid entry module is reported as a runner
error in the same run, before any test executes. If all modules load, every file
with an invalid test plan, such as an empty suite, is reported the same way.
Support modules may export reusable assertions, macros, and suite fragments.
Type-only exports are erased and do not participate in this runtime check. The
source-level restriction on forwarding another module's root belongs to
[the ESLint plugin](./higher-test-layers.md#test-entries-and-runtime-ownership).

That's it. No registry, no hidden cross-file module-load side effects, no
order dependence on when `test()` happens to be called.

That "no registry" claim is about _discovery_: the runner never runs
registration code to learn what tests exist; it reads the exported
value. It does not forbid runtime-internal bookkeeping that discovery
never consults. Run Counts, for instance, has the node constructors
record each constructed node into a run-scoped collection used only to
report orphaned nodes; that collection never feeds discovery and leaves
the exported `testNode` unchanged. See
[Run Counts § Orphan Detection](../architecture/run-counts.md#orphan-detection).

For projects with shared domain test code, stable aliases backed by
`package.json#imports` are still useful:

```json
{
    "imports": {
        "#tests/assertions": "./testing/assertions.ts",
        "#tests/runtimes/api": "./testing/runtimes/api.ts"
    }
}
```

That keeps domain imports stable without making aliases responsible for
profile selection. The ordinary authoring helpers still come from
`@overkill-dev/test`.

An important consequence of this model is that `test(...)`, `table(...)`,
and `suite(...)` are ordinary value constructors. A node may be created
first and attached later:

```ts
const sharedRoundTrip = test('round-trip', (scope) => {
    scope.assert.equal(parse(serialize(user)), user);
    return scope.assert.collect();
});

export const testNode = suite('users', [
    sharedRoundTrip
]);
```

That temporary detachment is a feature, not a misuse. The semantic boundary
is **reachability from the execution root**: only nodes reachable from the
root used for the run participate. Collection, filtering, sharding, and plan freeze
are described in
[Composition Order](../architecture/composition-order.md).

`TestNode` is still a real value, but not just a structural TypeScript
shape. Engine constructors brand every node with a private symbol, and
engine rejects plain objects that merely look like `TestNode`s. That keeps
the values model explicit while preserving exact identity for features such
as orphan detection and run counts.

The preferred DX is that direct execution does not require a mandatory
self-run call in every test file. Two direct-file entry paths should be
treated as first-class:

```bash
overkill run source/users.test.ts
```

and:

```bash
node source/users.test.ts
```

The first path preserves the exported value for tooling without requiring
per-file boilerplate. The second path is fully supported through an explicit
authoring helper:

```ts
import { runIfMain, suite, test } from '@overkill-dev/test';

export const testNode = suite('users', [
    test('build', (scope) => {
        scope.assert.equal(buildUser('Ada').name, 'Ada');
        return scope.assert.collect();
    })
]);

await runIfMain(import.meta, testNode);
```

`runIfMain(...)` is not a second-class escape hatch. It is the supported
companion path for teams that want a test file to behave like an ordinary
Node entrypoint while still exporting the same suite value for tooling.
What the concept rejects is silent bare-`node` auto-detection of a
conventional exported suite value without that explicit helper.

For multi-file bare-`node` runs, use an aggregate suite entrypoint:

```ts
import { runIfMain, suite } from '@overkill-dev/test';
import { testNode as orders } from './orders.test.ts';
import { testNode as users } from './users.test.ts';

export const testNode = suite('all', [ users, orders ]);

await runIfMain(import.meta, testNode, {
    root: { title: 'all', annotations: {}, controls: {} },
    reporters: [ createDotReporter() ]
});
```

The aggregate entrypoint is ordinary tests-as-values composition. Leaf files
keep exporting composable `TestNode` values; `runIfMain(...)` wraps the chosen
node in an execution root for direct Node runs. It uses the matching runner
profile when the current file is covered by one profile's file policy, falls
back to the configured `microtest` profile, and uses default reporters when no
reporter is configured. The selected profile keeps its configured process
model, scheduling, worker lifecycle, runtime matrices, resources, and
placement behavior.

For isolated profiles, the coordinator treats the `runIfMain(...)` argument as
the expected plan and re-imports the module in the configured child or worker.
The module must conventionally export the same value as `testNode`. Collection
fails before `run-start` if the normalized plans differ.

Bare `node file.ts` must evaluate the entrypoint once before `runIfMain(...)`
can delegate to the coordinator. Code before that call is outside supervised
isolation. Use `overkill run file.ts` when the initial import must also occur
inside the configured isolation boundary.

## Why This Is Better

### Discoverable without executing

`overkill list` walks the exported value. It does not need to execute any
test body, instantiate any fixture, or import any user code beyond evaluating
the module. Listing 10,000 tests across 200 files takes the cost of 200
imports of pure data.

### Programmatic surfaces become trivial

IDE plugins, MCP servers, mutation testers, coverage UIs all consume a
`TestNode` value. There is no parsing of `describe` source, no AST walk, no
re-running with a `--list` flag that re-imports everything.

### Temporary detached nodes are valid composition

Because tests are plain values, helper modules may expose more nodes than one
consumer uses:

```ts
// helpers/user-cases.ts
export const userCases = {
    roundTrip: test('round-trip', roundTripBody),
    parseError: test('parse error', parseErrorBody)
};

// users.test.ts
import { userCases } from './helpers/user-cases.ts';

export const testNode = suite('users', [ userCases.roundTrip ]);
```

This is valid and intentional. The runner should not treat every constructed
node as an obligation to appear in every final suite tree. What matters is:

- nodes are plain values that may be named, stored, exported, and reused
- only nodes reachable from the execution root are part of the run
- unreachable nodes may be a mistake, but they may also be a legitimate
    unused subset of a reusable catalog

That is why the value-oriented model is preferred over a more restrictive
builder API that tries to make every detached node impossible. The stricter
API would remove a real composition benefit of tests-as-values.

### Conditional registration is visible

```ts
import { skippedTest, suite, test } from '@overkill-dev/test';

const unameCase =
    process.platform === 'linux'
        ? test('uname', (scope) => {
              scope.assert.equal(runUname(), 'Linux');
              return scope.assert.collect();
          })
        : skippedTest('uname', 'not linux');

export const testNode = suite('platform', [
    test('linux', linuxOnly, ...),
    unameCase,
]);
```

The condition is just an array element. Filters and reporters see the same
structure. Compare with the imperative version where an `if` around `test()`
silently elides the test from the registry, invisible to listings.

`skippedTest(title, reason)` is the first-party visible skip primitive for
every test family. It creates a leaf `TestCase` with a
mandatory non-empty reason. It is not `.skip`, xfail, fixme, quarantine, retry,
or selection; it records that the runner saw the case and deliberately did not
execute user code.

### Ordering is structural

The order of children in a suite is the order they appear in the array.
Sorting, shuffling, and other orchestration steps operate on a tree, not on
side-effects in a global registry.

### Parallel collection is free

Multiple workers can each `import` test files and produce local trees
independently. The test-definition model has no shared registry to
race over.

### No "global before everything" footgun

Imperative test files often grow a top-level constant that runs once when the
module loads. With tests-as-values, the suite is the only thing that runs at
module load. Anything more expensive lives in fixtures, which the runner
controls.

### Cancellation is structural

The runner walks the tree with an `AbortSignal`. Cancellation aborts the
walk. There is no half-registered global state to clean up.

### Reproducibility improves

Two runs of `overkill list` produce identical output as long as the file's
exported `testNode` is identical. Imperative registration can produce different
output if module evaluation has any non-determinism.

## The Underlying Type

Sketch of the data model:

```ts
declare const testNodeBrand: unique symbol;

type TestNode = (TestCase | Suite | Table) & {
    readonly [testNodeBrand]: true;
};

type TestCase = {
    readonly kind: 'test';
    readonly title: string;
    readonly annotations: TestAnnotations;
    readonly controls: TestControls;
    readonly execution:
        { readonly kind: 'body'; readonly body: TestBody; } |
        { readonly kind: 'skip'; readonly reason: string; };
};

type ParameterizedTestScope<TParameters> = TestScope & {
    readonly parameters: TParameters;
};

type Suite = {
    readonly kind: 'suite';
    readonly title: string;
    readonly annotations: TestAnnotations;
    readonly controls: TestControls;
    readonly children: ReadonlyArray<TestNode>;
};

type Table = {
    readonly kind: 'table';
    readonly title: string;
    readonly annotations: TestAnnotations;
    readonly controls: TestControls;
    readonly cases: ReadonlyArray<TableCase>;
    readonly run: (case_: TableCase, scope: ParameterizedTestScope<TableCase>) => Promise<TestOutcome> | TestOutcome;
};
```

`TestAnnotations` and `TestControls` are the structures defined in
[Test Data And Selection](../architecture/test-data-and-selection.md). The runner
walks the tree. The detailed collection-to-plan pipeline lives in
[Composition Order](../architecture/composition-order.md).

The important typing rule is:

- plain tests receive `TestScope`
- parameterized/generated cases receive a refined context with
    `scope.parameters`
- `parameters` is not part of the ordinary top-level case API for
    non-parameterized tests

## Tables As Local Convenience

Tables should exist as a small first-party convenience helper for local
parameterized cases, not as a competing reuse philosophy.

The preferred shape is:

```ts
table({
    title: 'json parser',
    cases,
    caseTitle(parameters, index) {
        return `should parse ${parameters.kind} #${index + 1}`;
    },
    test(scope) {
        scope.assert.deepEqual(
            parse(scope.parameters.input),
            scope.parameters.expected
        );
        return scope.assert.collect();
    }
});
```

The settled semantics should be:

- `title` names the table/group
- `cases` is plain data, not a second row-wrapper DSL
- `caseTitle` is optional and derives each expanded child case title
- `caseTitle` receives the original row value and a zero-based index
- if `caseTitle` is omitted, Overkill generates deterministic fallback
    titles such as `case 1`, `case 2`, ...
- the callback is named `test` and receives the ordinary `scope` object
    refined with `scope.parameters`
- reachable tables must contain at least two rows
- tables are authoring sugar over the same underlying expansion model as
    other parameterized helpers; whether that shares macro machinery
    internally is an implementation detail

After expansion, sibling concrete test titles must be unique. If two table
cases, macro expansions, or generated cases produce the same final sibling
title under one parent suite, collection/planning should fail rather than
silently suffixing or deduplicating them.

Nested suites are intentionally allowed. They are useful for:

- grouping related behaviors under one named subtree
- importing reusable suite fragments
- macro-generated law/contract bundles
- preserving a meaningful result tree for reporters and selection

But they should stay a **structural** tool, not a lifecycle/setup tool.
Overkill's answer to shared setup is still resources, macros, and explicit
composition rather than ever-deeper nested suite trees pretending to be
fixture scopes.

Runtime subtests are not part of the first-party concept. A test body should
not be able to create new test cases through an API such as `scope.test(...)`
or `scope.subtest(...)`. Any child cases must exist in the collected tree
before execution starts, either as nested `suite(...)` values, `table(...)`
expansions, or macro output.

This is a deliberate boundary, not a missing convenience. Runtime subtests
make completion, parent context ownership, cancellation, and reporting depend
on behavior inside an already-running test. Overkill keeps those concerns in
collection and planning instead.

## Relationship To Other DSLs

Other DSLs may still be built on top of the same engine and tree model.

But the first-party stance should stay strict:

- tests-as-values is the chosen first-party high-level authoring model
- alternative registration DSLs are valid third-party directions
- Overkill should not ship several co-equal first-party DSLs at the same
    level

## Macros And Parameterized Tests

A "macro" in Overkill is a function that takes parameters and returns a
`TestNode` (typically a `Suite` or a specialized case-expansion helper). It
is the recommended reuse mechanism for cross-cutting test patterns and the
principal anti-hook tool.

There is no separate runtime "macro object" in the core model. A macro is
just ordinary tree construction.

The first-party ergonomics layer exposes `defineMacro(...)` as the canonical
source-aware declaration form:

```ts
import { defineMacro, suite } from '@overkill-dev/test';
import { property } from '@overkill-dev/test/property';

const lawsOfMonoid = defineMacro(
    <T>(parameters: MonoidLaws<T>) => {
        const { name, empty, concat, gen, eq } = parameters;
        return suite(`monoid laws: ${name}`, [
            property({
                title: 'left identity',
                generator: gen,
                test(x, sample) {
                    sample.assert.equal(eq(concat(empty, x), x), true);
                    return sample.assert.collect();
                }
            }),
            property({
                title: 'right identity',
                generator: gen,
                test(x, sample) {
                    sample.assert.equal(eq(concat(x, empty), x), true);
                    return sample.assert.collect();
                }
            })
        ]);
    }
);
```

That helper should stay optional sugar only:

- it does not register anything implicitly
- it does not change execution semantics
- plain functions returning `TestNode` remain equally valid macros
- its value is source-location forwarding, clearer typing/tooling, and a
    recognizable first-party declaration form, not a second macro system

`defineParameterizedTestBody(...)` covers the narrower case where only a test
body is reused with one explicit data value:

```ts
import { defineParameterizedTestBody, test } from '@overkill-dev/test';

const checkMissingName = defineParameterizedTestBody<{
    readonly name: string;
}>((scope, data) => {
    scope.assert.equal(data.name.trim(), '', { message: 'missing name' });
    return scope.assert.collect();
});

export const missingName = test('rejects missing name', checkMissingName({ name: '' }));
```

Both helpers record the helper application site before the concrete test or
assertion construction site. That keeps reused tests and failures attributable
to the authored callsite that selected the reusable behavior.

For native type tests, tables and reused macro bodies follow the
[Static Bodies And Source Ownership](./testing-models.md#static-bodies-and-source-ownership).
Runtime rows and generic applications do not specialize shared checker bodies;
forwarded application locations do not establish assertion-body ownership.

```ts
import { suite } from '@overkill-dev/test';
import { gen as generators, property } from '@overkill-dev/test/property';

function lawsOfMonoid<T>(parameters: MonoidLaws<T>): TestNode {
    const { name, empty, concat, gen, eq } = parameters;
    return suite(`monoid laws: ${name}`, [
        property({
            title: 'left identity',
            generator: gen,
            test(x, sample) {
                sample.assert.equal(eq(concat(empty, x), x), true);
                return sample.assert.collect();
            }
        }),
        property({
            title: 'right identity',
            generator: gen,
            test(x, sample) {
                sample.assert.equal(eq(concat(x, empty), x), true);
                return sample.assert.collect();
            }
        }),
        property({
            title: 'associativity',
            generator: generators.tuple(gen, gen, gen),
            test(values, sample) {
                const [ a, b, c ] = values;
                sample.assert.equal(
                    eq(concat(concat(a, b), c), concat(a, concat(b, c))),
                    true
                );
                return sample.assert.collect();
            }
        })
    ]);
}

export const testNode = suite('string concat', [
    lawsOfMonoid({ name: 'string', empty: '', concat: (a, b) => a + b, gen, eq })
]);
```

Three properties for free, no boilerplate, fully typed. This is borrowed
directly from cats-laws / scalacheck-laws / `Test.QuickCheck.Classes`. A
single law bundle replaces dozens of example tests.

## Macro Callsite Data

Because macros are plain functions, Overkill has to preserve the authored
callsite deliberately rather than assuming the JavaScript stack will make it
obvious later.

The concept should therefore commit to this rule:

- node-construction data is captured at macro application time
- listings, failures, and tooling should prefer the macro application site
    over the macro implementation site where practical
- a generated subtree may have many internal test nodes, but the user-
    authored application call remains the meaningful definition location for
    the bundle as a whole

This is a callsite-capture rule on `test(...)`, `suite(...)`, `table(...)`,
and related helpers, not a reason to invent a second macro runtime type.

## Filters Become Tree Walks

[Test Data And Selection](../architecture/test-data-and-selection.md) describes filtering by tags, ownership, file paths, and identity. Tests-as-values makes the implementation trivial:

```ts
function selected(node: TestNode, filter: Filter): TestNode | null {
    if (node.kind === 'test') {
        return filter.allows(node.annotations) ? node : null;
    }
    if (node.kind === 'table') {
        return filter.allowsAny(node.annotations) ? node : null;
    }
    const kept = node.children.map((c) => selected(c, filter)).filter(Boolean);
    return kept.length === 0 ? null : { ...node, children: kept };
}
```

Filtering produces a smaller tree. Listing returns the tree. Executing walks
the tree. The same data structure feeds every operation.

## Current Product Stance

Overkill should make the value-oriented path strong enough that it does not
need a co-equal first-party registration DSL at the same layer.

The design goal is:

- engine primitives for very small direct use
- one preferred first-party value-oriented authoring layer
- third-party freedom to build alternate DSLs on top of the same engine

This is the cleanest form of the "API-First" principle the overview names.

## Composition And Validation

### Shared Setup

Effectful setup and teardown use resources with explicit file/suite lifetimes.
Pure fixture data may be constructed alongside the suite declaration:

```ts
const fixtures = { a: { id: '1' }, b: { id: '2' } };

export const testNode = suite('users', [
    test('a', (scope) => {
        scope.assert.equal(buildUser(fixtures.a).id, '1');
        return scope.assert.collect();
    }),
    test('b', (scope) => {
        scope.assert.equal(buildUser(fixtures.b).id, '2');
        return scope.assert.collect();
    })
]);
```

Pure execution dependencies may defer initialization until the body. First-party
setup/teardown hooks are outside this authoring model.

### Suite Composition

Large suites compose smaller suite values, tables, and macros. These remain
ordinary tree operations with explicit children and no registration side effects.

### Definition Validation

Typed constructors and structural validation reject malformed test values and
suite structure before execution.

Reachable suites and tables must expand to at least one executable case.
Planning rejects empty reachable suites and tables before execution.

### Execution Order

Suite arrays define structural order. The runner applies configured execution
ordering to the resolved plan and records the seed and realized order for
reproduction.

## Cross-References

### Deferred Module Evaluation

`import defer` allows an execution dependency's synchronous initialization to
wait until a namespace member is first accessed. This supports host-side tests
with expensive initialization while preserving a synchronous test body:

```ts
import defer * as heavy from './heavy-module.ts';

export const testNode = suite('heavy', [
    test('uses heavy', (scope) => {
        scope.assert.equal(heavy.compute(), 42);
        return scope.assert.collect();
    })
]);
```

The module graph is loaded and linked up front. Only synchronous evaluation is
deferred; asynchronous dependencies and their required dependencies evaluate
eagerly. Accessing the namespace during collection also triggers evaluation.
Test definitions remain fully collected before selection.

Use this form where the declared runtime/loader supports it. TypeScript accepts
and preserves the syntax rather than downleveling it; native execution or an
explicit compatible transform is required. Do not assume support from the
project's Node version or silently add a loader. See the
[TypeScript documentation](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-9.html#support-for-import-defer)
and [proposal semantics](https://github.com/tc39/proposal-defer-import-eval#semantics).

Browser delivery must also support the syntax and the complete module graph.
Deferred evaluation does not make Node-only imports browser-compatible or
transfer host modules into a browser realm.

### Dynamic Execution Dependencies

Definition collection remains authoritative and complete before selection.
Body-only dependencies can also load asynchronously when a selected body executes:

```ts
export const testNode = suite('heavy', [
    test('uses heavy', async (scope) => {
        const heavy = await import('./heavy-module.ts');
        scope.assert.equal(heavy.compute(), 42);
        return scope.assert.collect();
    })
]);
```

The heavy dependency is not evaluated during listing. Browser delivery may
still transform/resolve its graph before execution without evaluating it.
Cross-realm bodies can use explicit implementation references with readable
definition metadata. Neither form authorizes lazy discovery of additional tests
after selection or automatic serialization of closures.

### Assertions And Results § Protocol Layer

See [Assertions And Results § Protocol Layer](./assertions-and-results.md#protocol-layer-structured-outcomes).

Tests-as-values composes with the returned-value outcome model: a test is a
value with a `run` function returning a `TestOutcome` value. Both ends of
the test lifecycle are pure data:

- the test definition is data (the suite tree)
- the test result is data (the outcome)

The runner's job is `(SuiteTree, Filter, Profile) -> Promise<RunResult>`:
a function from data to data. No global registry, no thrown exceptions on
the success path, no hidden cross-file registration state.

### Capability Handles

Tests-as-values + capability handles + recording variants give a fully
deterministic test as a function:

```ts
type TestRun = (input: { runtime: RuntimeHandles; seed: bigint; }) => Promise<{
    outcome: TestOutcome;
    effects: ReadonlyArray<RecordedEvent>;
    snapshot: RuntimeSnapshot;
}>;
```

Replaying a test means running this function with the same runtime snapshot
and seed. Recording means saving the resulting snapshot. Determinism comes
out for free because every input is explicit.

### IDE / MCP / Tooling

Because the test definitions are values, an external tool can:

- import the file and walk `testNode` to enumerate tests
- call `test.run(scope)` for individual tests with a custom scope
- compute a stable identity for each test (file + path-in-tree + name +
    parameterization) without parsing source code
- diff two runs by comparing tree shapes

This makes Overkill's machine-readable surface (named in
[Package Architecture § Extension Surfaces](../architecture/package-architecture.md#extension-surfaces)) genuinely
free, rather than a reporter-output parser kludge.

## Influences

- Elm `elm-test`: the cleanest existing realization of tests-as-values in
    a popular runner
- Haskell `tasty`: `TestTree` is the canonical name for the same idea
- ZIO Test value-oriented test definitions
- ScalaCheck: `Prop` values
- Jane Street's `inline_test`: tests are first-class values registered by
    a parsetree extension
- Rust 1.0+: `#[test]` produces values consumed by a test harness, not
    registered into a global

## Recommendation

- `@overkill-dev/engine` exposes `TestNode` as a stable branded type
- `@overkill-dev/test` exports `suite`, `test`, `table`, and the imperative
    sugar layer; both produce the same `TestNode` value
- files export their root node as named `testNode`
- the runner walks the value; nothing relies on module-load side effects
- listing, filtering, IDE introspection, MCP servers, and remote
    execution all consume `TestNode` directly

## Sources

- [elm-test: `Test` and `Expect`](https://package.elm-lang.org/packages/elm-explorations/test/latest/Test)
- [Haskell `tasty`: `TestTree`](https://github.com/UnkindPartition/tasty)
- [ZIO Test reference](https://zio.dev/reference/test/why-zio-test/)
- [TC39 `import defer` proposal](https://github.com/tc39/proposal-defer-import-eval)
- [Jane Street `inline_test` documentation](https://blog.janestreet.com/automatically-generated-tests-and-property-based-testing/)
