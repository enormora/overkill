import { suite, test } from '@overkill-dev/test';

import { property } from '../property/property-authoring.ts';
import { gen } from '../property/generators.ts';
import {
    diagnosticReasons,
    executePropertyNode,
    propertyExecutionDefaults,
    reportedFailures,
    retainedAssertionSummaries
} from './property-execution.ts';

const failingAssertion = property({
    title: 'failing assertion',
    generator: gen.constant(1),
    test(_value, sample) {
        sample.assert.fail({ message: 'expected failure' });
        return sample.assert.collect();
    }
});

const failingBody = property({
    title: 'failing body',
    generator: gen.constant(1),
    test() {
        const failure: unknown = 42;
        throw failure;
    }
});

export const testNode = suite('property result reading', [
    test('describes an assertion failure by its summaries', async function (scope) {
        const result = await executePropertyNode(failingAssertion, propertyExecutionDefaults);
        scope.assert.deepEqual(reportedFailures(result.perTest[0]?.outcome), [ 'assertion: expected failure' ]);
        return scope.assert.collect();
    }),
    test('reports no failures for a passing outcome', function (scope) {
        scope.assert.deepEqual(reportedFailures({ kind: 'pass' }), []);
        return scope.assert.collect();
    }),
    test('describes a timeout by its deadline', function (scope) {
        scope.assert.deepEqual(
            reportedFailures({
                kind: 'fail',
                failures: [ { kind: 'timeout', deadlineMilliseconds: 10, elapsedMilliseconds: 12 } ]
            }),
            [ 'timeout: 10 ms' ]
        );
        return scope.assert.collect();
    }),
    test('describes a contract failure by its code and summary', function (scope) {
        scope.assert.deepEqual(
            reportedFailures({
                kind: 'fail',
                failures: [ {
                    kind: 'test-contract',
                    code: 'plan-mismatch',
                    actual: 1,
                    expected: '2',
                    summary: 'contract summary'
                } ]
            }),
            [ 'plan-mismatch: contract summary' ]
        );
        return scope.assert.collect();
    }),
    test('reads the retained assertion summaries', async function (scope) {
        const result = await executePropertyNode(failingAssertion, propertyExecutionDefaults);
        scope.assert.deepEqual(retainedAssertionSummaries(result), [ 'expected failure' ]);
        return scope.assert.collect();
    }),
    test('reads no assertion summaries from a retained body error', async function (scope) {
        const result = await executePropertyNode(failingBody, propertyExecutionDefaults);
        scope.assert.deepEqual(retainedAssertionSummaries(result), []);
        return scope.assert.collect();
    }),
    test('reads the diagnostic reasons in order', async function (scope) {
        const result = await executePropertyNode(failingBody, propertyExecutionDefaults);
        scope.assert.deepEqual(diagnosticReasons(result), [ 'failure-identity-unavailable' ]);
        return scope.assert.collect();
    })
]);
