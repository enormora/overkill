import {
    type CompositeAssertionReference,
    type CompositeAssertionReturn,
    type CompositeCheckBuilder,
    defineCompositeAssertion
} from '@overkill-dev/test/assert';

import { defineMacro, test, suite } from '@overkill-dev/test';

import { installNodePlatform } from '../platform/install-node-platform.ts';
import {
    defineResource,
    type EmptyResourceDependencies,
    type ResourceScope,
    type ResourceDefinition
} from './resources.ts';
import { runtimeAsyncDisposeSymbol, type ResourceSessionDisposalContext } from './resource-session.ts';
import { startResources } from './host-resource-sessions.ts';
import { assertPerCaseResourceGraph } from './resource-graph.ts';
import { ResourceLifecycleError } from './resource-lifecycle-error.ts';

installNodePlatform();

type Database = {
    readonly query: (sql: string) => readonly string[];
};
type Server = {
    readonly results: readonly string[];
};
type EventLog = {
    readonly add: (...events: readonly string[]) => void;
    readonly values: () => readonly string[];
};
type ServiceContextSession = {
    readonly context: {
        readonly service: Server;
    };
};
type DisposableSession = {
    readonly disposeOnce: (context: ResourceSessionDisposalContext) => Promise<void>;
};
type DatabaseResource = ResourceDefinition<'database', Database, EmptyResourceDependencies>;
type ServerDependencies = { readonly database: DatabaseResource; };
type DisposableResource = ResourceDefinition<'disposable', string, EmptyResourceDependencies>;
type FailingResource = ResourceDefinition<'failing', string, EmptyResourceDependencies>;
type ScopedResource = ResourceDefinition<'scoped', string, EmptyResourceDependencies>;

function createEventLog(): EventLog {
    const events: string[] = [];

    return {
        add(...newEvents) {
            events.push(...newEvents);
        },
        values() {
            return Array.from(events);
        }
    };
}

function testSignal(): AbortSignal {
    const controller = new AbortController();

    return controller.signal;
}

function createDatabase(): Database {
    return {
        query(sql: string) {
            return [ sql ];
        }
    };
}

function databaseResource(events: EventLog, recordAcquisition: () => void): DatabaseResource {
    return defineResource({
        name: 'database',
        scope: 'per-case',
        requirements: [],
        acquire(context): Database {
            recordAcquisition();
            events.add(context.signal.aborted ? 'database aborted signal' : 'database signal', 'database acquire');

            return createDatabase();
        },
        dispose() {
            events.add('database dispose');
        }
    });
}

function serverResource(
    events: EventLog,
    database: DatabaseResource,
    name: 'server' | 'worker'
): ResourceDefinition<'server' | 'worker', Server, ServerDependencies> {
    return defineResource({
        name,
        scope: 'per-case',
        requirements: [],
        dependencies: { database },
        acquire(context): Server {
            events.add(context.dependencies.database.query(name)[0] ?? 'missing', `${name} acquire`);

            return { results: [ name ] };
        },
        dispose() {
            events.add(`${name} dispose`);
        }
    });
}

async function rejectedValue(promise: Promise<unknown>): Promise<unknown> {
    try {
        await promise;
    } catch (error: unknown) {
        return error;
    }

    throw new Error('Expected promise rejection.');
}

async function rejectedCallback(callback: () => void): Promise<unknown> {
    try {
        callback();
    } catch (error: unknown) {
        return error;
    }

    throw new Error('Expected callback rejection.');
}

function assertLifecycleError(error: unknown): ResourceLifecycleError {
    if (!(error instanceof ResourceLifecycleError)) {
        throw new Error('Expected ResourceLifecycleError.');
    }

    return error;
}

function disposableResource(events: EventLog, disposeError: Error): DisposableResource {
    return defineResource({
        name: 'disposable',
        scope: 'per-case',
        requirements: [],
        acquire() {
            events.add('disposable acquire');

            return 'disposable';
        },
        dispose() {
            events.add('disposable dispose');
            throw disposeError;
        }
    });
}

function failingResource(acquireError: Error): FailingResource {
    return defineResource({
        name: 'failing',
        scope: 'per-case',
        requirements: [],
        acquire(): string {
            throw acquireError;
        },
        dispose: null
    });
}

function scopedResource(scope: ResourceScope): ScopedResource {
    if (scope === 'per-run') {
        return defineResource({
            name: 'scoped',
            scope,
            requirements: [],
            acquire() {
                return 'scoped';
            },
            deserializeHandle: String,
            dispose: null,
            serializeHandle(handle) {
                return handle;
            }
        });
    }

    if (scope === 'per-file') {
        return defineResource({
            name: 'scoped',
            scope,
            requirements: [],
            acquire() {
                return 'scoped';
            },
            dispose: null
        });
    }

    if (scope === 'per-suite') {
        return defineResource({
            name: 'scoped',
            scope,
            requirements: [],
            acquire() {
                return 'scoped';
            },
            dispose: null
        });
    }

    if (scope === 'shared-per-worker') {
        return defineResource({
            name: 'scoped',
            scope,
            requirements: [],
            acquire() {
                return 'scoped';
            },
            dispose: null
        });
    }

    return defineResource({
        name: 'scoped',
        scope,
        requirements: [],
        acquire() {
            return 'scoped';
        },
        dispose: null
    });
}

const sessionContextChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    session: ServiceContextSession,
    events: EventLog,
    acquisitions: number
): CompositeAssertionReturn<'assert'> {
    return check.group([
        check.equal(acquisitions, 1),
        check.deepEqual(Object.keys(session.context), [ 'service' ]),
        check.deepEqual(session.context.service.results, [ 'server' ]),
        check.deepEqual(events.values(), [
            'database signal',
            'database acquire',
            'server',
            'server acquire'
        ])
    ]);
};

