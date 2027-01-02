import { createDeterministicClock } from '@enormora/clock';

import {
    type RunResult,
    type RunnerError,
    type TestCase,
    type TestPlan,
    type BenchmarkExecutionEnvironment,
    createRoot,
    createTestPlan
} from '../packages/engine/engine.entry-point.ts';

import { defaultAttachmentLimits } from '../test-backbone/runtime-attachment.ts';
import { runWithAttachmentExecution } from '../run/resource-lifecycle-state.ts';
import { runWithManagedLifecycle } from '../resources/managed-resource-lifecycle.ts';
import { runWithAttachmentContext } from '../attachments/attachment-context.ts';
import { createExecute, type ExecutionDriver } from '../engine/execution.ts';
import { createReporterDispatcher } from '../engine/reporter-dispatcher.ts';
import {
    benchmark,
    defineCalibrationResource,
    availableMetric,
    type CalibrationResource,
    type BenchmarkExecutionResult,
    defaultSamplingPolicy
} from '../packages/bench/bench.entry-point.ts';
import { inlineAttachmentFixture } from './attachment-fixture.ts';

const referenceThroughput = 400;
const lifecycle = { garbageCollection: 'off', warmupSamples: 0, cooldown: { mode: 'off' } } as const;
const sampling = { ...defaultSamplingPolicy, minimumSamples: 128, maximumSamples: 128, relativePrecision: 1 };
export const options = { lifecycle, sampling };
function unexpectedOutput(): never {
    throw new Error('Unexpected benchmark output.');
}

export function referenceResource(cost: number, observe: () => void): CalibrationResource {
    return defineCalibrationResource(
        {
            ...options,
            workload: { name: 'storage-reference', parameters: { bytes: 4096 } },
            version: '1',
            unit: 'ticks',
            dependencies: {},
            run(context) {
                observe();
                return availableMetric(
                    context
                        .measure(function () {
                            return cost;
                        })
                        .value,
                    {
                        collector: 'storage-probe',
                        scope: 'custom',
                        unit: 'ticks'
                    }
                );
            }
        }
    );
}
function createFixtureExecute(benchmarkEnvironment: BenchmarkExecutionEnvironment | null): ExecutionDriver {
    const clock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
    return createExecute({
        wallClock: clock,
        asyncLeakDiagnostics: 'enabled',
        readActiveResourceTypes() {
            return [];
        },
        reporterDispatcher: createReporterDispatcher({
            wallClock: clock,
            stdout: { writeLine: unexpectedOutput },
            stderr: { writeLine: unexpectedOutput }
        }),
        benchmarkEnvironment
    });
}

export async function executeDirectBenchmarkFixture(plan: TestPlan): Promise<RunResult> {
    const execute = createFixtureExecute(null);
    return await runWithManagedLifecycle(null, async function executeWithoutResourceOwner() {
        return await runWithAttachmentContext(null, async function executeWithoutAttachments() {
            return await execute(plan);
        });
    });
}

export async function executeMachine(
    node: TestCase,
    benchmarkEnvironment: BenchmarkExecutionEnvironment
): Promise<RunResult> {
    const execute = createFixtureExecute(benchmarkEnvironment);
    return await runWithManagedLifecycle(null, async function executeWithoutResourceOwner() {
        return await execute(
            createTestPlan(createRoot({ title: 'machines', annotations: {}, controls: {}, children: [ node ] }))
        );
    });
}
export async function measuredMachine(
    cost: number,
    machineClass: string,
    value: number,
    observe: () => void
): Promise<RunResult> {
    const calibration = referenceResource(cost, observe);
    const node = benchmark({
        title: 'portable storage budget',
        ...options,
        budgets: {
            value: { maximumRatio: 12, relativeTo: calibration, statistic: { kind: 'observed-maximum' } },
            operationsPerSecond: {
                minimumRatio: 300,
                relativeTo: calibration,
                statistic: { kind: 'observed-minimum' }
            },
            bytes: { maximum: 20, statistic: { kind: 'observed-maximum' } }
        },
        run(context) {
            const measured = context.measure(function () {
                return value;
            });
            return { value: measured.value, operationsPerSecond: referenceThroughput / cost, bytes: 17 };
        }
    });
    return await executeMachine(node, {
        profileGarbageCollection: 'off',
        garbageCollection: { kind: 'unavailable', reason: 'Not requested.' },
        normalization: {
            mode: 'compare',
            comparesBaselines: false,
            executionId: null,
            profile: 'bench',
            machine: { machineClass, metadata: {} },
            references: [],
            saved: []
        }
    });
}
export function firstBenchmark(result: RunResult): BenchmarkExecutionResult {
    const measured = result.perTest[0]?.benchmark;
    if (measured === null || measured === undefined) {
        const diagnostics = result.runnerErrors.map(function runnerDiagnostic(error) {
            return error.message;
        });
        throw new Error([ 'Expected benchmark evidence.', ...diagnostics ].join('\n'));
    }
    return measured;
}
export type MachineRecording = RunResult & { readonly completionErrors: readonly RunnerError[]; };
export async function recordedMachine(
    cost: number,
    machineClass: string,
    value: number
): Promise<MachineRecording> {
    const preview = await measuredMachine(cost, machineClass, value, function () {
        return undefined;
    });
    const work = preview.perTest[0]?.workId;
    if (work === undefined) {
        throw new Error('Expected benchmark work.');
    }
    const fixture = inlineAttachmentFixture(defaultAttachmentLimits, [ work ]);
    const result = await runWithAttachmentExecution(fixture.execution, async function ownedRun() {
        return await fixture.execution.runAttempt(work, { index: 0 }, async function measuredAttempt() {
            return await measuredMachine(cost, machineClass, value, function () {
                return undefined;
            });
        });
    });
    const completionErrors = await fixture.execution.finish();
    return { ...result, artifacts: fixture.store.artifacts(), completionErrors };
}
