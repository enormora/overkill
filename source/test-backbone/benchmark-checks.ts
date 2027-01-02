import { assertionPasses } from '../assertion-protocol/evaluation.ts';
import type { AssertAssertionNode } from '../assertion-protocol/assertion-node.ts';
import { createRecordingAssertFacade, type AssertAssertionFacade } from './assertion-facade.ts';
import { RequireFailedSignalError } from './assertion-control-error.ts';
import { requireRecordedAssertion } from './assertion-ownership.ts';
import type { AssertionRecorder } from './assertion-recorder.ts';
import type { AssertAssertionSink, RequireAssertionSink } from './custom-assertion-recording.ts';
import { createRecordingRequireFacade, type RequireAssertionFacade } from './require-assertion-facade.ts';

export type BenchmarkChecks = {
    readonly assert: AssertAssertionFacade;
    readonly require: RequireAssertionFacade;
    readonly settle: () => void;
};

type FailedAssertions = {
    readonly sink: AssertAssertionSink;
    readonly settle: () => void;
};

function retainFailedAssertions(recorder: AssertionRecorder, signal: AbortSignal): FailedAssertions {
    const counts = { failed: 0, pending: 0 };
    function recordFailure(assertion: AssertAssertionNode): void {
        recorder.assertRecording('record an assertion');
        if (!assertionPasses(requireRecordedAssertion(assertion, recorder.failContract))) {
            counts.failed += 1;
            recorder.recordAssert(assertion);
        }
    }
    return {
        sink: {
            child: recorder.child,
            assertRecording: recorder.assertRecording,
            failContract: recorder.failContract,
            recordAssert: recordFailure,
            recordPendingAssert() {
                recorder.assertRecording('start an asynchronous assertion');
                counts.pending += 1;
                return {
                    discard() {
                        counts.pending -= 1;
                    },
                    resolve(assertion) {
                        counts.pending -= 1;
                        recordFailure(assertion);
                    }
                };
            },
            signal
        },
        settle() {
            if (counts.pending > 0) {
                recorder.failContract({
                    actual: 'pending async assertion',
                    code: 'pending-async-assertion',
                    expected: 'all async assertions awaited before the benchmark sample ends',
                    kind: 'test-contract',
                    summary: 'Async assertion must be awaited before the benchmark sample ends.'
                });
            }
            if (counts.failed > 0) {
                throw new RequireFailedSignalError();
            }
        }
    };
}

function retainFailedRequirements(recorder: AssertionRecorder): RequireAssertionSink {
    return {
        child: recorder.child,
        assertRecording: recorder.assertRecording,
        failContract: recorder.failContract,
        recordRequire(assertion) {
            recorder.assertRecording('record a requirement');
            if (!assertionPasses(requireRecordedAssertion(assertion, recorder.failContract))) {
                recorder.recordRequire(assertion);
            }
        }
    };
}

export function createBenchmarkChecks(recorder: AssertionRecorder, signal: AbortSignal): BenchmarkChecks {
    const assertions = retainFailedAssertions(recorder, signal);
    return {
        assert: createRecordingAssertFacade(assertions.sink, null),
        require: createRecordingRequireFacade(retainFailedRequirements(recorder), null),
        settle: assertions.settle
    };
}
