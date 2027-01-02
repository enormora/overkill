import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import type { Engine } from '../engine/engine.ts';
import type { TestPlanFromTestFilesOptions } from '../test-backbone/test-plan.ts';
import type { RunnerError } from '../engine/run-result.ts';
import type { DiscoveredRunFile } from './run-types.ts';
import { ReportedCollectionError, RunCollectionError } from './run-errors.ts';

type TestModuleNamespace = Readonly<Record<string, unknown>>;
type ImportedTestModule = { readonly namespace: unknown; };
type RunTestFile = TestPlanFromTestFilesOptions['files'][number];
export type RunTestModuleLoader = (
    files: NonEmptyReadonlyArray<DiscoveredRunFile>,
    engine: Engine
) => Promise<NonEmptyReadonlyArray<RunTestFile>>;
export type RunTestModuleLoaderDependencies = {
    readonly importModule: (href: string) => Promise<ImportedTestModule>;
};

function rejectTestModule(message: string): never {
    throw new RunCollectionError(message, { cause: null }, 'loader');
}

function isTestModuleNamespace(value: unknown): value is TestModuleNamespace {
    return typeof value === 'object' && value !== null;
}

async function importRawTestModule(
    file: DiscoveredRunFile,
    dependencies: RunTestModuleLoaderDependencies
): Promise<ImportedTestModule> {
    try {
        return await dependencies.importModule(file.href);
    } catch (error: unknown) {
        throw new RunCollectionError(`Failed to load test module: ${file.file}`, { cause: error }, 'loader');
    }
}

function assertNoExtraExports(moduleNamespace: TestModuleNamespace, file: string): void {
    const extraExports = Object.getOwnPropertyNames(moduleNamespace).filter(function isExtraExport(name) {
        return name !== 'testNode';
    });

    if (extraExports.length > 0) {
        const names = extraExports
            .toSorted(function compareExportNames(left, right) {
                return left.localeCompare(right, 'en');
            })
            .map(function quoteExport(name) {
                return JSON.stringify(name);
            });
        rejectTestModule(`Test module must export only testNode: ${file} (unexpected exports: ${names.join(', ')})`);
    }
}

async function loadRunTestModule(
    file: DiscoveredRunFile,
    engine: Engine,
    dependencies: RunTestModuleLoaderDependencies
): Promise<RunTestFile> {
    const { namespace: moduleNamespace } = await importRawTestModule(file, dependencies);

    if (!isTestModuleNamespace(moduleNamespace)) {
        rejectTestModule(`Test module namespace must be an object: ${file.file}`);
    }

    if (!Object.hasOwn(moduleNamespace, 'testNode')) {
        rejectTestModule(`Test module must export testNode: ${file.file}`);
    }

    const { testNode } = moduleNamespace;

    if (!engine.ownsTestNode(testNode)) {
        rejectTestModule(`Test module testNode must be created by the selected engine: ${file.file}`);
    }

    assertNoExtraExports(moduleNamespace, file.file);

    return {
        file: file.file,
        testNode
    };
}

type TestModuleLoad = {
    readonly testFiles: readonly RunTestFile[];
    readonly rejections: readonly RunnerError[];
};

async function loadEveryTestModule(
    files: readonly DiscoveredRunFile[],
    engine: Engine,
    dependencies: RunTestModuleLoaderDependencies
): Promise<TestModuleLoad> {
    const testFiles: RunTestFile[] = [];
    const rejections: RunnerError[] = [];

    for (const file of files) {
        try {
            testFiles.push(await loadRunTestModule(file, engine, dependencies));
        } catch (error: unknown) {
            if (!(error instanceof RunCollectionError)) {
                throw error;
            }

            rejections.push(...error.runnerErrors());
        }
    }

    return { testFiles, rejections };
}

export function createRunTestModuleLoader(dependencies: RunTestModuleLoaderDependencies): RunTestModuleLoader {
    return async function loadRunTestModules(files, engine) {
        const { testFiles, rejections } = await loadEveryTestModule(files, engine, dependencies);
        const [ firstRejection, ...remainingRejections ] = rejections;

        if (firstRejection !== undefined) {
            throw new ReportedCollectionError([ firstRejection, ...remainingRejections ], {
                cause: firstRejection.cause
            });
        }

        const [ firstTestFile, ...remainingTestFiles ] = testFiles;

        if (firstTestFile === undefined) {
            throw new TypeError('Loading test modules requires at least one file.');
        }

        return [ firstTestFile, ...remainingTestFiles ];
    };
}
