import { suite, test } from '@overkill-dev/test';
import type { Engine } from '../engine/engine.ts';
import type { RunResult } from '../engine/run-result.ts';
import {
    defineRuntime,
    defineRuntimeMatrix,
    type RuntimeGraph
} from '../packages/resources/resources.entry-point.ts';
import { withRuntime } from '../packages/test/resources.entry-point.ts';
import type { TestPlan } from '../test-backbone/test-plan.ts';
import { createRecordingPage } from '../test-support/recording-page.ts';
import { createTestEngine } from '../test-support/create-test-engine.ts';
import { resourceLifecycleBoundaryUseCounts } from './resource-lifecycle-boundaries.ts';
import { createResourceLifecycleSession } from './resource-lifecycle.ts';

const metadata = { annotations: {}, controls: {}, definitionLocations: [ { kind: 'unknown' } ] } as const;

type PlanRequest = {
    readonly runtime: RuntimeGraph;
    readonly titles: readonly string[];
    readonly expandRuntimes: boolean;
    readonly onHostBody: () => void;
};

function createPlan(engine: Engine, request: PlanRequest): TestPlan {
    const root = engine.createRoot({
        ...metadata,
        title: 'page tests',
        children: request.titles.map(function createPageTest(title) {
            return engine.createTestCase({
                ...metadata,
                title,
                body: withRuntime(request.runtime, function runBody(scope) {
                    request.onHostBody();
                    scope.assert.equal(1, 1);
                    return scope.assert.collect();
                })
            });
        })
    });
    return engine.createTestPlan(root, {
        runtimeMatrices: request.expandRuntimes,
        benchmarkCalibration: false,
        property: null
    });
}

async function runPlan(request: PlanRequest): Promise<RunResult> {
    const engine = createTestEngine();
    const plan = createPlan(engine, request);
    const session = createResourceLifecycleSession({
        testCases: plan.cases,
        boundaryUseCounts: resourceLifecycleBoundaryUseCounts(plan.cases),
        caseDisposalScopes: new Set([ 'per-case', 'shared-per-worker' ]),
        projectedResources: { resources: [] },
        timing: null
    });
    return await engine.execute(plan, {
        debug: { mode: 'off' },
        execution: { mode: 'serial-in-process' },
        reporters: [],
        retryPolicy: null,
        runFacts: {},
        runtimePolicy: session.runtimePolicy,
        startedAt: '2026-11-15T00:00:00.000Z'
    });
}

function ignoreHostBody(): void {
    return undefined;
}

export const testNode = suite('Document dispatch', [
    test('runs tests in a page of their own and shares the browser', async function (scope) {
        const page = createRecordingPage();
        await runPlan({
            runtime: page.runtime,
            titles: [ 'first', 'second' ],
            expandRuntimes: true,
            onHostBody: ignoreHostBody
        });
        scope.assert.deepEqual(page.events, [
            'browser started',
            'page opened',
            'first ran in page',
            'page closed',
            'page opened',
            'second ran in page',
            'page closed',
            'browser closed'
        ]);
        return scope.assert.collect();
    }),
    test('never runs a page body on the host', async function (scope) {
        let hostBodies = 0;
        await runPlan({
            runtime: createRecordingPage().runtime,
            titles: [ 'first' ],
            expandRuntimes: true,
            onHostBody() {
                hostBodies += 1;
            }
        });
        scope.assert.equal(hostBodies, 0);
        return scope.assert.collect();
    }),
    test('opens a page only for the matrix variants that provide one', async function (scope) {
        const page = createRecordingPage();
        const plain = defineRuntime({ name: 'plain', dimensions: { place: 'host' }, requirements: [], resources: {} });
        const places: string[] = [];
        await runPlan({
            runtime: defineRuntimeMatrix({ name: 'places', variants: { page: page.runtime, plain } }),
            titles: [ 'portable' ],
            expandRuntimes: true,
            onHostBody() {
                places.push('ran on host');
            }
        });
        places.push(...page.events.filter(function ranInPage(event) {
            return event.endsWith('ran in page');
        }));
        scope.assert.deepEqual(places, [ 'ran on host', 'portable ran in page' ]);
        return scope.assert.collect();
    }),
    test('does not claim that a page was checked for leaks', async function (scope) {
        const result = await runPlan({
            runtime: createRecordingPage().runtime,
            titles: [ 'first' ],
            expandRuntimes: true,
            onHostBody: ignoreHostBody
        });
        scope.assert.deepEqual(result.leakDiagnostics, {
            activeResources: { kind: 'unavailable', reason: 'A browser page cannot list its active resources.' },
            promises: { kind: 'unavailable', reason: 'A browser page cannot observe pending promises.' }
        });
        return scope.assert.collect();
    }),
    test('refuses to run a page test whose runtimes were not expanded', async function (scope) {
        const result = await runPlan({
            runtime: createRecordingPage().runtime,
            titles: [ 'first' ],
            expandRuntimes: false,
            onHostBody: ignoreHostBody
        });
        scope.assert.deepEqual(
            result.runnerErrors.map(function errorMessage(error) {
                return error.message;
            }),
            [
                'Runtime "page" runs test bodies in a browser document. ' +
                'Expand the runtimes of the test plan before running it.'
            ]
        );
        return scope.assert.collect();
    })
]);
