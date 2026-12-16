import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ImplementationBuild, ImplementationCatalog } from '../implementation-catalog.ts';
import { implementationFingerprint } from '../implementation-fingerprint.ts';
import { isPathInside } from './path-containment.ts';

type RebaseUrl = (url: string) => string;

function rebaseGraph(graph: ImplementationBuild['graph'], rebase: RebaseUrl): ImplementationBuild['graph'] {
    const { build: _historicalBuild, ...facts } = graph;
    const modules = graph.modules.map(function rebaseModule(module) {
        return {
            ...module,
            url: rebase(module.url),
            dependencies: Object.fromEntries(
                Object.entries(module.dependencies).map(function dependency([ key, url ]) {
                    return [ key, rebase(url) ];
                })
            ),
            packages: module.packages.map(function rebasePackage(source) {
                return { ...source, url: rebase(source.url) };
            }),
            sourceMap: module.sourceMap === null ? null : { ...module.sourceMap, url: rebase(module.sourceMap.url) }
        };
    });
    const entries = Object.fromEntries(
        Object.entries(graph.entries).map(function entry([ key, url ]) {
            return [ rebase(key), rebase(url) ];
        })
    );
    const rebased = { ...facts, modules, entries };
    return { ...rebased, build: implementationFingerprint(rebased) };
}

function rebaseBuild(build: ImplementationBuild, rebase: RebaseUrl): ImplementationBuild {
    return {
        graph: rebaseGraph(build.graph, rebase),
        assignments: build.assignments.map(function rebaseAssignment(assignment) {
            const { facts } = assignment;
            return {
                ...assignment,
                facts: {
                    ...facts,
                    module: { ...facts.module, moduleUrl: rebase(facts.module.moduleUrl) },
                    dynamicModules: facts.dynamicModules.map(function rebaseDynamicModule(module) {
                        return { ...module, moduleUrl: rebase(module.moduleUrl) };
                    })
                }
            };
        })
    };
}

export function rebaseReplayImplementations(
    catalog: ImplementationCatalog | null,
    projectRoot: string
): ImplementationCatalog | null {
    if (catalog === null || catalog.projectRoot === projectRoot) {
        return catalog;
    }
    const original = catalog.projectRoot;
    return {
        projectRoot,
        builds: catalog.builds.map(function rebaseImplementation(build) {
            return rebaseBuild(build, function rebase(url) {
                if (!url.startsWith('file:')) {
                    return url;
                }
                const file = fileURLToPath(url);
                return isPathInside(original, file)
                    ? pathToFileURL(path.resolve(projectRoot, path.relative(original, file))).href
                    : url;
            });
        })
    };
}
