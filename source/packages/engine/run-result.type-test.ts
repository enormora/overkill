import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import type {
    RuntimeAttachmentArtifact,
    RuntimeAttachments,
    TestScope,
    CoverageArtifact,
    CoverageArtifactPayload,
    CoverageMetric,
    CoverageReportFile,
    CoverageRunnerError,
    CoverageRunnerErrorCause,
    isPermissionDeniedRunnerError,
    PermissionDeniedRunnerError,
    PermissionDeniedRunnerErrorCause,
    PerTestResult,
    ReporterEvent,
    ProcessUsageSnapshot,
    RunProcessUsage,
    RunProcessUsageTracker,
    RunArtifactId,
    RunPreciseTimingReport,
    RunArtifact,
    RunResult,
    ResourceCheckSnapshot,
    RunPlanStatus,
    RunSummary,
    RunTimings,
    RunnerError,
    RuntimeId,
    WorkloadId,
    AttemptId,
    TestAttemptResult,
    RetrySummary
} from './engine.entry-point.ts';

type OutcomeKind = 'fail' | 'inconclusive' | 'pass' | 'skip';
type ExpectedRunnerErrorSubtypeByName = {
    readonly artifact: 'artifact';
    readonly attributionDrift: 'attribution-drift';
    readonly coverage: 'coverage';
    readonly crash: 'crash';
    readonly fixture: 'fixture';
    readonly loader: 'loader';
    readonly measurement: 'measurement';
    readonly merge: 'merge';
    readonly permission: 'permission';
    readonly reporter: 'reporter';
    readonly processExhaustion: 'process-exhaustion';
    readonly runtimePolicy: 'runtime-policy';
    readonly runtimeState: 'runtime-state';
    readonly witnessReplay: 'witness-replay';
    readonly uncaughtException: 'uncaught-exception';
    readonly unhandledRejection: 'unhandled-rejection';
};
type ExpectedRunnerErrorSubtype = ExpectedRunnerErrorSubtypeByName[keyof ExpectedRunnerErrorSubtypeByName];
type RunResultKeys = readonly [
    'baselineReports',
    'preparationFacts',
    'artifacts',
    'bySuite',
    'orphans',
    'perTest',
    'planStatus',
    'processUsage',
    'resourceChecks',
    'runnerErrors',
    'status',
    'summary',
    'timings'
];
type ExpectedRunResultKey = RunResultKeys[number];
type RunSummaryKeys = readonly [
    'crashed',
    'defined',
    'discovered',
    'failed',
    'inconclusive',
    'passed',
    'planned',
    'processExhausted',
    'runtimePolicy',
    'skipped'
];
type ExpectedRunSummaryKey = RunSummaryKeys[number];
type PreciseTimingKeys = readonly [
    'aggregates',
    'ambientNoise',
    'droppedSpanCount',
    'observationWindow',
    'overhead',
    'slowestSpanLimit',
    'slowestSpans',
    'spanLimit',
    'spans',
    'truncated'
];
type ExpectedPreciseTimingKey = PreciseTimingKeys[number];
type TestEndReporterEvent = Extract<ReporterEvent, { readonly kind: 'test-end'; }>;

declare const callUnderTest: RuntimeAttachments['json'];

