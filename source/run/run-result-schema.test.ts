import { suite, test } from '@overkill-dev/test';
import type { Except } from 'type-fest';
import { leaksNotChecked, type RunResult } from '../engine/run-result.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { parseRunResult } from './run-result-schema.ts';

function resultOfAnOlderVersion(): Except<RunResult, 'leakDiagnostics'> {
    const { leakDiagnostics: _leakDiagnostics, ...older } = runResultFactory.build();
    return older;
}

export const testNode = suite('Stored run results', [
    test('keep the leak checks of the run', function (scope) {
        const leakDiagnostics = leaksNotChecked('test reason');
        const { leakDiagnostics: parsed } = parseRunResult(runResultFactory.build({ leakDiagnostics }));
        scope.assert.deepEqual(parsed, leakDiagnostics);
        return scope.assert.collect();
    }),
    test('read a result without leak checks as not checked', function (scope) {
        const { leakDiagnostics } = parseRunResult(resultOfAnOlderVersion());
        scope.assert.deepEqual(leakDiagnostics, leaksNotChecked('The record does not mention leak checks.'));
        return scope.assert.collect();
    })
]);
