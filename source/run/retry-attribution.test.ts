import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { table, suite, test, type TestScope } from '@overkill-dev/test';

import { createDefaultWorkId, workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import { singleAttemptResult, type TestVerdict } from '../engine/run-result.ts';
import type { RetryArtifactPolicy } from '../config/execution.ts';
import { createSupervisedRunState, type SupervisedRunState } from './supervised-run-state.ts';
import { capturedOutputLimitBytes } from './supervised-output-capture.ts';
import { crashError } from './supervised-run-process-policy.ts';

const metadata = { definitionLocations: [ { kind: 'unknown' } ] } as const;
const work = createDefaultWorkId({ file: 'retry.test.ts', params: null, suite: [], title: 'retry' });
const policies: readonly RetryArtifactPolicy[] = [ 'first-failure-and-final', 'last-failure-and-final', 'all' ];
const expectedArtifactAttempts: Readonly<Record<RetryArtifactPolicy, readonly (number | null)[]>> = {
    'first-failure-and-final': [ 0, 2, null ],
    'last-failure-and-final': [ 1, 2, null ],
    all: [ 0, 1, 2, null ]
};

function startAttempt(state: SupervisedRunState, selected: WorkId, index: number): void {
    state.addActiveCase(
        workIdentityKey(selected),
        {
            capture: 'buffered',
            definitionLocations: metadata.definitionLocations,
            id: selected.case,
            workId: selected
        },
        index * 10,
        { index }
    );
}

function finishAttempt(state: SupervisedRunState, index: number, verdict: TestVerdict): void {
    const result = singleAttemptResult(
        {
            definitionLocations: metadata.definitionLocations,
            id: work.case,
            workId: work,
            outcome: null,
            verdict,
            durationMicroseconds: 10
        },
        { index }
    );
    state.recordTestAttemptResult(
        workIdentityKey(work),
        result,
        verdict === 'pass' ? 'final' : 'retry',
        (index + 1) * 10
    );
    state.removeActiveCase(workIdentityKey(work));
}

function captureAttempts(state: SupervisedRunState): void {
    for (const index of [ 0, 1, 2 ]) {
        startAttempt(state, work, index);
        state.recordCapturedOutput('stdout', Buffer.from(`attempt ${index}`), index * 10);
        finishAttempt(state, index, index === 2 ? 'pass' : 'fail');
    }
}

const assertCaptureSizes = defineCompositeAssertion({
    name: 'capture sizes',
    assert(check, state: SupervisedRunState) {
        const sizes = state.artifacts().map(function byteCount(artifact) {
            return artifact.payload.kind === 'captured-output'
                ? [ artifact.id.attempt?.index, artifact.payload.byteLength, artifact.payload.truncated ]
                : [];
        });
        return check.group([
            check.deepEqual(sizes, [ [ 0, capturedOutputLimitBytes - 3, false ], [ 1, 3, true ], [ 2, 0, true ] ])
        ]);
    }
});

const assertActiveAttempt = defineCompositeAssertion({
    name: 'active attempt',
    assert(check, state: SupervisedRunState) {
        const attempt = crashError(state, 'killed').attributedToAttempt;
        if (attempt === null) {
            return check.defined(attempt);
        }
        return check.group([ check.deepEqual(attempt, { index: 1 }) ]);
    }
});

const assertTerminalHistory = defineCompositeAssertion({
    name: 'terminal history',
    assert(check, state: SupervisedRunState) {
        const result = state.perTestResults()[0];
        if (result === undefined) {
            return check.defined(result);
        }
        return check.group([
            check.deepEqual(
                result.attempts.map(function verdict(attempt) {
                    return [ attempt.attempt.index, attempt.verdict ];
                }),
                [ [ 0, 'fail' ], [ 1, 'crashed' ] ]
            ),
            check.equal(result.durationMicroseconds, 25),
            check.equal(result.retried?.finalVerdict, 'crashed')
        ]);
    }
});

export const testNode = suite('Retry attribution', [
    test('runtime violations between attempts stay unattributed to completed attempts', function (scope: TestScope) {
        const state = createSupervisedRunState('all');
        startAttempt(state, work, 0);
        finishAttempt(state, 0, 'fail');
        state.recordRuntimePolicyViolation('network', 'late violation');
        const error = state.runnerErrors()[0];
        scope.require.defined(error);
        scope.assert.deepEqual(
            [ error.attributedTo, error.attributedToAttempt, error.attributedToWork ],
            [ null, null, null ]
        );
        scope.assert.equal(state.perTestResults()[0]?.attempts.length, 1);
        return scope.assert.collect();
    }),
    test('pruning a completed work retains captures from an unfinished concurrent work', function (scope) {
        const state = createSupervisedRunState('first-failure-and-final');
        const other = { ...work, case: { ...work.case, title: 'unfinished' } };
        startAttempt(state, work, 0);
        startAttempt(state, other, 0);
        state.recordCapturedOutput('stdout', Buffer.from('concurrent'), 0);
        finishAttempt(state, 0, 'pass');
        scope.assert.equal(state.caseArtifacts(other, { index: 0 }).length, 1);
        scope.assert.equal(state.caseArtifacts(work, { index: 0 }).length, 1);
        return scope.assert.collect();
    }),
    test('captures without a completed result retain attempt attribution', function (scope: TestScope) {
        const state = createSupervisedRunState('first-failure-and-final');
        startAttempt(state, work, 0);
        state.recordCapturedOutput('stdout', Buffer.from('unfinished'), 0);
        scope.assert.equal(state.artifacts().length, 1);
        const attempt = state.artifacts()[0]?.id.attempt;
        scope.require.defined(attempt);
        scope.assert.deepEqual(attempt, { index: 0 });
        scope.assert.equal(state.perTestResults().length, 0);
        return scope.assert.collect();
    }),
    table({
        title: 'retains capture policy and attempt history',
        cases: policies,
        caseTitle(policy) {
            return policy;
        },
        test(scope) {
            const policy = scope.parameters;

            const state = createSupervisedRunState(policy);
            captureAttempts(state);
            state.recordCapturedOutput('stderr', Buffer.from('run output'), 40);
            const indexes = state.artifacts().map(function attempt(artifact) {
                return artifact.id.attempt?.index ?? null;
            });
            scope.assert.deepEqual(
                indexes,
                expectedArtifactAttempts[policy]
            );
            scope.assert.equal(state.perTestResults()[0]?.attempts.length, 3);
            scope.assert.equal(state.perTestResults()[0]?.durationMicroseconds, 30);
            scope.assert.equal(state.perTestResults()[0]?.verdict, 'pass');
            return scope.assert.collect();
        }
    }),
    test('output cap is cumulative across retries and stops emitting after truncation', function (scope) {
        const state = createSupervisedRunState('all');
        for (const [ index, bytes ] of [ [ 0, capturedOutputLimitBytes - 3 ], [ 1, 6 ], [ 2, 2 ] ] as const) {
            startAttempt(state, work, index);
            state.recordCapturedOutput('stdout', Buffer.alloc(bytes), index * 10);
            state.recordCapturedOutput('stderr', Buffer.alloc(0), index * 10);
            finishAttempt(state, index, index === 2 ? 'pass' : 'fail');
        }
        scope.assert(assertCaptureSizes, state);
        return scope.assert.collect();
    }),
    test('concurrent output lookup distinguishes runtime variants and attempts', function (scope) {
        const state = createSupervisedRunState('all');
        const first: WorkId = {
            ...work,
            runtimes: [ { name: 'service', variantId: 'one', bodyTarget: null, dimensions: {}, scenarios: {} } ]
        };
        const second: WorkId = {
            ...work,
            runtimes: [ { name: 'service', variantId: 'two', bodyTarget: null, dimensions: {}, scenarios: {} } ]
        };
        startAttempt(state, first, 0);
        startAttempt(state, second, 1);
        state.recordCapturedOutput('stdout', Buffer.from('shared'), 0);
        scope.assert.equal(state.caseArtifacts(first, { index: 0 }).length, 1);
        scope.assert.equal(state.caseArtifacts(second, { index: 1 }).length, 1);
        scope.assert.equal(state.caseArtifacts(first, { index: 1 }).length, 0);
        return scope.assert.collect();
    }),
    test('crashed retries preserve completed attempts and active attempt attribution', function (scope) {
        const state = createSupervisedRunState('all');
        startAttempt(state, work, 0);
        finishAttempt(state, 0, 'fail');
        startAttempt(state, work, 1);
        scope.assert(assertActiveAttempt, state);
        state.recordTerminalActiveCases('crashed', 25);
        scope.assert(assertTerminalHistory, state);
        return scope.assert.collect();
    }),
    test('interruption between attempts preserves the completed retry evidence', function (scope) {
        const state = createSupervisedRunState('all');
        startAttempt(state, work, 0);
        finishAttempt(state, 0, 'fail');
        state.recordTerminalActiveCases('crashed', 25);
        scope.assert.equal(state.perTestResults()[0]?.attempts.length, 1);
        scope.assert.equal(state.perTestResults()[0]?.verdict, 'fail');
        return scope.assert.collect();
    })
]);
