import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    createTestPlanFromTestFiles,
    type RunnerError,
    type RunProcessUsageTracker,
    type TestPlan
} from '../packages/engine/engine.entry-point.ts';
import { createRunIfMain, type RunIfMain } from '../run/run-if-main.ts';
import { createDirectProfileResolver } from '../run/run-if-main-profile.ts';
import { createConfigLoader, type ConfigLoader } from '../config/config-loader.ts';
import { directRunFacts, finalizeDirectRunResult } from '../run/run-if-main-facts.ts';
import {
    assertTestPlanCasesMatchProfilePolicy,
    assertTestPlanMatchesTestFamily
} from '../run/run-selection.ts';
import type { DirectEntrypointRunner } from '../run/run-operations.ts';
import { createDeterministicTestExecution } from './create-test-engine.ts';

type SeededTestPlan = {
    readonly seed: { readonly value: bigint; };
    readonly testPlan: TestPlan;
};
type FixtureRunCommand = Parameters<DirectEntrypointRunner>[0];
type FixtureCollectionSource = Parameters<DirectEntrypointRunner>[1];

type DirectRunProject = {
    readonly cwd: string;
    readonly file: string;
    readonly meta: Readonly<ImportMeta>;
};

export type DirectRunFixture = {
    readonly exitCode: () => number | string | null | undefined;
    readonly project: DirectRunProject;
    readonly runIfMain: RunIfMain;
    readonly setExitCode: (exitCode: number | string | null | undefined) => void;
    readonly setUndeliveredRunnerErrors: (errors: readonly RunnerError[]) => void;
    readonly stderr: () => string;
};

type DirectRunFixtureInput = {
    readonly config: DirectRunConfigFixture | null;
    readonly fileName: string;
    readonly files: readonly string[];
};

type DirectRunConfigFixture = Readonly<Record<string, unknown>>;

function importMeta(file: string): Readonly<ImportMeta> {
    return {
        dirname: dirname(file),
        filename: file,
        main: true,
        resolve(specifier: string) {
            return import.meta.resolve(specifier);
        },
        url: pathToFileURL(file).href
    };
}

function createProcessUsageTracker(): RunProcessUsageTracker {
    return {
        finish() {
            return {
                activeResourceTypes: [],
                end: {
                    activeResourceCount: 0,
                    activeResourceTypes: [],
                    capturedAtMicroseconds: 0,
                    javaScriptEngineHeapBytes: 0,
                    residentSetBytes: 0
                },
                peakActiveResourceCount: 0,
                peakJavaScriptEngineHeapBytes: 0,
                peakResidentSetBytes: 0,
                peakResidentSetGrowthBytesPerSecond: 0,
                sampleCount: 1,
                start: {
                    activeResourceCount: 0,
                    activeResourceTypes: [],
                    capturedAtMicroseconds: 0,
                    javaScriptEngineHeapBytes: 0,
                    residentSetBytes: 0
                }
            };
        },
        start() {
            return undefined;
        }
    };
}

function relativeFile(cwd: string, file: string): string {
    return relative(cwd, file).replaceAll('\\', '/');
}

function exactPatternMatches(pattern: string, file: string): boolean {
    return pattern === file;
}

function recursiveTestPatternMatches(pattern: string, file: string): boolean {
    const marker = '**/*.test.ts';

    if (!pattern.endsWith(marker)) {
        return false;
    }

    return file.startsWith(pattern.slice(0, -marker.length)) && file.endsWith('.test.ts');
}

function patternMatches(pattern: string, file: string): boolean {
    return exactPatternMatches(pattern, file) || recursiveTestPatternMatches(pattern, file);
}

async function* asyncMatches(matches: readonly string[]): AsyncIterable<string> {
    for (const match of matches) {
        yield match;
    }
}

function createConfigModules(
    cwd: string,
    config: DirectRunConfigFixture | null
): Readonly<Record<string, unknown>> {
    if (config === null) {
        return {};
    }

    return {
        [resolve(cwd, 'overkill.config.js')]: { config }
    };
}

function createFixtureRunConfigLoader(cwd: string, config: DirectRunConfigFixture | null): ConfigLoader {
    const modules = createConfigModules(cwd, config);

    return createConfigLoader({
        async fileExists(filePath) {
            return Object.hasOwn(modules, filePath);
        },
        async importModule(configPath) {
            if (!Object.hasOwn(modules, configPath)) {
                throw new Error(`Missing config fixture: ${configPath}`);
            }

            return modules[configPath];
        }
    });
}

function globPatterns(patterns: string | readonly string[]): readonly string[] {
    return typeof patterns === 'string' ? [ patterns ] : patterns;
}

