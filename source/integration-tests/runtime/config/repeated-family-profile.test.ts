import { test } from '@overkill-dev/test';

import { createUnitRunCoordinator } from '../../../test-support/create-deterministic-run-orchestrator.ts';
import { defaultRunRequest } from '../../../test-support/run-command-factory.ts';
import { runtimeFamily } from '../../../test-support/runtime-family-fixture.ts';
import { normalizeConfig } from '../../../config/config.ts';
import { copyConfig } from '../../../config/snapshot.ts';
import { validateNormalizedConfig } from '../../../config/validation.ts';
import type { TestFamily } from '../../../packages/engine/engine.entry-point.ts';

async function repeatFamilyProfile(family: TestFamily<{ readonly count: number; }>): Promise<readonly string[]> {
    const config = copyConfig(normalizeConfig({
        profiles: {
            custom: {
                testFamily: family,
                settings: { count: 3 },
                files: { include: [ 'source/test.test.ts' ] },
                execution: { processModel: 'in-process' }
            }
        }
    }));
    validateNormalizedConfig(config);
    const coordinator = createUnitRunCoordinator();
    const initialized = await coordinator.orchestrator.initialize({
        config,
        cwd: '/project',
        engine: { kind: 'default' },
        request: defaultRunRequest({ profile: 'custom', paths: [ 'source/test.test.ts' ] })
    });
    const collected = await initialized.collect();
    const first = await collected.run({ selection: { kind: 'all' } });
    const second = await collected.run({ selection: { kind: 'all' } });
    return [ first.status, second.status ];
}

export const testNode = test('parses family settings once across repeated collected runs', async function (scope) {
    const events: string[] = [];
    const family = runtimeFamily(function record(event) {
        events.push(event);
    });
    scope.assert.deepEqual(await repeatFamilyProfile(family), [ 'passed', 'passed' ]);
    scope.assert.deepEqual(
        events.filter(function preparation(event) {
            return event.startsWith('prepare:');
        }),
        [ 'prepare:4', 'prepare:4', 'prepare:4' ]
    );
    return scope.assert.collect();
});
