import { suite, test } from '@overkill-dev/test';
import { defaultEngine } from '../engine/standard-engine.ts';
import { createTestNodeOwner, isOwnedTestNode, type TestNode } from './test-node.ts';
import { createTestNodeRegistry, defaultTestNodes, type TestNodeRegistry } from './test-node-registry.ts';

function skippedNode(registry: TestNodeRegistry, title: string): TestNode {
    return registry.factory.createSkippedTestCase({
        annotations: {},
        controls: {},
        definitionLocations: [ { kind: 'unknown' } ],
        reason: 'The registry only constructs this node.',
        title
    });
}

export const testNode = suite('Test node registry', [
    test('records every node its factory constructs', function (scope) {
        const registry = createTestNodeRegistry(createTestNodeOwner());
        const node = skippedNode(registry, 'recorded node');
        scope.assert.deepEqual(Array.from(registry.constructedNodes), [ node ]);
        return scope.assert.collect();
    }),
    test('constructs nodes for its own owner', function (scope) {
        const owner = createTestNodeOwner();
        const node = skippedNode(createTestNodeRegistry(owner), 'owned node');
        scope.assert.true(isOwnedTestNode(node, owner));
        return scope.assert.collect();
    }),
    test('keeps separate registries apart', function (scope) {
        const registry = createTestNodeRegistry(createTestNodeOwner());
        const other = createTestNodeRegistry(createTestNodeOwner());
        skippedNode(other, 'foreign node');
        scope.assert.equal(registry.constructedNodes.size, 0);
        return scope.assert.collect();
    }),
    test('lets the default engine report unreachable nodes from the default registry', function (scope) {
        const title = 'node that no root reaches';
        const registry = defaultTestNodes();
        skippedNode(registry, title);
        const root = registry.factory.createRoot({
            annotations: {},
            children: [ skippedNode(registry, 'reached node') ],
            controls: {},
            title: 'root'
        });
        const unreachable = defaultEngine.createTestPlan(root).orphans.filter(function hasTitle(orphan) {
            return orphan.title === title;
        });
        scope.assert.equal(unreachable.length, 1);
        return scope.assert.collect();
    })
]);
