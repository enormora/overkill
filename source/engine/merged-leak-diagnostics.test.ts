import { suite, test } from '@overkill-dev/test';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { leaksNotChecked, mergeLeakDiagnostics, type RunResult } from './run-result.ts';

const observed: RunResult['leakDiagnostics'] = {
    activeResources: { kind: 'observed' },
    promises: { kind: 'observed' }
};
const { perTest } = runResultFactory.build({ perTest: [ {} ] });

export const testNode = suite('Merged leak diagnostics', [
    test('are observed when every part with tests observed them', function (scope) {
        const merged = mergeLeakDiagnostics([
            { leakDiagnostics: observed, perTest },
            { leakDiagnostics: observed, perTest }
        ]);
        scope.assert.deepEqual(merged, observed);
        return scope.assert.collect();
    }),
    test('are unavailable per check when one part could not observe it', function (scope) {
        const unavailable = { kind: 'unavailable', reason: 'test reason' } as const;
        const merged = mergeLeakDiagnostics([
            { leakDiagnostics: observed, perTest },
            { leakDiagnostics: { ...observed, promises: unavailable }, perTest }
        ]);
        scope.assert.deepEqual(merged, { ...observed, promises: unavailable });
        return scope.assert.collect();
    }),
    test('name each reason once', function (scope) {
        const merged = mergeLeakDiagnostics([
            { leakDiagnostics: leaksNotChecked('First reason.'), perTest },
            { leakDiagnostics: leaksNotChecked('Second reason.'), perTest },
            { leakDiagnostics: leaksNotChecked('First reason.'), perTest }
        ]);
        scope.assert.deepEqual(merged, leaksNotChecked('First reason. Second reason.'));
        return scope.assert.collect();
    }),
    test('ignore a part without tests', function (scope) {
        const merged = mergeLeakDiagnostics([
            { leakDiagnostics: leaksNotChecked('empty part reason'), perTest: [] },
            { leakDiagnostics: observed, perTest }
        ]);
        scope.assert.deepEqual(merged, observed);
        return scope.assert.collect();
    }),
    test('are unavailable when no test ran', function (scope) {
        scope.assert.deepEqual(mergeLeakDiagnostics([]), leaksNotChecked('No test ran.'));
        return scope.assert.collect();
    })
]);
