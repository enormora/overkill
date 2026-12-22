import { suite, table } from '@overkill-dev/test';
import { historyPolicySchema } from './history-policy.ts';

export const testNode = suite('history byte budgets', [
    table({
        title: 'accepts an explicit ceiling policy',
        cases: [
            { caseDescription: 'finite', maxRunBytes: 1, maxStoreBytes: 2 },
            { caseDescription: 'disabled', maxRunBytes: null, maxStoreBytes: null }
        ],
        test(scope) {
            const { maxRunBytes, maxStoreBytes } = scope.parameters;
            const policy = historyPolicySchema.parse({ maxRunBytes, maxStoreBytes });
            scope.assert.deepEqual([ policy.maxRunBytes, policy.maxStoreBytes ], [ maxRunBytes, maxStoreBytes ]);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects a ceiling that is not a positive safe integer',
        cases: [ 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.POSITIVE_INFINITY ],
        caseTitle: String,
        test(scope) {
            const maxRunBytes = scope.parameters;
            scope.assert.equal(historyPolicySchema.safeParse({ maxRunBytes }).success, false);
            return scope.assert.collect();
        }
    })
]);
