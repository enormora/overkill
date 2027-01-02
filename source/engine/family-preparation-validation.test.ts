import { table, suite, test } from '@overkill-dev/test';
import { captureRejectedError } from '../test-support/captured-error.ts';

import { createTestEngine } from '../test-support/create-test-engine.ts';
import {
    attachTestBodyResourceAttachments,
    defineTestFamily,
    type FamilyBackend,
    type FamilyPreparation,
    type FamilyPreparationInput,
    type TestFamily,
    stampTestNodeFamily,
    type Engine,
    type FamilyExecuteOptions,
    type TestPlan
} from '../packages/engine/engine.entry-point.ts';

const { signal } = new AbortController();
const projectRoot = '/project';
const options: FamilyExecuteOptions = {
    debug: { mode: 'off' },
    signal,
    execution: { mode: 'serial-in-process' },
    retryPolicy: null,
    reporters: [],
    runFacts: {},
    startedAt: '2026-01-01T00:00:00.000Z'
};
const nodeOptions = { definitionLocations: [ { kind: 'unknown' } ] as const, annotations: {}, controls: {} };

type AuthoredPolicy = 'browser' | 'capture' | 'foreign' | 'ordinary' | 'resources';

function analysisBody(): never {
    throw new Error('Analysis should not execute this body.');
}

function resourceBody(): Parameters<Engine['createTestCase']>[0]['body'] {
    return attachTestBodyResourceAttachments(analysisBody.bind(null), {
        directResources: [ { key: 'scratch', resourceName: 'scratch' } ],
        resourceGraph: [ {
            workload: 'independent',
            dependencies: [],
            handleTransport: 'local',
            name: 'scratch',
            requirements: [],
            scenarios: [],
            scope: 'per-case'
        } ],
        runtimeGraphs: []
    });
}

function browserBody(): Parameters<Engine['createTestCase']>[0]['body'] {
    return attachTestBodyResourceAttachments(analysisBody.bind(null), {
        directResources: [],
        resourceGraph: [],
        runtimeGraphs: [ {
            bodyTarget: 'host',
            dimensions: {},
            name: 'browser',
            requirements: [],
            resources: [ { key: 'page', resourceName: 'page' } ],
            scenarioBindings: []
        } ]
    });
}

function authoredBody(policy: AuthoredPolicy): Parameters<Engine['createTestCase']>[0]['body'] {
    if (policy === 'browser') {
        return browserBody();
    }
    return policy === 'resources' ? resourceBody() : analysisBody;
}

function plan(engine: Engine, policy: AuthoredPolicy): TestPlan {
    const testCase = engine.createTestCase({
        ...nodeOptions,
        title: 'check',
        controls: policy === 'capture' ? { capture: 'live' } : {},
        body: authoredBody(policy)
    });
    if (policy === 'foreign') {
        stampTestNodeFamily(testCase, '@example/foreign');
    }
    return engine.createTestPlan(engine.createRoot({ ...nodeOptions, title: 'root', children: [ testCase ] }));
}

async function prepareRuntime(input: FamilyPreparationInput<null>): Promise<FamilyPreparation> {
    const { testPlan } = input;
    return {
        testPlan,
        facts: null,
        async collect() {
            return { kind: 'runtime', facts: null };
        },
        async dispose() {
            return undefined;
        }
    };
}

function defineAnalysis(prepare: FamilyBackend<null>['prepare']): TestFamily<null> {
    return defineTestFamily({
        id: '@example/validation',
        version: '1',
        module: null,
        features: { execution: 'analysis', processModels: [ 'in-process' ], profileOptions: [] },
        parseSettings() {
            return null;
        },
        async load() {
            return { prepare };
        }
    });
}

function runtimeFamily(): TestFamily<null> {
    return defineTestFamily({
        ...defineAnalysis(prepareRuntime),
        features: { execution: 'runtime', processModels: [ 'in-process' ], profileOptions: [] }
    });
}

