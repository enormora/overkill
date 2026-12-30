import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { type IsAssignable, isEqualTo } from '../../test-support/type-relations.ts';
import { defineSimulatedHttpServer } from '../simulation/simulation.entry-point.ts';
import {
    type assertPerCaseResourceGraph,
    createTemporaryDirectoryResource,
    defineResource,
    defineRuntime,
    defineRuntimeMatrix,
    createLocalHttpServiceResource,
    type LocalHttpResourceHandle,
    type LocalHttpServiceHandle,
    createLocalProcessServiceResource,
    createSimulatedHttpServerResource,
    type SimulatedHttpServerResourceHandle,
    defineLocalServiceResource,
    type ResourceLifecycleError,
    type ResourceLifecycleFailure,
    startResources,
    type ResourceSession,
    startRuntime,
    type RuntimeSession,
    type EmptyResourceDependencies,
    type ExecutionRequirement,
    type ResourceContext,
    type ResourceCreationContext,
    type ResourceDefinitionInput,
    type ResourceDisposalContext,
    type ResourceHandle,
    type ResourceProjectionContext,
    type ResourceScope,
    type RuntimeContext,
    type RuntimeDimensions,
    type RuntimeId,
    type RuntimeScopeContext,
    type TemporaryDirectoryHandle,
    type RuntimeAttachments,
    type TranscriptView
} from './resources.entry-point.ts';

type LocalResourceScope = Exclude<ResourceScope, 'per-run'>;
type ExpectedLocalResourceDefinitionInput = {
    [Scope in LocalResourceScope]: {
        readonly acquire: (context: ResourceCreationContext) => Database | Promise<Database>;
        readonly dependencies?: Readonly<Record<PropertyKey, never>>;
        readonly deserializeHandle?: never;
        readonly dispose: ((handle: Database, context: ResourceDisposalContext) => Promise<void> | void) | null;
        readonly name: 'database';
        readonly requirements: readonly ExecutionRequirement[];
        readonly scope: Scope;
        readonly serializeHandle?: never;
    };
}[LocalResourceScope];
type ExpectedProjectedResourceDefinitionInput = {
    readonly acquire: (context: ResourceCreationContext) => Database | Promise<Database>;
    readonly dependencies?: Readonly<Record<PropertyKey, never>>;
    readonly deserializeHandle: (payload: string, context: ResourceProjectionContext) => ProjectedDatabase;
    readonly dispose: ((handle: Database, context: ResourceDisposalContext) => Promise<void> | void) | null;
    readonly name: 'database';
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: 'per-file' | 'per-run' | 'per-suite';
    readonly serializeHandle: (handle: Database, context: ResourceProjectionContext) => string;
};

type ExpectedRuntimeContext = {
    readonly database: Database;
    readonly server: Server;
};

type ExpectedRuntimeScopeContext = {
    readonly api: ExpectedRuntimeContext;
};

type ExpectedDatabaseResourceContext = {
    readonly database: Database;
};

type Database = {
    readonly query: (sql: string) => Promise<readonly string[]>;
};

type Server = {
    readonly url: string;
};
type ProjectedDatabase = {
    readonly connectionString: string;
};

const database = defineResource({
    name: 'database',
    scope: 'per-case',
    requirements: [
        { kind: 'exclusive-resource', name: 'database' },
        { kind: 'startup-budget-milliseconds', minimumMilliseconds: 1000 }
    ],
    acquire(): Database {
        return {
            async query() {
                return [];
            }
        };
    },
    dispose() {
        return undefined;
    }
});

const server = defineResource({
    name: 'server',
    scope: 'shared-per-worker',
    requirements: [ { kind: 'single-worker' } ],
    dependencies: { database },
    async acquire(context): Promise<Server> {
        const queryResult = await context.dependencies.database.query('url');

        return { url: String(queryResult[0]) };
    },
    dispose() {
        return undefined;
    }
});
const scenarioDatabase = defineResource({
    name: 'scenario-database',
    scope: 'per-case',
    requirements: [],
    scenarios: {
        database: {
            default: 'populated',
            timing: 'acquire',
            values: [ 'populated', 'empty' ]
        }
    },
    acquire(context) {
        return context.scenarios.database;
    },
    dispose() {
        return undefined;
    }
});
const scenarioRuntime = defineRuntime({
    name: 'scenario-api',
    dimensions: {},
    resources: { database: scenarioDatabase },
    requirements: []
});

