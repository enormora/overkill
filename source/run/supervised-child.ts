import type { Clock } from '@enormora/clock';
import { resolveDebugSelection } from './run-debug.ts';
import type { ExecutionSessionPlanSelection } from './execution-session-child.ts';
import type {
    RunResult,
    RunnerError,
    RunProcessUsageTracker,
    TestPlan
} from './run-engine-primitives.ts';
import {
    resolvedTestPlanDefinitionLocations,
    collectedRunPlanFromTestPlan,
    collectedRunPlanFromTestPlanCases,
    createRunResultFromCollectedPlan
} from './collected-run-plan.ts';
import { withCapabilityRestrictions, type RuntimeCapabilityPolicyDependencies } from './run-runtime-policy.ts';
import {
    hasPropertyReplay,
    createRunResourceRuntimePolicy,
    engineExecution,
    type RunRuntimePolicy,
    runWithWorkerAttachments,
    withSupervisedLateAssertionDelivery
} from './run-support.ts';
import {
    collectChildAnalysis,
    createSupervisedChildTestPlan,
    withChildAnalysisOwnership,
    validateSupervisedPolicy,
    runnerErrorFromSupervisedChildFailure,
    runObservedSupervisedChildCommand,
    type SupervisedChildTestPlanDependencies
} from './supervised-child-test-plan.ts';
import {
    supervisedAssignedPlan,
    assignedPropertyCorpus,
    supervisedAssignedWork,
    type CollectSupervisedAnalysis,
    type SupervisedAssignmentCommand,
    type SupervisedChildCommand,
    type SupervisedChildMessage,
    type SupervisedRunCommand
} from './supervised-protocol.ts';

type SupervisedRuntimePolicy = RunRuntimePolicy;

type CollectedTestPlan = {
    readonly familySource: TestPlan;
    readonly runnerErrors: readonly RunnerError[];
    readonly testPlan: TestPlan;
};

type SupervisedAssignmentExecution = {
    readonly assignment: SupervisedAssignmentCommand;
    readonly collectedPlan: CollectedTestPlan;
    readonly command: SupervisedRunCommand;
    readonly dependencies: SupervisedChildDependencies;
    readonly host: SupervisedChildHost;
    readonly startedAtMs: number;
    readonly wallClock: Clock;
};

export type SupervisedChildHost = RuntimeCapabilityPolicyDependencies & {
    readonly disconnect: () => Promise<void> | void;
    readonly discoverRunFiles: SupervisedChildTestPlanDependencies['discoverRunFiles'];
    readonly dropBodyReadPermission: (command: SupervisedRunCommand) => void;
    readonly loadRunEngineModule: SupervisedChildTestPlanDependencies['loadRunEngineModule'];
    readonly loadRunTestModules: SupervisedChildTestPlanDependencies['loadRunTestModules'];
    readonly receiveAssignment: (collect: CollectSupervisedAnalysis) => Promise<SupervisedAssignmentCommand>;
    readonly receiveCommand: () => Promise<SupervisedChildCommand>;
    readonly send: (message: SupervisedChildMessage) => void;
    readonly flush: () => Promise<void>;
    readonly setExitCode: (code: number) => void;
    readonly validatePermissionHost: (command: SupervisedChildCommand) => void;
};

type SupervisedChildProcessUsageOptions = {
    readonly samplingIntervalMilliseconds: number;
};

export type SupervisedChildDependencies = {
    readonly createProcessUsageTracker: (
        wallClock: Clock,
        options: SupervisedChildProcessUsageOptions
    ) => RunProcessUsageTracker;
    readonly createClock: () => Clock;
    readonly readActiveResourceTypes: () => readonly string[];
};

function createForwardingProcessUsageTracker(
    command: SupervisedRunCommand,
    host: SupervisedChildHost,
    dependencies: SupervisedChildDependencies,
    wallClock: Clock
): RunProcessUsageTracker {
    const tracker = dependencies.createProcessUsageTracker(wallClock, {
        samplingIntervalMilliseconds: command.processUsageSamplingIntervalMilliseconds
    });

    return {
        finish: tracker.finish,
        start(onSample) {
            tracker.start(function forwardSample(sample) {
                host.send({ kind: 'sample', sample });
                onSample?.(sample);
            });
        }
    };
}

function createEmptyAssignmentResult(
    testPlan: TestPlan,
    wallClock: Clock
): RunResult {
    const startedAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds);

    return createRunResultFromCollectedPlan(
        collectedRunPlanFromTestPlanCases(testPlan, []),
        [],
        [],
        {
            completedAtMicroseconds: Number(wallClock.currentMonotonicMicroseconds),
            planStatus: 'empty-selection',
            processUsage: null,
            startedAtMicroseconds,
            testExecutionWallTimeMicroseconds: 0
        }
    );
}

