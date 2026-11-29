import type { Except, IsEqual, ReadonlyKeysOf, Simplify } from 'type-fest';
import { suite, test } from './test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type {
    TestScope
} from '../engine/engine.entry-point.ts';
import { type IsAssignable, isEqualTo } from '../../test-support/type-relations.ts';
import {
    composeRuntimeContext,
    composeRuntimes,
    createTemporaryDirectoryResource,
    defineResource,
    defineRuntime,
    type ResourceLifecycleError,
    startRuntime,
    type ResourceContext,
    type ResourceHandle,
    type ResourceScopeContext,
    type RuntimeSession,
    type RuntimeContext,
    type RuntimeScopeContext,
    type TemporaryDirectoryHandle,
    type TranscriptView
} from './resources.entry-point.ts';

type Database = {
    readonly url: string;
};
type ProjectedDatabase = {
    readonly connectionString: string;
};
type DatabaseContext = {
    readonly database: Database;
};
type ExpectedComposedRuntimeScope = TestScope & {
    readonly runtimes: {
        readonly api: DatabaseContext;
    };
};

const database = defineResource({
    name: 'database',
    scope: 'per-case',
    requirements: [],
    acquire(): Database {
        return { url: 'postgres://localhost' };
    },
    dispose: null
});
const runtime = defineRuntime({
    name: 'api',
    dimensions: {},
    resources: { database },
    requirements: []
});
const secondaryRuntime = defineRuntime({
    name: 'secondary',
    dimensions: {},
    resources: { database },
    requirements: []
});
const composedRuntime = composeRuntimes(runtime, secondaryRuntime);
const temporaryDirectory = createTemporaryDirectoryResource('scratch');
const projectedDatabase = defineResource({
    name: 'projected-database',
    scope: 'per-file',
    requirements: [],
    acquire(): Database {
        return { url: 'postgres://localhost' };
    },
    deserializeHandle(payload: string): ProjectedDatabase {
        return { connectionString: payload };
    },
    dispose: null,
    serializeHandle(handle): string {
        return handle.url;
    }
});
const typeTestController = new AbortController();
declare const testScope: TestScope;

export const testNode = suite('Resource and runtime authoring exports', [
    test('exposes resource descriptor types through the standard distribution', function (scope) {
        scope.assert(types.equal<IsEqual<ResourceHandle<typeof database>, Database>, true>());
        scope.assert(types.equal<IsEqual<ResourceHandle<typeof temporaryDirectory>, TemporaryDirectoryHandle>, true>());
        scope.assert(types.equal<IsEqual<ResourceContext<typeof runtime.resources>, DatabaseContext>, true>());
        scope.assert(types.equal<
            IsEqual<ResourceScopeContext<{ readonly dir: typeof temporaryDirectory; }>, {
                readonly dir: TemporaryDirectoryHandle;
            }>,
            true
        >());
        scope.assert(types.equal<typeof temporaryDirectory.name, 'scratch'>());
        scope.assert(types.equal<
            IsEqual<TemporaryDirectoryHandle, {
                readonly path: string;
                readonly transcript: TranscriptView<never>;
            }>,
            true
        >());
        return scope.assert.collect();
    }),
    test('exposes runtime descriptor types through the standard distribution', function (scope) {
        scope.assert(types.equal<
            IsEqual<RuntimeContext<typeof runtime>, {
                readonly database: Database;
            }>,
            true
        >());
        scope.assert(types.equal<
            IsEqual<RuntimeScopeContext<typeof runtime>, {
                readonly api: {
                    readonly database: Database;
                };
            }>,
            true
        >());
        scope.assert(types.equal<typeof runtime.name, 'api'>());
        return scope.assert.collect();
    }),
    test('exposes projected resource descriptor types through the standard distribution', function (scope) {
        scope.assert(types.equal<IsEqual<ResourceHandle<typeof projectedDatabase>, ProjectedDatabase>, true>());
        scope.assert(types.equal<typeof projectedDatabase.name, 'projected-database'>());
        return scope.assert.collect();
    }),
    test('exposes resource lifecycle types through the standard distribution', function (scope) {
        const inferredResult = isEqualTo<Promise<RuntimeSession<typeof runtime>>>()(
            startRuntime({ runtime, signal: typeTestController.signal })
        );
        scope.assert(types.equal<[typeof inferredResult, IsAssignable<ResourceLifecycleError, Error>], [true, true]>());
        const composedContext = composeRuntimeContext(testScope, runtime, {
            database: { url: 'postgres://localhost' }
        });
        scope.assert(
            types.equal<IsEqual<Simplify<Except<typeof composedContext, 'runtimes'>>, Simplify<TestScope>>, true>()
        );
        scope.assert(
            types.equal<
                IsEqual<Simplify<typeof composedContext.runtimes>, ExpectedComposedRuntimeScope['runtimes']>,
                true
            >()
        );
        scope.assert(
            types.equal<
                IsEqual<ReadonlyKeysOf<typeof composedContext>, ReadonlyKeysOf<ExpectedComposedRuntimeScope>>,
                true
            >()
        );
        scope.assert(types.equal<IsEqual<typeof composedContext.runtimes.api, DatabaseContext>, true>());
        const inferredResult3 = isEqualTo<DatabaseContext>()(
            composeRuntimeContext(testScope, composedRuntime, {
                api: { database: { url: 'postgres://localhost' } },
                secondary: { database: { url: 'postgres://localhost' } }
            })
                .runtimes
                .secondary
        );
        scope.assert(types.equal<typeof inferredResult3, true>());
        return scope.assert.collect();
    })
]);
