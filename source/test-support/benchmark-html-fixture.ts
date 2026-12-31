import type { MetricReading } from '../engine/benchmark-metrics.ts';
import type { RawBenchmarkSamples } from '../engine/measurement-evidence.ts';
import type { BenchmarkExecutionResult } from '../engine/benchmark-result.ts';
import type { RunResult, PerTestResult } from '../engine/run-result.ts';
import type { RuntimeAttachmentArtifact } from '../test-backbone/runtime-attachment.ts';
import { createCaseId } from '../test-backbone/identity.ts';
import { availableMetric } from '../bench/metric-reading.ts';
import { defaultSamplingPolicy } from '../bench/sampling-policy.ts';
import { runResultFactory } from './run-result-factory.ts';

function fixtureTest(result: RunResult): PerTestResult {
    const test = result.perTest[0];
    if (test === undefined) {
        throw new Error('Benchmark fixture requires one test.');
    }
    return test;
}

export function benchmarkSampleFixture(
    metrics: Readonly<Record<string, readonly MetricReading[]>>
): RawBenchmarkSamples {
    const retained = Object.fromEntries(
        Object.entries(metrics).map(function envelopes([ name, readings ]) {
            return [
                name,
                readings.map(function envelope(reading) {
                    return { reading, attribution: null };
                })
            ];
        })
    );
    return { version: 1, metrics: retained };
}
export function benchmarkHtmlFixture(title: string): RunResult {
    const id = createCaseId('fixture.bench.ts', [ 'benchmarks' ], title, null);
    const workId = { familyVariant: null, case: id, workload: { name: 'small', params: {} }, runtimes: [] };
    const base = runResultFactory.build({
        summary: { defined: 1, discovered: 1, planned: 1, passed: 1 },
        perTest: [ { id, workId, verdict: 'pass' } ]
    });
    const test = fixtureTest(base);
    const provenance = { collector: 'measure-return', scope: 'custom' as const, unit: 'milliseconds' };
    const values = Array.from({ length: 4 }, function observation(_value, index) {
        return index + 1;
    });
    const samples: RuntimeAttachmentArtifact = {
        id: {
            familyVariant: null,
            attempt: { index: 0 },
            scope: { kind: 'case', case: id, activeCases: [ id ], confidence: 'active-case' },
            runtimes: [],
            workload: workId.workload,
            sequence: 0,
            subtype: 'attachment'
        },
        source: 'native',
        payload: {
            kind: 'runtime-attachment',
            name: 'benchmark-samples',
            mediaType: 'application/json',
            capturedAtMicroseconds: 0,
            capture: 'opt-in',
            producer: { kind: 'case' },
            content: {
                kind: 'json',
                byteLength: 0,
                value: benchmarkSampleFixture({
                    latency: values.map(function reading(value) {
                        return availableMetric(value, provenance);
                    })
                })
            }
        }
    };
    const benchmark: BenchmarkExecutionResult = {
        timeline: null,
        normalization: null,
        lifecycle: null,
        workload: workId.workload,
        policy: defaultSamplingPolicy,
        samples: values.length,
        status: 'complete',
        assumption: 'independent-stationary-observations',
        metrics: {
            latency: { count: 4, minimum: 1, maximum: 4, mean: 2.5, median: 2.5, provenance, unavailableReasons: [] }
        },
        budgets: [ {
            metric: 'latency',
            statistic: { kind: 'quantile', probability: 0.5 },
            minimum: null,
            maximum: 5,
            relativeTo: null,
            estimate: 2.5,
            interval: { lower: 1, upper: 4 },
            precise: true,
            decision: 'pass'
        } ],
        rawSamples: { status: 'recorded', reference: JSON.stringify(samples.id), reason: null }
    };
    return {
        ...base,
        artifacts: [ samples ],
        perTest: [ { ...test, benchmark, attempts: [ { ...test.attempts[0], benchmark } ] } ]
    };
}

export function benchmarkHtmlTimelineFixture(title: string, name: string): RunResult {
    const result = benchmarkHtmlFixture(title);
    const test = fixtureTest(result);
    const artifact = result.artifacts[0];
    const isMissingBenchmark = test.benchmark === null;
    if (isMissingBenchmark || artifact === undefined) {
        throw new Error('Timeline fixture requires benchmark evidence.');
    }
    const id = { ...artifact.id, subtype: 'attachment' as const, sequence: 1 };
    return {
        ...result,
        perTest: [ {
            ...test,
            benchmark: {
                ...test.benchmark,
                timeline: {
                    version: 1,
                    events: 1,
                    omitted: 0,
                    status: 'recorded',
                    reference: JSON.stringify(id),
                    reason: null
                }
            }
        } ],
        artifacts: [ ...result.artifacts, {
            id,
            source: 'native',
            payload: {
                kind: 'runtime-attachment',
                name: 'benchmark-timeline',
                mediaType: 'application/vnd.overkill.benchmark-timeline+json',
                capturedAtMicroseconds: 0,
                capture: 'opt-in',
                producer: { kind: 'case' },
                content: {
                    kind: 'json',
                    byteLength: 0,
                    value: {
                        version: 1,
                        omitted: 0,
                        events: [ {
                            name,
                            source: 'authored',
                            phase: 'measured',
                            sample: 0,
                            clockDomain: 'runtime',
                            startMicroseconds: 1,
                            durationMicroseconds: null,
                            outcome: 'complete'
                        } ]
                    }
                }
            }
        } ]
    };
}

type BenchmarkBudgetFixture = {
    readonly result: RunResult;
    readonly measured: PerTestResult & { readonly benchmark: BenchmarkExecutionResult; };
    readonly benchmark: BenchmarkExecutionResult;
    readonly budget: BenchmarkExecutionResult['budgets'][number];
};
export function benchmarkBudgetFixture(title: string): BenchmarkBudgetFixture {
    const result = benchmarkHtmlFixture(title);
    const measured = fixtureTest(result);
    const { benchmark } = measured;
    if (benchmark === null) {
        throw new Error('Benchmark fixture requires measurements.');
    }
    const budget = benchmark.budgets[0];
    if (budget === undefined) {
        throw new Error('Benchmark fixture requires a budget.');
    }
    return { result, measured: { ...measured, benchmark }, benchmark, budget };
}