async function withChildRuntimePolicy<Value>(
    command: SupervisedChildCommand,
    host: SupervisedChildHost,
    execute: (policy: SupervisedRuntimePolicy) => Promise<Value>
): Promise<Value> {
    return await withCapabilityRestrictions(command.capabilityRestrictions.mode, {
        observeIpcListeners: host.observeIpcListeners,
        observeProcessExit: host.observeProcessExit,
        readEnvironment: host.readEnvironment,
        readStorage: host.readStorage
    }, execute);
}

async function createPolicyCheckedTestPlan(
    command: SupervisedChildCommand,
    host: SupervisedChildHost,
    runtimePolicy: SupervisedRuntimePolicy | null
): Promise<TestPlan> {
    const createPlan = async function createTestPlanInsidePolicy(): Promise<TestPlan> {
        return await createSupervisedChildTestPlan(command, {
            discoverRunFiles: host.discoverRunFiles,
            loadRunEngineModule: host.loadRunEngineModule,
            loadRunTestModules: host.loadRunTestModules
        });
    };

    return runtimePolicy === null ? await createPlan() : await runtimePolicy.runLoad(createPlan);
}

function sendRuntimePolicyErrors(
    host: SupervisedChildHost,
    runtimePolicy: SupervisedRuntimePolicy | null
): void {
    const errors = runtimePolicy?.takeRunErrors() ?? [];

    for (const runtimePolicyError of errors) {
        host.send({
            event: {
                error: runtimePolicyError,
                kind: 'runner-error'
            },
            kind: 'event'
        });
    }
}

async function readCollectedTestPlan(
    command: SupervisedChildCommand,
    host: SupervisedChildHost,
    runtimePolicy: SupervisedRuntimePolicy | null
): Promise<CollectedTestPlan> {
    const testPlan = await createPolicyCheckedTestPlan(command, host, runtimePolicy);
    const runnerErrors = runtimePolicy?.takeRunErrors() ?? [];

    return { runnerErrors, testPlan, familySource: testPlan };
}

async function createCollectedTestPlan(
    command: SupervisedChildCommand,
    host: SupervisedChildHost,
    runtimePolicy: SupervisedRuntimePolicy | null
): Promise<CollectedTestPlan> {
    try {
        return await readCollectedTestPlan(command, host, runtimePolicy);
    } catch (error: unknown) {
        sendRuntimePolicyErrors(host, runtimePolicy);
        throw error;
    }
}

function sendCollectedPlan(collectedPlan: CollectedTestPlan, host: SupervisedChildHost): void {
    host.send({
        collectedPlan: collectedRunPlanFromTestPlan(collectedPlan.testPlan),
        kind: 'collected',
        runnerErrors: collectedPlan.runnerErrors
    });
}

async function collect(command: SupervisedChildCommand, host: SupervisedChildHost): Promise<CollectedTestPlan> {
    return await withChildRuntimePolicy(command, host, async function observeChildCollection(runtimePolicy) {
        host.validatePermissionHost(command);
        await validateSupervisedPolicy(command, host);
        const collectedPlan = await createCollectedTestPlan(command, host, runtimePolicy);
        return collectedPlan;
    });
}

function sendRunResult(host: SupervisedChildHost, result: RunResult): void {
    host.send({
        kind: 'result',
        result
    });
}

function startedAtIso(startedAtMs: number): string {
    const startedAt = new Date(startedAtMs);

    return startedAt.toISOString();
}

async function executeAssignment(input: SupervisedAssignmentExecution): Promise<RunResult> {
    const { command, host } = input;
    return await withChildRuntimePolicy(command, host, async function observeChildAssignment(runtimePolicy) {
        const {
            createSupervisedChildExecute,
            createSupervisedResourceLifecycleTiming,
            createSupervisedChildReporter
        } = await import('./supervised-child-execution.ts');
        const execute = await createSupervisedChildExecute(
            input.wallClock,
            { command: input.command, assignment: input.assignment },
            input.collectedPlan.familySource,
            input.dependencies.readActiveResourceTypes
        );
        const testPlan = input.command.kind === 'run-session'
            ? input.collectedPlan.testPlan
            : supervisedAssignedPlan(input.collectedPlan.testPlan, input.assignment);
        const resourceTiming = createSupervisedResourceLifecycleTiming(input.wallClock, input.host.send);
        const executionPolicy = input.command.analysis === true
            ? null
            : await createRunResourceRuntimePolicy(testPlan.cases, runtimePolicy, resourceTiming);
        input.host.dropBodyReadPermission(input.command);

        return await execute(
            resolvedTestPlanDefinitionLocations(testPlan),
            {
                debug: resolveDebugSelection(input.command.debug, testPlan.cases),
                seed: BigInt(input.command.seed),
                execution: engineExecution(input.command.scheduling, input.command.maxConcurrency),
                reporters: [ createSupervisedChildReporter(input.host) ],
                failureArtifacts: input.command.failureArtifacts,
                processUsageSamplingIntervalMilliseconds: input.command.processUsageSamplingIntervalMilliseconds,
                retryPolicy: input.command.retryPolicy,
                processBudgets: input.command.processBudgets,
                processUsageTracker: createForwardingProcessUsageTracker(
                    input.command,
                    input.host,
                    input.dependencies,
                    input.wallClock
                ),
                runtimePolicy: executionPolicy,
                propertyRun: {
                    ...hasPropertyReplay(input.command) ? { replay: input.command.propertyReplay } : {},
                    corpus: assignedPropertyCorpus(input.assignment),
                    seed: BigInt(input.command.seed),
                    projectRoot: input.command.cwd
                },
                runFacts: {},
                startedAt: startedAtIso(input.startedAtMs),
                timeoutPolicy: {
                    hardTimeoutMilliseconds: input.command.hardTimeoutMilliseconds,
                    timeoutMilliseconds: input.command.timeoutMilliseconds
                }
            }
        );
    });
}

