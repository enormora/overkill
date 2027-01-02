import { suite, test } from '@overkill-dev/test';

import { runBenchmark } from '../test-support/run-benchmark.ts';
import { benchmark } from './function-benchmark.ts';

export const testNode = suite('measurement async leak attribution', [
    test('excludes checkpoint delivery promises from workload leak evidence', async function (scope) {
        const result = await runBenchmark(benchmark({
            title: 'clean',
            run(context) {
                const measured = context.measure(function () {
                    return 1;
                });
                return { value: measured.value };
            },
            budgets: { value: { maximum: 2 } }
        }));
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.deepEqual(result.runnerErrors, []);
        return scope.assert.collect();
    }),
    test('still detects promises leaked by measured callbacks', async function (scope) {
        const pending = {
            resolve() {
                return undefined;
            }
        };
        const node = benchmark({
            title: 'leaking',
            run(context) {
                context.measure(function () {
                    const promise = Promise.withResolvers<undefined>();
                    pending.resolve();
                    pending.resolve = function () {
                        promise.resolve(undefined);
                    };
                });
                return { value: 1 };
            },
            budgets: { value: { maximum: 2 } }
        });
        scope.cleanup(function () {
            pending.resolve();
        });
        const result = await runBenchmark(node);
        scope.assert.equal(result.perTest[0]?.verdict, 'runtime-policy');
        scope.assert.equal(result.runnerErrors[0]?.subtype, 'runtime-policy');
        return scope.assert.collect();
    })
]);
