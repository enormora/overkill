import { suite, test } from '@overkill-dev/test';
import { runNativeOwnershipProbe } from '../../../test-support/native-ownership-probe-process.ts';
import { guardOwnershipProbe } from '../../../test-support/native-guard-probe.ts';

export const testNode = suite(guardOwnershipProbe.title, [
    test('isolates native diagnostic probes from the runner', async function (scope) {
        const output = await runNativeOwnershipProbe({
            modulePath: 'source/test-support/native-guard-probe.ts',
            exportName: 'guardOwnershipProbe',
            title: 'native guard probe',
            passed: 9
        });
        scope.assert.equal(output, '');
        return scope.assert.collect();
    })
]);
