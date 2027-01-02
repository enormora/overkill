import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import type { Table, TestCase, TestBody, TestScope } from '../engine/engine.entry-point.ts';
import {
    withResource,
    withResources,
    withRuntime,
    type ResourceTestScope,
    type ResourceWrappedTestBody,
    type RuntimeTestScope,
    type RuntimeWrappedTestBody,
    createTemporaryDirectoryResource,
    defineResource,
    defineRuntime,
    type RuntimeAttachments,
    type RuntimeGraph,
    type TemporaryDirectoryHandle
} from './resources.entry-point.ts';
import {
    createTestFacade,
    table as rootTable,
    test as rootTest,
    type ParameterizedTestScope,
    type TableTestBody
} from './test.entry-point.ts';

type Database = {
    readonly url: string;
};
type TableRow = {
    readonly value: number;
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
const temporaryDirectory = createTemporaryDirectoryResource('scratch');

type MeasuringScope = Pick<TestScope, 'cleanup' | 'signal'> & { readonly measure: () => number; };

declare const withRuntimeUnderTest: typeof withRuntime;
declare const acceptMeasuringBody: (body: (scope: MeasuringScope) => Promise<number>) => void;

export const testNode = suite('Resource and runtime attachment wrappers', [
    test('exposes runtime test context wrappers through the resources subpath', function (scope) {
        const runtimeBody = withRuntime(runtime, function runWithDatabase(callbackScope) {
            scope.assert(types.equal<IsEqual<typeof callbackScope, RuntimeTestScope<typeof runtime>>, true>());
            scope.assert(types.equal<IsEqual<typeof callbackScope.runtimes.api.database, Database>, true>());
            scope.assert(types.equal<IsEqual<typeof callbackScope.attachments, RuntimeAttachments>, true>());

            return callbackScope.assert.collect();
        });

        scope.assert(types.equal<IsEqual<typeof runtimeBody, RuntimeWrappedTestBody<typeof runtime>>, true>());
        scope.assert(types.equal<[typeof runtimeBody] extends [TestBody] ? true : false, true>());
        scope.assert(types.equal<IsAssignable<typeof runtime, RuntimeGraph>, true>());
        scope.assert(types.rejectsCall('argument-count'), function () {
            return withRuntimeUnderTest(runtime, {
                database: { url: 'postgres://localhost' }
            }, function runInvalidRuntimeScope(callbackScope: TestScope) {
                return callbackScope.assert.collect();
            });
        });
        return scope.assert.collect();
    }),
    test('infers the scope of the consumer through nested wrappers', function (scope) {
        acceptMeasuringBody(withRuntime(
            runtime,
            withResource(database, function measureWithDatabase(callbackScope) {
                scope.assert(types.equal<typeof callbackScope.measure, () => number>());
                scope.assert(types.equal<typeof callbackScope.resources.database.url, string>());
                scope.assert(types.equal<typeof callbackScope.runtimes.api.database.url, string>());
                return callbackScope.measure();
            })
        ));
        return scope.assert.collect();
    }),
    test('types table runtime wrappers through the resources subpath', function (scope) {
        const tableRuntimeBody = withRuntime<typeof runtime, ParameterizedTestScope<TableRow>>(
            runtime,
            function runTableWithDatabase(callbackScope) {
                scope.assert(types.equal<
                    IsEqual<
                        typeof callbackScope,
                        RuntimeTestScope<typeof runtime, ParameterizedTestScope<TableRow>>
                    >,
                    true
                >());
                scope.assert(types.equal<typeof callbackScope.parameters.value, number>());
                scope.assert(types.equal<typeof callbackScope.runtimes.api.database.url, string>());

                return callbackScope.assert.collect();
            }
        );

        scope.assert(
            types.equal<
                IsEqual<
                    typeof tableRuntimeBody,
                    RuntimeWrappedTestBody<typeof runtime, ParameterizedTestScope<TableRow>>
                >,
                true
            >()
        );
        scope.assert(types.equal<[typeof tableRuntimeBody] extends [TableTestBody<TableRow>] ? true : false, true>());
        return scope.assert.collect();
    }),
    test('types direct resource wrappers through the resources subpath', function (scope) {
        const resourceBody = withResource(temporaryDirectory, function runWithScratch(callbackScope) {
            scope.assert(
                types.equal<
                    IsEqual<typeof callbackScope, ResourceTestScope<Record<'scratch', typeof temporaryDirectory>>>,
                    true
                >()
            );
            scope.assert(
                types.equal<IsEqual<typeof callbackScope.resources.scratch, TemporaryDirectoryHandle>, true>()
            );

            return callbackScope.assert.collect();
        });
        const resourcesBody = withResources({ dir: temporaryDirectory }, function runWithResources(callbackScope) {
            scope.assert(
                types.equal<
                    IsEqual<typeof callbackScope, ResourceTestScope<{ readonly dir: typeof temporaryDirectory; }>>,
                    true
                >()
            );
            scope.assert(types.equal<typeof callbackScope.resources.dir.path, string>());
            scope.assert(types.equal<IsEqual<typeof callbackScope.attachments, RuntimeAttachments>, true>());

            return callbackScope.assert.collect();
        });

        scope.assert(
            types.equal<
                IsEqual<typeof resourceBody, ResourceWrappedTestBody<Record<'scratch', typeof temporaryDirectory>>>,
                true
            >()
        );
        scope.assert(
            types.equal<
                IsEqual<typeof resourcesBody, ResourceWrappedTestBody<{ readonly dir: typeof temporaryDirectory; }>>,
                true
            >()
        );
        scope.assert(types.equal<[typeof resourceBody] extends [TestBody] ? true : false, true>());
        scope.assert(types.equal<[typeof resourcesBody] extends [TestBody] ? true : false, true>());
        return scope.assert.collect();
    }),
    test('types nested resource wrappers through explicit scope generics', function (scope) {
        const nestedBody = withResource(
            temporaryDirectory,
            withRuntime<typeof runtime, ResourceTestScope<Record<'scratch', typeof temporaryDirectory>>>(
                runtime,
                function runWithScratchAndRuntime(callbackScope) {
                    scope.assert(
                        types.equal<IsEqual<typeof callbackScope.resources.scratch, TemporaryDirectoryHandle>, true>()
                    );
                    scope.assert(types.equal<IsEqual<typeof callbackScope.runtimes.api.database, Database>, true>());
                    scope.assert(types.equal<IsEqual<typeof callbackScope.attachments, RuntimeAttachments>, true>());

                    return callbackScope.assert.collect();
                }
            )
        );

        scope.assert(types.equal<IsAssignable<typeof nestedBody, TestBody>, true>());
        return scope.assert.collect();
    }),
    test('accepts descriptor wrappers from neutral test authoring types', function (scope) {
        const runtimeBody = withRuntime(runtime, function runWithDatabase(callbackScope) {
            return callbackScope.assert.collect();
        });
        const resourceBody = withResource(temporaryDirectory, function runWithScratch(callbackScope) {
            return callbackScope.assert.collect();
        });
        const facade = createTestFacade();

        scope.assert(types.acceptsCall, function () {
            return rootTest('uses database', runtimeBody);
        });
        scope.assert(types.acceptsCall, function () {
            return rootTest('uses scratch', resourceBody);
        });
        scope.assert(types.acceptsCall, function () {
            return rootTest({ body: runtimeBody, title: 'uses database' });
        });
        scope.assert(types.acceptsCall, function () {
            return facade.test('uses database', runtimeBody);
        });
        scope.assert(types.acceptsCall, function () {
            return facade.test('uses scratch', resourceBody);
        });
        return scope.assert.collect();
    }),
    test('accepts descriptor wrappers from neutral table authoring types', function (scope) {
        const tableRuntimeBody = withRuntime<typeof runtime, ParameterizedTestScope<TableRow>>(
            runtime,
            function runTableWithDatabase(callbackScope) {
                return callbackScope.assert.collect();
            }
        );
        const tableResourceBody = withResource<typeof temporaryDirectory, ParameterizedTestScope<TableRow>>(
            temporaryDirectory,
            function runTableWithScratch(callbackScope) {
                return callbackScope.assert.collect();
            }
        );
        const facade = createTestFacade();

        scope.assert(types.acceptsCall, function () {
            return rootTable({
                cases: [ { value: 1 }, { value: 2 } ],
                test: tableRuntimeBody,
                title: 'rows'
            });
        });
        scope.assert(types.acceptsCall, function () {
            return rootTable({
                cases: [ { value: 1 }, { value: 2 } ],
                test: tableResourceBody,
                title: 'rows'
            });
        });
        scope.assert(types.acceptsCall, function () {
            return facade.table({
                cases: [ { value: 1 }, { value: 2 } ],
                test: tableRuntimeBody,
                title: 'rows'
            });
        });
        scope.assert(types.acceptsCall, function () {
            return facade.table({
                cases: [ { value: 1 }, { value: 2 } ],
                test: tableResourceBody,
                title: 'rows'
            });
        });
        return scope.assert.collect();
    }),
    test('accepts runtime wrappers from neutral authoring types', function (scope) {
        const runtimeBody = withRuntime(runtime, function runWithDatabase(callbackScope) {
            return callbackScope.assert.collect();
        });
        const tableRuntimeBody = withRuntime<typeof runtime, ParameterizedTestScope<TableRow>>(
            runtime,
            function runTableWithDatabase(callbackScope) {
                return callbackScope.assert.collect();
            }
        );
        const facade = createTestFacade();

        scope.assert(types.acceptsCall, function () {
            return facade.test('uses database', runtimeBody);
        });
        scope.assert(types.acceptsCall, function () {
            return facade.table({
                cases: [ { value: 1 }, { value: 2 } ],
                test: tableRuntimeBody,
                title: 'rows'
            });
        });
        return scope.assert.collect();
    }),
    test('types facade-bound runtime resources and mapped scope', function (scope) {
        const facade = createTestFacade({
            runtime,
            resources: { scratch: temporaryDirectory },
            mapScope(callbackScope) {
                scope.assert(types.equal<IsEqual<typeof callbackScope.runtimes.api.database, Database>, true>());
                scope.assert(types.equal<IsEqual<typeof callbackScope.attachments, RuntimeAttachments>, true>());
                scope.assert(
                    types.equal<IsEqual<typeof callbackScope.resources.scratch, TemporaryDirectoryHandle>, true>()
                );

                return {
                    databaseUrl: callbackScope.runtimes.api.database.url,
                    scratchPath: callbackScope.resources.scratch.path
                };
            }
        });

        const authoredCase = facade.test('uses facade runtime', function runWithFacade(callbackScope) {
            scope.assert(types.equal<typeof callbackScope.databaseUrl, string>());
            scope.assert(types.equal<typeof callbackScope.scratchPath, string>());
            scope.assert(
                types.equal<IsEqual<typeof callbackScope.resources.scratch, TemporaryDirectoryHandle>, true>()
            );
            scope.assert(types.equal<IsEqual<typeof callbackScope.runtimes.api.database, Database>, true>());
            scope.assert(types.equal<IsEqual<typeof callbackScope.attachments, RuntimeAttachments>, true>());

            return callbackScope.assert.collect();
        });
        scope.assert(types.equal<IsEqual<typeof authoredCase, TestCase>, true>());
        const authoredTable = facade.table({
            cases: [ { value: 1 }, { value: 2 } ],
            test(callbackScope) {
                scope.assert(types.equal<typeof callbackScope.parameters.value, number>());
                scope.assert(types.equal<typeof callbackScope.databaseUrl, string>());
                scope.assert(types.equal<typeof callbackScope.resources.scratch.path, string>());

                return callbackScope.assert.collect();
            },
            title: 'rows'
        });
        scope.assert(types.equal<IsEqual<typeof authoredTable, Table>, true>());
        return scope.assert.collect();
    })
]);