export const testNode = suite('Run verdicts, summaries, and artifacts', [
    suite('run result verdicts', [
        test('attempt history and completion are required and attribution is nullable', function (scope) {
            scope.assert(
                types.equal<
                    IsEqual<PerTestResult['attempts'], readonly [TestAttemptResult, ...TestAttemptResult[]]>,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<PerTestResult['retried'], RetrySummary | null>, true>());
            scope.assert(types.equal<IsEqual<RunnerError['attributedToAttempt'], AttemptId | null>, true>());
            scope.assert(types.equal<TestEndReporterEvent['completion'], 'final' | 'retry'>());
            return scope.assert.collect();
        }),
        test('artifact attempt identity follows its scope', function (scope) {
            scope.assert(types.equal<
                IsAssignable<{
                    readonly attempt: AttemptId;
                    readonly familyVariant: null;
                    readonly runtimes: readonly [];
                    readonly workload: null;
                    readonly sequence: 0;
                    readonly subtype: 'log-capture';
                    readonly scope: {
                        readonly kind: 'case';
                        readonly case: PerTestResult['id'];
                        readonly activeCases: readonly [];
                        readonly confidence: 'active-case';
                    };
                }, RunArtifactId>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly attempt: null;
                    readonly familyVariant: null;
                    readonly runtimes: readonly [];
                    readonly workload: null;
                    readonly sequence: 0;
                    readonly subtype: 'log-capture';
                    readonly scope: {
                        readonly kind: 'case';
                        readonly case: PerTestResult['id'];
                        readonly activeCases: readonly [];
                        readonly confidence: 'active-case';
                    };
                }, RunArtifactId>,
                false
            >());
            return scope.assert.collect();
        }),
        test('per-test and reporter verdicts accept outcomes and terminal runner verdicts', function (scope) {
            scope.assert(
                types.equal<
                    IsEqual<PerTestResult['verdict'], OutcomeKind | 'crashed' | 'process-exhausted' | 'runtime-policy'>,
                    true
                >()
            );
            scope.assert(types.equal<
                IsEqual<
                    TestEndReporterEvent['verdict'],
                    OutcomeKind | 'crashed' | 'process-exhausted' | 'runtime-policy'
                >,
                true
            >());
            return scope.assert.collect();
        })
    ]),
    suite('RunSummary', [
        test('includes terminal runner verdict counts', function (scope) {
            scope.assert(types.equal<IsEqual<keyof RunSummary, ExpectedRunSummaryKey>, true>());
            return scope.assert.collect();
        })
    ]),
    suite('RunResult', [
        types.table({
            title: 'includes process usage as nullable measured data',
            cases: [
                {
                    title: 'types measured process usage',
                    assertions: [
                        types.equal<IsEqual<keyof RunResult, ExpectedRunResultKey>, true>(),
                        types.equal<RunResult['status'], 'failed' | 'passed'>(),
                        types.equal<IsEqual<RunResult['planStatus'], RunPlanStatus>, true>(),
                        types.equal<IsEqual<RunResult['processUsage'], RunProcessUsage | null>, true>(),
                        types.equal<IsEqual<RunResult['resourceChecks'], readonly ResourceCheckSnapshot[]>, true>()
                    ]
                },
                {
                    title: 'types process usage on execution outcomes',
                    assertions: [
                        types.equal<IsEqual<RunResult['timings'], RunTimings>, true>(),
                        types.equal<IsEqual<RunTimings['precise'], RunPreciseTimingReport | null>, true>(),
                        types.equal<IsEqual<keyof RunPreciseTimingReport, ExpectedPreciseTimingKey>, true>(),
                        types.equal<IsEqual<RunProcessUsage['start'], ProcessUsageSnapshot>, true>(),
                        types.equal<IsEqual<RunProcessUsageTracker['finish'], () => RunProcessUsage>, true>()
                    ]
                }
            ]
        }),
        test('artifacts carry runtime and workload identity', function (scope) {
            scope.assert(types.equal<IsEqual<RunArtifactId['runtimes'], readonly RuntimeId[]>, true>());
            scope.assert(types.equal<IsEqual<RunArtifactId['workload'], WorkloadId | null>, true>());
            return scope.assert.collect();
        })
    ]),
    suite('coverage artifacts', [
        test('are run-scoped V8-native artifacts', function (scope) {
            scope.assert(types.equal<
                IsEqual<
                    Extract<RunArtifact, { readonly payload: { readonly kind: 'coverage'; }; }>,
                    CoverageArtifact
                >,
                true
            >());
            scope.assert(types.equal<IsEqual<CoverageArtifact['id']['scope'], { readonly kind: 'run'; }>, true>());
            scope.assert(types.equal<CoverageArtifact['id']['subtype'], 'coverage'>());
            scope.assert(types.equal<CoverageArtifact['source'], 'v8-native'>());
            scope.assert(types.equal<IsEqual<CoverageArtifact['payload'], CoverageArtifactPayload>, true>());
            scope.assert(types.equal<IsEqual<CoverageArtifactPayload['reports'][number], CoverageReportFile>, true>());
            scope.assert(types.equal<IsEqual<CoverageArtifactPayload['summary']['lines'], CoverageMetric>, true>());
            return scope.assert.collect();
        })
    ]),
    types.table({
        title: 'RunnerError',
        cases: [
            {
                title: 'subtype is the documented union',
                assertions: [
                    types.equal<IsEqual<RunnerError['subtype'], ExpectedRunnerErrorSubtype>, true>()
                ]
            },
            {
                title: 'permission denial runner error cause is public',
                assertions: [
                    types.equal<PermissionDeniedRunnerError['subtype'], 'permission'>(),
                    types.equal<
                        IsEqual<PermissionDeniedRunnerError['cause'], PermissionDeniedRunnerErrorCause>,
                        true
                    >(),
                    types.equal<
                        IsEqual<
                            typeof isPermissionDeniedRunnerError,
                            (error: RunnerError) => error is PermissionDeniedRunnerError
                        >,
                        true
                    >()
                ]
            },
            {
                title: 'coverage runner error cause is public',
                assertions: [
                    types.equal<CoverageRunnerError['subtype'], 'coverage'>(),
                    types.equal<IsEqual<CoverageRunnerError['cause'], CoverageRunnerErrorCause>, true>()
                ]
            }
        ]
    }),
    suite('runtime attachment contracts', [
        test('extends artifacts without extending the base test scope', function (scope) {
            scope.assert(types.equal<[RuntimeAttachmentArtifact] extends [RunArtifact] ? true : false, true>());
            scope.assert(types.lacksKey<TestScope, 'attachments'>());
            scope.assert(types.acceptsCall, async function () {
                return callUnderTest({
                    name: 'accessibility',
                    mediaType: 'application/json'
                }, { violations: [] });
            });
            return scope.assert.collect();
        })
    ])
]);
