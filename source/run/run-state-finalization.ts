import type { RunResult } from '../engine/run-result.ts';
import type { DiagnosticExecution, ProfileRunStorage } from './benchmark-profile-pass.ts';
import { benchmarkProfilingRequest } from './benchmark-profiling-context.ts';
import { observeFailureFollowUpPlan } from './run-failure-follow-up.ts';
import { resultWithResolvedTimingCollection, type RunTimingMeasurement } from './run-timing-collection.ts';
import { currentReplay } from './replay-context.ts';
import type { ResolvedRun } from './run-types.ts';
import { persistPropertyCorpus } from './property-corpus-execution.ts';
import { finalizeRuntimeAttachments } from './attachment-coordinator-context.ts';
import {
    readDurationHistoryIndex,
    type DurationHistoryStore
} from './duration-history.ts';

export async function finalizeRunEvidence(
    resolvedRun: ResolvedRun,
    result: RunResult,
    timing: RunTimingMeasurement | null
): Promise<RunResult> {
    observeFailureFollowUpPlan(resolvedRun);
    const attachmentResult = await persistPropertyCorpus(resolvedRun, await finalizeRuntimeAttachments(result));
    return resultWithResolvedTimingCollection(resolvedRun, attachmentResult, timing);
}

export async function readRunDurationHistory(
    stateStore: DurationHistoryStore,
    projectRoot: string,
    runtimeStateDir: string
): ReturnType<typeof readDurationHistoryIndex> {
    if (currentReplay()?.kind === 'record') {
        return null;
    }
    return await readDurationHistoryIndex(stateStore, projectRoot, runtimeStateDir);
}

export async function collectBenchmarkProfilesForRun(
    resolved: ResolvedRun,
    result: RunResult,
    execute: DiagnosticExecution,
    storage: ProfileRunStorage
): Promise<RunResult> {
    if (benchmarkProfilingRequest.getStore() === undefined) {
        return result;
    }
    const { collectBenchmarkProfiles, createProfilePublication } = await import('./benchmark-profile-pass.ts');
    return await collectBenchmarkProfiles(resolved, result, execute, createProfilePublication(storage));
}
