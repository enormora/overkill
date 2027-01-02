# `@overkill-dev/test`

Standard user-facing Overkill distribution.

This package ships the public `overkill` binary and the staged root authoring
facade. The binary parses the minimal command surface and delegates
execution to `@overkill-dev/run/command-line`.

## Quick start

Install the standard distribution:

```sh
npm install -D @overkill-dev/test
```

Create `overkill.config.ts`:

```ts
import { defineConfig } from '@overkill-dev/test/config';

export const config = defineConfig({
    profiles: {
        microtest: {
            testFamily: 'microtest',
            files: {
                include: [ 'source/**/*.test.ts' ]
            }
        }
    }
});
```

Create `source/calculator.test.ts`:

```ts
import { suite, test } from '@overkill-dev/test';

function add(left: number, right: number): number {
    return left + right;
}

export const testNode = suite('calculator', [
    test('adds numbers', (scope) => {
        scope.assert.equal(add(2, 3), 5);

        return scope.assert.collect();
    })
]);
```

Run the configured test files:

```sh
npx overkill run
```

Cases receive a deterministic `scope.seed` and `scope.random` handle. The random
handle supports `integer(minimum, maximum)`, `bytes(length)`, `pick(values)`,
`uuid()`, and `split()`. Each attempt starts from the same stream for the same
run seed and work identity, independently of filtering and execution order.

## Package surface

Current root runtime exports:

- `test`
- `skippedTest`
- `suite`
- `table`
- `defineHarness`
- `defineMacro`
- `defineParameterizedTestBody`
- `createTranscript`
- `recordSink`
- `recordAsyncSink`
- `transcriptUsage`
- `matches` and the `ArgumentMatcher` type for explicit `ts-pattern` arguments
- `doubleUsage`
- `rule`
- `testDouble`
- `testIterator`
- `testAsyncIterator`
- `testIterable`
- `testAsyncIterable`
- `testDisposable`
- `testAsyncDisposable`
- `createTestFacade`
- `runIfMain`

Standard subpaths:

- `@overkill-dev/test/property` re-exports `gen`, `property`, `withProperties`, and
    property authoring types from [`@overkill-dev/property`](../property/readme.md),
    included in the standard distribution. Construction and collection are
    supported; property profiles validate collected policy. Trials run examples,
    automatic edges, and new exploration sequentially within each property.
    Property code loads through this subpath, outside ordinary root imports.
- `@overkill-dev/test/config` exports `defineConfig`, `normalizeConfig`, `loadConfig`, `ConfigError`, and project config
    types.
- `@overkill-dev/test/reporters` exports `createLineReporter`,
    `createLineTreeReporter`, `createLineProgressReporter`, `createBriefReporter`,
    `createDotReporter`, and
    `createGithubActionsOutputRenderer`.
- `@overkill-dev/test/assert` re-exports assertion-extension helpers from
    `@overkill-dev/assert`.
- `@overkill-dev/test/compatibility` exports `throwingTest` for explicit
    throwable-style test authoring.
- `@overkill-dev/test/resources` re-exports typed resource and runtime
    descriptors from `@overkill-dev/resources`, including
    `createTemporaryDirectoryResource(...)`, `defineLocalServiceResource(...)`,
    `createLocalHttpServiceResource(...)`, `createLocalProcessServiceResource(...)`,
    and `createSimulatedHttpServerResource(...)`. It also adds
    `withRuntime(...)`, `withResource(...)`, and `withResources(...)` for
    runner-aware binding. HTTP resource handles expose the same normalized,
    read-only interaction transcripts as `@overkill-dev/resources`.
- `@overkill-dev/test/simulation` re-exports simulation descriptors from
    `@overkill-dev/simulation`. Import `@overkill-dev/simulation/http` directly
    for the standalone HTTP launcher.
- `@overkill-dev/test/bench` re-exports benchmark authoring, collectors, calibration,
    cold-module imports, timelines, and ordinary node-authoring helpers from
    [`@overkill-dev/bench`](../bench/readme.md), included in the standard
    distribution. `benchmark(...)`, `moduleBenchmark(...)`, and `commandBenchmark(...)`
    measure functions, imports, and programs and generate budget assertions. Bench code stays behind this explicit subpath,
    outside root imports and ordinary microtest startup.
- `@overkill-dev/test/baselines` exports shared adapter, identity, entry, and change
    contracts plus pure identity, planning, and inventory operations. Existing types
    retain performance defaults. See [baselines](../baselines/readme.md).
    Register ordinary adapters with `defineBaselineAdapter` from `@overkill-dev/test/config`;
    ordinary commands live under `overkill baseline`. Performance baseline commands
    live under `overkill bench baseline`.