const runtime = defineRuntime({
    name: 'api',
    dimensions: { node: '26' },
    resources: { database, server },
    requirements: [ { kind: 'serial' } ]
});
const aliasedRuntime = defineRuntime({
    name: 'aliased-api',
    dimensions: {},
    resources: { store: database, server },
    requirements: []
});
const temporaryDirectory = createTemporaryDirectoryResource('scratch');
const directoryWithFiles = createTemporaryDirectoryResource('project', { files: { 'package.json': '{}' } });
type DirectorySize = { readonly size: number; };
const directoryForWorkload = createTemporaryDirectoryResource('packages', {
    workload(parameters): DirectorySize {
        return { size: Number(parameters.size) };
    },
    files(input) {
        return { 'size.txt': input.parameters.size.toFixed(0) };
    }
});
const hiddenDependencyRuntime = defineRuntime({
    name: 'hidden-dependency-api',
    dimensions: {},
    resources: { server },
    requirements: []
});
const runtimeMatrix = defineRuntimeMatrix({
    name: 'node',
    variants: {
        'node-26': runtime,
        'node-27': defineRuntime({
            name: 'api-node-27',
            dimensions: { node: '27' },
            resources: { database, server },
            requirements: []
        })
    }
});
const typeTestController = new AbortController();
const simulatedApi = defineSimulatedHttpServer({
    name: 'simulated-api',
    scenarios: {
        default: { status: 200, title: 'standard responses' },
        outage: { status: 503, title: 'upstream outage' }
    },
    handle(_request, scenario) {
        return Response.json({ status: scenario.descriptor.status });
    }
});
const simulatedApiResource = createSimulatedHttpServerResource({
    simulation: simulatedApi,
    address: { kind: 'loopback', port: 0 }
});
const localService = defineLocalServiceResource({
    name: 'local-service',
    scope: 'per-case',
    requirements: [],
    dependencies: {},
    address: { kind: 'loopback', port: 0 },
    start(context) {
        return Object.freeze({ host: context.address.host, port: context.address.port });
    },
    ready(owner) {
        return Object.freeze({ url: `http://${owner.host}:${owner.port}` });
    },
    dispose() {
        return undefined;
    }
});
const localHttpService = createLocalHttpServiceResource({
    name: 'http-service',
    scope: 'per-case',
    requirements: [],
    dependencies: {},
    address: { kind: 'loopback', port: 0 },
    createServer() {
        throw new Error('type only');
    },
    handle(handle) {
        return handle;
    },
    dispose() {
        return undefined;
    }
});
const localProcessService = createLocalProcessServiceResource({
    name: 'process-service',
    scope: 'per-case',
    requirements: [],
    dependencies: {},
    address: { kind: 'loopback', port: 0 },
    outputBufferBytes: 1024,
    shutdown: {
        gracefulSignal: 'SIGTERM',
        forceSignal: 'SIGKILL',
        graceMilliseconds: 100
    },
    command() {
        return {
            command: 'node',
            arguments: [],
            environment: {},
            workingDirectory: null
        };
    },
    ready(owner) {
        return Object.freeze({
            output: owner.output.stdout.text()
        });
    }
});

const databaseHandle = {
    async query(sql: string) {
        return [ sql ];
    }
};
const projectedDatabase = defineResource({
    name: 'projected-database',
    scope: 'per-run',
    requirements: [
        { kind: 'capacity-weight', weight: 3 },
        { kind: 'affinity-key', key: 'database:primary' },
        { kind: 'fault-domain', key: 'zone-a' }
    ],
    acquire(): Database {
        return databaseHandle;
    },
    deserializeHandle(payload): ProjectedDatabase {
        return { connectionString: payload };
    },
    dispose: null,
    serializeHandle(): string {
        return 'postgres://localhost';
    }
});

declare const assertPerCaseResourceGraphUnderTest: typeof assertPerCaseResourceGraph;

