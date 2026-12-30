import { test, type TestScope } from '@overkill-dev/test';

import { createRoot, createTestCase, createTestPlan } from '../packages/engine/engine.entry-point.ts';

import { createAsyncLeakMonitor } from '../engine/async-leak-diagnostics.ts';
import { createDeterministicRunCoordinator } from '../test-support/create-deterministic-run-orchestrator.ts';
import { defaultMicrotestProfile, defaultRunConfig, defaultRunRequest } from '../test-support/run-command-factory.ts';

const difference = '[{"key":{"kind":"string","value":"defined"},"kind":"property"}]';

export const testNode = test(
    'nested direct collection does not leave a test-owned watchdog promise',
    async function (scope: TestScope) {
        const node = createTestCase({
            annotations: {},
            controls: {},
            definitionLocations: [ { kind: 'unknown' } ],
            title: 'different',
            body(innerScope) {
                return innerScope.assert.collect();
            }
        });
        const [ testCase ] = createTestPlan(createRoot({
            annotations: {},
            children: [ node ],
            controls: {},
            title: 'nested runner'
        }))
            .cases;
        const monitor = createAsyncLeakMonitor();
        scope.cleanup(monitor.stop);
        const delivery = await monitor.runCase(testCase, async function collectNestedEntrypoint() {
            return await createDeterministicRunCoordinator().runDirectEntrypoint({
                config: defaultRunConfig({ profiles: { microtest: defaultMicrotestProfile() } }),
                cwd: '/project',
                engine: { kind: 'default' },
                request: defaultRunRequest({
                    paths: [ 'source/integration-tests/runtime/fixtures/passing.test.ts' ]
                })
            }, {
                kind: 'direct-entrypoint',
                configuration: { kind: 'memory' },
                root: { annotations: {}, controls: {}, title: '/project' },
                testNode: node
            });
        });
        const [ error ] = delivery.result.runnerErrors;
        scope.require.defined(error);
        scope.assert.equal(
            error.message,
            `runIfMain() argument does not match the module's exported testNode at ${difference}.`
        );
        scope.assert.equal(monitor.casePromiseLeakError(testCase), null);
        return scope.assert.collect();
    }
);
