import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test } from '@overkill-dev/test';

import { createTestEngine as createEngine } from '../test-support/create-test-engine.ts';
import { defineFixedReporter } from '../test-support/reporter-definition.ts';
import type { TestCase } from '../test-backbone/test-node.ts';
import type { TestPlan } from '../test-backbone/test-plan.ts';
import type { Engine } from './engine.ts';
import type { RealTimeReporter, ReporterEvent } from './reporter.ts';
import type { RunResult } from './run-result.ts';

type ReporterSignal = {
    readonly notify: () => void;
    readonly promise: Promise<void>;
};

type PlanOrderedConcurrentScenario = {
    readonly events: readonly ReporterEvent[];
    readonly releaseFirst: ReporterSignal;
    readonly reporter: RealTimeReporter;
    readonly secondEnded: ReporterSignal;
    readonly testPlan: TestPlan;
};

type ReporterSerializationScenario = {
    readonly endEntered: ReporterSignal;
    readonly maximumActiveEndReports: () => number;
    readonly releaseEnd: ReporterSignal;
    readonly reporter: RealTimeReporter;
    readonly testPlan: TestPlan;
};

type LimitedConcurrencyState = {
    readonly finish: () => void;
    readonly maximumActiveCases: () => number;
    readonly start: (title: string, signals: LimitedConcurrencySignals) => void;
    readonly startedCases: () => readonly string[];
};

type LimitedConcurrencySignals = {
    readonly initialCasesStarted: ReporterSignal;
    readonly releaseFirst: ReporterSignal;
    readonly releaseRemaining: ReporterSignal;
    readonly thirdCaseStarted: ReporterSignal;
};

type LimitedConcurrencyScenario = LimitedConcurrencySignals & {
    readonly admitThird: () => Promise<void>;
    readonly execution: Promise<RunResult>;
    readonly finish: () => Promise<RunResult>;
    readonly state: LimitedConcurrencyState;
};

function notifyUnsetSignal(): void {
    return undefined;
}

function createReporterSignal(): ReporterSignal {
    let notify: () => void = notifyUnsetSignal;
    const promise = new Promise<void>(function resolveOnNotify(resolve) {
        notify = resolve;
    });

    return { notify, promise };
}

function eventCaseTitles(events: readonly ReporterEvent[], kind: 'test-end' | 'test-start'): readonly string[] {
    return events.flatMap(function toMatchingCaseTitle(event) {
        return event.kind === kind ? event.case.title : [];
    });
}

function createPassingCase(engine: Engine, title: string): TestCase {
    return engine.createTestCase({
        definitionLocations: [ { kind: 'unknown' as const } ],
        body(testScope) {
            testScope.assert.true(true, { message: `${title} passes` });
            return testScope.assert.collect();
        },
        annotations: {},
        controls: {},
        title
    });
}

function createPlanOrderedConcurrentScenario(engine: Engine): PlanOrderedConcurrentScenario {
    const secondEnded = createReporterSignal();
    const releaseFirst = createReporterSignal();
    const events: ReporterEvent[] = [];
    const reporter: RealTimeReporter = {
        dispose: null,
        kind: 'real-time',
        name: 'observer',
        onEvent(event) {
            events.push(event);

            if (event.kind === 'test-end' && event.case.title === 'second') {
                secondEnded.notify();
            }
        },
        onFinish: null,
        sinks: []
    };
    const testPlan = engine.createTestPlan(
        engine.createRoot({
            children: [
                engine.createTestCase({
                    definitionLocations: [ { kind: 'unknown' as const } ],
                    async body(testScope) {
                        await releaseFirst.promise;
                        testScope.assert.true(true, { message: 'first passes' });
                        return testScope.assert.collect();
                    },
                    annotations: {},
                    controls: {},
                    title: 'first'
                }),
                createPassingCase(engine, 'second')
            ],
            annotations: {},
            controls: {},
            title: 'root'
        })
    );

    return { events, releaseFirst, reporter, secondEnded, testPlan };
}

