import { workIdentityKey } from '../test-backbone/identity.ts';
import { startDebugCapture } from './debug-capture.ts';
import { withDebugModuleRecording } from './debug-module-loading.ts';
import { recordExecutionArtifact } from './execution-observation.ts';
import { createDebugArtifact, debugNativeSnapshot } from './test-debug-artifact.ts';
import type { ExecuteCaseInput } from './case-attempt-context.ts';
import { readRecordings } from './test-debug-providers.ts';
import type { PerTestResult } from './run-result.ts';

function selectedForDebug(input: ExecuteCaseInput): boolean {
    const selection = input.options.debug;
    if (selection.mode !== 'selected') {
        return selection.mode === 'all';
    }
    return selection.work.some(function selected(work) {
        return workIdentityKey(work) === workIdentityKey(input.testCase.workId);
    });
}

export async function withDebugAttempt<Value>(
    input: ExecuteCaseInput,
    operation: () => Promise<Value>,
    result: (value: Value) => PerTestResult
): Promise<Value> {
    if (!selectedForDebug(input)) {
        return await operation();
    }
    const capture = startDebugCapture(input);
    const { attempt } = capture;
    try {
        return await withDebugModuleRecording(attempt, async function observeAttempt() {
            const value = await operation();
            await capture.stop();
            const after = debugNativeSnapshot();
            const recordings = await readRecordings(input, attempt);
            recordExecutionArtifact(
                createDebugArtifact(input, attempt, {
                    kind: 'completed',
                    result: result(value),
                    measurements: { before: capture.before, after }
                }, recordings)
            );
            return value;
        });
    } finally {
        await capture.stop();
    }
}