Implemented root authoring forms:

```ts
import { doubleUsage, skippedTest, suite, table, test, testDouble } from '@overkill-dev/test';

export const testNode = suite('users', [
    test('loads user', (scope) => {
        const loadUser = testDouble.returns({ id: '42', name: 'Ada' });

        scope.assert.equal(loadUser('42').name, 'Ada');
        scope.assert(doubleUsage.calledOnceWith, loadUser, [ '42' ]);
        return scope.assert.collect();
    }),
    table({
        title: 'role access',
        cases: [ 'admin', 'reader' ],
        caseTitle(role) {
            return role;
        },
        test(scope) {
            scope.assert.true(canLoadUser(scope.parameters));
            return scope.assert.collect();
        }
    }),
    skippedTest('loads platform user', 'requires linux')
]);
```

The root doubles exports are the current lightweight public surface from
`@overkill-dev/doubles`. Import the leaf package directly when documenting or
testing doubles package ownership.

Nodes created through this root facade are family-neutral. The selected runner
profile owns family policy, capture support, process usage policy, and timeout
validation.

Use the object form when attaching annotations or controls. Annotations on the
exported top-level `testNode` apply to the whole module's test tree.
`controls.duplicateExecution: 'idempotent'` declares that a case may be safely
duplicated by an opted-in runner policy. Use `forbidden` to clear inherited
duplicate safety for a specific case.

`skippedTest(title, reason)` creates a visible leaf test with a mandatory
reason. It is discovered, listed, reported as skipped, and never runs user
code. Object form is `skippedTest({ title, annotations, controls, reason })`.

`throwingTest` is available from the compatibility subpath when a test should
pass by completing normally instead of returning `scope.assert.collect()`:

```ts
import { throwingTest } from '@overkill-dev/test/compatibility';

export const testNode = throwingTest('legacy assertion', (scope) => {
    scope.assert.equal(add(2, 3), 5);
});
```

The throwing body receives `scope.assert`, `scope.require`, and `scope.signal`.
It does not expose `scope.plan` or `scope.assert.collect`.

```ts
export const testNode = suite({
    title: 'users',
    annotations: { tags: [ 'auth' ] },
    children: [
        test({
            title: 'loads user',
            annotations: { tags: [ 'critical' ] },
            controls: { timeoutMilliseconds: 1_000 },
            body(scope) {
                scope.assert.equal(loadUser('42').name, 'Ada');
                return scope.assert.collect();
            }
        })
    ]
});
```

`table` expands its `cases` into engine table cases during authoring. The
body receives the original row value as `scope.parameters`; default row titles
are `case 1`, `case 2`, and so on. Reachable tables must contain at least two
rows.

`defineHarness` creates reusable test-side harness constructors:

```ts
const userHarness = defineHarness({
    loadUser: () => testDouble.resolves<() => Promise<User>>(user)
}, (parts) => {
    return {
        subject: createUserService({ loadUser: parts.loadUser }),
        ...parts
    };
});

const harness = userHarness.create();
```

Object-form part factories run fresh for each `create()` call. Sparse
overrides replace final part values; overridden factories are not called.
Function-form harnesses support richer sync or async setup:

```ts
const renderUser = defineHarness(async (overrides: {
    readonly loadUser?: () => Promise<User>;
}) => {
    const loadUser = overrides.loadUser ?? testDouble.resolves<() => Promise<User>>(user);

    return {
        loadUser,
        rendered: await render(<UserPage loadUser={loadUser} />)
    };
});
```

`createTranscript` records ordered interaction entries as tuple values:

```ts
const transcript = createTranscript<readonly [kind: 'state', value: number]>();

transcript.record('state', 1);

scope.assert(transcriptUsage.exactly, transcript, [
    [ 'state', 1 ]
]);
```

`transcript.sink(kind)` creates a void test double that records each call as
`[kind, ...args]`. The double call history and transcript entries reset
independently.

```ts
const transcript = createTranscript<readonly [kind: 'warn', message: string]>();
const warn = transcript.sink<(message: string) => void>('warn');

warn('retrying');

scope.assert(transcriptUsage.contains, transcript, [ 'warn', 'retrying' ]);
scope.assert(doubleUsage.calledOnceWith, warn, [ 'retrying' ]);
```

`recordSink` and `recordAsyncSink` subscribe immediately and return disposable
transcripts for callback-based sources:

```ts
const states = recordSink<readonly [kind: 'state', value: number]>((record) => {
    return store.subscribe((value) => {
        record('state', value);
    });
});

const events = recordAsyncSink<readonly [kind: 'event', value: Event]>((record) => {
    return queue.listen((value) => {
        record('event', value);
    });
});
```

`defineMacro` preserves source locations for reusable test-node factories:

```ts
const checkMissingName = defineMacro((title: string) =>
    test(title, (scope) => {
        scope.assert.equal(buildUser('').name, '', { message: 'missing name' });
        return scope.assert.collect();
    })
);

export const testNode = suite('users', [
    checkMissingName('rejects missing user name')
]);
```

`defineParameterizedTestBody` captures the callsite where data is bound to a
test body:

```ts
const checkName = defineParameterizedTestBody<{ readonly name: string; }>(
    (scope, data) => {
        scope.assert.equal(buildUser(data.name).name, data.name);
        return scope.assert.collect();
    }
);

export const testNode = suite('users', [
    test('builds Ada', checkName({ name: 'Ada' }))
]);
```

Runtime handles stay behind the resources subpath:

```ts
import { createTestFacade } from '@overkill-dev/test';
import {
    composeRuntimes,
    createTemporaryDirectoryResource,
    defineResource,
    defineRuntime,
    withResource,
    withRuntime
} from '@overkill-dev/test/resources';

const api = createTestFacade({ annotations: { tags: [ 'api' ] } });
const scratch = createTemporaryDirectoryResource('scratch');
const database = defineResource({
    name: 'database',
    scope: 'per-file',
    requirements: [],
    dependencies: {},
    acquire() {
        return openDatabase();
    },
    deserializeHandle(payload) {
        return { url: payload.url };
    },
    dispose(database) {
        return database.close();
    },
    serializeHandle(database) {
        return { url: database.url };
    }
});

const runtime = defineRuntime({
    name: 'api',
    dimensions: {},
    resources: { database, scratch },
    requirements: []
});

api.test(
    'loads user',
    withRuntime(runtime, (scope) => {
        scope.assert.true(scope.signal instanceof AbortSignal);
        scope.assert.equal(typeof scope.runtimes.api.database, 'object');
        return scope.assert.collect();
    })
);

api.test(
    'writes scratch output',
    withResource(scratch, (scope) => {
        scope.assert.true(scope.signal instanceof AbortSignal);
        scope.assert.true(scope.resources.scratch.path.length > 0);
        return scope.assert.collect();
    })
);
```

Resource wrappers attach descriptors for runner collection and acquire handles
when the body executes. `withRuntime(...)` exposes handles at
`scope.runtimes.<runtimeName>`, while `withResource(...)` and
`withResources(...)` expose handles at `scope.resources.<resourceKey>`.
`composeRuntimes(...)` combines leaf runtimes and runtime matrices into one
graph while keeping child runtime names as the public `scope.runtimes` keys.
Nested resource wrappers compose into one per-case acquisition graph before
the body runs when no runner lifecycle policy is active. During normal
runner execution, wrappers declare descriptors and the runner acquires them at
their declared `per-run`, `per-file`, `per-suite`, `per-case`, or
`shared-per-worker` lifetime boundary. Duplicate public `scope.resources` keys or public
`scope.runtimes` names are rejected before planning; resource keys inside
different runtime scopes remain namespaced by their runtime name.
`per-run` resources require `serializeHandle(...)` and
`deserializeHandle(...)`; `per-file` and `per-suite` resources may use those
hooks when the owner handle and consumer handle differ.
Microtest profiles reject collected resource descriptors before execution.

Test bodies receive async-control methods on `scope`:

| Method               | Purpose                                                   |
| -------------------- | --------------------------------------------------------- |
| `drainMicrotasks()`  | Wait for already-scheduled Promise and microtask work.    |
| `yieldToNextTurn()`  | Yield through one Node event-loop turn.                   |
| `settleAsyncWork()`  | Run a bounded set of microtask and next-turn checkpoints. |
| `startInFlight(...)` | Start background Promise work now and observe it later.   |
| `cleanup(...)`       | Register sync or async teardown for test-owned resources. |

```ts
test('logs background failures', async (scope) => {
    const run = scope.startInFlight(() => worker.run());

    await scope.yieldToNextTurn();

    await run.rejects({ message: 'boom' });
    scope.assert.equal(logger.error.interactionCount, 1);
    return scope.assert.collect();
});
```

