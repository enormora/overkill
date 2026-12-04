import {
    createResultFromResolutionError,
    reportCollectionErrorResult
} from './run-collection-error-result.ts';
import { createResolvedRunFromCollection, type CollectionResolvedRunInput } from './run-collected-resolution.ts';
import type {
    ResolvedRunInput
} from './run-input-resolution.ts';
import {
    assertExpectedDirectEntrypointCollection,
    createExpectedDirectEntrypointPlan,
    createSupervisedCollectCommand,
    createSupervisedRunCommand,
    type IsolatedRunCollectionSource
} from './run-isolated-command.ts';
import { finalizeProfiledRunResult, finalizeRunResult, type RunResultSessions } from './run-result-finalization.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { collectSupervisedRun } from './supervised-run-collection.ts';
import {
    runSupervisedCommand
} from './supervised-run.ts';
import type { CollectedRunPlan, ResolvedRun, RunCommand, RunInvocationOptions } from './run-types.ts';

type RunResult = Awaited<ReturnType<RunOrchestratorDependencies['execute']>>;
type RunTimingMeasurement = NonNullable<RunInvocationOptions['timing']>;
type SupervisedExecution = RunResultSessions & {
    readonly command: RunCommand;
    readonly dependencies: RunOrchestratorDependencies;
    readonly input: ResolvedRunInput;
    readonly source: IsolatedRunCollectionSource;
    readonly timing: RunTimingMeasurement | null;
    readonly signal: Readonly<AbortSignal> | null;
};
type StartedSupervisedExecution = {
    readonly record: RunResultSessions['record'];
    readonly baseline: RunResultSessions['baseline'];
    readonly command: RunCommand;
    readonly dependencies: RunOrchestratorDependencies;
    readonly input: ResolvedRunInput;
    readonly source: IsolatedRunCollectionSource;
    readonly timing: RunTimingMeasurement | null;
    readonly signal: Readonly<AbortSignal> | null;
};
type CollectedExecution = {
    readonly collectedPlan: CollectedRunPlan;
    readonly runnerErrors: readonly RunResult['runnerErrors'][number][];
};
type SupervisedResolution = {
    readonly allowEmptySelection: boolean;
    readonly collection: CollectedExecution;
    readonly collectAnalysis: CollectionResolvedRunInput['collectAnalysis'];
    readonly command: RunCommand;
    readonly dependencies: RunOrchestratorDependencies;
    readonly expectedDirectPlan: Awaited<ReturnType<typeof createExpectedDirectEntrypointPlan>>;
    readonly input: ResolvedRunInput;
};
type SupervisedResolvedRunRequest = {
    readonly command: RunCommand;
    readonly dependencies: RunOrchestratorDependencies;
    readonly input: ResolvedRunInput;
    readonly source: IsolatedRunCollectionSource;
    readonly timing: RunTimingMeasurement | null;
};

const emptyCollectionTimingMetadata = Object.freeze({
    label: null,
    processId: null,
    resource: null,
    workerId: null
});

async function resolvedSupervisedExecution(
    resolution: SupervisedResolution,
    signal: Readonly<AbortSignal> | null
): Promise<ResolvedRun> {
    const { input } = resolution;
    const { allowEmptySelection, collection, collectAnalysis, command, dependencies, expectedDirectPlan } = resolution;

    assertExpectedDirectEntrypointCollection(expectedDirectPlan, collection.collectedPlan);

    return await createResolvedRunFromCollection({
        benchmarkPurpose: input.benchmarkPurpose,
        benchmarkHost: input.benchmarkHost,
        benchmarkCalibration: input.benchmarkCalibration,
        benchmarkNormalization: input.benchmarkNormalization,
        allowEmptySelection,
        collection,
        collectAnalysis,
        collectWorkerPoolRun: null,
        command,
        config: input.config,
        dependencies,
        durationHistoryIndex: null,
        engine: input.engine,
        files: input.files,
        planKind: 'supervised',
        profile: input.profile,
        projectRoot: input.projectRoot,
        request: input.request
    }, signal);
}

