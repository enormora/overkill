import { suite, test } from '@overkill-dev/test';
import { runNativeOwnershipProbe } from '../../../test-support/native-ownership-probe-process.ts';
import { nativeWriteOwnershipProbe } from '../../../test-support/native-write-ownership-probe.ts';

export const testNode = suite(nativeWriteOwnershipProbe.title, [
    test('isolates native write probes from runner writes', async function (scope) {
        const output = await runNativeOwnershipProbe({
            modulePath: 'source/test-support/native-write-ownership-probe.ts',
            exportName: 'nativeWriteOwnershipProbe',
            title: 'native write probe',
            passed: 8
        });
        scope.assert.equal(output, '');
        return scope.assert.collect();
    })
]);
