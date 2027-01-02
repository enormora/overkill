import { createDeterministicClock } from '@enormora/clock';
import { suite, table, test } from '@overkill-dev/test';

import { observationCase, observationError } from '../test-support/observation-lifetime.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import { createDisabledAsyncLeakMonitor } from './async-leak-diagnostics.ts';
import { caseWithAsyncLeakPolicy, completeCaseWithAsyncLeakPolicy } from './execution-async-leak-policy.ts';
import type { TestOutcome } from './run-result.ts';

const contractOutcome: TestOutcome = {
    kind: 'fail',
    failures: [ {
        kind: 'test-contract',
        code: 'pending-in-flight-task',
        actual: null,
        expected: 'observed task',
        summary: 'task pending'
    } ]
};
const outcomes: readonly (TestOutcome | null)[] = [ null, { kind: 'pass' }, contractOutcome ];

function pageCase(): TestPlanCase {
    const testCase = observationCase();
    const page = {
        bodyTarget: 'browser-document',
        dimensions: {},
        name: 'page',
        scenarios: {},
        variantId: null
    } as const;
    return { ...testCase, workId: { ...testCase.workId, runtimes: [ page ] } };
}

export const testNode = suite('case leak attribution policy', [
    table({
        title: 'handles with resource checks and ambiguous ownership',
        cases: outcomes.flatMap(function (outcome) {
            return [ false, true ].flatMap(function (includeActiveResourceLeaks) {
                return [ false, true ].map(function (ambiguous) {
                    const leaked = outcome !== null && includeActiveResourceLeaks;
                    const caseOwned = leaked && !ambiguous;
                    return { outcome, includeActiveResourceLeaks, ambiguous, leaked, caseOwned };
                });
            });
        }),
        caseTitle({ outcome, includeActiveResourceLeaks, ambiguous }) {
            return [ outcome?.kind ?? 'terminal', includeActiveResourceLeaks, ambiguous ]
                .map(String)
                .join(', ');
        },
        async test(scope) {
            const require: typeof scope.require = scope.require;

            const testCase = observationCase();
            const original = runResultFactory.build({ perTest: [ {} ] }).perTest[0];
            require.defined(original);
            const executedCase = {
                result: { ...original, outcome: scope.parameters.outcome },
                runnerErrors: [],
                durationMicroseconds: 1
            };
            const result = await caseWithAsyncLeakPolicy({
                testCase,
                executedCase,
                includeActiveResourceLeaks: scope.parameters.includeActiveResourceLeaks,
                readResourceBaseline() {
                    return [];
                },
                ambiguousResources() {
                    return scope.parameters.ambiguous ? [ 'UnitResource' ] : [];
                },
                dependencies: {
                    wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }),
                    asyncLeakMonitor: createDisabledAsyncLeakMonitor(),
                    readActiveResourceTypes() {
                        return [ 'UnitResource' ];
                    }
                }
            });
            scope.assert.equal(result.runnerErrors.length, scope.parameters.leaked ? 1 : 0);
            scope.assert.equal(
                result.executedCase.result.verdict,
                scope.parameters.caseOwned ? 'runtime-policy' : original.verdict
            );
            scope.assert.deepEqual(
                { owner: result.runnerErrors[0]?.attributedTo ?? null },
                { owner: scope.parameters.caseOwned ? testCase.id : null }
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'runs resource checks according to policy',
        cases: [ false, true ].flatMap(function (includeActiveResourceLeaks) {
            return [ false, true ].map(function (leak) {
                return { includeActiveResourceLeaks, leak };
            });
        }),
        caseTitle({ includeActiveResourceLeaks, leak }) {
            return [ includeActiveResourceLeaks, leak ].map(String).join(', ');
        },
        async test(scope) {
            const { includeActiveResourceLeaks, leak } = scope.parameters;

            let allocated = false;
            const result = await completeCaseWithAsyncLeakPolicy({
                testCase: observationCase(),
                includeActiveResourceLeaks,
                dependencies: {
                    wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }),
                    asyncLeakMonitor: createDisabledAsyncLeakMonitor(),
                    readActiveResourceTypes() {
                        return allocated ? [ 'UnitResource' ] : [];
                    }
                },
                async complete() {
                    allocated = leak;
                    return [];
                }
            });
            scope.assert.equal(result.length, includeActiveResourceLeaks && leak ? 1 : 0);
            return scope.assert.collect();
        }
    }),
    test('does not blame a page test for the handles of its browser', async function (scope) {
        const allocated: string[] = [];
        const errors = await completeCaseWithAsyncLeakPolicy({
            testCase: pageCase(),
            includeActiveResourceLeaks: true,
            dependencies: {
                wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }),
                asyncLeakMonitor: createDisabledAsyncLeakMonitor(),
                readActiveResourceTypes() {
                    return Array.from(allocated);
                }
            },
            async complete() {
                allocated.push('TCPSocketWrap');
                return [];
            }
        });
        scope.assert.deepEqual(errors, []);
        return scope.assert.collect();
    }),
    test('does not blame a page test for promises of its browser connection', async function (scope) {
        const require: typeof scope.require = scope.require;
        const { perTest } = runResultFactory.build({ perTest: [ { outcome: { kind: 'pass' } } ] });
        const [ passed ] = perTest;
        require.defined(passed);
        const { runnerErrors } = await caseWithAsyncLeakPolicy({
            testCase: pageCase(),
            executedCase: { result: passed, runnerErrors: [], durationMicroseconds: 1 },
            includeActiveResourceLeaks: true,
            readResourceBaseline() {
                return [];
            },
            ambiguousResources() {
                return [];
            },
            dependencies: {
                wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }),
                asyncLeakMonitor: {
                    ...createDisabledAsyncLeakMonitor(),
                    casePromiseLeakError: observationError
                },
                readActiveResourceTypes() {
                    return [ 'TCPSocketWrap' ];
                }
            }
        });
        scope.assert.deepEqual(runnerErrors, []);
        return scope.assert.collect();
    })
]);
