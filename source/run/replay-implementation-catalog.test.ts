import { suite, test, type TestScope } from '@overkill-dev/test';
import { implementationCatalogSchema, type ImplementationCatalog } from '../implementation-catalog.ts';
import { implementationFingerprint } from '../implementation-fingerprint.ts';
import { memoryImplementationCatalog } from '../test-support/memory-implementation-catalog.ts';
import { rebaseReplayImplementations } from './replay-implementation-catalog.ts';

function catalogWithDependencies(): ImplementationCatalog {
    const source = memoryImplementationCatalog();
    const builds = source.builds.map(function attachDependencies(build) {
        const { build: _build, ...graph } = build.graph;
        const modules = graph.modules.map(function attach(module) {
            return {
                ...module,
                dependencies: { fs: 'node:fs', library: 'file:///external/library.mjs' },
                sourceMap: {
                    kind: 'external' as const,
                    url: 'file:///project/body.mjs.map',
                    fingerprint: module.sourceFingerprint
                }
            };
        });
        const identity = { ...graph, modules };
        return { ...build, graph: { ...identity, build: implementationFingerprint(identity) } };
    });
    return { ...source, builds };
}

export const testNode = suite('replay implementation catalogs', [
    test('rebinds the project graph while preserving system and external dependencies', function (scope: TestScope) {
        const catalog = implementationCatalogSchema.parse(
            rebaseReplayImplementations(catalogWithDependencies(), '/current')
        );
        const build = catalog.builds[0];
        scope.require.defined(build);
        scope.assert.partialDeepEqual(build.graph.modules, [ {
            url: 'file:///current/body.mjs',
            sourceMap: { url: 'file:///current/body.mjs.map' },
            dependencies: { fs: 'node:fs', library: 'file:///external/library.mjs' }
        } ]);
        return scope.assert.collect();
    })
]);
