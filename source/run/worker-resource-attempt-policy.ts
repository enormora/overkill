import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import { resourceCheckSnapshotKey } from '../resource-check-snapshot.ts';
import { workIdentityKey, type AttemptId, type WorkId } from '../test-backbone/identity.ts';
import { hasAttachedResourceDescriptors } from '../test-backbone/test-body-resource-attachment.ts';
import { caseResourceBoundaryKeys, externallyOwnedResourceScopes } from './resource-lifecycle-boundaries.ts';
import { resourcePreparationError } from './resource-failure-preparation.ts';
import type { RunnerError, TestRuntimePolicy } from './run-engine-primitives.ts';
import { admitResourceChecks, finishResourceChecks } from './worker-resource-checks.ts';
import type { WorkerPoolPreparationReply, WorkerRunTask as WorkerPoolRunTask } from './worker-pool-protocol.ts';

type PrepareLocalOwnerResources = (
    lifecycle: WorkerPoolRunTask['lifecycle'],
    work: WorkId,
    attempt: AttemptId
) => Promise<readonly RunnerError[] | null>;

function observePreparationReplies(
    task: WorkerPoolRunTask,
    request: string,
    completed: PromiseWithResolvers<readonly RunnerError[]>
): () => void {
    function receivePreparation(message: WorkerPoolPreparationReply): void {
        if (message.request === request) {
            completed.resolve(message.runnerErrors);
        }
    }
    function rejectClosedPreparation(): void {
        completed.reject(new Error('Resource owner preparation channel closed.'));
    }

    task.port.on('message', receivePreparation);
    task.port.once('close', rejectClosedPreparation);
    return function stopObservingPreparation() {
        task.port.off('message', receivePreparation);
        task.port.off('close', rejectClosedPreparation);
    };
}
async function remoteOwnerPreparation(
    task: WorkerPoolRunTask,
    work: Parameters<TestRuntimePolicy['prepareAttempt']>[0]['workId'],
    attempt: Parameters<TestRuntimePolicy['prepareAttempt']>[1]
): Promise<readonly RunnerError[]> {
    const request = `${workIdentityKey(work)}:${attempt.index}`;
    const completed = Promise.withResolvers<readonly RunnerError[]>();
    const stop = observePreparationReplies(task, request, completed);
    try {
        task.port.postMessage({ kind: 'prepare-resource-artifacts', request, work, attempt }, []);
    } catch (error: unknown) {
        completed.reject(error);
    }
    try {
        return await completed.promise;
    } finally {
        stop();
    }
}

async function requestOwnerPreparation(
    task: WorkerPoolRunTask,
    work: WorkId,
    attempt: AttemptId,
    prepareLocalOwner: PrepareLocalOwnerResources
): Promise<readonly RunnerError[]> {
    const local = await prepareLocalOwner(task.lifecycle, work, attempt);
    return local ?? await remoteOwnerPreparation(task, work, attempt);
}
async function ownerPreparationErrors(
    task: WorkerPoolRunTask,
    testCase: Parameters<TestRuntimePolicy['prepareAttempt']>[0],
    attempt: Parameters<TestRuntimePolicy['prepareAttempt']>[1],
    prepareLocalOwner: PrepareLocalOwnerResources
): Promise<readonly RunnerError[]> {
    try {
        return await requestOwnerPreparation(task, testCase.workId, attempt, prepareLocalOwner);
    } catch (error: unknown) {
        const failure = resourcePreparationError('projected resources', testCase, attempt, error).take();
        return failure === null ? [] : [ failure ];
    }
}
export function createWorkerResourceAttemptPolicy(
    policy: TestRuntimePolicy,
    task: WorkerPoolRunTask,
    prepareLocalOwner: PrepareLocalOwnerResources
): TestRuntimePolicy {
    const failures = new Map<string, readonly RunnerError[]>();
    const snapshots = new Map<string, ResourceCheckSnapshot>();
    const projections = new Set(task.projectedResources.resources.map(function boundary(resource) {
        return resource.boundaryKey;
    }));
    return {
        ...policy,
        resourceChecks() {
            return [ ...policy.resourceChecks(), ...snapshots.values() ];
        },
        async runAttempt(testCase, attempt, run) {
            if (!hasAttachedResourceDescriptors(testCase.resourceAttachments)) {
                return await policy.runAttempt(testCase, attempt, run);
            }
            await admitResourceChecks(task, testCase, attempt);
            try {
                return await policy.runAttempt(testCase, attempt, run);
            } finally {
                const checks = await finishResourceChecks(task, testCase, attempt);
                const key = `${workIdentityKey(testCase.workId)}:${attempt.index}`;
                failures.set(key, [ ...failures.get(key) ?? [], ...checks.errors ]);
                for (const snapshot of checks.snapshots) {
                    snapshots.set(resourceCheckSnapshotKey(snapshot), snapshot);
                }
            }
        },
        async prepareAttempt(testCase, attempt) {
            await policy.prepareAttempt(testCase, attempt);
            if (
                projections.size > 0 && caseResourceBoundaryKeys(testCase, externallyOwnedResourceScopes).some(
                    function belongsToProjection(boundary) {
                        return projections.has(boundary);
                    }
                )
            ) {
                const errors = await ownerPreparationErrors(task, testCase, attempt, prepareLocalOwner);
                failures.set(`${workIdentityKey(testCase.workId)}:${attempt.index}`, errors);
            }
        },
        takeAttemptErrors(testCase, attempt) {
            const key = `${workIdentityKey(testCase.workId)}:${attempt.index}`;
            const errors = failures.get(key) ?? [];
            failures.delete(key);
            return [ ...policy.takeAttemptErrors(testCase, attempt), ...errors ];
        }
    };
}
