import { test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import { defineResource, type RuntimeAttachments } from './resources.entry-point.ts';

declare const attachments: RuntimeAttachments;

export const testNode = test('separates acquisition and handle exposure bindings', function (scope) {
    const routedScenarioDatabase = defineResource({
        name: 'routed-scenario-database',
        scope: 'per-case',
        requirements: [],
        scenarios: {
            database: {
                default: 'primary',
                timing: 'request-routed',
                values: [ 'primary', 'replica' ]
            }
        },
        acquire(context): string {
            scope.assert(types.lacksKey<typeof context.scenarios, 'database'>());

            return 'database';
        },
        dispose(_handle, context) {
            scope.assert(types.lacksKey<typeof context.scenarios, 'database'>());
        },
        exposeHandle(handle, context) {
            scope.assert(types.equal<typeof context.scenarios.database, 'primary' | 'replica'>());

            return `${handle}:${context.scenarios.database}`;
        }
    });
    scope.assert(types.acceptsCall, function () {
        return routedScenarioDatabase.exposeHandle('database', {
            attachments,
            scenarios: { database: 'replica' }
        });
    });
    return scope.assert.collect();
});
