import { createAssertionRecorder, type AssertionRecorder } from '../test-backbone/assertion-recorder.ts';
import type { WorkId } from '../test-backbone/identity.ts';

export function createWorkRecorder(work: WorkId): AssertionRecorder {
    return createAssertionRecorder({ case: work.case, work, attempt: { index: 0 }, trial: null });
}
