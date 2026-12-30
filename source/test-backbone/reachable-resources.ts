import type { TestBodyResourceSummary } from './test-body-resource-attachment.ts';

function resourcesByName(resources: readonly TestBodyResourceSummary[]): ReadonlyMap<string, TestBodyResourceSummary> {
    return new Map(resources.map(function toEntry(resource) {
        return [ resource.name, resource ];
    }));
}

export function reachableResourceGraph(
    resources: readonly TestBodyResourceSummary[],
    roots: readonly string[]
): readonly TestBodyResourceSummary[] {
    const resourcesByResourceName = resourcesByName(resources);
    const reachable = new Set<string>();
    const pending = Array.from(roots);

    function enqueueResourceDependencies(resourceName: string): void {
        reachable.add(resourceName);
        pending.push(...resourcesByResourceName.get(resourceName)?.dependencies ?? []);
    }

    while (pending.length > 0) {
        const resourceName = pending.pop();

        if (resourceName !== undefined && !reachable.has(resourceName)) {
            enqueueResourceDependencies(resourceName);
        }
    }

    return resources.filter(function isReachable(resource) {
        return reachable.has(resource.name);
    });
}
