import { createDeterministicClock } from '@enormora/clock';
import { suite, test, type TestScope } from '@overkill-dev/test';
import { recordProcessUsageSample } from './active-case-completion.ts';
import { createExecutionSupervision } from './execution-supervision.ts';

const sample = {
    activeResourceCount: 1,
    activeResourceTypes: [ 'Timeout' ],
    capturedAtMicroseconds: 2,
    javaScriptEngineHeapBytes: 30,
    residentSetBytes: 40
};

const previousSample = {
    ...sample,
    activeResourceCount: 0,
    capturedAtMicroseconds: 1,
    javaScriptEngineHeapBytes: 20,
    residentSetBytes: 30
};

function plainDataShape(value: unknown): unknown {
    const { stringify } = JSON;
    const { parse } = JSON;

    return parse(stringify(value));
}

export const testNode = suite('Active case completion', [
    test('recordProcessUsageSample() reports post-test process usage diagnostics', function (scope: TestScope) {
        const supervision = createExecutionSupervision();
        const breached = recordProcessUsageSample({
            budgets: {
                activeResourceCount: null,
                javaScriptEngineHeapBytes: null,
                residentSetBytes: 1,
                residentSetGrowthBytesPerSecond: null
            },
            dependencies: { wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }) },
            previousSample,
            sample,
            supervision
        });
        const error = supervision.runnerErrors[0];

        scope.require.defined(error);
        scope.assert.equal(breached, true);
        scope.assert.equal(error.subtype, 'process-exhaustion');
        scope.assert.equal(error.attributedTo, null);
        scope.assert.deepEqual(plainDataShape(error.cause), {
            activeAttempts: [],
            activeCases: [],
            activeWork: [],
            budget: 1,
            enforcement: 'post-test-diagnostic',
            metric: 'residentSetBytes',
            observed: 40,
            sample
        });

        return scope.assert.collect();
    }),
    test('recordProcessUsageSample() ignores omitted budgets', function (scope) {
        const supervision = createExecutionSupervision();
        const dependencies = { wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }) };
        const nullBudgetBreach = recordProcessUsageSample({
            budgets: null,
            dependencies,
            previousSample: null,
            sample,
            supervision
        });
        const undefinedBudgetBreach = recordProcessUsageSample({
            budgets: undefined,
            dependencies,
            previousSample: null,
            sample,
            supervision
        });

        scope.assert.equal(nullBudgetBreach, false);
        scope.assert.equal(undefinedBudgetBreach, false);
        scope.assert.equal(supervision.runnerErrors.length, 0);

        return scope.assert.collect();
    })
]);
