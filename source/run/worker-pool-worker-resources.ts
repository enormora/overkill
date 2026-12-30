import type { AttemptId, WorkId } from '../test-backbone/identity.ts';
import { appendRunnerErrors } from '../engine/execution-result.ts';
import { hasOnlyCaseLocalResources } from '../test-backbone/test-body-resource-attachment.ts';
import {
    workerImplementationPlan,
    withWorkerImplementations,
    runWithWorkerImplementations,
    closeWorkerImplementations
} from './worker-implementation-plan.ts';
import type { TestRuntimePolicy, RunResult, RunnerError } from './run-engine-primitives.ts';
import {
    acquireResourceLifecycleScopes,
    createResourceLifecycleSession,
    collectResourceWrapperSteps,
    type ManagedResourceLifecycleTiming,
    type ResourceLifecycleSession
} from './resource-lifecycle.ts';
import { resourceOwnerAcquisitionErrorMessage } from './managed-resource-error.ts';
import { externallyOwnedResourceScopes, resourceLifecycleBoundaryUseCounts } from './resource-lifecycle-boundaries.ts';
import type {
    WorkerResourceTask as WorkerPoolAcquireRunResourcesTask,
    WorkerCompleteResourcesTask as WorkerPoolCompleteResourceOwnerWorkTask,
    WorkerDisposeLaneTask as WorkerPoolDisposeLaneLifecycleTask,
    WorkerPoolDisposeResourceOutput,
    WorkerDisposeResourcesTask as WorkerPoolDisposeRunResourcesTask,
    WorkerPoolRunResourceOutput,
    WorkerRunTask as WorkerPoolRunTask
} from './worker-pool-protocol.ts';
import {
    selectedAssignedWork,
    type CollectedWorkerPoolTestPlan
} from './worker-pool-worker-plan.ts';

type WorkerPoolLifecycleSessionKeyInput = Pick<WorkerPoolRunTask, 'lane' | 'lifecycle'>;

const laneDisposalScopes = new Set([ 'per-case', 'per-file', 'per-suite' ] as const);

const runResourceOwners = new Map<string, ResourceLifecycleSession>();
const laneResourceSessions = new Map<string, ResourceLifecycleSession>();

function lifecycleSessionKey(task: WorkerPoolLifecycleSessionKeyInput): string {
    return `${task.lifecycle.token}:${task.lane}`;
}

function freshSignal(): AbortSignal {
    const controller = new AbortController();

    return controller.signal;
}

function runnerError(message: string, cause: unknown): RunnerError {
    return {
        attributedToAttempt: null,
        attributedTo: null,
        attributedToWork: null,
        cause,
        diagnostics: [],
        message,
        subtype: 'runtime-policy'
    };
}

function createWorkerResourceSession(
    task: WorkerPoolRunTask,
    collectedPlan: CollectedWorkerPoolTestPlan,
    timing: ManagedResourceLifecycleTiming
): ResourceLifecycleSession {
    const runPlan = selectedAssignedWork(
        collectedPlan.testPlan,
        task.runWork ?? task.assignedWork,
        task.workloadInputs
    );
    if (
        task.runWork === null && runPlan.cases.some(function caseUsesSharedResources(testCase) {
            return !hasOnlyCaseLocalResources(testCase.resourceAttachments);
        })
    ) {
        throw new Error('Assigned worker files no longer have only case-local resources.');
    }
    return createResourceLifecycleSession({
        testCases: runPlan.cases,
        boundaryUseCounts: resourceLifecycleBoundaryUseCounts(runPlan.cases),
        caseDisposalScopes: laneDisposalScopes,
        projectedResources: task.projectedResources,
        timing
    });
}

export function laneResourceSession(
    task: WorkerPoolRunTask,
    collectedPlan: CollectedWorkerPoolTestPlan,
    timing: ManagedResourceLifecycleTiming
): ResourceLifecycleSession {
    if (task.runWork === null) {
        return createWorkerResourceSession(task, collectedPlan, timing);
    }

    const key = lifecycleSessionKey(task);
    const existing = laneResourceSessions.get(key);
    if (existing !== undefined) {
        existing.updateProjectedResources(task.projectedResources);
        return existing;
    }

    const session = createWorkerResourceSession(task, collectedPlan, timing);
    laneResourceSessions.set(key, session);
    return session;
}

async function awaitCaseLocalExecution(
    session: ResourceLifecycleSession,
    execution: Promise<RunResult>
): Promise<RunResult> {
    try {
        return await execution;
    } catch (error: unknown) {
        const cleanupErrors = await session.disposeAll(freshSignal());
        if (cleanupErrors.length > 0) {
            throw new AggregateError(
                [ error, ...cleanupErrors ],
                'Worker assignment failed and case resource cleanup failed.',
                { cause: error }
            );
        }
        throw error;
    }
}

