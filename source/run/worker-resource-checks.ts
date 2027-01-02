import { randomUUID } from 'node:crypto';
import { messageWithReasons } from '../compare/failure-reasons.ts';
import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import type { AttemptId } from '../test-backbone/identity.ts';
import { resourceCheckClient, finalizeRemoteResourceChecks } from './resource-check-client.ts';
import type { RunnerError, TestPlanCase } from './run-engine-primitives.ts';
import type { WorkerRunTask as WorkerPoolRunTask } from './worker-pool-protocol.ts';

export async function admitResourceChecks(
    task: WorkerPoolRunTask,
    testCase: TestPlanCase,
    attempt: AttemptId
): Promise<void> {
    if (task.lifecycle.endpoint === null) {
        return;
    }
    const admission = await resourceCheckClient(task.lifecycle.endpoint).exchange({
        kind: 'admit',
        request: randomUUID(),
        interval: { kind: 'attempt', work: testCase.workId, attempt }
    });
    if (admission.errors.length > 0) {
        throw new AggregateError(admission.errors, 'Resource admission failed.');
    }
}

type ResourceCheckEndpoint = NonNullable<WorkerPoolRunTask['lifecycle']['endpoint']>;

type ResourceCheckOutcome = {
    readonly errors: readonly RunnerError[];
    readonly snapshots: readonly ResourceCheckSnapshot[];
};

function incompleteObservation(testCase: TestPlanCase, attempt: AttemptId, cause: unknown): RunnerError {
    return {
        attributedTo: testCase.id,
        attributedToWork: testCase.workId,
        attributedToAttempt: attempt,
        cause,
        diagnostics: [],
        message: messageWithReasons('Resource observation finalization failed.', cause),
        subtype: 'fixture'
    };
}

async function collectResourceChecks(
    endpoint: ResourceCheckEndpoint,
    testCase: TestPlanCase,
    attempt: AttemptId
): Promise<ResourceCheckOutcome> {
    const { errors, snapshots } = await finalizeRemoteResourceChecks(endpoint, {
        kind: 'attempt',
        work: testCase.workId,
        attempt
    });
    const failure = new AggregateError(errors, 'Resource observation is incomplete.');

    return {
        errors: errors.length === 0 ? [] : [ incompleteObservation(testCase, attempt, failure) ],
        snapshots
    };
}

export async function finishResourceChecks(
    task: WorkerPoolRunTask,
    testCase: TestPlanCase,
    attempt: AttemptId
): Promise<ResourceCheckOutcome> {
    if (task.lifecycle.endpoint === null) {
        return { errors: [], snapshots: [] };
    }

    try {
        return await collectResourceChecks(task.lifecycle.endpoint, testCase, attempt);
    } catch (error: unknown) {
        return { errors: [ incompleteObservation(testCase, attempt, error) ], snapshots: [] };
    }
}
