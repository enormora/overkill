import { suite, test } from '@overkill-dev/test';
import { workerReplayRecord } from '../test-support/replay-record-fixture.ts';
import { createCollectedPlan, fakeWorkerRuntime } from '../test-support/worker-pool-execution-state.ts';
import { rebaseCompilerReplayFacts } from './replay-compiler-facts.ts';

export const testNode = suite('compiler replay facts across checkouts', [
    test('rebases project paths while preserving external resolutions and input fingerprints', function (scope) {
        const record = workerReplayRecord(fakeWorkerRuntime(createCollectedPlan()), null);
        const family = {
            id: '@overkill-dev/type-test',
            version: '1',
            settings: null,
            preparation: {
                sources: [ '/origin/input.ts', 'file:///origin/project.json', 'file:invalid%zz', '/compiler/lib.d.ts' ],
                inputs: { '/origin/input.ts': 'content-fingerprint', count: 1 }
            },
            collection: null
        };
        const saved = { ...record, historicalProjectRoot: '/origin', facts: { ...record.facts, family } };
        const actual = rebaseCompilerReplayFacts(saved, '/current');
        scope.assert.deepEqual<unknown, unknown>(actual, {
            ...family,
            preparation: {
                sources: [
                    '/current/input.ts',
                    'file:///current/project.json',
                    'file:invalid%zz',
                    '/compiler/lib.d.ts'
                ],
                inputs: { '/current/input.ts': 'content-fingerprint', count: 1 }
            }
        });
        return scope.assert.collect();
    })
]);
