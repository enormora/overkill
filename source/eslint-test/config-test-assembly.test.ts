import { table, suite, test } from '@overkill-dev/test';

import { captureAssertionFailure } from '../test-support/captured-error.ts';
import {
    configInventory,
    configTestOperations,
    runAssembledConfig
} from '../test-support/config-test-operations.ts';
import { catalogRules, declaredRules, checkInventory } from './config-inventory.ts';

function inventoryDifference(difference: Readonly<Record<string, unknown>>): Record<string, unknown> {
    return { missing: [], unknown: [], deprecated: [], ...difference };
}

const passingOperations = configTestOperations(null, false);
const passingChecks = passingOperations.tests.checks();
const failingChecks = configTestOperations(new Error('backend failed'), false).tests.checks();

export const testNode = suite('config test assembly and declared inventories', [
    test('expands selected checks into executable cases', async function (scope) {
        const result = await runAssembledConfig(passingChecks);
        scope.assert.equal(result.status, 'passed');
        scope.assert.equal(result.perTest.length, 3);
        scope.assert.deepEqual(passingOperations.calls, [
            'inventory:inventory',
            'inventory:inventory',
            'file:input.js'
        ]);
        return scope.assert.collect();
    }),
    table({
        title: 'retains fixture results with custom assertions',
        cases: [ false, true ] as const,
        caseTitle: String,
        async test(scope) {
            const custom = scope.parameters;

            const fixture = configTestOperations(null, custom);
            const result = await runAssembledConfig(fixture.tests.fixtures());
            scope.assert.equal(result.status, 'passed');
            scope.assert.equal(result.perTest.length, 1);
            scope.assert.deepEqual(fixture.calls, [ 'fixture:input.js' ]);
            return scope.assert.collect();
        }
    }),
    test('records operation failures as failed checks', async function (scope) {
        const result = await runAssembledConfig(failingChecks);
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(
            result
                .perTest
                .filter(function (value) {
                    return value.verdict === 'fail';
                })
                .length,
            3
        );
        return scope.assert.collect();
    }),
    test('merges later rule declarations over earlier layers', function (scope) {
        scope.assert.deepEqual(
            declaredRules([ { rules: { first: 'warn', second: 'error' } }, { rules: { first: 'off' } }, {} ]),
            { first: 'off', second: 'error' }
        );
        return scope.assert.collect();
    }),
    test(
        'reads plugin deprecation metadata without requiring rule implementations',
        function (scope) {
            scope.assert.deepEqual(
                catalogRules({
                    kind: 'plugin',
                    namespace: 'plugin',
                    rules: {
                        active: {},
                        unknown: { meta: {} },
                        old: { meta: { deprecated: true } },
                        replacement: { meta: { deprecated: { replacedBy: [] } } }
                    }
                }),
                [
                    { ruleId: 'plugin/active', deprecated: false },
                    { ruleId: 'plugin/unknown', deprecated: false },
                    { ruleId: 'plugin/old', deprecated: true },
                    { ruleId: 'plugin/replacement', deprecated: true }
                ]
            );
            return scope.assert.collect();
        }
    ),
    table({
        title: 'accepts compatible deprecated rule settings',
        cases: [ 'absent', 'allow', 'off' ] as const,
        caseTitle(policy) {
            return policy;
        },
        test(scope) {
            const policy = scope.parameters;

            checkInventory(
                policy === 'absent'
                    ? { 'plugin/active': 'error' }
                    : { 'plugin/active': 'error', 'plugin/old': policy === 'allow' ? 'warn' : 'off' },
                { ...configInventory, deprecated: policy }
            );
            scope.assert.deepEqual(
                captureAssertionFailure(function () {
                    checkInventory({}, configInventory);
                }),
                {
                    summary: 'Rule inventory differs.',
                    actual: inventoryDifference({ missing: [ 'plugin/active' ] }),
                    expected: inventoryDifference({})
                }
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects rule inventory differences',
        cases: [
            { name: 'missing', rules: {}, difference: { missing: [ 'plugin/active' ] } },
            {
                name: 'unknown',
                rules: { 'plugin/active': 'error', 'plugin/unknown': 'off' },
                difference: { unknown: [ 'plugin/unknown' ] }
            },
            {
                name: 'deprecated',
                rules: { 'plugin/active': 'error', 'plugin/old': 'off' },
                difference: { deprecated: [ 'plugin/old' ] }
            }
        ] as const,
        caseTitle(entry) {
            return entry.name;
        },
        test(scope) {
            const entry = scope.parameters;

            scope.assert.deepEqual(
                captureAssertionFailure(function () {
                    checkInventory(entry.rules, configInventory);
                }),
                {
                    summary: 'Rule inventory differs.',
                    actual: inventoryDifference(entry.difference),
                    expected: inventoryDifference({})
                }
            );
            return scope.assert.collect();
        }
    }),
    test('permits documented exclusions and known-only incomplete inventories', function (scope) {
        checkInventory(
            { 'plugin/old': 'error' },
            {
                ...configInventory,
                completeness: 'known-only',
                exclusions: [ { ruleId: 'plugin/old', reason: 'legacy' } ]
            }
        );
        scope.assert.throws(function () {
            checkInventory({}, { ...configInventory, catalog: { kind: 'rules', rules: [] } });
        }, { message: 'Rule inventory must not be empty.' });
        return scope.assert.collect();
    })
]);
