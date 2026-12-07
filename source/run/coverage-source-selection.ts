import { glob } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { V8CoverageEntry } from 'monocart-coverage-reports';
import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import type { CoverageSourcePolicy } from '../config/types.ts';
import { prepareLoadedCoverageSources } from './coverage-loaded-sources.ts';
import { isPathInside } from './path-containment.ts';
import { readNativeCoverageBatches, type CoverageNativeBatch } from './coverage-native-data.ts';
import {
    createCoverageSourceCache,
    type CoverageSourceCache,
    isSupportedCoverageSource,
    isTypeScriptCoverageSource,
    prepareNativeTypeScriptCoverage
} from './coverage-runtime-source.ts';

export type CoverageSourceScope = CoverageSourcePolicy & {
    readonly excludedFiles: ReadonlySet<string>;
};
type CoverageSourceInput = {
    readonly projectRoot: string;
    readonly rawDataDirectory: string;
    readonly sourceScope: CoverageSourceScope;
};
export type CoverageSourceAccess = {
    readonly cache: CoverageSourceCache;
    readonly batches: (directory: string) => Promise<readonly CoverageNativeBatch[]>;
    readonly files: (
        scope: Extract<CoverageSourceScope, { readonly mode: 'all'; }>,
        root: string
    ) => AsyncIterable<string>;
};

type CoverageSourceRequest = CoverageSourceInput & { readonly access: CoverageSourceAccess; };

export function createCoverageSourceAccess(): CoverageSourceAccess {
    return {
        cache: createCoverageSourceCache(),
        batches: readNativeCoverageBatches,
        files(scope, root) {
            return glob(scope.include, { cwd: root, exclude: scope.exclude });
        }
    };
}
type AllFileEntry = {
    readonly source: string;
    readonly url: string;
};

type CoverageAllOptions = {
    readonly dir: readonly string[];
    readonly filter: (filePath: string) => boolean;
    readonly transformer: (entry: AllFileEntry) => Promise<void>;
};

function sourceFilePath(sourcePath: string, projectRoot: string): string {
    return path.resolve(projectRoot, sourcePath);
}

function includedProjectFile(
    filePath: string,
    projectRoot: string,
    excludedFiles: ReadonlySet<string>
): boolean {
    const resolvedPath = path.resolve(filePath);

    return isPathInside(projectRoot, resolvedPath) &&
        !resolvedPath.split(path.sep).includes('node_modules') &&
        !excludedFiles.has(resolvedPath);
}

function matchesSourcePatterns(
    filePath: string,
    projectRoot: string,
    include: NonEmptyReadonlyArray<string>,
    exclude: readonly string[]
): boolean {
    const relativePath = path.relative(projectRoot, filePath).split(path.sep).join('/');

    return include.some(function matchesInclude(pattern) {
        return path.matchesGlob(relativePath, pattern);
    }) && exclude.every(function matchesExclude(pattern) {
        return !path.matchesGlob(relativePath, pattern);
    });
}

function includedSourceFile(filePath: string, request: CoverageSourceRequest): boolean {
    if (!includedProjectFile(filePath, request.projectRoot, request.sourceScope.excludedFiles)) {
        return false;
    }

    if (request.sourceScope.mode === 'all') {
        return matchesSourcePatterns(
            filePath,
            request.projectRoot,
            request.sourceScope.include,
            request.sourceScope.exclude
        );
    }

    return request.sourceScope.exclude.every(function matchesExclude(pattern) {
        const relativePath = path.relative(request.projectRoot, filePath).split(path.sep).join('/');

        return !path.matchesGlob(relativePath, pattern);
    });
}

async function isRuntimeSourceFile(filePath: string, request: CoverageSourceRequest): Promise<boolean> {
    if (!isSupportedCoverageSource(filePath) || !includedSourceFile(filePath, request)) {
        return false;
    }

    if (!isTypeScriptCoverageSource(filePath)) {
        return true;
    }

    return request.access.cache.inspect(await request.access.cache.read(filePath), filePath).hasRuntime;
}