function selectChildAnalysis(
    command: SupervisedRunCommand,
    host: SupervisedChildHost,
    plan: TestPlan
): CollectSupervisedAnalysis {
    const collectSelection = collectChildAnalysis(command, plan);
    return async function selectAnalysis(workIds) {
        return await withChildRuntimePolicy(command, host, async function collectSelectedAnalysis(policy) {
            try {
                return await policy.runLoad(async function observeCollection() {
                    return await collectSelection(workIds);
                });
            } finally {
                sendRuntimePolicyErrors(host, policy);
            }
        });
    };
}

async function run(
    command: SupervisedRunCommand,
    host: SupervisedChildHost,
    dependencies: SupervisedChildDependencies,
    select: ExecutionSessionPlanSelection | null
): Promise<RunResult> {
    const wallClock = dependencies.createClock();
    const startedAtMs = wallClock.currentUnixEpochMilliseconds;
    const collectedPlan = await collect(command, host);
    sendCollectedPlan(collectedPlan, host);
    const assignment = await host.receiveAssignment(selectChildAnalysis(command, host, collectedPlan.testPlan));
    const selected = select === null
        ? collectedPlan
        : { ...collectedPlan, testPlan: await select(collectedPlan.testPlan, assignment) };

    if (supervisedAssignedWork(assignment).length === 0) {
        return createEmptyAssignmentResult(collectedPlan.testPlan, wallClock);
    }

    const result = await runWithWorkerAttachments(
        assignment.attachmentEndpoint,
        null,
        async function executeAttachmentAssignment() {
            return await withSupervisedLateAssertionDelivery(function sendDiagnostic(error) {
                host.send({ kind: 'event', event: { kind: 'runner-error', error } });
            }, async function executeObservedAssignment() {
                return await executeAssignment({
                    assignment,
                    collectedPlan: selected,
                    command,
                    dependencies,
                    host,
                    startedAtMs,
                    wallClock
                });
            });
        }
    );
    return result;
}

function sendFailure(error: unknown, host: SupervisedChildHost): void {
    host.send({
        event: {
            error: runnerErrorFromSupervisedChildFailure(error),
            kind: 'runner-error'
        },
        kind: 'event'
    });
}

async function runSupervisedSession(
    command: Extract<SupervisedRunCommand, { readonly kind: 'run-session'; }>,
    host: SupervisedChildHost,
    dependencies: SupervisedChildDependencies,
    stopObserving: () => unknown
): Promise<void> {
    const { completeSupervisedExecutionSession } = await import('./execution-session-child.ts');
    const result = await completeSupervisedExecutionSession(command, async function sendSessionData(data, kind) {
        if (kind === 'execution-data') {
            stopObserving();
        }
        host.send({ kind, data });
        await host.flush();
    }, async function executeSession(select) {
        return await run(command, host, dependencies, select);
    });
    sendRunResult(host, result);
}

async function completeReceivedCommand(
    command: SupervisedChildCommand,
    host: SupervisedChildHost,
    dependencies: SupervisedChildDependencies,
    stopObserving: () => unknown
): Promise<void> {
    if (command.kind === 'collect' || command.kind === 'collect-frozen') {
        const collectedPlan = await collect(command, host);
        stopObserving();
        sendCollectedPlan(collectedPlan, host);
    } else if (command.kind === 'run-session') {
        await runSupervisedSession(command, host, dependencies, stopObserving);
    } else {
        const result = await withChildAnalysisOwnership(command, async function executeRun() {
            return await run(command, host, dependencies, null);
        });
        stopObserving();
        sendRunResult(host, result);
    }

    host.setExitCode(0);
}

async function runReceivedCommand(
    command: SupervisedChildCommand,
    host: SupervisedChildHost,
    dependencies: SupervisedChildDependencies
): Promise<void> {
    try {
        await runObservedSupervisedChildCommand(command, async function completeObservedCommand(stopObserving) {
            await completeReceivedCommand(command, host, dependencies, stopObserving);
        });
    } catch (error: unknown) {
        sendFailure(error, host);
        host.setExitCode(1);
    } finally {
        await host.disconnect();
    }
}

export async function runSupervisedChild(
    host: SupervisedChildHost,
    dependencies: SupervisedChildDependencies
): Promise<void> {
    await runReceivedCommand(await host.receiveCommand(), host, dependencies);
}
