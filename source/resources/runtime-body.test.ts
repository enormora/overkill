import { suite, test } from '@overkill-dev/test';
import type { TestDocument } from '../test-backbone/remote-case-body.ts';
import { defineResource, defineRuntime } from './resources.ts';
import { defineDocumentRuntime, defineBrowserDrivingRuntime, documentProvisioning } from './runtime-definition.ts';
import { createWorkloadResourceBinding } from './resource-workload-binding.ts';
import { runtimeMatrixDefinitionApi } from './runtime-matrix-definition.ts';
import { bindRuntimeWorkload } from './runtime-workload-binding.ts';

const { defineRuntimeMatrix } = runtimeMatrixDefinitionApi;

const testDocument: TestDocument = {
    async runTest() {
        return { kind: 'crashed', runnerErrors: [] };
    }
};
const documentResource = defineResource({
    name: 'synthetic document',
    scope: 'per-case',
    requirements: [],
    acquire() {
        return testDocument;
    },
    dispose: null
});
const definition = { name: 'page', dimensions: { engine: 'chromium' }, requirements: [], resources: {} } as const;
const pageRuntime = defineDocumentRuntime({
    name: definition.name,
    dimensions: definition.dimensions,
    document: documentResource
});

export const testNode = suite('Runtime body', [
    test('has no target unless the runtime declares one', function (scope) {
        scope.assert.equal(defineRuntime(definition).id.bodyTarget, null);
        return scope.assert.collect();
    }),
    test('is identified by its declared target', function (scope) {
        scope.assert.equal(defineBrowserDrivingRuntime(definition).id.bodyTarget, 'host');
        return scope.assert.collect();
    }),
    test('keeps its target when scenarios are bound', function (scope) {
        scope.assert.equal(pageRuntime.scenario({}).id.bodyTarget, 'browser-document');
        return scope.assert.collect();
    }),
    test('keeps its target when a workload is bound', function (scope) {
        const bound = bindRuntimeWorkload(pageRuntime, createWorkloadResourceBinding(null));
        scope.assert.equal(bound.kind === 'runtime' ? bound.id.bodyTarget : null, 'browser-document');
        return scope.assert.collect();
    }),
    test('keeps its target as a matrix variant', function (scope) {
        const matrix = defineRuntimeMatrix({ name: 'engines', variants: { chromium: pageRuntime } });
        scope.assert.equal(matrix.variants.chromium.runtime.id.bodyTarget, 'browser-document');
        return scope.assert.collect();
    }),
    test('leaves the document out of the resources a test receives', function (scope) {
        scope.assert.deepEqual(pageRuntime.resources, {});
        return scope.assert.collect();
    }),
    test('provisions its document under its own name and dimensions', function (scope) {
        const provisioning = documentProvisioning(pageRuntime.scenario({}));
        scope.assert.deepEqual(
            { id: provisioning?.id, resources: provisioning?.resources },
            { id: pageRuntime.id, resources: { document: documentResource } }
        );
        return scope.assert.collect();
    }),
    test('provisions nothing for a host body', function (scope) {
        const hostRuntime = defineBrowserDrivingRuntime(definition);
        scope.assert.equal(documentProvisioning(hostRuntime), null);
        return scope.assert.collect();
    })
]);
