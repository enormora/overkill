import { suite, test } from '@overkill-dev/test';

import {
    attachTestBodyResourceAttachments,
    type TestBodyResourceAttachments
} from '../packages/engine/engine.entry-point.ts';
import { createTestEngine as createEngine } from '../test-support/create-test-engine.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import {
    collectedRunCaseEntries,
    collectedRunPlanFromTestPlan,
    createRunResultFromCollectedPlan
} from './collected-run-plan.ts';
import type { CollectedRunCase, CollectedRunPlan } from './run-types.ts';

const attachments: TestBodyResourceAttachments = {
    directResources: [],
    resourceGraph: [
        {
            workload: 'independent' as const,
            dependencies: [],
            handleTransport: 'local',
            name: 'database',
            requirements: [ { kind: 'exclusive-resource', name: 'database' } ],
            scenarios: [],
            scope: 'per-case'
        }
    ],
    runtimeGraphs: [
        {
            bodyTarget: null,
            dimensions: {},
            kind: 'runtime',
            name: 'api',
            requirements: [],
            scenarioBindings: [],
            resources: [ { key: 'database', resourceName: 'database' } ]
        }
    ]
};

function collectedCasesWithAttachments(): readonly [CollectedRunCase, CollectedRunCase] {
    const engine = createEngine();
    const root = engine.createRoot({
        annotations: {},
        children: [
            engine.createTestCase({
                annotations: {},
                body: attachTestBodyResourceAttachments(function resourceAttachedBody(testScope) {
                    testScope.assert.true(true);

                    return testScope.assert.collect();
                }, attachments),
                controls: {},
                definitionLocations: [ { kind: 'unknown' } ],
                title: 'uses api'
            })
        ],
        controls: {},
        title: 'root'
    });
    const collectedPlan = collectedRunPlanFromTestPlan(engine.createTestPlan(root));
    const plannedCase = collectedPlan.files[0]?.cases[0];
    const discoveredCase = collectedPlan.discoveredFiles[0]?.cases[0];

    if (plannedCase === undefined || discoveredCase === undefined) {
        throw new Error('Expected collected cases.');
    }

    return [ plannedCase, discoveredCase ];
}

function nestedSuitePlan(): CollectedRunPlan {
    const [ fixture ] = collectedCasesWithAttachments();
    const file = 'nested.test.ts';
    function row(title: string, suites: readonly string[]): CollectedRunCase {
        const suitePath = suites.map(function entry(name) {
            return { title: name, definitionLocations: [ { kind: 'unknown' } ] as const };
        });
        const id = { file, suite: suites, title, params: null };
        const workId = { case: id, familyVariant: null, runtimes: [], workload: null };
        return { ...fixture, params: null, suitePath, title, workId };
    }

    const first = row('first', [ '__proto__', 'nested' ]);
    const second = row('second', [ '__proto__', 'nested' ]);
    const third = row('third', [ '__proto__' ]);
    return {
        root: {
            title: 'suite counts',
            annotations: { ownership: [], tags: [] },
            controls: { capture: null, duplicateExecution: null, timeoutMilliseconds: null }
        },
        defined: 3,
        discoveredFiles: [ { file, cases: [ first, second, third ] } ],
        files: [ { file, cases: [ first, third ] } ],
        orphans: [],
        family: null,
        implementations: null
    };
}

export const testNode = suite('Collected run plan', [
    test('counts discovered, planned and executed cases in every enclosing suite', function (scope) {
        const plan = nestedSuitePlan();
        const [ selected ] = collectedRunCaseEntries(plan);
        if (selected === undefined) {
            throw new Error('Expected selected work.');
        }
        const { perTest } = runResultFactory.build({
            perTest: [ { workId: selected.workId, outcome: { kind: 'pass' } } ]
        });
        const result = createRunResultFromCollectedPlan(plan, perTest, [], {
            completedAtMicroseconds: 1,
            planStatus: 'planned',
            leakDiagnostics: { activeResources: { kind: 'observed' }, promises: { kind: 'observed' } },
            processUsage: null,
            startedAtMicroseconds: 0,
            testExecutionWallTimeMicroseconds: 1
        });
        scope.assert.deepEqual(result.bySuite, {
            ['__proto__']: { discovered: 3, planned: 2, executed: 1 },
            '__proto__ > nested': { discovered: 2, planned: 1, executed: 1 }
        });
        return scope.assert.collect();
    }),
    test('collectedRunPlanFromTestPlan() carries resource attachment summaries', function (scope) {
        const [ plannedCase, discoveredCase ] = collectedCasesWithAttachments();

        scope.assert.deepEqual(plannedCase.resourceAttachments, attachments);
        scope.assert.deepEqual(discoveredCase.resourceAttachments, attachments);

        return scope.assert.collect();
    })
]);
