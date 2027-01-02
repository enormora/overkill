import { suite, test } from '@overkill-dev/test';
import { defineCompositeAssertion } from '../assert/assertion-extension.ts';
import { runBenchmark } from '../test-support/run-benchmark.ts';
import { benchmark } from './function-benchmark.ts';

const receivesSignal = defineCompositeAssertion({
    name: 'receivesSignal',
    assert(check, signal: AbortSignal) {
        return check.equal(check.signal, signal);
    }
});

export const testNode = suite('benchmark signal', [
    test('reaches custom assertions of the benchmark', async function (scope) {
        const result = await runBenchmark(benchmark({
            title: 'signal',
            run(context) {
                context.assert(receivesSignal, context.signal);
                return {
                    value: context
                        .measure(function readValue() {
                            return 1;
                        })
                        .value
                };
            },
            budgets: { value: { maximum: 1 } }
        }));
        scope.assert.equal(result.summary.passed, 1);
        return scope.assert.collect();
    })
]);