const infersResourceHandlesRuntimeContextCases = types.table({
    title: 'infers resource handles and runtime context from descriptors',
    cases: [
        {
            title: 'infers handles from descriptors',
            assertions: [
                types.equal<IsEqual<ResourceHandle<typeof database>, Database>, true>(),
                types.equal<IsEqual<ResourceHandle<typeof server>, Server>, true>(),
                types.equal<
                    IsEqual<ResourceContext<typeof server.dependencies>, ExpectedDatabaseResourceContext>,
                    true
                >(),
                types.equal<IsEqual<typeof server.dependencies.database, typeof database>, true>(),
                types.equal<IsEqual<typeof database.dependencies, Readonly<Record<PropertyKey, never>>>, true>()
            ]
        },
        {
            title: 'infers runtime and resource contexts',
            assertions: [
                types.equal<IsEqual<RuntimeContext<typeof runtime>, ExpectedRuntimeContext>, true>(),
                types.equal<IsEqual<RuntimeContext<typeof runtimeMatrix>, ExpectedRuntimeContext>, true>(),
                types.equal<IsEqual<RuntimeContext<typeof runtime>['database'], Database>, true>(),
                types.equal<IsEqual<RuntimeContext<typeof runtime>['server'], Server>, true>(),
                types.equal<IsEqual<RuntimeScopeContext<typeof runtime>, ExpectedRuntimeScopeContext>, true>(),
                types.equal<typeof runtime.name, 'api'>()
            ]
        }
    ]
});

