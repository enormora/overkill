import { suite, test } from '@overkill-dev/test';

import { createUnitRunCoordinator } from '../test-support/create-deterministic-run-orchestrator.ts';
import { createTestEngine } from '../test-support/create-test-engine.ts';
import { defaultRunRequest } from '../test-support/run-command-factory.ts';
import { runtimeFamily } from '../test-support/runtime-family-fixture.ts';
import { normalizeConfig } from '../config/config.ts';
import type { TestFamily } from '../packages/engine/engine.entry-point.ts';

async function prepareDirectFamily(family: TestFamily<{ readonly count: number; }>): Promise<void> {
    const engine = createTestEngine();
    const nodeOptions = { annotations: {}, controls: {}, definitionLocations: [ { kind: 'unknown' } ] as const };
    const testPlan = engine.createTestPlan(engine.createRoot({
        ...nodeOptions,
        title: 'root',
        children: [ engine.createTestCase({
            ...nodeOptions,
            title: 'case',
            body(testScope) {
                return testScope.assert.collect();
            }
        }) ]
    }));
    const { signal } = new AbortController();
    await using prepared = await engine.prepareFamily({
        testPlan,
        testFamily: family,
        settings: { count: 3 },
        projectRoot: '/project',
        signal
    });
    await prepared.collect({
        workIds: prepared.testPlan.cases.map(function identity(testCase) {
            return testCase.workId;
        }),
        signal
    });
}

export const testNode = suite('runtime family preparation', [
    test('parses direct preparation settings once', async function (scope) {
        const events: string[] = [];
        const family = runtimeFamily(function record(event) {
            events.push(event);
        });
        await prepareDirectFamily(family);
        scope.assert.deepEqual(
            events.filter(function preparation(event) {
                return event.startsWith('prepare:');
            }),
            [ 'prepare:4' ]
        );
        return scope.assert.collect();
    }),
    test('runs imported runtime profiles through engine preparation', async function (scope) {
        const events: string[] = [];
        const coordinator = createUnitRunCoordinator();
        const config = normalizeConfig({
            profiles: {
                custom: {
                    testFamily: runtimeFamily(function (event) {
                        events.push(event);
                    }),
                    settings: { count: 3 },
                    files: { include: [ 'source/test.test.ts' ] },
                    execution: { processModel: 'in-process' }
                }
            }
        });
        const result = await coordinator.orchestrator.run({
            config,
            cwd: '/project',
            engine: { kind: 'default' },
            request: defaultRunRequest({ profile: 'custom', paths: [ 'source/test.test.ts' ] })
        });
        scope.assert.equal(result.status, 'passed');
        scope.assert.deepEqual(events, [ 'load', 'prepare:4', 'collect', 'dispose' ]);
        return scope.assert.collect();
    })
]);
