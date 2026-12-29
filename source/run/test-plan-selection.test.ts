import { suite, test } from '@overkill-dev/test';

import { schemaIssueMessage } from '../test-support/schema-issue-message.ts';
import { normalizeConfig } from '../config/config.ts';
import { createUnitRunCoordinator } from '../test-support/create-deterministic-run-orchestrator.ts';
import { defaultRunRequest } from '../test-support/run-command-factory.ts';
import { discoveredSelectionPlan, seededSelectionOptions } from '../test-support/selection-plan-fixture.ts';
import { planTestSelection } from './test-plan-selection.ts';

export const testNode = suite('single shard plan selection', [
    test('rejects unresolved seeded order', async function (scope) {
        await scope.assert.rejects(async function () {
            return planTestSelection(discoveredSelectionPlan(), { ...seededSelectionOptions, seed: { value: null } });
        }, { message: 'Seeded ordering requires a resolved run seed.' });
        return scope.assert.collect();
    }),
    test('rejects nested selection before configured collection', async function (scope) {
        const coordinator = createUnitRunCoordinator();
        const selection = { kind: 'all' as const, assertion: 1 };
        await scope.assert.rejects(async function () {
            return coordinator.orchestrator.resolve({
                config: normalizeConfig({}),
                cwd: '/project',
                engine: { kind: 'default' },
                request: defaultRunRequest({ selection })
            });
        }, {
            message: schemaIssueMessage([ {
                code: 'unrecognized_keys',
                keys: [ 'assertion' ],
                path: [],
                message: 'Unrecognized key: "assertion"'
            } ])
        });
        return scope.assert.collect();
    }),
    test('reproduces seeded plan order', async function (scope) {
        const plan = discoveredSelectionPlan();
        const first = await planTestSelection(plan, seededSelectionOptions);
        const second = await planTestSelection(plan, seededSelectionOptions);
        scope.assert.deepEqual(first, second);
        if (first.kind !== 'selected') {
            throw new Error('Expected a selected plan.');
        }
        scope.assert.deepEqual(
            first.testPlan.cases.map(function caseTitle(entry) {
                return entry.id.title;
            }),
            [ 'first', 'third', 'second' ]
        );
        return scope.assert.collect();
    })
]);
