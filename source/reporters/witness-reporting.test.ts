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
        scope.require.defined(output);
        scope.assert.deepEqual(output, [ {
            annotation: null,
            kind: 'stdout-line',
            role: 'primary',
            text:
                'done status=failed discovered=0 planned=0 executed=0 selected=0 completed=0 unfinished=0 passed=0 failed=0 skipped=0 inconclusive=0 processExhausted=0 runtimePolicy=0 crashed=0 execution=completed runnerErrors=0 evidence=unverified ms=0 timing="total 0 ms, execution 0 ms, overhead 0 ms"'
        } ]);
        return scope.assert.collect();
    })
]);
