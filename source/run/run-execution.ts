import { withRunFailureFollowUp } from './run-failure-follow-up.ts';
import { executeRecordedRun } from './recorded-run.ts';
import { runnerResult } from './runner-result.ts';
import { readResolvedRunInput, type RunInvocation } from './run-input-resolution.ts';
import { cancelledRunResult } from './run-cancellation.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { emptyTimingSpanMetadata, type RunTimingMeasurement } from './run-timing-collection.ts';
import { executePreparedInvocation } from './prepared-run.ts';
import { resolveRunRecordPersistence } from './run-profile-facts.ts';
import type { RunnerResult, RunCollectionSource } from './run-types.ts';

type RunResult = Awaited<ReturnType<RunOrchestratorDependencies['execute']>>;

export type RunExecutionInvocation = RunInvocation & {
    readonly signal: Readonly<AbortSignal> | null;
};

async function executeCommand(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    timing: RunTimingMeasurement,
    source: RunCollectionSource
): Promise<RunResult> {
    if (invocation.signal?.aborted === true) {
        return await cancelledRunResult(invocation.command, dependencies, timing);
    }
    const resolvedInput = await timing.measureAsync(
        'profile.resolve',
        emptyTimingSpanMetadata(),
        async function readTimedRunInput() {
            return await readResolvedRunInput({ ...invocation, command: invocation.command }, dependencies, source);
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
        dependencies,
        input: resolvedInput,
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
}

export async function executeRunCommand(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    timing: RunTimingMeasurement,
    source: RunCollectionSource
): Promise<RunnerResult> {
    return await withRunFailureFollowUp(invocation.namespace, source, async function executeInvocation() {
        return runnerResult(await executeCommand(invocation, dependencies, timing, source));
    });
}
