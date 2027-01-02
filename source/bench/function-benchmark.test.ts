import { suite, test } from '@overkill-dev/test';
import { resolveSourceLocation } from '../packages/engine/engine.entry-point.ts';
import { runBenchmark } from '../test-support/run-benchmark.ts';
import { benchmark } from './function-benchmark.ts';
import type { BenchmarkContext } from './benchmark-definition.ts';
import type { SynchronousMeasure } from './measurement-types.ts';
import { defaultSamplingPolicy } from './sampling-policy.ts';

const twoSamples = { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 };
const withoutWarmup = { garbageCollection: 'off', warmupSamples: 0, cooldown: { mode: 'off' } } as const;

export const testNode = suite('benchmark constructor', [
    test('measures one unnamed workload when only budgets are declared', async function (scope) {
        const result = await runBenchmark(benchmark({
            title: 'single',
            run(context) {
                const measured = context.measure(function readValue() {
                    return 1;
                });
                return { value: measured.value };
            },
            budgets: { value: { maximum: 1 } }
        }));
        scope.assert.equal(result.summary.passed, 1);
        return scope.assert.collect();
    }),
    test('hides the workload from a benchmark that declares none', async function (scope) {
        let observed: ReadonlySet<string> = new Set();
        await runBenchmark(benchmark({
            title: 'single',
            sampling: twoSamples,
            run(context) {
                observed = new Set(Object.keys(context));
                context.measure(function readValue() {
                    return 1;
                });
                return { value: 1 };
            },
            budgets: { value: { maximum: 1 } }
        }));
        scope.assert.deepEqual(
            observed,
            new Set([ 'assert', 'cleanup', 'measure', 'require', 'signal', 'timeline' ])
        );
        return scope.assert.collect();
    }),
    test('passes the selected workload to run', async function (scope) {
        let observed: Readonly<Record<string, unknown>> = {};
        await runBenchmark(benchmark({
            title: 'sized',
            sampling: twoSamples,
            workloads: [ { name: 'small', parameters: { size: 3 }, budgets: { value: { maximum: 3 } } } ],
            run(context) {
                observed = context.workload;
                return {
                    value: context
                        .measure(function readSize() {
                            return context.workload.parameters.size;
                        })
                        .value
                };
            }
        }));
        scope.assert.deepEqual(observed, { name: 'small', parameters: { size: 3 } });
        return scope.assert.collect();
    }),
    test('rejects budgets next to workloads', function (scope) {
        scope.assert.throws(function declareBoth() {
            Reflect.apply(benchmark, undefined, [ {
                title: 'both',
                run() {
                    return {};
                },
                budgets: { value: { maximum: 1 } },
                workloads: [ { name: 'one', parameters: {}, budgets: { value: { maximum: 1 } } } ]
            } ]);
        }, { message: 'Benchmark "both" takes either budgets or workloads. Move the budgets into each workload.' });
        return scope.assert.collect();
    }),
    test('rejects a benchmark without limits', function (scope) {
        scope.assert.throws(function declareNeither() {
            Reflect.apply(benchmark, undefined, [ {
                title: 'neither',
                run() {
                    return {};
                }
            } ]);
        }, { message: 'Benchmark "neither" requires budgets or workloads.' });
        return scope.assert.collect();
    }),
    test('locates the definition at the authoring call', function (scope) {
        const node = benchmark({
            title: 'located',
            run(context) {
                return context
                    .measure(function readValue() {
                        return 1;
                    })
                    .metrics;
            },
            budgets: { durationMicroseconds: { maximum: 1 } }
        });
        const location = resolveSourceLocation(node.definitionLocations[0]);
        scope.assert.equal(location.kind === 'known' ? location.file : null, import.meta.filename);
        return scope.assert.collect();
    }),
    test('reports measured readings without a limit as diagnostics', async function (scope) {
        const result = await runBenchmark(benchmark({
            title: 'automatic diagnostics',
            sampling: twoSamples,
            run(context) {
                const measured = context.measure(function readValue() {
                    return 1;
                });
                return { ...measured.metrics, value: measured.value };
            },
            budgets: { value: { maximum: 1, statistic: { kind: 'observed-maximum' } } }
        }));
        scope.assert.deepEqual(
            new Set(Object.keys(result.perTest[0]?.benchmark?.metrics ?? {})),
            new Set([ 'durationMicroseconds', 'operationsPerSecond', 'value' ])
        );
        return scope.assert.collect();
    }),
    test('requires a declaration for numbers added by the author', async function (scope) {
        const result = await runBenchmark(benchmark({
            title: 'undeclared',
            sampling: twoSamples,
            run(context) {
                const measured = context.measure(function readValue() {
                    return 1;
                });
                return { ...measured.metrics, extra: measured.value };
            },
            budgets: { durationMicroseconds: { maximum: 1 } }
        }));
        scope.assert.equal(
            String(result.runnerErrors[0]?.cause),
            'TypeError: Returned metric extra requires a budget or an entry in diagnosticMetrics.'
        );
        return scope.assert.collect();
    }),
    test('names the returned metrics when a limited metric is missing', async function (scope) {
        const result = await runBenchmark(benchmark({
            title: 'missing',
            sampling: twoSamples,
            run(context): Readonly<Record<string, number>> {
                context.measure(function readValue() {
                    return 1;
                });
                return { actual: 1 };
            },
            budgets: { expected: { maximum: 1 } },
            diagnosticMetrics: [ 'actual' ]
        }));
        scope.assert.equal(
            String(result.runnerErrors[0]?.cause),
            'TypeError: Metric expected was not returned by run. Returned metrics: actual.'
        );
        return scope.assert.collect();
    }),
    test('stops after the sample whose assertion fails', async function (scope) {
        let samples = 0;
        const result = await runBenchmark(benchmark({
            title: 'failing assertion',
            lifecycle: withoutWarmup,
            run(context) {
                samples += 1;
                const measured = context.measure(function readSample() {
                    return samples;
                });
                context.assert.equal(measured.value, 1);
                return measured.metrics;
            },
            budgets: { durationMicroseconds: { maximum: 1_000_000 } }
        }));
        scope.assert.equal(samples, 2);
        scope.assert.partialDeepEqual<unknown, unknown>(result.perTest[0]?.outcome, {
            kind: 'fail',
            failures: [ {
                kind: 'assertion',
                checks: [ { actual: { kind: 'number', value: 2 }, expected: { kind: 'number', value: 1 } } ]
            } ]
        });
        return scope.assert.collect();
    }),
    test('stops at a failing requirement', async function (scope) {
        let continued = false;
        const result = await runBenchmark(benchmark({
            title: 'failing requirement',
            run(context: BenchmarkContext<SynchronousMeasure>) {
                const measured = context.measure(function readNothing(): string | null {
                    return null;
                });
                context.require.string(measured.value);
                continued = true;
                return measured.metrics;
            },
            budgets: { durationMicroseconds: { maximum: 1_000_000 } }
        }));
        scope.assert.false(continued);
        scope.assert.equal(result.summary.failed, 1);
        return scope.assert.collect();
    }),
    test('passes when every check and limit passes', async function (scope) {
        const result = await runBenchmark(benchmark({
            title: 'passing checks',
            sampling: twoSamples,
            run(context: BenchmarkContext<SynchronousMeasure>) {
                const measured = context.measure(function readValue() {
                    return 1;
                });
                context.assert.equal(measured.value, 1);
                context.require.number(measured.value);
                return { value: measured.value };
            },
            budgets: { value: { maximum: 1, statistic: { kind: 'observed-maximum' } } }
        }));
        scope.assert.equal(result.summary.passed, 1);
        return scope.assert.collect();
    })
]);
