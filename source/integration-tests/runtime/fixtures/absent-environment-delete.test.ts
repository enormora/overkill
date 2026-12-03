import { test } from '@overkill-dev/test';

delete process.env['OVERKILL_ABSENT_ENVIRONMENT_DELETE_FIXTURE'];

export const testNode = test('collects after deleting an absent key', function (scope) {
    scope.assert.undefined(process.env['OVERKILL_ABSENT_ENVIRONMENT_DELETE_FIXTURE']);
    return scope.assert.collect();
});
