import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test } from '@overkill-dev/test';

import { createDeterministicClock } from '@enormora/clock';
import { createRoot, createTestPlan } from '../packages/engine/engine.entry-point.ts';

import { createExecutionSupervision, executeCaseBody } from '../engine/execution-supervision.ts';
import { createDisabledExecutionGlobalErrorObserver } from '../engine/execution-global-error-observer.ts';
import { acquireUnmanagedComposedResources } from '../packages/test/resource-wrapper-session.ts';
import { runWithManagedLifecycle } from '../resources/managed-resource-lifecycle.ts';
import { benchmark } from './function-benchmark.ts';

const globalErrorObserver = createDisabledExecutionGlobalErrorObserver();

type PerTestResult = Awaited<ReturnType<typeof executeCaseBody>>['result'];

type TimedBenchmark = {
    readonly suspended: Promise<undefined>;
    readonly resume: () => void;
    readonly wallClock: ReturnType<typeof createDeterministicClock>;
    readonly execution: ReturnType<typeof executeCaseBody>;
};

function createTimedBenchmark(): TimedBenchmark {
    const gates = { suspended: Promise.withResolvers<undefined>(), resumed: Promise.withResolvers<undefined>() };
    let index = 0;
    const node = benchmark({
        title: 'partial',
        async run(context) {
            context.measure(function () {
                index += 1;
                return index;
            });
            if (index === 161) {
                gates.suspended.resolve(undefined);
                await gates.resumed.promise;
            }
            return { value: index % 2 };
        },
        budgets: { value: { maximum: 0.5 } }
    });
    const plan = createTestPlan(createRoot({ title: 'root', children: [ node ], annotations: {}, controls: {} }));
    const wallClock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
    const execution = runWithManagedLifecycle(
        { acquireComposedResources: acquireUnmanagedComposedResources },
        async function executeMeasurement() {
            return await executeCaseBody({
                seed: 0n,
                propertyRun: { seed: 0n, projectRoot: null },
                async onPropertyUpdate() {
                    return undefined;
                },
                async onBenchmarkUpdate() {
                    return undefined;
                },
                testCase: plan.cases[0],
                attempt: { index: 0 },
                supervision: createExecutionSupervision(),
                dependencies: { benchmarkEnvironment: null, wallClock, globalErrorObserver },
                timeoutPolicy: { hardTimeoutMilliseconds: 100, timeoutMilliseconds: 10 }
            });
        }
    );
    return {
        suspended: gates.suspended.promise,
        resume() {
            gates.resumed.resolve(undefined);
        },
        wallClock,
        execution
    };
}

const assertSoftCancellation = defineCompositeAssertion({
    name: 'soft cancellation',
    assert(check, result: PerTestResult) {
        const measured = result.benchmark;
        if (measured === null) {
            return check.defined(measured);
        }
        return check.group([
            check.partialDeepEqual(measured, {
                samples: 129,
                status: 'incomplete',
                lifecycle: { warmup: { samples: 32 } }
            }),
            check.equal(result.verdict, 'fail')
        ]);
    }
});

export const testNode = suite('benchmark timeout evidence', [
    test('soft cancellation retains a completed reading before stopping admission', async function (scope) {
        const timed = createTimedBenchmark();
        scope.cleanup(timed.resume);
        await timed.suspended;
        timed.wallClock.advanceByMilliseconds(10);
        timed.resume();
        const completed = await timed.execution;
        scope.assert(assertSoftCancellation, completed.result);
        return scope.assert.collect();
    }),
    test(
        'hard timeout preserves the last confirmed checkpoint in results and attempts',
        async function (scope) {
            const timed = createTimedBenchmark();
            scope.cleanup(timed.resume);
            await timed.suspended;
            timed.wallClock.advanceByMilliseconds(100);
            const completed = await timed.execution;
            scope.assert.equal(completed.result.verdict, 'crashed');
            scope.assert.equal(completed.result.benchmark?.samples, 128);
            scope.assert.equal(completed.result.benchmark?.status, 'incomplete');
            scope.assert.equal(completed.result.attempts[0].benchmark?.samples, 128);
            return scope.assert.collect();
        }
    )
]);