`settleAsyncWork()` is intentionally bounded. Use it for finite queue
cascades, not as proof that all background work is complete. Work started with
`startInFlight(...)` must settle and be observed before the test ends.

`createTestFacade` creates another narrow authoring surface without selecting
a test family:

```ts
import { createTestFacade } from '@overkill-dev/test';

export const {
    defineMacro,
    defineParameterizedTestBody,
    runIfMain,
    skippedTest,
    suite,
    table,
    test
} = createTestFacade({
    annotations: { tags: [ 'api' ] },
    controls: { capture: 'live' }
});
```

Facades can also bind one runtime graph, direct resources, and project-owned
scope conveniences:

```ts
import { createTestFacade } from '@overkill-dev/test';
import { apiRuntime, scratch } from '#tests/resources';

export const { test } = createTestFacade({
    runtime: apiRuntime,
    resources: { scratch },
    mapScope(scope) {
        return {
            apiUrl: scope.runtimes.api.server.url,
            scratchPath: scope.resources.scratch.path
        };
    }
});

test('loads users', (scope) => {
    scope.assert.true(scope.apiUrl.length > 0);
    scope.assert.true(scope.scratchPath.length > 0);
    return scope.assert.collect();
});
```

`mapScope(...)` sees the base test scope plus facade-bound runtime and
resource handles. Body-specific `withRuntime(...)`, `withResource(...)`, and
`withResources(...)` wrappers still compose into the final body scope, but
they are not inputs to the facade mapper.

`mapScope(...)` may add project-owned convenience properties only. It must not
return reserved scope keys: `assert`, `require`, `plan`, `collect`, `cleanup`,
`signal`, `drainMicrotasks`, `settleAsyncWork`, `startInFlight`,
`yieldToNextTurn`, `attachments`, `runtimes`, `resources`, or `parameters`. Known collisions
are rejected by TypeScript, and dynamic mapper results are validated at
runtime before the mapped scope is composed.

The returned facade contains authoring helpers only. Assertions and doubles
are imported alongside it instead of being registered into the facade.
Facades and root helpers accept `controls.capture` and
`controls.duplicateExecution` as authored data. The selected profile decides
whether those controls are valid for a run.

Default tests should keep importing from `@overkill-dev/test`. When a project
has a custom facade, it can re-export that facade through a stable local alias:

```json
{
    "imports": {
        "#tests/custom-authoring": "./testing/custom-authoring.ts"
    }
}
```

```ts
import { createTestFacade } from '@overkill-dev/test';

export const { suite, test } = createTestFacade({
    annotations: { tags: [ 'custom-authoring' ] }
});
```

```ts
import { suite, test } from '#tests/custom-authoring';
```

Native Node `package.json#imports` aliases must start with `#`. A project can
use an alias such as `@tests/my-facade` only when its TypeScript or bundler
tooling owns that resolution.

Direct Node execution:

```ts
import { runIfMain, suite, test } from '@overkill-dev/test';

export const testNode = suite('users', [
    test('loads user', (scope) => {
        scope.assert.equal(loadUser('42').name, 'Ada');
        return scope.assert.collect();
    })
]);

await runIfMain(import.meta, testNode);
```

`runIfMain(...)` is a lazy root export. Imported test modules return before
loading runner config or reporters. Entrypoint modules delegate to
`@overkill-dev/run`, load config from `process.cwd()`, select the matching
profile by file policy, and use the default line reporter when no reporter is
configured.

Supported command-line surface:

- `overkill run [paths...]`
- `overkill list [paths...]`
- `overkill bench run [paths...]`
- `overkill bench list [paths...]`
- `overkill bench calibrate [paths...]`
- `overkill baseline <update|apply|bootstrap|list|diff> [paths...]`
- `overkill bench baseline <update|apply|bootstrap|list|diff> [paths...]`
- `--config <path>`
- `--file <path>`
- `--filter <expr>`
- `--order <seeded|lexical>`
- `--runtime <runtime[:variant]|runtime.dimension=value>`
- `--seed <n>`
- `--title <text>`
- `--profile <name>`
- `--coverage`
- `--no-capture`
- `--unbounded-diagnostics`
- `--workers <n>`
- `--with-locations`
- `--with-orphans`

`bench run` and `bench list` select shared profiles with `testFamily: 'benchmark'`
and use regular planning, execution, results, and reporters. They accept
`--config`, `--profile`, and the same selection flags as ordinary commands.
Run accepts `--no-capture`, `--timings`, and `--workers`; list accepts
`--with-locations` and `--with-orphans`. Coverage remains microtest-only.
Benchmarks stay serial within each worker. Eligible collector-free artifact-size
measurements may use parallel lanes when host conditions permit it.
`--filter 'workload=small'` selects resolved workloads.
See [`@overkill-dev/bench`](../bench/readme.md).

