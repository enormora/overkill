import { suite, test } from '@overkill-dev/test';
import { defineImplementationReference } from '../implementation-reference.ts';
import { defineResourceOwnerReference } from './resource-implementation-reference.ts';
import { defineResourceReference } from './resource-reference.ts';
import { createStartResources } from './resource-session.ts';
import { startWithoutImplementations } from './resource-session-start.ts';
import { defineResource, defineRuntime } from './resources.ts';
import { createStartRuntime } from './runtime-lifecycle.ts';

const startResources = createStartResources(startWithoutImplementations);
const startRuntime = createStartRuntime(startWithoutImplementations);

const inlineResource = defineResource({
    name: 'inline',
    scope: 'per-case',
    requirements: [],
    async acquire() {
        return 'inline handle';
    },
    dispose: null
});
const referencedResource = defineResourceReference({
    name: 'referenced',
    scope: 'per-case',
    dependencies: {},
    requirements: [],
    scenarios: {},
    workload: null,
    consumer: null,
    owner: defineResourceOwnerReference<string, null>(defineImplementationReference({
        module: { moduleUrl: 'file:///project/owner.mjs', exportName: 'owner' },
        realm: 'host',
        version: '1',
        dynamicModules: [],
        input: null,
        parseInput() {
            return null;
        }
    }))
});
const missingLoader = {
    name: 'TypeError',
    message: 'Only the host realm can load the implementation of resource-owner:per-case:referenced.'
};

export const testNode = suite('Resource sessions without implementation loading', [
    test('start resources that carry their own implementation', async function (scope) {
        await using session = await startResources({
            projectRoot: '/project',
            resources: { inlineResource },
            signal: scope.signal
        });
        scope.assert.equal(session.context.inlineResource, 'inline handle');
        return scope.assert.collect();
    }),
    test('start runtimes that carry their own implementation', async function (scope) {
        const runtime = defineRuntime({
            name: 'inline',
            dimensions: {},
            requirements: [],
            resources: { inlineResource }
        });
        await using session = await startRuntime({ projectRoot: '/project', runtime, signal: scope.signal });
        scope.assert.equal(session.context.inlineResource, 'inline handle');
        return scope.assert.collect();
    }),
    test('reject a referenced resource by its owner', async function (scope) {
        await scope.assert.rejects(async function startReferenced() {
            await startResources({
                projectRoot: '/project',
                resources: { referencedResource },
                signal: scope.signal
            });
        }, missingLoader);
        return scope.assert.collect();
    }),
    test('reject a runtime with a referenced resource', async function (scope) {
        const runtime = defineRuntime({
            name: 'referenced',
            dimensions: {},
            requirements: [],
            resources: { referencedResource }
        });
        await scope.assert.rejects(async function startReferenced() {
            await startRuntime({ projectRoot: '/project', runtime, signal: scope.signal });
        }, missingLoader);
        return scope.assert.collect();
    })
]);
