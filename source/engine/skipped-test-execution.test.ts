import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test } from '@overkill-dev/test';

import { createTestEngine as createEngine } from '../test-support/create-test-engine.ts';
import { defineReporter, type DefinedReporter, type ReporterEvent } from '../packages/engine/engine.entry-point.ts';
import type { TestRuntimePolicy } from '../test-backbone/case-execution-context.ts';
import type { Engine } from './engine.ts';
import type { RunResult } from './run-result.ts';

type LifecycleRecorder = {
    readonly events: () => readonly ReporterEvent['kind'][];
    readonly reporter: DefinedReporter;
};

type RuntimePolicyProbe = {
    readonly caseErrorReads: () => number;
    readonly caseRuns: () => number;
    readonly runtimePolicy: TestRuntimePolicy;
};

const epochStart = '1970-01-01T00:00:00.000Z';

function createLifecycleRecorder(): LifecycleRecorder {
    const events: ReporterEvent['kind'][] = [];
    const reporter = defineReporter(function skippedLifecycleReporter() {
        return {
            dispose: null,
            kind: 'real-time' as const,
            name: 'skipped lifecycle',
            onEvent(event: ReporterEvent) {
                events.push(event.kind);
            },
            onFinish: null,
            sinks: []
        };
    });

    return {
        events() {
            return events;
        },
        reporter
    };
}

function createRuntimePolicyProbe(): RuntimePolicyProbe {
    let caseErrorReads = 0;
    let caseRuns = 0;

    return {
        caseErrorReads() {
            return caseErrorReads;
        },
        caseRuns() {
            return caseRuns;
        },
        runtimePolicy: {
            resourceChecks() {
                return [];
            },
            resourceVersions() {
                return [];
            },
            async prepareAttempt() {
                return undefined;
            },
            async completeCase() {
                return undefined;
            },
            async runAttempt<Value>(_testCase: unknown, _attempt: unknown, run: () => Promise<Value>): Promise<Value> {
                caseRuns += 1;

                return await run();
            },
            async runLoad<Value>(run: () => Promise<Value>): Promise<Value> {
                return await run();
            },
            takeAttemptErrors() {
                caseErrorReads += 1;

                return [];
            },
            takePendingRunErrors() {
                return [];
            },
            takeRunErrors() {
                return [];
            }
        }
    };
}

function createSkippedExecutionPlan(engine: Engine): ReturnType<Engine['createTestPlan']> {
    const skippedCase = engine.createSkippedTestCase({
        annotations: { tags: [ 'platform' ] },
        controls: {},
        definitionLocations: [ { kind: 'unknown' as const } ],
        reason: 'unsupported platform',
        title: 'conditional'
    });

    return engine.createTestPlan(engine.createRoot({
        children: [
            engine.createSuite({
                annotations: {},
                children: [ skippedCase ],
                controls: {},
                definitionLocations: [ { kind: 'unknown' as const } ],
                title: 'runtime'
            })
        ],
        annotations: {},
        controls: {},
        title: 'root'
    }));
}

const assertSkippedExecutionResult = defineCompositeAssertion({
    name: 'skipped execution result',
    assert(check, result: RunResult) {
        const outcome = { kind: 'skip' as const, reason: 'unsupported platform' };
        const skippedCaseId = {
            file: null,
            params: null,
            suite: [ 'runtime' ],
            title: 'conditional'
        };
        return check.group([
            check.deepEqual(result.perTest, [
                {
                    property: null,
                    benchmark: null,
                    attempts: [ {
                        property: null,
                        benchmark: null,
                        attempt: { index: 0 },
                        durationMicroseconds: 0,
                        outcome,
                        verdict: 'skip'
                    } ],
                    retried: null,
                    definitionLocations: [ { kind: 'unknown' as const } ],
                    id: skippedCaseId,
                    outcome,
                    verdict: 'skip',
                    workId: { familyVariant: null, case: skippedCaseId, runtimes: [], workload: null },
                    durationMicroseconds: 0
                }
            ]),
            check.deepEqual(result.summary, {
                crashed: 0,
                defined: 2,
                discovered: 1,
                failed: 0,
                inconclusive: 0,
                passed: 0,
                planned: 1,
                processExhausted: 0,
                runtimePolicy: 0,
                skipped: 1
            })
        ]);
    }
});

export const testNode = suite('Skipped test execution', [
    test('execute() records skipped cases without running body infrastructure', async function (scope) {
        const engine = createEngine();
        const lifecycle = createLifecycleRecorder();
        const probe = createRuntimePolicyProbe();
        const testPlan = createSkippedExecutionPlan(engine);
        const result = await engine.execute(testPlan, {
            debug: { mode: 'off' },
            retryPolicy: null,
            execution: { mode: 'serial-in-process' },
            reporters: [ lifecycle.reporter ],
            runFacts: {},
            runtimePolicy: probe.runtimePolicy,
            startedAt: epochStart
        });

        scope.assert(assertSkippedExecutionResult, result);
        scope.assert.deepEqual(lifecycle.events(), [
            'run-start',
            'suite-start',
            'test-start',
            'test-end',
            'suite-end',
            'run-end'
        ]);
        scope.assert.deepEqual(
            { caseErrorReads: probe.caseErrorReads(), caseRuns: probe.caseRuns() },
            { caseErrorReads: 0, caseRuns: 0 }
        );

        return scope.assert.collect();
    })
]);
