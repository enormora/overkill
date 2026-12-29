import {
    createTestNodeFactory,
    defaultTestNodeOwner,
    type TestNode,
    type TestNodeFactory,
    type TestNodeOwner
} from './test-node.ts';

export type TestNodeRegistry = {
    readonly constructedNodes: ReadonlySet<TestNode>;
    readonly factory: TestNodeFactory;
    readonly owner: TestNodeOwner;
};

const defaultRegistryKey = Symbol.for('@overkill-dev/engine/default-test-nodes/v1');

export function createTestNodeRegistry(owner: TestNodeOwner): TestNodeRegistry {
    const constructedNodes = new Set<TestNode>();
    const factory = createTestNodeFactory({
        owner,
        recordConstructedNode(node) {
            constructedNodes.add(node);
        }
    });
    return Object.freeze({ constructedNodes, factory, owner });
}

function isTestNodeRegistry(value: unknown): value is TestNodeRegistry {
    return typeof value === 'object' && value !== null && Object.hasOwn(value, 'constructedNodes');
}

export function defaultTestNodes(): TestNodeRegistry {
    const existing: unknown = Reflect.get(globalThis, defaultRegistryKey);
    if (isTestNodeRegistry(existing)) {
        return existing;
    }
    const registry = createTestNodeRegistry(defaultTestNodeOwner());
    Object.defineProperty(globalThis, defaultRegistryKey, { value: registry });
    return registry;
}
