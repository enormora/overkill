import { suite, test } from '@overkill-dev/test';
import { createDefaultWorkId } from '../test-backbone/identity.ts';
import { projectCompletionReceipt } from './completion-receipt.ts';

const first = createDefaultWorkId({ file: null, suite: [], title: 'first', params: null });
const second = createDefaultWorkId({ file: null, suite: [], title: 'second', params: null });
const third = createDefaultWorkId({ file: null, suite: [], title: 'third', params: null });
const interrupted = {
    execution: 'interrupted',
    resultStatus: 'failed',
    runnerErrors: 2,
    evidence: { detail: null, omissions: [ 'capture' ] }
} as const;

export const testNode = suite('completion receipt projection', [
    test('counts accepted final work once, including a native terminal verdict', function (scope) {
        const receipt = projectCompletionReceipt({
            ...interrupted,
            selection: [ first, second, third ],
            finalWork: [
                { workId: first, verdict: 'inconclusive' },
                { workId: first, verdict: 'inconclusive' },
                { workId: second, verdict: 'crashed' }
            ]
        });
        scope.assert.partialDeepEqual(receipt, {
            selected: 3,
            completed: 2,
            unfinished: 1,
            verdicts: { inconclusive: 1, crashed: 1, fail: 0 },
            execution: 'interrupted',
            runnerErrors: 2,
            evidence: { omissions: [ 'capture' ] }
        });
        return scope.assert.collect();
    }),
    test('does not turn a missing result or plan into empty work', function (scope) {
        const planOnly = projectCompletionReceipt({
            ...interrupted,
            selection: [ first ],
            finalWork: null
        });
        const resultOnly = projectCompletionReceipt({
            ...interrupted,
            selection: null,
            finalWork: [ { workId: first, verdict: 'fail' } ]
        });
        scope.assert.partialDeepEqual(planOnly, { selected: 1, completed: null, unfinished: null, verdicts: null });
        scope.assert.partialDeepEqual(resultOnly, {
            selected: null,
            completed: 1,
            unfinished: null,
            verdicts: { fail: 1 }
        });
        return scope.assert.collect();
    }),
    test('does not guess between contradictory verdicts', function (scope) {
        const receipt = projectCompletionReceipt({
            ...interrupted,
            selection: [ first ],
            finalWork: [ { workId: first, verdict: 'pass' }, { workId: first, verdict: 'fail' } ]
        });
        scope.assert.partialDeepEqual(receipt, {
            selected: 1,
            completed: null,
            unfinished: null,
            verdicts: null,
            runnerErrors: 2
        });
        return scope.assert.collect();
    })
]);
