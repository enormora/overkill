import { type TestScope, suite, test } from '@overkill-dev/test';

import { createReportingContext } from '../engine/reporting-context.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { createBriefReporter } from './brief-reporter.ts';

export const testNode = suite('witness reporting', [
    test('brief reporter requires runner guidance before printing a replay command', async function (scope: TestScope) {
        const reporter = createBriefReporter()(createReportingContext({ projectRoot: null }));
        scope.require.notNull(reporter.onFinish);
        const result = runResultFactory.build({
            artifacts: [ {
                id: {
                    familyVariant: null,
                    attempt: null,
                    runtimes: [],
                    sequence: 0,
                    subtype: 'witness',
                    workload: null,
                    scope: { kind: 'run' }
                },
                source: 'native',
                payload: {
                    kind: 'runtime-attachment',
                    name: 'property-witness',
                    mediaType: 'application/json',
                    producer: { kind: 'case' },
                    capturedAtMicroseconds: 0,
                    capture: 'opt-in',
                    content: {
                        kind: 'file',
                        path: 'witnesses/input.json',
                        byteLength: 42,
                        completion: { kind: 'complete' }
                    }
                }
            } ]
        });
        const output = await reporter.onFinish({
            context: { id: null, startedAt: null, facts: null },
            result,
            failureFollowUp: []
        });
        scope.assert.false(JSON.stringify(output).includes('replay-witness'));
        return scope.assert.collect();
    })
]);