const sessionDisposalChecks = async function (
    check: CompositeCheckBuilder<'assert'>,
    session: DisposableSession,
    events: EventLog
): Promise<CompositeAssertionReturn<'assert'>> {
    await session.disposeOnce({ signal: testSignal() });
    await session.disposeOnce({ signal: testSignal() });
    return check.group([ check.deepEqual(events.values().slice(4), [ 'server dispose', 'database dispose' ]) ]);
};

const assertDirectResourceLifecycle = defineCompositeAssertion({
    name: 'direct resource lifecycle',
    async assert(check) {
        let acquisitions = 0;
        const events = createEventLog();
        const database = databaseResource(events, function recordAcquisition() {
            acquisitions += 1;
        });
        const server = serverResource(events, database, 'server');
        const session = await startResources({ resources: { service: server }, signal: testSignal() });
        return check.group([
            sessionContextChecks(check.annotated('session context'), session, events, acquisitions),
            await sessionDisposalChecks(check.annotated('session disposal'), session, events)
        ]);
    }
});

const assertSharedDependencyHandles = defineCompositeAssertion({
    name: 'shared dependency handles',
    async assert(check) {
        let acquisitions = 0;
        const events = createEventLog();
        const database = databaseResource(events, function recordAcquisition() {
            acquisitions += 1;
        });
        const session = await startResources({
            resources: {
                server: serverResource(events, database, 'server'),
                store: database,
                worker: serverResource(events, database, 'worker')
            },
            signal: testSignal()
        });
        const initialChecks = check.group([
            check.equal(acquisitions, 1),
            check.deepEqual(session.context.store.query('store'), [ 'store' ])
        ]);
        await session.disposeOnce({ signal: testSignal() });
        return check.group([
            initialChecks,
            check.deepEqual(events.values().slice(6), [
                'worker dispose',
                'server dispose',
                'database dispose'
            ])
        ]);
    }
});

const assertStartupFailureCleanup = defineCompositeAssertion({
    name: 'startup failure cleanup',
    async assert(check) {
        const events = createEventLog();
        const acquireError = new Error('setup failed');
        const disposeError = new Error('cleanup failed');
        const rejection = await rejectedValue(startResources({
            resources: {
                disposable: disposableResource(events, disposeError),
                failing: failingResource(acquireError)
            },
            signal: testSignal()
        }));
        const error = assertLifecycleError(
            rejection
        );
        return check.group([
            check.deepEqual(events.values(), [ 'disposable acquire', 'disposable dispose' ]),
            check.deepEqual(
                error.failures().map(function failureSummary(failure) {
                    return [ failure.phase, failure.resourceName, failure.cause ];
                }),
                [
                    [ 'acquire', 'failing', acquireError ],
                    [ 'dispose', 'disposable', disposeError ]
                ]
            )
        ]);
    }
});

const assertAsyncDisposal = defineCompositeAssertion({
    name: 'asynchronous resource disposal',
    async assert(check) {
        const events = createEventLog();
        const database = databaseResource(events, function recordAcquisition(): void {
            return undefined;
        });
        const session = await startResources({ resources: { database }, signal: testSignal() });

        const dispose: unknown = Reflect.get(session, runtimeAsyncDisposeSymbol());

        if (typeof dispose !== 'function') {
            return check.function(dispose);
        }
        await Reflect.apply(dispose, undefined, []);
        return check.deepEqual(events.values(), [
            'database signal',
            'database acquire',
            'database dispose'
        ]);
    }
});

const assertNullDispose = defineCompositeAssertion({
    name: 'null dispose',
    async assert(check) {
        const resource = scopedResource('per-case');
        const session = await startResources({ resources: { resource }, signal: testSignal() });
        await session.disposeOnce({ signal: testSignal() });
        return check.group([ check.equal(session.context.resource, 'scoped') ]);
    }
});

const assertScopeValidation = defineCompositeAssertion({
    name: 'scope validation',
    async assert(check) {
        const perCaseResource = scopedResource('per-case');
        const broaderResource = scopedResource('per-run');
        const error = assertLifecycleError(
            await rejectedCallback(function validateBroaderScope() {
                assertPerCaseResourceGraph({ broaderResource });
            })
        );
        assertPerCaseResourceGraph({ perCaseResource });
        return check.group([ check.equal(error.failures()[0]?.resourceName, 'scoped') ]);
    }
});

const lifecycleTestCase = defineMacro(
    function (title: string, assertion: CompositeAssertionReference<[], Promise<CompositeAssertionReturn<'assert'>>>) {
        return test({
            title,
            annotations: {},
            controls: {},
            async body(scope) {
                await scope.assert(assertion);

                return scope.assert.collect();
            }
        });
    }
);

export const testNode = suite('Direct resource lifecycle', [
    lifecycleTestCase(
        'startResources exposes direct handles and disposes them once in reverse order',
        assertDirectResourceLifecycle
    ),
    lifecycleTestCase('startResources shares dependency handles within one session', assertSharedDependencyHandles),
    lifecycleTestCase('startResources cleans acquired resources after setup failure', assertStartupFailureCleanup),
    lifecycleTestCase('resource session supports async disposal', assertAsyncDisposal),
    lifecycleTestCase('startResources skips null dispose callbacks', assertNullDispose),
    lifecycleTestCase('direct resource scope validation accepts only per-case resources', assertScopeValidation)
]);
