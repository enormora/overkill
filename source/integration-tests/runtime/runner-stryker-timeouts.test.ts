import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite, test, type TestScope } from '@overkill-dev/test';

import { adapterUrl, engineUrl, configUrl } from './support/stryker-fixture-modules.ts';
import { executeMutationScript } from './support/stryker-script.ts';
import { writeInstrumentedBooleanMutants } from './support/stryker-instrumented-subject.ts';
import { strykerStartupDeadlinesScript, strykerTimeoutScript } from './support/stryker-timeout-scripts.ts';

const sharedHitLimitScenarios = [ 'hit-limit', 'hit-limit-error', 'config-hit-limit', 'config-hit-limit-error' ];
const sharedInvocationTimeoutScenarios = [ 'cleanup', 'body', 'collection', 'dispose' ];
const sharedSoftTimeoutScenarios = [ 'soft', 'case-soft' ];
const isolatedScenarios = [ 'continued', 'static-hit-limit' ];

async function createTimeoutProject(cleanup: TestScope['cleanup']): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'overkill-stryker-timeout-'));
    const cwd = await realpath(directory);
    cleanup(async function removeProject() {
        await rm(cwd, { recursive: true, force: true });
    });
    return cwd;
}

function authorTimeoutSubject(scenarios: readonly string[]): string {
    if (scenarios.length === 1) {
        const initializer = scenarios.includes('static-hit-limit') ? 'export const initial=true;' : '';
        return `${initializer}export function value(){return true;}`;
    }

    const exports = Array.from(scenarios.keys(), function exportMutation(index) {
        return `export function value${index}(){return true;}`;
    });
    return exports.join('\n');
}

export const testNode = suite(
    'Stryker timeout enforcement',
    [
        test('enforces cold and pending policy startup deadlines', async function (scope) {
            const cwd = await createTimeoutProject(scope.cleanup);
            const output = await executeMutationScript(strykerStartupDeadlinesScript, [ adapterUrl ], cwd);
            scope.assert.equal(output, 'startup deadlines passed\n');
            return scope.assert.collect();
        }),
        table({
            title: 'classifies timeouts across execution boundaries',
            cases: [ 'in-process', 'supervised-process' ].flatMap(
                function executionBoundary(processModel) {
                    const cases = processModel === 'supervised-process'
                        ? [ ...isolatedScenarios, 'hard' ]
                        : [ ...isolatedScenarios, 'soft-reused' ];
                    return [
                        { processModel, scenarios: sharedHitLimitScenarios },
                        { processModel, scenarios: sharedInvocationTimeoutScenarios },
                        { processModel, scenarios: sharedSoftTimeoutScenarios },
                        ...cases.map(function isolateScenario(scenario) {
                            return { processModel, scenarios: [ scenario ] };
                        })
                    ];
                }
            ),
            caseTitle({ processModel, scenarios }) {
                return [ processModel, scenarios.join(' + ') ].join(', ');
            },
            async test(scope) {
                const { processModel, scenarios } = scope.parameters;

                const cwd = await createTimeoutProject(scope.cleanup);
                const mutants = await writeInstrumentedBooleanMutants(cwd, authorTimeoutSubject(scenarios));
                const selected = scenarios.length === 1 ? [ mutants[0] ] : mutants;
                const output = await executeMutationScript(strykerTimeoutScript, [
                    adapterUrl,
                    engineUrl,
                    configUrl,
                    JSON.stringify({ mutants: selected, scenarios }),
                    processModel,
                    import.meta.resolve('@stryker-mutator/api/test-runner')
                ], cwd);
                scope.assert.equal(output, 'timeout passed\n');
                return scope.assert.collect();
            }
        })
    ]
);
