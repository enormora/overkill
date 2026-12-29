import { suite, table, test } from '@overkill-dev/test';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { defineSimulatedHttpServer } from '../packages/simulation/simulation.entry-point.ts';
import { ResourceLifecycleError, type ResourceLifecycleFailure } from '../resources/resource-lifecycle-error.ts';
import { createStartResources } from '../resources/resource-session.ts';
import { startWithoutImplementations } from '../resources/resource-session-start.ts';
import type { AnyResourceDefinition } from '../resources/resources.ts';
import {
    createLocalHttpServiceResource,
    createLocalProcessServiceResource,
    createSimulatedHttpServerResource
} from './host-only-resources.ts';

installNodePlatform();

const startResources = createStartResources(startWithoutImplementations);
const address = { kind: 'loopback', port: 0 } as const;

function runUserCode(): never {
    throw new Error('A page must not run host code.');
}

const service = {
    address,
    dependencies: {},
    dispose: runUserCode,
    handle: runUserCode,
    name: 'test-service',
    requirements: [],
    scope: 'per-case'
} as const;

function readFailureMessage(failure: ResourceLifecycleFailure): string {
    return failure.cause instanceof Error ? failure.cause.message : '';
}

type HostOnlyCase = { readonly factory: string; readonly resource: AnyResourceDefinition; };

const hostOnlyCases: readonly HostOnlyCase[] = [
    {
        factory: 'local HTTP service',
        resource: createLocalHttpServiceResource({ ...service, createServer: runUserCode })
    },
    {
        factory: 'local process service',
        resource: createLocalProcessServiceResource({
            ...service,
            command: runUserCode,
            outputBufferBytes: 1,
            ready: runUserCode,
            shutdown: { forceSignal: 'SIGKILL', graceMilliseconds: 1, gracefulSignal: 'SIGTERM' }
        })
    },
    {
        factory: 'simulated HTTP server',
        resource: createSimulatedHttpServerResource({
            address,
            simulation: defineSimulatedHttpServer({
                handle: runUserCode,
                name: 'test-service',
                scenarios: { default: { title: 'default' } }
            })
        })
    }
];

async function acquisitionFailures(
    resource: AnyResourceDefinition,
    signal: AbortSignal
): Promise<readonly string[]> {
    try {
        await startResources({ resources: { subject: resource }, signal });
        return [];
    } catch (error: unknown) {
        return error instanceof ResourceLifecycleError ? error.failures().map(readFailureMessage) : [];
    }
}

export const testNode = suite('Host-only resources in a page', [
    table({
        title: 'keeps the name of the resource',
        cases: hostOnlyCases,
        caseTitle({ factory }) {
            return factory;
        },
        test(scope) {
            scope.assert.equal(scope.parameters.resource.name, 'test-service');
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects before running host code',
        cases: hostOnlyCases,
        caseTitle({ factory }) {
            return factory;
        },
        async test(scope) {
            scope.assert.deepEqual(await acquisitionFailures(scope.parameters.resource, scope.signal), [
                'The resource "test-service" runs in the host realm. A browser page cannot start it.'
            ]);
            return scope.assert.collect();
        }
    }),
    test('still validates the input of a process service', function (scope) {
        scope.assert.throws(function createInvalidService() {
            createLocalProcessServiceResource({
                ...service,
                command: runUserCode,
                outputBufferBytes: -1,
                ready: runUserCode,
                shutdown: { forceSignal: 'SIGKILL', graceMilliseconds: 1, gracefulSignal: 'SIGTERM' }
            });
        }, { message: 'Local process service outputBufferBytes must be a non-negative integer.' });
        return scope.assert.collect();
    })
]);
