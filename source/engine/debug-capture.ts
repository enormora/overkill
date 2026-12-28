import type { DebugAttempt } from '../test-backbone/debug-attempt.ts';
import type { ExecuteCaseInput } from './case-attempt-context.ts';
import { startDebugCheckpoints } from './debug-checkpoints.ts';
import { observeActiveCaseWork } from './execution-global-error-observer.ts';
import { currentFailureArtifactPolicy } from './execution-observation.ts';
import { createDebugArtifact, debugNativeSnapshot, type DebugNativeSnapshot } from './test-debug-artifact.ts';
import { debugFailure } from './test-debug-providers.ts';
import { createDebugAttempt } from './test-debug-recording.ts';

type DebugCapture = {
    readonly attempt: DebugAttempt;
    readonly before: DebugNativeSnapshot;
    readonly stop: () => Promise<void>;
};
const active = new Set<DebugAttempt>();
function createAttempt(input: ExecuteCaseInput): DebugAttempt {
    const attempt = createDebugAttempt(
        input.testCase.workId,
        currentFailureArtifactPolicy().debugRecordingBytes,
        process.hrtime.bigint
    );
    for (const current of active) {
        attempt.overlap(current.work);
        current.overlap(attempt.work);
    }
    return attempt;
}
async function reportCheckpoint(
    input: ExecuteCaseInput,
    attempt: DebugAttempt,
    before: DebugNativeSnapshot
): Promise<void> {
    const errors = await input.context.reporterDelivery.reportEvent({
        kind: 'debug-checkpoint',
        artifact: createDebugArtifact(input, attempt, { kind: 'checkpoint', before }, [])
    });
    for (const error of errors) {
        input.supervision.recordRunnerError(error);
    }
}
export function startDebugCapture(input: ExecuteCaseInput): DebugCapture {
    const attempt = createAttempt(input);
    const before = debugNativeSnapshot();
    const stopObservingWork = observeActiveCaseWork(attempt.overlap);
    active.add(attempt);
    const stopCheckpoints = startDebugCheckpoints({
        clock: input.context.dependencies.wallClock,
        attempt,
        async report() {
            await reportCheckpoint(input, attempt, before);
        },
        failed(error) {
            input.supervision.recordRunnerError(debugFailure(input, error, 'Debug checkpoint delivery failed.'));
        }
    });
    return {
        attempt,
        before,
        async stop() {
            active.delete(attempt);
            stopObservingWork();
            await stopCheckpoints();
        }
    };
}
