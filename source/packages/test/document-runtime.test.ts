import { suite, test } from '@overkill-dev/test';
import {
    hasAttachedResourceDescriptors,
    readTestBodyResourceAttachments
} from '../../test-backbone/test-body-resource-attachment.ts';
import { defineDocumentRuntime } from '../resources/resource-composition.entry-point.ts';
import { defineResource, defineRuntimeMatrix } from '../resources/resources.entry-point.ts';
import { withRuntime } from './resource-wrappers.ts';

const browserProcess = defineResource({
    name: 'synthetic browser process',
    scope: 'shared-per-worker',
    requirements: [],
    acquire() {
        return 'process';
    },
    dispose: null
});
const document = defineResource({
    name: 'synthetic document',
    scope: 'per-case',
    requirements: [],
    dependencies: { browserProcess },
    acquire() {
        return {
            async runTest() {
                return { kind: 'crashed' as const, runnerErrors: [] };
            }
        };
    },
    dispose: null
});
const page = defineDocumentRuntime({ name: 'page', dimensions: {}, document });

export const testNode = suite('Document runtime attachments', [
    test('describe the document a runtime provides', function (scope) {
        const { runtimeGraphs } = readTestBodyResourceAttachments(withRuntime(page, function runInPage(pageScope) {
            return pageScope.assert.collect();
        }));
        scope.assert.deepEqual(
            runtimeGraphs.map(function attachedResources(runtime) {
                return runtime.resources;
            }),
            [ [ { key: 'document', resourceName: 'synthetic document' } ] ]
        );
        return scope.assert.collect();
    }),
    test('include everything the document of a matrix variant depends on', function (scope) {
        const engines = defineRuntimeMatrix({ name: 'engines', variants: { page } });
        const { resourceGraph } = readTestBodyResourceAttachments(withRuntime(engines, function runInPage(pageScope) {
            return pageScope.assert.collect();
        }));
        scope.assert.deepEqual(
            resourceGraph.map(function resourceName(resource) {
                return resource.name;
            }),
            [ 'synthetic browser process', 'synthetic document' ]
        );
        return scope.assert.collect();
    }),
    test('count as resources for families that forbid them', function (scope) {
        const attachments = readTestBodyResourceAttachments(withRuntime(page, function runInPage(pageScope) {
            return pageScope.assert.collect();
        }));
        scope.assert.equal(hasAttachedResourceDescriptors(attachments), true);
        return scope.assert.collect();
    })
]);
