import { suite, test } from '@overkill-dev/test';

import { createDeterministicClock } from '@enormora/clock';

import {
    createInMemoryFinalResultReporter,
    createInMemoryRealTimeReporter,
    type InMemoryFinalResultReporter,
    type InMemoryRealTimeReporter
} from '../reporters/in-memory-reporter.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { createEngine, type Engine } from './engine.ts';
import { createExecute } from './execution.ts';
import { createReporterDispatcher } from './reporter-dispatcher.ts';
import { preciseTimingReport, type RunPreciseTimingReport } from './run-timings.ts';

installNodePlatform();

function ignoreOutputLine(): void {
    return undefined;
}

function createTimingDeliveryEngine(): Engine {
    const wallClock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });

    return createEngine({
        execute: createExecute({
            benchmarkEnvironment: null,
            asyncLeakDiagnostics: 'enabled',
            readActiveResourceTypes() {
                return [];
            },
            reporterDispatcher: createReporterDispatcher({
                stderr: { writeLine: ignoreOutputLine },
                stdout: { writeLine: ignoreOutputLine },
                wallClock
            }),
            wallClock
        }),
        wallClock
    });
}

function preciseTimings(): RunPreciseTimingReport {
    return preciseTimingReport({
        aggregationMicroseconds: 3,
        observationWindow: { durationMicroseconds: 750_010, startTimeUnixMicroseconds: 0 },
        recordingMicroseconds: 4,
        slowestSpanLimit: 1,
        spanLimit: 1,
        spans: [
            {
                durationMicroseconds: 750_000,
                kind: 'config.load',
                label: 'overkill.config.ts',
                processId: '42',
                resource: null,
                startOffsetMicroseconds: 10,
                startTimeUnixMicroseconds: 10,
                status: 'success',
                workerId: null
            },
            {
                durationMicroseconds: 600_000,
                kind: 'worker.ready',
                label: null,
                processId: '43',
                resource: null,
                startOffsetMicroseconds: null,
                startTimeUnixMicroseconds: 20,
                status: 'failure',
                workerId: 'lane-1'
            }
        ]
    });
}

function realTimePreciseReports(reporter: InMemoryRealTimeReporter): readonly (RunPreciseTimingReport | null)[] {
    return reporter.getRecordedEntries().flatMap(function readPreciseTiming(entry) {
        if (entry.event?.kind === 'run-end') {
            return [ entry.event.result.timings.precise ];
        }

        return entry.type === 'finish' && entry.result !== null
            ? [ entry.result.timings.precise ]
            : [];
    });
}

function finalPreciseReports(reporter: InMemoryFinalResultReporter): readonly (RunPreciseTimingReport | null)[] {
    return reporter.getRecordedEntries().flatMap(function readPreciseTiming(entry) {
        return entry.result === null ? [] : [ entry.result.timings.precise ];
    });
}

async function executeWithPreciseTimings(
    engine: Engine,
    realTimeReporter: InMemoryRealTimeReporter,
    finalResultReporter: InMemoryFinalResultReporter,
    precise: RunPreciseTimingReport
): Promise<void> {
    const testPlan = engine.createTestPlan(engine.createRoot({
        annotations: {},
        children: [ engine.createTestCase({
            annotations: {},
            body(scope) {
                scope.assert.true(true);
                return scope.assert.collect();
            },
            controls: {},
            definitionLocations: [ { kind: 'unknown' } ],
            title: 'passes'
        }) ],
        controls: {},
        title: 'root'
    }));

    await engine.execute(testPlan, {
        debug: { mode: 'off' },
        retryPolicy: null,
        execution: { mode: 'serial-in-process' },
        async finalizeResult(result) {
            return {
                ...result,
                timings: { precise, summary: result.timings.summary }
            };
        },
        reporters: [ realTimeReporter, finalResultReporter ],
        runFacts: {},
        startedAt: '2026-07-15T00:00:00.000Z'
    });
}

export const testNode = suite('Reporter timing delivery', [
    test(
        'execute() delivers complete precise timings through both reporter lifecycles',
        async function (scope) {
            const engine = createTimingDeliveryEngine();
            const realTimeReporter = createInMemoryRealTimeReporter();
            const finalResultReporter = createInMemoryFinalResultReporter();
            const precise = preciseTimings();

            await executeWithPreciseTimings(engine, realTimeReporter, finalResultReporter, precise);

            const deliveredReports = [
                ...realTimePreciseReports(realTimeReporter),
                ...finalPreciseReports(finalResultReporter)
            ];

            scope.assert.deepEqual(
                deliveredReports.map(function isOriginalReport(deliveredReport) {
                    return deliveredReport === precise;
                }),
                [ true, true, true ]
            );

            return scope.assert.collect();
        }
    )
]);
