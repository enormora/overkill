import { suite, test } from '@overkill-dev/test';
import { serializeValue } from '../compare/serialized-value.ts';
import type { FailedCompositeCheck } from '../assertion-protocol/assertion-node-shape.ts';
import type { RunResult, TestFailure } from '../engine/run-result.ts';
import { executeSingleBody } from '../test-support/execute-assertion-case.ts';
import { defineCompositeAssertion } from './assertion-extension.ts';

function firstFailure(result: RunResult): TestFailure {
    const outcome = result.perTest[0]?.outcome;
    if (outcome?.kind !== 'fail') {
        throw new Error('Expected a failed case.');
    }
    return outcome.failures[0];
}

function failedComposite(result: RunResult): FailedCompositeCheck {
    const failure = firstFailure(result);
    const check = failure.kind === 'assertion' ? failure.checks[0] : null;
    if (check?.kind !== 'composite') {
        throw new Error('Expected a failed custom assertion.');
    }
    return check;
}

function reportedValues(check: FailedCompositeCheck): Pick<FailedCompositeCheck, 'actual' | 'expected'> {
    return { actual: check.actual, expected: check.expected };
}

const comparesReading = defineCompositeAssertion({
    name: 'comparesReading',
    assert(check, _sensor: string, reading: unknown) {
        return check.compared({ actual: reading, expected: 'warm', children: [ check.equal(reading, 'warm') ] });
    }
});

const groupsReading = defineCompositeAssertion({
    name: 'groupsReading',
    assert(check, _sensor: string, reading: string) {
        const comparison = check.compared({
            actual: 'nested actual',
            expected: 'nested expected',
            children: [ check.equal(reading, 'warm') ]
        });
        return check.group([ comparison, check.equal(reading, 'hot') ]);
    }
});

const malformsComparison = defineCompositeAssertion({
    name: 'malformsComparison',
    assert(check) {
        const comparison = check.compared({ actual: 1, expected: 2, children: [ check.equal(1, 2) ] });
        const malformed = { ...comparison, compared: 'not a comparison' };
        return malformed as unknown as typeof comparison;
    }
});

export const testNode = suite('Comparison reported by a custom assertion', [
    test('replaces the call arguments as actual and expected', async function (scope) {
        const result = await executeSingleBody(function (body) {
            body.assert(comparesReading, 'kitchen', 'cold');
            return body.assert.collect();
        });
        scope.assert.deepEqual(reportedValues(failedComposite(result)), {
            actual: serializeValue('cold'),
            expected: serializeValue('warm')
        });
        return scope.assert.collect();
    }),
    test('keeps an undefined actual value', async function (scope) {
        const result = await executeSingleBody(function (body) {
            body.assert(comparesReading, 'kitchen', undefined);
            return body.assert.collect();
        });
        scope.assert.deepEqual(failedComposite(result).actual, serializeValue(undefined));
        return scope.assert.collect();
    }),
    test('leaves the call arguments in place when nested in a group', async function (scope) {
        const result = await executeSingleBody(function (body) {
            body.assert(groupsReading, 'kitchen', 'cold');
            return body.assert.collect();
        });
        scope.assert.deepEqual(reportedValues(failedComposite(result)), {
            actual: serializeValue('kitchen'),
            expected: serializeValue('cold')
        });
        return scope.assert.collect();
    }),
    test('contributes its children when nested in a group', async function (scope) {
        const result = await executeSingleBody(function (body) {
            body.assert(groupsReading, 'kitchen', 'cold');
            return body.assert.collect();
        });
        scope.assert.length(failedComposite(result).children, 2);
        return scope.assert.collect();
    }),
    test('fails the test when it is malformed', async function (scope) {
        const result = await executeSingleBody(function (body) {
            body.assert(malformsComparison);
            return body.assert.collect();
        });
        const failure = firstFailure(result);
        const reason = failure.kind === 'test-contract' ? failure.code : failure.kind;
        scope.assert.equal(reason, 'invalid-assertion-protocol');
        return scope.assert.collect();
    })
]);
