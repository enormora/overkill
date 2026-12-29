import { table, type TestScope, suite, test } from '@overkill-dev/test';

import { benchmarkHtmlFixture, benchmarkBudgetFixture } from '../test-support/benchmark-html-fixture.ts';
import { elementContents, tableRows } from '../test-support/html-reading.ts';
import { validateReporterRunFacts } from '../engine/reporter.ts';
import { createBenchmarkHtmlReporter } from './benchmark-html-reporter.ts';
import { createBenchmarkHtmlReport } from './benchmark-html-model.ts';
import { renderBenchmarkHtml } from './benchmark-html-document.ts';
import type { BenchmarkHtmlReport } from './benchmark-html-data.ts';

function unboundedBenchmarkHtml(): string {
    const { result, measured, benchmark, budget } = benchmarkBudgetFixture('unbounded');
    return renderBenchmarkHtml(
        createBenchmarkHtmlReport({
            result: {
                ...result,
                perTest: [ {
                    ...measured,
                    benchmark: {
                        ...benchmark,
                        budgets: [ {
                            ...budget,
                            minimum: 1,
                            maximum: null,
                            estimate: null,
                            interval: { lower: null, upper: null },
                            precise: false,
                            decision: 'undecided' as const
                        } ]
                    }
                } ]
            },
            context: { id: null, startedAt: null, facts: null }
        }),
        ''
    );
}
function lifecycleModel(): BenchmarkHtmlReport {
    const result = benchmarkHtmlFixture('lifecycle');
    const measuredTest = result.perTest[0];
    const isMissingBenchmark = measuredTest?.benchmark === null;
    if (isMissingBenchmark || measuredTest === undefined) {
        throw new Error('Missing benchmark fixture.');
    }
    const target = {
        name: 'recorded target',
        version: '1',
        scope: 'case',
        clock: 'monotonic',
        instance: 'recorded',
        document: null,
        semantics: {}
    };
    const measurement = {
        version: 1 as const,
        identity: { target, collectors: [] },
        omitted: 0,
        invocations: [ {
            invocation: {
                execution: 'recorded',
                work: measuredTest.workId,
                attempt: { index: 0 },
                phase: 'measured' as const,
                index: 0
            },
            target,
            collectors: [],
            status: 'complete' as const,
            errors: [],
            durationMicroseconds: 12,
            lifecycleMicroseconds: 14
        } ]
    };
    const benchmark = {
        ...measuredTest.benchmark,
        lifecycle: {
            version: 3 as const,
            measurement,
            garbageCollection: { mode: 'after-sample' as const, completed: 36, failures: 0 },
            policy: {
                garbageCollection: 'after-sample' as const,
                warmupSamples: 32,
                cooldown: { mode: 'off' as const }
            },
            warmup: {
                samples: 32,
                metrics: measuredTest.benchmark.metrics,
                rawSamples: measuredTest.benchmark.rawSamples
            },
            cleanup: { callbacks: 36, failures: 0 },
            cooldown: { mode: 'off' as const }
        }
    };
    return createBenchmarkHtmlReport({
        result: { ...result, perTest: [ { ...measuredTest, benchmark } ] },
        context: { id: null, startedAt: null, facts: null }
    });
}
export const testNode = suite('benchmark HTML rendering', [
    table({
        title: 'renders garbage collection evidence',
        cases: [ null, { mode: 'off' as const } ],
        caseTitle(garbageCollection) {
            return garbageCollection?.mode ?? 'unavailable';
        },
        test(scope) {
            const require: typeof scope.require = scope.require;

            const garbageCollection = scope.parameters;

            const report = lifecycleModel();
            const first = report.cases[0];
            require.defined(first);
            require.defined(first.lifecycle);
            const html = renderBenchmarkHtml({
                ...report,
                cases: [ { ...first, lifecycle: { ...first.lifecycle, garbageCollection } } ]
            }, '');
            scope.assert.partialDeepEqual(tableRows(html, 'Warmup samples'), [ {
                'Garbage collection': garbageCollection?.mode ?? 'unavailable',
                'GC completed': 'unavailable',
                'GC failures': 'unavailable'
            } ]);
            scope.assert.partialDeepEqual(tableRows(html, 'Invocation'), [ {
                Target: 'recorded target',
                Clock: 'monotonic',
                'Measured duration': '12 µs',
                'Lifecycle duration': '14 µs',
                Status: 'complete'
            } ]);
            return scope.assert.collect();
        }
    }),
    test('renders recorded cooldown outcomes and durations', function (scope: TestScope) {
        const report = lifecycleModel();
        const first = report.cases[0];
        scope.require.defined(first);
        scope.require.defined(first.lifecycle);
        const lifecycle = {
            ...first.lifecycle,
            policy: {
                ...first.lifecycle.policy,
                cooldown: { mode: 'runtime' as const, maximumEventLoopUtilization: 0.1, timeoutMilliseconds: 1000 }
            },
            cooldown: {
                mode: 'runtime' as const,
                strategy: 'event-loop-utilization-v1' as const,
                completed: 1,
                windows: 1,
                durationMicroseconds: 250,
                lastUtilization: 0.01,
                outcome: 'settled' as const
            }
        };
        const html = renderBenchmarkHtml({ ...report, cases: [ { ...first, lifecycle } ] }, '');
        scope.assert.partialDeepEqual(tableRows(html, 'Warmup samples'), [
            { Cooldown: 'settled', 'Cooldown duration': '250 µs' }
        ]);
        return scope.assert.collect();
    }),
    test('identifies recorded timelines that contain no events', function (scope) {
        const report = lifecycleModel();
        const timelines = [ {
            label: 'empty',
            evidence: {
                version: 1 as const,
                events: 0,
                omitted: 0,
                status: 'recorded' as const,
                reference: null,
                reason: null
            },
            events: []
        } ];
        const html = renderBenchmarkHtml({ ...report, charts: { ...report.charts, timelines } }, '');
        scope.assert.true(
            elementContents(html, 'p').includes('recorded: 0 events, 0 omitted.  No timeline events are available.')
        );
        return scope.assert.collect();
    }),
    test('renders warmup and cleanup separately from measured distributions', function (scope) {
        const html = renderBenchmarkHtml(lifecycleModel(), '');
        scope.assert.partialDeepEqual(tableRows(html, 'Warmup samples'), [ {
            'Warmup samples': '32',
            'Cleanup callbacks': '36',
            'Cleanup failures': '0',
            'Garbage collection': 'after-sample',
            'GC completed': '36',
            'GC failures': '0',
            Cooldown: 'off'
        } ]);
        scope.assert.partialDeepEqual(tableRows(html, 'Warmup metric'), [ {
            'Warmup metric': 'latency',
            Unit: 'milliseconds',
            'Available count': '4',
            Mean: '2.5'
        } ]);
        scope.assert.true(elementContents(html, 'p').includes('Warmup raw evidence: recorded'));
        return scope.assert.collect();
    }),
    test('identifies historical lifecycle evidence as unavailable', function (scope) {
        const html = renderBenchmarkHtml(
            createBenchmarkHtmlReport({
                result: benchmarkHtmlFixture('historical'),
                context: { id: null, startedAt: null, facts: null }
            }),
            ''
        );
        scope.assert.true(
            elementContents(html, 'p').includes(
                'fixture.bench.ts: benchmarks &gt; historical / small: Lifecycle evidence unavailable.'
            )
        );
        return scope.assert.collect();
    }),
    test('rejects blank output paths and missing benchmark evidence', function (scope) {
        scope.assert.throws(function () {
            createBenchmarkHtmlReporter({ outputFile: ' '.repeat(3) });
        }, { message: 'Benchmark HTML report outputFile must not be blank.' });
        const result = benchmarkHtmlFixture('unmeasured');
        scope.assert.throws(function () {
            createBenchmarkHtmlReport({
                result: { ...result, artifacts: [], perTest: [] },
                context: { id: null, startedAt: null, facts: null }
            });
        }, { message: 'Benchmark HTML reporter requires benchmark result evidence.' });
        return scope.assert.collect();
    }),
    test('renders open budget intervals without inferred estimates', function (scope) {
        const html = unboundedBenchmarkHtml();
        scope.assert.partialDeepEqual(tableRows(html, 'Decision'), [ {
            Estimate: 'unavailable',
            'Interval lower': '-unbounded',
            'Interval upper': 'unbounded',
            Minimum: '1',
            Maximum: 'unbounded',
            'Precision met': 'false',
            Decision: 'undecided'
        } ]);
        return scope.assert.collect();
    }),
    test('retains authoritative intervals without embedding raw observations', function (scope: TestScope) {
        const report = createBenchmarkHtmlReport({
            result: benchmarkHtmlFixture('latency'),
            context: { id: null, startedAt: null, facts: null }
        });
        const row = report.charts.groups[0]?.rows[0];
        scope.require.defined(row);
        scope.assert.deepEqual(row.box, [ 1, 1.75, 2.5, 3.25, 4 ]);
        scope.assert.equal(row.budgets[0]?.decision, 'pass');
        const budget = row.budgets[0];
        scope.require.defined(budget);
        scope.assert.deepEqual(budget.interval, { lower: 1, upper: 4 });
        scope.assert.equal(JSON.stringify(report).includes('"availability":"available"'), false);
        return scope.assert.collect();
    }),
    test('escapes untrusted names in HTML and embedded chart scripts', function (scope) {
        const report = createBenchmarkHtmlReport({
            result: benchmarkHtmlFixture('</script><script>attack()</script>'),
            context: { id: null, startedAt: null, facts: null }
        });
        const html = renderBenchmarkHtml(report, 'window.renderBenchmarkCharts = () => {};');
        scope.assert.deepEqual(elementContents(html, 'summary'), [
            'Baseline observations, comparison diagnostics, and completed writes',
            'pass: fixture.bench.ts: benchmarks &gt; &lt;/script&gt;&lt;script&gt;attack()&lt;/script&gt; / small'
        ]);
        scope.assert.equal(elementContents(html, 'script').length, 2);
        scope.assert.deepEqual(elementContents(html, 'noscript'), [
            'Charts require JavaScript. All recorded summaries and outcomes are available below.'
        ]);
        return scope.assert.collect();
    }),
    test('rejects non-benchmark facts before creating output', function (scope) {
        const reporter = createBenchmarkHtmlReporter({ outputFile: 'target/unwanted-benchmark.html' });
        scope.assert.throws(function () {
            validateReporterRunFacts(reporter, { execution: { testFamily: 'microtest' } });
        }, { message: 'Benchmark HTML reporter requires a benchmark profile.' });
        return scope.assert.collect();
    })
]);