export async function createSupervisedResolvedRun(
    request: SupervisedResolvedRunRequest
): Promise<ResolvedRun> {
    const { command, dependencies, input, source, timing } = request;
    const expectedDirectPlan = await createExpectedDirectEntrypointPlan(command, dependencies, input, source);
    const collection = await (timing?.measureAsync(
        'collection.import',
        emptyCollectionTimingMetadata,
        async function collectTimedSupervisedRun() {
            return await collectSupervisedRun(
                createSupervisedCollectCommand(command, input.profile, input.files, {
                    projectRoot: input.projectRoot,
                    source,
                    normalization: input.benchmarkNormalization
                }),
                dependencies,
                timing
            );
        }
    ) ?? collectSupervisedRun(
        createSupervisedCollectCommand(command, input.profile, input.files, {
            projectRoot: input.projectRoot,
            source,
            normalization: input.benchmarkNormalization
        }),
        dependencies,
        null
    ));

    return await resolvedSupervisedExecution({
        allowEmptySelection: input.request.lastFailed,
        collection,
        collectAnalysis: null,
        command,
        dependencies,
        expectedDirectPlan,
        input
    }, null);
}

async function runSupervisedExecution(execution: SupervisedExecution): Promise<RunResult> {
    const { command, coverageSession, dependencies, input, record, source, timing } = execution;
    const expectedDirectPlan = await createExpectedDirectEntrypointPlan(command, dependencies, input, source);

    const childCommand = createSupervisedRunCommand(command, input.profile, input.files, {
        projectRoot: input.projectRoot,
        source,
        normalization: input.benchmarkNormalization
    });
    return await runSupervisedCommand(
        childCommand,
        dependencies,
        async function createResolvedRunAfterCollection(collection, collectAnalysis): Promise<ResolvedRun> {
            const run = await resolvedSupervisedExecution({
                allowEmptySelection: true,
                collection,
                collectAnalysis,
                command,
                dependencies,
                expectedDirectPlan,
                input
            }, execution.signal);
            await record?.recordResolvedRun(run);

            return run;
        },
        {
            coverage: coverageSession?.childProcess ?? null,
            record,
            signal: execution.signal,
            async finalizeResult(resolvedRun, result) {
                if (input.profile.testFamily !== 'benchmark') {
                    return await finalizeRunResult(resolvedRun, result, execution);
                }
                return await finalizeProfiledRunResult(
                    resolvedRun,
                    result,
                    execution,
                    async function executeProfile(selection, pass) {
                        const config = { ...input.config, runtimeStateDir: pass.directory };
                        const request = {
                            ...input.request,
                            capture: 'buffered' as const,
                            selection,
                            shard: { index: 1, total: 1 }
                        };
                        return await runSupervisedCommand(
                            { ...childCommand, benchmarkProfilePass: pass, capture: 'buffered' },
                            dependencies,
                            async function resolveDiagnostic(collection) {
                                const diagnostic = await resolvedSupervisedExecution({
                                    allowEmptySelection: true,
                                    collection,
                                    collectAnalysis: null,
                                    command: { ...command, config, request },
                                    dependencies,
                                    expectedDirectPlan,
                                    input: { ...input, config, request }
                                }, execution.signal);
                                return { ...diagnostic, reporters: [] };
                            },
                            {
                                coverage: null,
                                record: null,
                                signal: execution.signal,
                                timing: null,
                                async finalizeResult(_run, diagnostic) {
                                    return diagnostic;
                                }
                            }
                        );
                    }
                );
            },
            timing
        }
    );
}

async function runStartedSupervisedExecution(execution: StartedSupervisedExecution): Promise<RunResult> {
    const { command, dependencies, input, source, timing } = execution;
    if (!command.request.coverage) {
        return await runSupervisedExecution({
            baseline: execution.baseline,
            command,
            coverageSession: null,
            dependencies,
            input,
            record: execution.record ?? null,
            signal: execution.signal,
            source,
            timing
        });
    }

    const { runRecordedCoverage } = await import('./recorded-coverage-run.ts');

    return await runRecordedCoverage({
        command,
        dependencies,
        async execute({ record, session }) {
            return await runSupervisedExecution({
                baseline: execution.baseline,
                command,
                coverageSession: session,
                dependencies,
                input,
                record,
                signal: execution.signal,
                source,
                timing
            });
        },
        input,
        timing
    });
}

export async function createSupervisedRunResult(execution: StartedSupervisedExecution): Promise<RunResult> {
    const { command, dependencies, timing } = execution;
    try {
        return await runStartedSupervisedExecution(execution);
    } catch (error: unknown) {
        return await reportCollectionErrorResult(command, dependencies, createResultFromResolutionError(error, null), {
            timing,
            benchmarkHost: execution.input.benchmarkHost
        });
    }
}