export const testNode = suite('family preparation validation', [
    test('rejects analysis collections that lose their execution callback', async function (scope) {
        const engine = createTestEngine();
        const testFamily = defineAnalysis(async function prepareMalformedCollection(input) {
            return {
                ...await prepareRuntime(input),
                async collect() {
                    const collection = {
                        kind: 'analysis' as const,
                        facts: null,
                        async execute() {
                            return undefined;
                        }
                    };
                    Reflect.deleteProperty(collection, 'execute');
                    return collection;
                }
            };
        });
        await using prepared = await engine.prepareFamily({
            testPlan: plan(engine, 'ordinary'),
            testFamily,
            settings: null,
            projectRoot,
            signal
        });
        await scope.assert.rejects(async function collectWithoutExecutor() {
            await prepared.collect({ workIds: [ prepared.testPlan.cases[0].workId ], signal });
        }, { message: 'Analysis collection requires an execute callback.' });
        return scope.assert.collect();
    }),
    table({
        title: 'rejects unsupported policies',
        cases: [
            { policy: 'capture', message: 'check: The selected family does not support capture.' },
            {
                policy: 'foreign',
                message: 'check: Case requires test family "@example/foreign", not "@example/validation".'
            },
            { policy: 'resources', message: 'check: The selected family does not support resources.' }
        ] as const,
        caseTitle(parameters) {
            return parameters.policy;
        },
        async test(scope) {
            const { policy, message } = scope.parameters;
            const engine = createTestEngine();
            const testFamily = defineAnalysis(prepareRuntime);
            const testPlan = plan(engine, policy);
            await scope.assert.rejects(async function () {
                await engine.prepareFamily({ testPlan, testFamily, settings: null, projectRoot, signal });
            }, { message });
            return scope.assert.collect();
        }
    }),
    test('rejects browser runtimes in imported families that support resources', async function (scope) {
        const engine = createTestEngine();
        const testFamily = defineTestFamily({
            ...defineAnalysis(prepareRuntime),
            features: { execution: 'runtime', processModels: [ 'in-process' ], profileOptions: [ 'resources' ] }
        });
        await scope.assert.rejects(async function prepareBrowserTest() {
            await engine.prepareFamily({
                testPlan: plan(engine, 'browser'),
                testFamily,
                settings: null,
                projectRoot,
                signal
            });
        }, {
            name: 'TypeError',
            message: 'check: Runtime "browser" uses a browser. ' +
                'Tests that use a browser need the "integration" test family, not "@example/validation".'
        });
        return scope.assert.collect();
    }),
    test('rejects forged settings bindings before backend preparation', async function (scope) {
        const engine = createTestEngine();
        const testFamily = defineAnalysis(prepareRuntime);
        const request = {
            testPlan: plan(engine, 'ordinary'),
            testFamily,
            settings: null,
            projectRoot,
            signal,
            binding: { testFamily, settings: null, prepare: prepareRuntime }
        };
        await scope.assert.rejects(async function forgedBinding() {
            await Reflect.apply(engine.prepareFamily, engine, [ request ]);
        }, { message: 'Preparation requires engine-issued family settings for the selected definition.' });
        return scope.assert.collect();
    }),
    test('rejects a plan from a different engine', async function (scope) {
        const engine = createTestEngine();
        const testPlan = plan(createTestEngine(), 'ordinary');
        await scope.assert.rejects(async function () {
            await engine.prepareFamily({
                testPlan,
                testFamily: defineAnalysis(prepareRuntime),
                settings: null,
                projectRoot,
                signal
            });
        }, { message: 'Preparation requires a defined family, absolute project root, and engine-created plan.' });
        return scope.assert.collect();
    }),
    test('rejects families requiring process supervision', async function (scope) {
        const engine = createTestEngine();
        const testFamily = defineTestFamily({
            ...defineAnalysis(prepareRuntime),
            features: { execution: 'analysis', processModels: [ 'supervised-process' ], profileOptions: [] }
        });
        await scope.assert.rejects(async function () {
            await engine.prepareFamily({
                testPlan: plan(engine, 'ordinary'),
                testFamily,
                settings: null,
                projectRoot,
                signal
            });
        }, { message: 'The selected family does not support direct in-process execution.' });
        return scope.assert.collect();
    }),
    test('rejects duplicate variant keys during expansion', async function (scope) {
        const engine = createTestEngine();
        const testFamily = defineAnalysis(async function (input) {
            return await prepareRuntime({
                ...input,
                testPlan: input.expandVariants([ { key: 'same', facts: 1 }, { key: 'same', facts: 2 } ])
            });
        });
        await scope.assert.rejects(async function () {
            await engine.prepareFamily({
                testPlan: plan(engine, 'ordinary'),
                testFamily,
                settings: null,
                projectRoot,
                signal
            });
        }, { message: 'Family variants require unique nonempty keys.' });
        return scope.assert.collect();
    }),
    test('rejects backend replacement plans and disposes the rejected preparation', async function (scope) {
        const engine = createTestEngine();
        const disposed: string[] = [];
        const testFamily = defineAnalysis(async function (input) {
            return {
                ...await prepareRuntime(input),
                testPlan: { ...input.testPlan },
                async dispose() {
                    disposed.push('disposed');
                }
            };
        });
        await scope.assert.rejects(async function () {
            await engine.prepareFamily({
                testPlan: plan(engine, 'ordinary'),
                testFamily,
                settings: null,
                projectRoot,
                signal
            });
        }, { message: 'Backend preparation returned a plan the engine did not issue.' });
        scope.assert.deepEqual(disposed, [ 'disposed' ]);
        return scope.assert.collect();
    }),
    test('rejects a collection with a different execution kind', async function (scope) {
        const engine = createTestEngine();
        const testPlan = plan(engine, 'ordinary');
        await using prepared = await engine.prepareFamily({
            testPlan,
            testFamily: defineAnalysis(prepareRuntime),
            settings: null,
            projectRoot,
            signal
        });
        const collectionError = await captureRejectedError(async function () {
            await prepared.collect({ workIds: [ testPlan.cases[0].workId ], signal });
        });
        scope.assert.equal(collectionError?.message, 'Family collection kind does not match its definition.');
        return scope.assert.collect();
    }),
    test('rejects foreign collections and unsupported retry policy', async function (scope) {
        const engine = createTestEngine();
        const testPlan = plan(engine, 'ordinary');
        await using prepared = await engine.prepareFamily({
            testPlan,
            testFamily: runtimeFamily(),
            settings: null,
            projectRoot,
            signal
        });
        const collected = await prepared.collect({ workIds: [ testPlan.cases[0].workId ], signal });
        await scope.assert.rejects(async function () {
            await createTestEngine().execute(collected, options);
        }, { message: 'Expected a collected family run from this engine.' });
        await scope.assert.rejects(async function () {
            await engine.execute(collected, { ...options, retryPolicy: { maxAttempts: 2 } });
        }, { message: 'The selected family does not support retries.' });
        return scope.assert.collect();
    }),
    test('rejects a JavaScript call that omits collected execution options', async function (scope) {
        const engine = createTestEngine();
        const testPlan = plan(engine, 'ordinary');
        await using prepared = await engine.prepareFamily({
            testPlan,
            testFamily: runtimeFamily(),
            settings: null,
            projectRoot,
            signal
        });
        const collected = await prepared.collect({ workIds: [ testPlan.cases[0].workId ], signal });
        await scope.assert.rejects(async function () {
            await Reflect.apply(engine.execute, engine, [ collected ]);
        }, { message: 'Collected family execution requires an AbortSignal.' });
        return scope.assert.collect();
    }),
    test('rejects a runtime plan with an explicit optional family requirement', async function (scope) {
        const engine = createTestEngine();
        await scope.assert.rejects(async function () {
            await engine.execute(plan(engine, 'foreign'));
        }, { message: 'Case requires explicit preparation for family "@example/foreign".' });
        return scope.assert.collect();
    })
]);