export const testNode = suite('Resource descriptors, scenarios, and attachments', [
    suite('Resource descriptors and runtime context inference', [
        infersResourceHandlesRuntimeContextCases,
        test('infers projected resource handles', function (scope) {
            scope.assert(types.equal<IsEqual<ResourceHandle<typeof projectedDatabase>, ProjectedDatabase>, true>());
            scope.assert(types.equal<typeof projectedDatabase.name, 'projected-database'>());
            return scope.assert.collect();
        }),
        test('infers aliased and hidden dependency runtime contexts', function (scope) {
            scope.assert(types.equal<
                IsEqual<RuntimeContext<typeof aliasedRuntime>, {
                    readonly server: Server;
                    readonly store: Database;
                }>,
                true
            >());
            scope.assert(types.equal<typeof aliasedRuntime.name, 'aliased-api'>());
            scope.assert(types.equal<
                IsEqual<RuntimeContext<typeof hiddenDependencyRuntime>, {
                    readonly server: Server;
                }>,
                true
            >());
            scope.assert(types.equal<typeof hiddenDependencyRuntime.name, 'hidden-dependency-api'>());
            return scope.assert.collect();
        }),
        test('exposes runtime lifecycle session types', function (scope) {
            const runtimeSession = startRuntime({ runtime, signal: typeTestController.signal });
            const resourceSession = startResources({ resources: { database }, signal: typeTestController.signal });

            scope.assert(types.equal<IsEqual<typeof runtimeSession, Promise<RuntimeSession<typeof runtime>>>, true>());
            scope.assert(
                types.equal<
                    IsEqual<typeof resourceSession, Promise<ResourceSession<{ readonly database: typeof database; }>>>,
                    true
                >()
            );
            scope.assert(types.acceptsCall, function () {
                assertPerCaseResourceGraphUnderTest({ database });
            });
            scope.assert(types.equal<
                IsEqual<ResourceLifecycleFailure, {
                    readonly cause: unknown;
                    readonly phase: 'acquire' | 'dispose' | 'graph';
                    readonly resourceName: string;
                }>,
                true
            >());
            scope.assert(types.equal<IsAssignable<ResourceLifecycleError, Error>, true>());
            return scope.assert.collect();
        }),
        test('infers built-in temporary directory resources', function (scope) {
            scope.assert(
                types.equal<IsEqual<ResourceHandle<typeof temporaryDirectory>, TemporaryDirectoryHandle>, true>()
            );
            scope.assert(types.equal<typeof temporaryDirectory.name, 'scratch'>());
            scope.assert(types.equal<typeof directoryWithFiles.name, 'project'>());
            scope.assert(types.equal<typeof directoryWithFiles.workload, null>());
            scope.assert(
                types.equal<IsEqual<ResourceHandle<typeof directoryForWorkload>, TemporaryDirectoryHandle>, true>()
            );
            scope.assert(types.equal<
                IsEqual<TemporaryDirectoryHandle, {
                    readonly path: string;
                    readonly transcript: TranscriptView<never>;
                }>,
                true
            >());
            return scope.assert.collect();
        }),
        test('infers local-service and simulated HTTP resource handles', function (scope) {
            scope.assert(
                types.equal<
                    IsEqual<ResourceHandle<typeof localService>, { readonly url: `http://${string}:${number}`; }>,
                    true
                >()
            );
            scope.assert(
                types.equal<
                    IsEqual<ResourceHandle<typeof localHttpService>, LocalHttpResourceHandle<LocalHttpServiceHandle>>,
                    true
                >()
            );
            scope.assert(
                types.equal<IsEqual<ResourceHandle<typeof localProcessService>, { readonly output: string; }>, true>()
            );
            scope.assert(types.equal<typeof localService.name, 'local-service'>());
            scope.assert(types.equal<typeof localHttpService.name, 'http-service'>());
            scope.assert(types.equal<typeof localProcessService.name, 'process-service'>());
            scope.assert(types.equal<
                IsEqual<
                    ResourceHandle<typeof simulatedApiResource>,
                    SimulatedHttpServerResourceHandle<typeof simulatedApi>
                >,
                true
            >());
            scope.assert(types.equal<
                IsEqual<
                    ResourceHandle<typeof simulatedApiResource>['scenarioUrl'],
                    (scenario: 'default' | 'outage', path: string) => string
                >,
                true
            >());
            scope.assert(types.equal<typeof simulatedApiResource.name, 'simulated-api'>());
            return scope.assert.collect();
        }),
        test('exposes required descriptor field contracts', function (scope) {
            scope.assert(
                types.equal<
                    [ResourceScope, IsEqual<RuntimeDimensions, Readonly<Record<string, string>>>],
                    ['per-case' | 'per-file' | 'per-run' | 'per-suite' | 'shared-per-worker', true]
                >()
            );
            scope.assert(types.equal<
                IsEqual<RuntimeId<'api', { readonly node: '26'; }>, {
                    readonly bodyTarget: 'browser-document' | 'host' | null;
                    readonly name: 'api';
                    readonly dimensions: { readonly node: '26'; };
                    readonly scenarios: Readonly<Record<string, string>>;
                    readonly variantId: string | null;
                }>,
                true
            >());
            scope.assert(types.equal<typeof runtimeMatrix.name, 'node'>());
            const inferredResult5 = runtimeMatrix.variants['node-26'].id;
            scope.assert(types.equal<typeof inferredResult5, 'node-26'>());
            const inferredResult6 = isEqualTo<typeof runtime>()(runtimeMatrix.variants['node-26'].runtime);
            scope.assert(types.equal<typeof inferredResult6, true>());
            scope.assert(
                types.equal<
                    IsAssignable<ExpectedLocalResourceDefinitionInput, ResourceDefinitionInput<'database', Database>>,
                    true
                >()
            );
            scope.assert(types.equal<
                IsAssignable<
                    ExpectedProjectedResourceDefinitionInput,
                    ResourceDefinitionInput<
                        'database',
                        Database,
                        Readonly<Record<PropertyKey, never>>,
                        string,
                        ProjectedDatabase
                    >
                >,
                true
            >());
            return scope.assert.collect();
        })
    ]),
    suite('runtime scenarios', [
        test('types partial bindings from resource slots', function (scope) {
            scope.assert(types.acceptsCall, function () {
                return scenarioRuntime.scenario({});
            });
            scope.assert(types.acceptsCall, function () {
                return scenarioRuntime.scenario({ database: 'empty' });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return scenarioRuntime.scenario({ database: 'missing' });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return scenarioRuntime.scenario({ unknown: 'empty' });
            });
            const inferredResult7 = isEqualTo<readonly ['default' | 'outage', ...('default' | 'outage')[]]>()(
                simulatedApiResource.scenarios['simulated-api'].values
            );
            scope.assert(types.equal<typeof inferredResult7, true>());
            return scope.assert.collect();
        })
    ]),
    test('names the dependencies of a resource that declares none', function (scope) {
        const independentResource = defineResource({
            name: 'independent',
            scope: 'per-case',
            requirements: [],
            acquire() {
                return 'independent';
            },
            dispose: null
        });
        scope.assert(types.equal<IsEqual<typeof independentResource.dependencies, EmptyResourceDependencies>, true>());
        return scope.assert.collect();
    }),
    suite('resource attachment contexts', [
        test('provides attachments across resource lifecycle contexts', function (scope) {
            scope.assert(types.equal<IsEqual<ResourceCreationContext['attachments'], RuntimeAttachments>, true>());
            scope.assert(types.equal<IsEqual<ResourceDisposalContext['attachments'], RuntimeAttachments>, true>());
            scope.assert(types.equal<IsEqual<ResourceProjectionContext['attachments'], RuntimeAttachments>, true>());
            return scope.assert.collect();
        })
    ])
]);