async function completeCaseLocalResources(
    session: ResourceLifecycleSession,
    execution: Promise<RunResult>
): Promise<RunResult> {
    const result = await awaitCaseLocalExecution(session, execution);
    return appendRunnerErrors(result, await session.disposeAll(freshSignal()));
}

export async function executeWithWorkerResources(
    task: WorkerPoolRunTask,
    plan: CollectedWorkerPoolTestPlan,
    timing: ManagedResourceLifecycleTiming,
    execute: (policy: TestRuntimePolicy) => Promise<RunResult>
): Promise<RunResult> {
    const session = laneResourceSession(task, plan, timing);
    const result = execute(session.runtimePolicy);
    return task.runWork === null ? await completeCaseLocalResources(session, result) : await result;
}

export async function acquireWorkerRunResources(
    task: WorkerPoolAcquireRunResourcesTask,
    collectedPlan: CollectedWorkerPoolTestPlan,
    timing: ManagedResourceLifecycleTiming
): Promise<WorkerPoolRunResourceOutput> {
    const testPlan = workerImplementationPlan(
        selectedAssignedWork(collectedPlan.testPlan, task.assignedWork, task.workloadInputs),
        task
    );

    try {
        const session = await withWorkerImplementations(task.lifecycle.token, testPlan, async function acquire() {
            return await acquireResourceLifecycleScopes({
                boundaryKeys: new Set(task.boundaryKeys),
                options: {
                    testCases: testPlan.cases,
                    boundaryUseCounts: resourceLifecycleBoundaryUseCounts(testPlan.cases),
                    caseDisposalScopes: new Set(),
                    projectedResources: { resources: [] },
                    timing
                },
                scopes: externallyOwnedResourceScopes,
                signal: freshSignal(),
                stepsForCase: collectResourceWrapperSteps,
                testCases: testPlan.cases
            });
        });

        runResourceOwners.set(task.lifecycle.token, session);

        return {
            projectedResources: await runWithWorkerImplementations(task.lifecycle.token, async function project() {
                return session.projectionRecords();
            }),
            runnerErrors: []
        };
    } catch (error: unknown) {
        return {
            projectedResources: { resources: [] },
            runnerErrors: [ runnerError(resourceOwnerAcquisitionErrorMessage(error), error) ]
        };
    }
}

export async function completeWorkerResourceOwnerWork(
    task: WorkerPoolCompleteResourceOwnerWorkTask
): Promise<WorkerPoolDisposeResourceOutput> {
    const session = runResourceOwners.get(task.lifecycle.token);

    return {
        runnerErrors: session === undefined
            ? []
            : await runWithWorkerImplementations(task.lifecycle.token, async function complete() {
                return await session.completeBoundaries(task.boundaryKeys);
            })
    };
}

async function disposeImplementationSession(
    key: string,
    session: ResourceLifecycleSession | undefined
): Promise<readonly RunnerError[]> {
    if (session === undefined) {
        return [];
    }
    return await runWithWorkerImplementations(key, async function dispose() {
        return await session.disposeAll(freshSignal());
    });
}
export async function disposeWorkerRunResources(
    task: WorkerPoolDisposeRunResourcesTask
): Promise<WorkerPoolDisposeResourceOutput> {
    const session = runResourceOwners.get(task.lifecycle.token);

    runResourceOwners.delete(task.lifecycle.token);

    try {
        return {
            runnerErrors: await disposeImplementationSession(task.lifecycle.token, session)
        };
    } finally {
        await closeWorkerImplementations(task.lifecycle.token);
    }
}

export async function disposeWorkerLaneLifecycle(
    task: WorkerPoolDisposeLaneLifecycleTask
): Promise<WorkerPoolDisposeResourceOutput> {
    const key = lifecycleSessionKey(task);
    const session = laneResourceSessions.get(key);

    laneResourceSessions.delete(key);

    try {
        return {
            runnerErrors: await disposeImplementationSession(key, session)
        };
    } finally {
        await closeWorkerImplementations(key);
    }
}

export async function prepareLocalOwnerResources(
    lifecycle: WorkerPoolRunTask['lifecycle'],
    work: WorkId,
    attempt: AttemptId
): Promise<readonly RunnerError[] | null> {
    const session = runResourceOwners.get(lifecycle.token);
    return session === undefined ? null : await runWithWorkerImplementations(lifecycle.token, async function prepare() {
        return await session.prepareAttempt(work, attempt);
    });
}
