import { appendRunnerErrors } from '../engine/execution-result.ts';
import { lateAssertionDiagnosticId } from '../test-backbone/assertion-lifetime.ts';
import { observeWorkerLateAssertions } from './worker-pool-late-assertions.ts';
import type { RunResult, RunnerError } from './run-engine-primitives.ts';
import { executeWorkerPoolUnits } from './worker-pool-execution.ts';
import { reportRunStart, startPoolProcessUsageTracking } from './worker-pool-process-usage-tracking.ts';
import { finishWorkerPoolRun } from './worker-pool-results.ts';
import { workerPoolPlacementPlan, type WorkerPoolRunRuntime } from './worker-pool-runtime.ts';
import type { RunTimingMeasurement } from './run-timing-collection.ts';

export const emptyWorkerPoolTimingMetadata = Object.freeze({
    label: null,
    processId: null,
    resource: null,
    workerId: null
});

async function releaseRuntimePool(
    runtime: WorkerPoolRunRuntime
): Promise<void> {
    runtime.pool.setHostOutputSink?.(null);

    if (runtime.destroyPool) {
        await runtime.pool.destroy();
    }
}

async function releaseTimedRuntimePool(
    runtime: WorkerPoolRunRuntime,
    timing: RunTimingMeasurement | null
): Promise<void> {
    if (runtime.destroyPool) {
        await (timing?.measureAsync(
            'worker-pool.shutdown',
            emptyWorkerPoolTimingMetadata,
            async function releaseTimedWorkerPoolRuntime() {
                await releaseRuntimePool(runtime);
            }
        ) ?? releaseRuntimePool(runtime));
    } else {
        await releaseRuntimePool(runtime);
    }
}

async function finishExecution(
    runtime: WorkerPoolRunRuntime,
    startedAtMilliseconds: number,
    startedAtMicroseconds: number
): Promise<RunResult> {
    await reportRunStart(runtime, startedAtMilliseconds);
    await startPoolProcessUsageTracking(runtime);

    return await finishWorkerPoolRun(
        runtime,
        await executeWorkerPoolUnits(runtime, workerPoolPlacementPlan(runtime.resolvedRun), startedAtMilliseconds),
        startedAtMicroseconds
    );
}

export async function finishExecutionWithRuntime(
    runtime: WorkerPoolRunRuntime,
    timing: RunTimingMeasurement | null
): Promise<RunResult> {
    const startedAtMilliseconds = runtime.dependencies.wallClock.currentUnixEpochMilliseconds;
    const startedAtMicroseconds = Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds);
    const readyAtMicroseconds = Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds);

    timing?.record({
        completedAtMicroseconds: readyAtMicroseconds,
        kind: 'worker-pool.ready',
        metadata: emptyWorkerPoolTimingMetadata,
        startedAtMicroseconds: readyAtMicroseconds,
        status: 'success'
    });

    return await finishExecution(runtime, startedAtMilliseconds, startedAtMicroseconds);
}

export function appendNewLateAssertions(result: RunResult, errors: readonly RunnerError[]): RunResult {
    const known = new Set(result.runnerErrors.map(lateAssertionDiagnosticId));
    return appendRunnerErrors(
        result,
        errors.filter(function newDiagnostic(error) {
            const id = lateAssertionDiagnosticId(error);
            if (id === null || known.has(id)) {
                return false;
            }
            known.add(id);
            return true;
        })
    );
}

export async function finishObservedRuntime(
    runtime: WorkerPoolRunRuntime,
    finish: () => Promise<RunResult>,
    timing: RunTimingMeasurement | null
): Promise<RunResult> {
    const lateAssertions = observeWorkerLateAssertions(runtime.lifecycle.token, function recordDiagnostic(error) {
        runtime.runState.recordRunnerError(error);
        runtime.reporterEvents.add((async function deliverDiagnostic() {
            runtime.runState.recordRunnerErrors(
                await runtime.reporterDelivery.reportEvent({ kind: 'runner-error', error })
            );
        })());
    });
    try {
        return await finish();
    } finally {
        try {
            await releaseTimedRuntimePool(runtime, timing);
        } finally {
            await lateAssertions.close();
        }
    }
}