function fixtureTestPlan(
    command: FixtureRunCommand,
    source: FixtureCollectionSource
): SeededTestPlan {
    const [ file ] = command.request.paths;

    if (file === undefined) {
        throw new Error('Expected a direct entrypoint path.');
    }

    return {
        seed: { value: 1n },
        testPlan: createTestPlanFromTestFiles({
            files: [ { file, testNode: source.testNode } ],
            root: source.root
        })
    };
}

export function createDirectRunFixture(input: DirectRunFixtureInput): DirectRunFixture {
    const cwd = '/project';
    const file = resolve(cwd, input.fileName);
    const files = new Set([
        file,
        ...input.files.map(function toAbsoluteFile(fileName) {
            return resolve(cwd, fileName);
        })
    ]);
    let exitCode: number | string | null | undefined = null;
    let stderr = '';
    let undeliveredRunnerErrors: readonly RunnerError[] = [];
    const loadConfig = createFixtureRunConfigLoader(cwd, input.config);
    const resolveDirectProfile = createDirectProfileResolver({
        fileURLToPath,
        glob(pattern, options) {
            const patterns = globPatterns(pattern);
            const excludedPatterns = options.exclude;
            const matches = Array
                .from(files, function toRelativeFile(filePath) {
                    return relativeFile(options.cwd, filePath);
                })
                .filter(function isIncluded(fileName) {
                    return patterns.some(function includesFile(includePattern) {
                        return patternMatches(includePattern, fileName);
                    });
                })
                .filter(function isNotExcluded(fileName) {
                    return excludedPatterns.every(function excludesFile(excludePattern) {
                        return !patternMatches(excludePattern, fileName);
                    });
                });

            return asyncMatches(matches);
        },
        loadConfig,
        async realpath(filePath) {
            const absolutePath = resolve(filePath);

            return absolutePath;
        },
        async stat(filePath) {
            return {
                isFile() {
                    return files.has(resolve(filePath));
                }
            };
        }
    });

    const runDirectEntrypoint: DirectEntrypointRunner = async function runFixtureDirectEntrypoint(command, source) {
        const seeded = fixtureTestPlan(command, source);
        const directProfile = await resolveDirectProfile(importMeta(file), cwd);
        assertTestPlanMatchesTestFamily(seeded.testPlan, directProfile.profile);
        assertTestPlanCasesMatchProfilePolicy(seeded.testPlan, directProfile.profile);
        const facts = directRunFacts({
            config: command.config,
            fileSet: directProfile.fileSet,
            profileName: command.request.profile,
            projectRoot: command.cwd,
            seed: seeded.seed,
            testPlan: seeded.testPlan
        });
        const { profile } = directProfile;
        const startedAt = new Date(0);

        const execute = createDeterministicTestExecution('enabled');
        const result = await execute(seeded.testPlan, {
            debug: { mode: 'off' },
            retryPolicy: null,
            execution: profile.execution.scheduling === 'concurrent'
                ? {
                    maxConcurrency: profile.execution.maxConcurrency,
                    mode: 'concurrent-in-process'
                }
                : { mode: 'serial-in-process' },
            async finalizeResult(runResult) {
                return finalizeDirectRunResult(facts, runResult);
            },
            outputRenderer: command.config.outputRenderer,
            reporters: profile.reporters ?? command.config.reporters ?? [],
            processBudgets: facts.execution.processUsagePolicy.budgets,
            processUsageTracker: createProcessUsageTracker(),
            runtimePolicy: null,
            runFacts: facts,
            startedAt: startedAt.toISOString(),
            timeoutPolicy: {
                hardTimeoutMilliseconds: facts.execution.timeoutPolicy.hardMilliseconds,
                timeoutMilliseconds: facts.execution.timeoutPolicy.softMilliseconds
            }
        });

        return {
            deliveredRunnerErrors: [],
            result: {
                context: { id: null, startedAt: null, facts: null },
                ...result,
                maintenanceDiagnostics: []
            },
            undeliveredRunnerErrors: [ ...undeliveredRunnerErrors, ...result.runnerErrors ]
        };
    };

    return {
        exitCode() {
            return exitCode;
        },
        project: {
            cwd,
            file,
            meta: importMeta(file)
        },
        runIfMain: createRunIfMain({
            currentWorkingDirectory() {
                return cwd;
            },
            readExitCode() {
                return exitCode;
            },
            resolveDirectProfile,
            runDirectEntrypoint,
            setExitCode(nextExitCode) {
                exitCode = nextExitCode;
            },
            stderr: {
                write(chunk) {
                    stderr += chunk;
                }
            }
        }),
        setExitCode(nextExitCode) {
            exitCode = nextExitCode;
        },
        setUndeliveredRunnerErrors(errors) {
            undeliveredRunnerErrors = errors;
        },
        stderr() {
            return stderr;
        }
    };
}
