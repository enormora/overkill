import { executeRecordedRun } from './recorded-run.ts';
import { runnerResult } from './runner-result.ts';
import { readObservedRunInput, type RunExecutionInvocation } from './run-input-resolution.ts';
import { cancelledRunResult } from './run-cancellation.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { RunInvocationRouting } from './run-isolation-types.ts';
import { emptyTimingSpanMetadata, type RunTimingMeasurement } from './run-timing-collection.ts';
import { executePreparedInvocation, withPreparedRunInput } from './prepared-run.ts';
import { resolveRunRecordPersistence } from './run-profile-facts.ts';

import type { RunnerResult } from './run-types.ts';

type RunResult = Awaited<ReturnType<RunOrchestratorDependencies['execute']>>;

async function executeCommand(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    timing: RunTimingMeasurement,
    routing: RunInvocationRouting
): Promise<RunResult> {
    const { source, isolation } = routing;
    if (invocation.signal?.aborted === true) {
        return await cancelledRunResult(invocation.command, dependencies, timing);
    }
    return await withPreparedRunInput(invocation, dependencies, source, async function executeWithPreparation(
        observePolicy,
        executionDependencies
    ) {
        const resolvedInput = await timing.measureAsync(
            'profile.resolve',
            emptyTimingSpanMetadata(),
            async function readTimedRunInput() {
                return await readObservedRunInput(invocation, dependencies, source, {
                    observePolicy,
                    shouldPersist(request, profile) {
                        return resolveRunRecordPersistence(request, profile).persist;
                    }
                });
            }
        );
        const resolvedCommand = {
            ...invocation.command,
            config: resolvedInput.config,
            engine: resolvedInput.engine,
            request: resolvedInput.request
        };
        const shouldRecord = resolveRunRecordPersistence(resolvedInput.request, resolvedInput.profile).persist &&
            !resolvedInput.request.coverage;
        const execution = {
            command: resolvedCommand,
            dependencies: executionDependencies,
            input: resolvedInput,
            isolation,
            source,
            timing,
            signal: invocation.signal
        };
        if (!shouldRecord) {
            return await executePreparedInvocation(invocation, { ...execution, record: null });
        }
        return await executeRecordedRun(
            resolvedCommand.cwd,
            resolvedInput,
            dependencies,
            async function executeAttempt(record) {
                return await executePreparedInvocation(invocation, { ...execution, record });
            }
        );
    });
}

export async function executeRunCommand(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    timing: RunTimingMeasurement,
    routing: RunInvocationRouting
): Promise<RunnerResult> {
    return runnerResult(await executeCommand(invocation, dependencies, timing, routing));
}
