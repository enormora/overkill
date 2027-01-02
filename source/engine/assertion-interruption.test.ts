import { createDeterministicClock } from '@enormora/clock';
import { suite, table } from '@overkill-dev/test';
import { defineCompositeAssertion } from '../assert/assertion-extension.ts';
import type { EngineCaseBody } from '../test-support/create-test-engine.ts';
import { runSupervisedCase } from '../test-support/supervised-case.ts';
import { createExecutionSupervision, type ConcurrentCase } from './execution-supervision.ts';

const timeoutPolicy = { hardTimeoutMilliseconds: 1000, timeoutMilliseconds: 100 };

async function runUninterrupted(body: EngineCaseBody): Promise<ConcurrentCase> {
    return await runSupervisedCase({
        clock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }),
        supervision: createExecutionSupervision(),
        timeoutPolicy,
        controls: {},
        body
    });
}

const receivesSignal = defineCompositeAssertion({
    name: 'receivesSignal',
    assert(check, signal: AbortSignal) {
        return check.equal(check.signal, signal);
    }
});

const annotatedCheckReceivesSignal = defineCompositeAssertion({
    name: 'annotatedCheckReceivesSignal',
    assert(check, signal: AbortSignal) {
        return check.equal(check.annotated('annotated').signal, signal);
    }
});

export const testNode = suite('Interrupted custom assertion', [
    table({
        title: 'receives the signal of its test',
        cases: [ receivesSignal, annotatedCheckReceivesSignal ],
        caseTitle(_reference, index) {
            return index === 0 ? 'directly' : 'through an annotated check';
        },
        async test(scope) {
            const reference = scope.parameters;
            const executed = await runUninterrupted(function (testScope) {
                testScope.assert(reference, testScope.signal);
                return testScope.assert.collect();
            });
            scope.assert.equal(executed.result.verdict, 'pass');
            return scope.assert.collect();
        }
    })
]);
