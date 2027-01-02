import { table, suite, test } from '@overkill-dev/test';
import type { ESLint } from 'eslint';

import { eslintTypeScriptParser as parser } from '../test-support/eslint-typescript-parser.ts';

import {
    configDefinition,
    emptyConfigProject,
    executeConfigNode,
    parserMessageFixture
} from '../test-support/eslint-config.ts';
import { executePropertyNode, propertyExecutionDefaults } from '../test-support/property-execution.ts';
import { gen } from '../packages/property/property.entry-point.ts';
import {
    defineConfigTests,
    type ConfigGeneration,
    type ConfigInput
} from '../packages/eslint-test/eslint-test.entry-point.ts';

const generation: ConfigGeneration<'basic'> = {
    title: 'candidate',
    configs: 'all',
    project: emptyConfigProject,
    generator: {
        kind: 'custom',
        input: gen.constant(null).map(function input(): ConfigInput {
            return { filename: 'file.js', code: 'const =', files: {} };
        })
    },
    contracts: [ { kind: 'crash-freedom' } ]
};
const propertyRequest = {
    ...propertyExecutionDefaults,
    policy: { ...propertyExecutionDefaults.policy, newTrials: 1 }
};

const parserIdentity = defineConfigTests({
    ...configDefinition([ { files: [ '**/*.ts' ], languageOptions: { parser } } ]),
    files: [
        {
            title: 'parser',
            configs: 'all',
            filename: 'file.ts',
            expect: {
                kind: 'included',
                rules: {},
                ruleMatch: 'subset',
                languageOptions: { parser },
                settings: {}
            }
        }
    ]
})
    .checks();

type LazyRulePlugin = { readonly plugin: ESLint.Plugin; readonly finishCollection: () => void; };

function lazyRulePlugin(): LazyRulePlugin {
    let isCollecting = true;
    return {
        plugin: {
            rules: {
                get lazy() {
                    if (!isCollecting) {
                        throw new Error('Loaded a rule after collection.');
                    }
                    return {
                        meta: { schema: [] },
                        create() {
                            return {};
                        }
                    };
                }
            }
        },
        finishCollection() {
            isCollecting = false;
        }
    };
}

const lazyRules = lazyRulePlugin();
const lazyRuleDefinitions = defineConfigTests({
    ...configDefinition([
        { plugins: { lazy: lazyRules.plugin }, rules: { 'lazy/lazy': 'error' } },
        { plugins: { lazy: lazyRules.plugin } }
    ]),
    inventories: [ {
        title: 'catalog',
        configs: 'all',
        catalog: { kind: 'plugin', namespace: 'lazy', rules: lazyRules.plugin.rules ?? {} },
        target: { kind: 'declared' },
        completeness: 'all',
        deprecated: 'allow',
        exclusions: []
    } ],
    files: [ {
        title: 'effective rules',
        configs: 'all',
        filename: 'file.js',
        expect: {
            kind: 'included',
            rules: { 'lazy/lazy': 'error' },
            ruleMatch: 'exact',
            languageOptions: {},
            settings: {}
        }
    } ],
    fixtures: [ {
        title: 'fixture',
        configs: 'all',
        source: { kind: 'inline', filename: 'file.js', code: 'value;' },
        expect: { kind: 'lint', diagnostics: { kind: 'clean' } }
    } ],
    generation: [ { ...generation, generator: { kind: 'syntax', syntax: 'javascript', filename: 'file.js' } } ]
});
const lazyRuleSuites = {
    checks: lazyRuleDefinitions.checks(),
    fixtures: lazyRuleDefinitions.fixtures(),
    properties: lazyRuleDefinitions.properties()
};

export const testNode = suite('config project capabilities', [
    test('loads lazy plugin rules during collection', async function (scope) {
        lazyRules.finishCollection();
        const checks = await executeConfigNode(lazyRuleSuites.checks);
        const fixtures = await executeConfigNode(lazyRuleSuites.fixtures);
        const properties = await executePropertyNode(lazyRuleSuites.properties, propertyRequest);
        scope.assert.deepEqual(
            [ checks.summary.passed, fixtures.summary.passed, properties.summary.passed ],
            [ 2, 1, 1 ]
        );
        return scope.assert.collect();
    }),
    test('compares supplied parser identity without cloning plugin objects', async function (scope) {
        const result = await executeConfigNode(parserIdentity);
        scope.assert.equal(result.summary.passed, 1);
        return scope.assert.collect();
    }),
    table({
        title: 'unusable inputs exhaust generation inconclusively',
        cases: [ false, true ],
        caseTitle: String,
        async test(scope) {
            const ignored = scope.parameters;

            const definitions = defineConfigTests({
                ...configDefinition(ignored ? [ { ignores: [ '**/file.js' ] } ] : []),
                generation: [ generation ]
            });
            const result = await executePropertyNode(definitions.properties(), propertyRequest);
            scope.assert.deepEqual(
                [ result.summary.inconclusive, result.summary.failed, result.summary.passed ],
                [ 1, 0, 0 ]
            );
            return scope.assert.collect();
        }
    }),
    test('type-aware configs without a loaded project fail instead of discarding inputs', async function (scope) {
        const definitions = defineConfigTests({
            ...configDefinition([ {
                files: [ '**/*.js' ],
                languageOptions: { parser, parserOptions: { project: './missing-tsconfig.json' } }
            } ]),
            fixtures: [
                parserMessageFixture(
                    'file.js',
                    'Type-aware configs need a project from loadTypeScriptProject(...).'
                )
            ],
            generation: [ generation ]
        });
        const properties = await executePropertyNode(definitions.properties(), propertyRequest);
        const fixtures = await executeConfigNode(definitions.fixtures());
        scope.assert.deepEqual([ properties.summary.failed, properties.summary.inconclusive ], [ 1, 0 ]);
        scope.assert.equal(fixtures.summary.passed, 1);
        return scope.assert.collect();
    }),
    test('reads authored file seeds and excludes deliberate parser failures', async function (scope) {
        const definitions = defineConfigTests({
            ...configDefinition([]),
            project: { ...emptyConfigProject, files: { 'file.js': 'var value = 1;' } },
            fixtures: [
                {
                    title: 'seed',
                    configs: 'all',
                    source: { kind: 'file', filename: 'file.js' },
                    expect: { kind: 'lint', diagnostics: { kind: 'clean' } }
                },
                {
                    title: 'parser failure',
                    configs: 'all',
                    source: { kind: 'inline', filename: 'file.js', code: 'const =' },
                    expect: { kind: 'lint', diagnostics: { kind: 'parse-failure', message: /Unexpected token/u } }
                }
            ],
            generation: [ { ...generation, generator: { kind: 'syntax', syntax: 'javascript', filename: 'file.js' } } ]
        });
        const result = await executePropertyNode(definitions.properties(), propertyRequest);
        scope.assert.equal(result.summary.passed, 1);
        return scope.assert.collect();
    })
]);