Configure process usage measurement and budgets through the selected
profile's `processUsage.measure` and `processUsage.budgets` fields.
Budgets require `measure: true`.

`--workers` applies to `run` and `bench run` and accepts a positive safe integer. The
selected profile must use `worker-pool` execution.

`--coverage` applies to `run` only. It requests coverage for the selected
microtest profile and is invalid for other profile families. Configure report
outputs, source scope, thresholds, and output location on that microtest
profile's `coverage` field.

External coverage wrappers cannot instrument restricted supervised children.
Use `overkill run --coverage` when the selected profile uses
`supervised-process` execution.

`--unbounded-diagnostics` applies to commands that execute tests, including `replay`
and `replay-witness`. It raises the diagnostic volume limits for that run. See
[Expanded diagnostics](../run/readme.md#expanded-diagnostics).

`--no-capture` applies to `run` only. It passes stdout and stderr through live
for capture-capable profiles and is invalid for microtest profiles.

`--filter`, `--runtime`, `--title`, and `--file` apply the same run selection to
`run` and `list`. `--filter` supports `=`, `~`, `:`, `!`, `|`, and parentheses
over `tag`, `owner`, `file`, `title`, `suite`, and `params`. Repeated
`--runtime` flags combine with AND and select by public runtime key, matrix
variant id, or runtime dimension:

```sh
overkill run --runtime browser
overkill run --runtime browser:chromium
overkill run --runtime browser.engine=chromium --runtime app
```

Runtime selectors use case-sensitive equality. Runner-visible scenarios remain
programmatic filters.

Runs use seeded ordering by default. Pass `--seed <n>` to reproduce a shuffle,
or `--order lexical` to use deterministic source-stable order. `runIfMain(...)`
also uses seeded order and reports the generated seed through run facts and
first-party reporters.

When no paths are supplied, `run` and `list` discover files from the selected
profile's `files.include` and `files.exclude` policy. Explicit file paths run
directly. Directory paths filter the selected profile's discovered files and
require that profile policy.

Resource and runtime wrappers expose `scope.attachments` for text, JSON, binary
streams, and copied files during runner-managed integration execution. See the
[resource attachment API](../resources/readme.md) for ownership, closure, and
retention behavior. The engine's base `TestScope` remains unchanged.

## Mutation Testing

Install the optional `@overkill-dev/stryker-runner` plugin and Stryker to mutate
production code against an existing Node microtest profile. See the
[mutation testing guide](https://github.com/enormora/overkill/blob/main/source/packages/stryker-runner/readme.md)
for installation, configuration, coverage modes, and process guarantees.

## Run recording

Profiles accept `runRecords: { persist: 'on-demand' | 'always' }`, defaulting to
`on-demand`. Use `overkill run --record` or `RunRequest.record: true` to persist
one invocation. Coverage and resource attachment workflows require records
independently of that default.

To retain shard records for a later merge, give each shard the same seed.

```sh
overkill run --profile unit --shard 1/2 --seed 42 --record-for-merge
overkill run --profile unit --shard 2/2 --seed 42 --record-for-merge
```

`--record-for-merge` defers compact history and is mutually exclusive with
`--record`. Copy each shard's completed record before local retention can prune it.

Records live at `<runtimeStateDir>/runs/<id>.json`. Explicit recording starts
before runner-owned imports. Artifact-only recording starts after collection
identifies attachment scopes, before resources or cases execute. Reusable
collection is read-only; each execution receives a fresh record ID.

Required write failures fail the command. Completed records include reporter
and cleanup errors; escaping exceptions leave interrupted records. History
commands and interactive replay selection are available. Recorded-run execution
is not yet implemented.

## Replay selection

`overkill replay` opens an arrow-key picker over retained replayable records,
including interrupted records with complete facts. Use Enter to select or
choose Cancel. Ctrl+C and EOF also cancel successfully. A dumb terminal uses
a numbered prompt; blank input or `q` cancels.

Without an ID, stdin, stdout, and stderr must be terminals. In scripts, use
`overkill history list` to find an ID and pass `overkill replay <run-id>`.
The picker supports `--config` and uses the configured `runtimeStateDir`.

Selection delegates to the explicit-ID replay command. Recorded-run execution
is not implemented yet, so selecting or supplying an ID currently reports
that limitation.
