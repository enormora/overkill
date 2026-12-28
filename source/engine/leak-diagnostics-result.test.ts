import { suite, test } from '@overkill-dev/test';
import { createDeterministicTestExecution, createTestEngine } from '../test-support/create-test-engine.ts';
import type { AsyncLeakDiagnostics } from './execution-async-leak-policy.ts';
import type { RunResult } from './run-result.ts';

async function leaksReportedWith(diagnostics: AsyncLeakDiagnostics): Promise<RunResult['leakDiagnostics']> {
    const engine = createTestEngine();
    const metadata = { annotations: {}, controls: {} };
    const node = engine.createTestCase({
        ...metadata,
        body(scope) {
            scope.assert.equal('value', 'value');
            return scope.assert.collect();
        },
        definitionLocations: [ { kind: 'unknown' } ],
        title: 'subject'
    });
    const plan = engine.createTestPlan(engine.createRoot({ ...metadata, children: [ node ], title: 'subject root' }));
    const { leakDiagnostics } = await createDeterministicTestExecution(diagnostics)(plan);
    return leakDiagnostics;
}

export const testNode = suite('Leak diagnostics of a run', [
    test('report both checks as observed', async function (scope) {
        scope.assert.deepEqual(await leaksReportedWith('enabled'), {
            activeResources: { kind: 'observed' },
            promises: { kind: 'observed' }
        });
        return scope.assert.collect();
    }),
    test('report promises as unavailable when the check is turned off', async function (scope) {
        scope.assert.deepEqual(await leaksReportedWith('disabled'), {
            activeResources: { kind: 'observed' },
            promises: { kind: 'unavailable', reason: 'Promise leak checks are turned off.' }
        });
        return scope.assert.collect();
    })
]);