async function executeConcurrentTestPlan(
    engine: Engine,
    testPlan: TestPlan,
    reporter: RealTimeReporter
): Promise<RunResult> {
    return await engine.execute(testPlan, {
        debug: { mode: 'off' },
        retryPolicy: null,
        execution: { maxConcurrency: 'unlimited', mode: 'concurrent-in-process' },
        reporters: [ defineFixedReporter(reporter) ],
        runFacts: {},
        startedAt: '2026-07-15T00:00:00.000Z'
    });
}

function createReporterSerializationScenario(engine: Engine): ReporterSerializationScenario {
    const endEntered = createReporterSignal();
    const releaseEnd = createReporterSignal();
    let activeEndReports = 0;
    let maximumActiveEndReports = 0;
    const reporter: RealTimeReporter = {
        dispose: null,
        kind: 'real-time',
        name: 'observer',
        async onEvent(event) {
            if (event.kind !== 'test-end') {
                return;
            }

            activeEndReports += 1;
            maximumActiveEndReports = Math.max(maximumActiveEndReports, activeEndReports);
            endEntered.notify();
            await releaseEnd.promise;
            activeEndReports -= 1;
        },
        onFinish: null,
        sinks: []
    };
    const testPlan = engine.createTestPlan(
        engine.createRoot({
            children: [
                createPassingCase(engine, 'first'),
                createPassingCase(engine, 'second')
            ],
            annotations: {},
            controls: {},
            title: 'root'
        })
    );

    return {
        endEntered,
        maximumActiveEndReports() {
            return maximumActiveEndReports;
        },
        releaseEnd,
        reporter,
        testPlan
    };
}

function createLimitedConcurrencyState(): LimitedConcurrencyState {
    let activeCases = 0;
    let maximumActiveCases = 0;
    const startedCases: string[] = [];

    return {
        finish() {
            activeCases -= 1;
        },
        maximumActiveCases() {
            return maximumActiveCases;
        },
        start(title, signals) {
            activeCases += 1;
            maximumActiveCases = Math.max(maximumActiveCases, activeCases);
            startedCases.push(title);

            if (startedCases.length === 2) {
                signals.initialCasesStarted.notify();
            }

            if (title === 'third') {
                signals.thirdCaseStarted.notify();
            }
        },
        startedCases() {
            return Array.from(startedCases);
        }
    };
}

function createLimitedCase(
    engine: Engine,
    title: string,
    state: LimitedConcurrencyState,
    signals: LimitedConcurrencySignals
): TestCase {
    return engine.createTestCase({
        definitionLocations: [ { kind: 'unknown' as const } ],
        async body(testScope) {
            state.start(title, signals);
            const release = title === 'first' ? signals.releaseFirst : signals.releaseRemaining;

            await release.promise;
            state.finish();
            testScope.assert.true(true);

            return testScope.assert.collect();
        },
        annotations: {},
        controls: {},
        title
    });
}

function createLimitedConcurrencyScenario(): LimitedConcurrencyScenario {
    const engine = createEngine();
    const signals: LimitedConcurrencySignals = {
        initialCasesStarted: createReporterSignal(),
        releaseFirst: createReporterSignal(),
        releaseRemaining: createReporterSignal(),
        thirdCaseStarted: createReporterSignal()
    };
    const state = createLimitedConcurrencyState();
    const cases = [ 'first', 'second', 'third' ].map(function createCase(title) {
        return createLimitedCase(engine, title, state, signals);
    });
    const testPlan = engine.createTestPlan(engine.createRoot({
        children: cases,
        annotations: {},
        controls: {},
        title: 'root'
    }));
    const execution = engine.execute(testPlan, {
        debug: { mode: 'off' },
        retryPolicy: null,
        execution: { maxConcurrency: 2, mode: 'concurrent-in-process' },
        reporters: [],
        runFacts: {},
        startedAt: '2026-07-15T00:00:00.000Z'
    });

    return {
        ...signals,
        async admitThird() {
            signals.releaseFirst.notify();
            await signals.thirdCaseStarted.promise;
        },
        execution,
        async finish() {
            signals.releaseRemaining.notify();
            return await execution;
        },
        state
    };
}