async function allRuntimeFiles(
    request: CoverageSourceRequest,
    sourceScope: Extract<CoverageSourceScope, { readonly mode: 'all'; }>
): Promise<ReadonlySet<string>> {
    const runtimeFiles = new Set<string>();
    const matchedFiles = request.access.files(sourceScope, request.projectRoot);

    for await (const relativePath of matchedFiles) {
        const filePath = path.resolve(request.projectRoot, relativePath);

        if (await isRuntimeSourceFile(filePath, request)) {
            runtimeFiles.add(filePath);
        }
    }

    return runtimeFiles;
}

function includesAncestorDirectory(directories: ReadonlySet<string>, directory: string): boolean {
    let child = directory;
    for (let parent = path.dirname(child); parent !== child; parent = path.dirname(child)) {
        if (directories.has(parent)) {
            return true;
        }
        child = parent;
    }
    return false;
}

function selectedSourceDirectories(runtimeFiles: ReadonlySet<string>): readonly string[] {
    const directories = new Set(Array.from(runtimeFiles, function sourceDirectory(file) {
        return path.dirname(file);
    }));
    return Array.from(directories).filter(function needsCoverageScan(directory) {
        return !includesAncestorDirectory(directories, directory);
    });
}

function allFilesOptions(request: CoverageSourceRequest, runtimeFiles: ReadonlySet<string>): CoverageAllOptions | null {
    if (runtimeFiles.size === 0) {
        return null;
    }

    return {
        dir: selectedSourceDirectories(runtimeFiles),
        filter(filePath: string) {
            const resolvedPath = path.resolve(filePath);

            return runtimeFiles.has(resolvedPath);
        },
        async transformer(entry: AllFileEntry) {
            if (isTypeScriptCoverageSource(entry.url)) {
                Object.assign(entry, {
                    source: request.access.cache.inspect(entry.source, fileURLToPath(entry.url)).source
                });
            }
        }
    };
}

export async function prepareCoverageSources(input: CoverageSourceInput, access: CoverageSourceAccess): Promise<{
    readonly all: CoverageAllOptions | null;
    readonly batches: readonly CoverageNativeBatch[];
    readonly entryIncluded: (entry: V8CoverageEntry) => boolean;
    readonly sourceIncluded: (sourcePath: string) => boolean;
    readonly onEntry: (entry: V8CoverageEntry) => Promise<void>;
    readonly sourcePath: (sourcePath: string, info: Readonly<Record<string, unknown>>) => string;
}> {
    const request = { ...input, access };
    const batches = await access.batches(request.rawDataDirectory);
    const loaded = await prepareLoadedCoverageSources({
        batches,
        cache: request.access.cache,
        excludedFiles: request.sourceScope.excludedFiles,
        includeSource(filePath) {
            return includedSourceFile(filePath, request);
        },
        projectRoot: request.projectRoot
    });
    const resolvedRequest = {
        ...request,
        sourceScope: { ...request.sourceScope, excludedFiles: loaded.excludedFiles }
    };
    const runtimeFiles = resolvedRequest.sourceScope.mode === 'all'
        ? await allRuntimeFiles(resolvedRequest, resolvedRequest.sourceScope)
        : new Set<string>();
    const all = allFilesOptions(request, runtimeFiles);

    return {
        all,
        batches,
        entryIncluded(entry) {
            return loaded.entries.has(entry.url);
        },
        async onEntry(entry) {
            const map = loaded.maps.get(entry.url);

            if (map !== undefined) {
                Object.assign(entry, { sourceMap: map });
            } else if (isTypeScriptCoverageSource(fileURLToPath(entry.url))) {
                const source = await request.access.cache.read(fileURLToPath(entry.url));

                prepareNativeTypeScriptCoverage(entry, request.access.cache.inspect(source, fileURLToPath(entry.url)));
            }
        },
        sourcePath(sourcePath, info) {
            return typeof info.url === 'string' && info.url.startsWith('file:')
                ? path.relative(request.projectRoot, fileURLToPath(info.url)).split(path.sep).join('/')
                : sourcePath;
        },
        sourceIncluded(sourcePath) {
            const filePath = sourceFilePath(sourcePath, request.projectRoot);

            return loaded.sources.has(filePath) ||
                runtimeFiles.has(filePath);
        }
    };
}
