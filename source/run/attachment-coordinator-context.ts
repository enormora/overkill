import { AsyncLocalStorage } from 'node:async_hooks';
import type { AttemptId, WorkId } from '../test-backbone/identity.ts';
import type { RunResult } from '../engine/run-result.ts';
import type { RuntimeAttachmentArtifact } from '../test-backbone/runtime-attachment.ts';
import type { RetainBenchmarkProfile } from '../engine/benchmark-profiling.ts';
import type { AttachmentEndpoint } from './attachment-protocol.ts';
import { currentExecutionSession } from './execution-session-context.ts';

export type AttachmentCoordinator = {
    readonly retainBenchmarkProfile?: RetainBenchmarkProfile;
    readonly settleAttempt: (
        work: WorkId,
        attempt: AttemptId,
        verdict: RunResult['perTest'][number]['verdict'],
        branch: Readonly<Record<string, unknown>> | null
    ) => void;
    readonly endpoint: AttachmentEndpoint;
    readonly branchEndpoint: (branch: Readonly<Record<string, unknown>>, retain: () => boolean) => AttachmentEndpoint;
    readonly branchArtifacts: (branch: Readonly<Record<string, unknown>>) => readonly RuntimeAttachmentArtifact[];
    readonly caseArtifacts: (
        work: WorkId,
        attempt: AttemptId,
        branch: Readonly<Record<string, unknown>> | null
    ) => readonly RuntimeAttachmentArtifact[];
    readonly finalize: (result: RunResult) => Promise<RunResult>;
};

const coordinatorContext = new AsyncLocalStorage<AttachmentCoordinator | null>();
const artifactFinalizerContext = new AsyncLocalStorage<(result: RunResult) => Promise<RunResult>>();

export function currentAttachmentCoordinator(): AttachmentCoordinator | null {
    return coordinatorContext.getStore() ?? null;
}

export async function finalizeRuntimeAttachments(result: RunResult): Promise<RunResult> {
    return currentExecutionSession() === null
        ? await (artifactFinalizerContext.getStore()?.(result) ?? currentAttachmentCoordinator()?.finalize(result) ??
            result)
        : result;
}

export async function runWithArtifactFinalizer(
    finalize: (result: RunResult) => Promise<RunResult>,
    run: () => Promise<RunResult>
): Promise<RunResult> {
    return await artifactFinalizerContext.run(finalize, run);
}

export async function runWithAttachmentCoordinator<Value>(
    coordinator: AttachmentCoordinator | null,
    run: () => Promise<Value>
): Promise<Value> {
    return await coordinatorContext.run(coordinator, run);
}