const assertLimitedResult = defineCompositeAssertion({
    name: 'limited result',
    assert(check, result: RunResult) {
        return check.group([
            check.deepEqual(result.runnerErrors, []),
            check.deepEqual(
                result.perTest.map(function toTitle(testResult) {
                    return testResult.id.title;
                }),
                [ 'first', 'second', 'third' ]
            )
        ]);
    }
});

async function executeFatalLimitedPlan(recordStart: (title: string) => void): Promise<RunResult> {
    const engine = createEngine();
    const cases = [ 'first', 'second' ].map(function createFatalCase(title) {
        return engine.createTestCase({
            definitionLocations: [ { kind: 'unknown' as const } ],
            body(testScope) {
                recordStart(title);

                if (title === 'first') {
                    process.emit('unhandledRejection', new Error('fatal case'), Promise.resolve());
                }

                testScope.assert.true(true);
                return testScope.assert.collect();
            },
            annotations: {},
            controls: {},
            title
        });
    });
    const testPlan = engine.createTestPlan(engine.createRoot({
        children: cases,
        annotations: {},
        controls: {},
        title: 'root'
    }));

    return await engine.execute(testPlan, {
        debug: { mode: 'off' },
        retryPolicy: null,
        execution: { maxConcurrency: 1, mode: 'concurrent-in-process' },
        reporters: [],
        runFacts: {},
        startedAt: '2026-07-15T00:00:00.000Z'
    });
}

export const testNode = suite('Concurrent execution reporting', [
    test(
        'runs concurrent in-process cases with plan-ordered starts and results',
        async function (scope) {
            const engine = createEngine();
            const scenario = createPlanOrderedConcurrentScenario(engine);
            const execution = executeConcurrentTestPlan(engine, scenario.testPlan, scenario.reporter);
            await scenario.secondEnded.promise;
            scenario.releaseFirst.notify();
            const result = await execution;

            scope.assert.deepEqual(eventCaseTitles(scenario.events, 'test-start'), [ 'first', 'second' ]);
            scope.assert.deepEqual(eventCaseTitles(scenario.events, 'test-end'), [ 'second', 'first' ]);
            scope.assert.deepEqual(
                result.perTest.map(function toCaseName(testResult) {
                    return testResult.id.title;
                }),
                [ 'first', 'second' ]
            );

            return scope.assert.collect();
        }
    ),
    test('serializes reporter callbacks during concurrent execution', async function (scope) {
        const engine = createEngine();
        const scenario = createReporterSerializationScenario(engine);
        const execution = executeConcurrentTestPlan(engine, scenario.testPlan, scenario.reporter);
        await scenario.endEntered.promise;
        await Promise.resolve();
        scenario.releaseEnd.notify();
        await execution;

        scope.assert.equal(scenario.maximumActiveEndReports(), 1);

        return scope.assert.collect();
    }),
    test('admits concurrent cases through a sliding limit', async function (scope) {
        const scenario = createLimitedConcurrencyScenario();

        await scenario.initialCasesStarted.promise;
        scope.assert.deepEqual(scenario.state.startedCases(), [ 'first', 'second' ]);
        await scenario.admitThird();
        scope.assert.deepEqual(scenario.state.startedCases(), [ 'first', 'second', 'third' ]);
        const result = await scenario.finish();

        scope.assert.equal(scenario.state.maximumActiveCases(), 2);
        scope.assert(assertLimitedResult, result);

        return scope.assert.collect();
    }),
    test('does not start queued cases after a fatal error', async function (scope) {
        const startedCases: string[] = [];
        const result = await executeFatalLimitedPlan(function recordStart(title) {
            startedCases.push(title);
        });

        scope.assert.deepEqual(startedCases, [ 'first' ]);
        scope.assert.equal(result.runnerErrors[0]?.subtype, 'unhandled-rejection');
        scope.assert.equal(result.perTest.length, 1);

        return scope.assert.collect();
    })
]);
