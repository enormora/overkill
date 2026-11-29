import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type {
    DefinedOutputRenderer,
    DefinedReporter,
    TestAnnotationsInput,
    TestControlsInput
} from '../engine/engine.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import type {
    DynamicWorkUnitId,
    PlacementPlan,
    PlacementTrace,
    RunCommand,
    NormalizedConfig,
    RunEngineSelection,
    RunExecutionFacts,
    RunFacts,
    RunIfMain,
    RunIfMainOptions,
    RunIfMainRootOptions,
    HostProcess,
    RunHostProcessFacts,
    RunHostProcessReason,
    runIfMain,
    IntegrationExecution,
    MaxConcurrency,
    MicrotestExecution,
    RunSelection,
    RunOrder,
    ProcessModel,
    ProjectIntegrationProfileConfig,
    ProjectIntegrationExecution,
    ProjectProfileFiles,
    ProjectMicrotestExecution,
    ProcessBudgets,
    ProcessUsagePolicy,
    ResourceOwnershipPlan,
    RunRequest,
    Scheduling,
    RunTestFamily,
    TimingCollectionMode,
    TimingCollectionOverride,
    WorkDistribution,
    WorkGroup,
    WorkGroupGranularity,
    WorkGroupOrder,
    WorkGroupScheduling,
    WorkGroupWorkerLifecycle,
    WorkerPoolAssignmentPolicy,
    WorkerPoolDispatchPolicy,
    WorkerLifecycle,
    RunWorkerCountFacts,
    RuntimeId,
    TraceWorkUnitId,
    WorkloadId,
    WorkId,
    WorkUnit,
    WorkUnitId,
    WorkUnitMode
} from './run.entry-point.ts';

declare const outputRenderer: DefinedOutputRenderer;
declare const reporter: DefinedReporter;
declare const mainTest: Parameters<RunIfMain>[1];

type RunRequestKeys = readonly [
    'baselineUpdateMode',
    'capabilityRestrictions',
    'capture',
    'coverage',
    'debug',
    'execution',
    'measureProcessUsage',
    'order',
    'paths',
    'profile',
    'record',
    'recordForMerge',
    'lastFailed',
    'processBudgetOverrides',
    'processUsageSamplingIntervalMilliseconds',
    'seed',
    'selection',
    'shard',
    'timingCollection',
    'verbose',
    'workers'
];

type ExpectedRunRequestKey = RunRequestKeys[number];
type ExpectedPlacementTraceKinds = {
    readonly 'attempt-assigned': true;
    readonly 'attempt-completed': true;
    readonly 'attempt-interrupted': true;
    readonly 'attempt-started': true;
    readonly 'batch-completed': true;
    readonly 'batch-started': true;
    readonly 'hedge-conflict': true;
    readonly 'hedge-resolved': true;
    readonly 'recovery-decided': true;
    readonly 'unit-split': true;
    readonly 'warm-lane-affinity-selected': true;
    readonly 'worker-crashed': true;
};
type ExpectedRunWorkDistribution = {
    readonly groups: readonly [WorkGroup, ...readonly WorkGroup[]];
    readonly mode: 'group';
    readonly unmatched: 'file' | 'reject';
} | {
    readonly mode: 'case';
} | {
    readonly mode: 'file';
};
type ExpectedRunHostProcess = {
    readonly kind: 'child';
    readonly nodeArguments: readonly string[];
} | {
    readonly kind: 'direct';
};
type ExpectedRunHostProcessFacts = {
    readonly kind: 'child';
    readonly nodeArguments: readonly string[];
    readonly reasons: readonly [RunHostProcessReason, ...readonly RunHostProcessReason[]];
} | {
    readonly kind: 'direct';
};

declare const runIfMainUnderTest: typeof runIfMain;

export const testNode = suite('Run requests, execution facts, and worker placement', [
    suite('Run invocation and execution facts', [
        test('exposes the typed run command surface', function (scope) {
            scope.assert(types.equal<keyof RunCommand, 'config' | 'cwd' | 'engine' | 'request'>());
            scope.assert(types.equal<IsEqual<RunCommand['config'], NormalizedConfig>, true>());
            scope.assert(types.equal<RunCommand['cwd'], string>());
            scope.assert(types.equal<IsEqual<RunCommand['engine'], RunEngineSelection>, true>());
            scope.assert(types.equal<IsEqual<RunCommand['request'], RunRequest>, true>());
            return scope.assert.collect();
        }),
        test('exposes the direct-file execution companion', function (scope) {
            scope.assert(types.equal<IsEqual<typeof runIfMain, RunIfMain>, true>());
            scope.assert(types.equal<
                IsEqual<RunIfMainOptions, {
                    readonly outputRenderer?: DefinedOutputRenderer;
                    readonly reporters?: readonly DefinedReporter[];
                    readonly root?: RunIfMainRootOptions;
                }>,
                true
            >());
            scope.assert(types.equal<
                IsEqual<RunIfMainRootOptions, {
                    readonly annotations?: TestAnnotationsInput;
                    readonly controls?: TestControlsInput;
                    readonly title: string;
                }>,
                true
            >());
            scope.assert(types.acceptsCall, async function () {
                return runIfMainUnderTest(import.meta, mainTest);
            });
            scope.assert(types.acceptsCall, async function () {
                return runIfMainUnderTest(import.meta, mainTest, {
                    outputRenderer,
                    reporters: [ reporter ],
                    root: {
                        annotations: {},
                        controls: {},
                        title: 'root'
                    }
                });
            });
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return runIfMainUnderTest(import.meta, mainTest, { runFacts: {} });
                }
            );
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return runIfMainUnderTest(import.meta, mainTest, { profile: 'microtest' });
                }
            );
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return runIfMainUnderTest(import.meta, mainTest, { cwd: 'project' });
                }
            );
            return scope.assert.collect();
        }),
        types.table({
            title: 'keeps request fields explicit for the implemented runner slice',
            cases: [
                {
                    title: 'types run request selection',
                    assertions: [
                        types.equal<IsEqual<keyof RunRequest, ExpectedRunRequestKey>, true>(),
                        types.equal<RunRequest['capabilityRestrictions']['mode'], 'disabled' | 'enabled'>(),
                        types.equal<RunRequest['execution']['mode'], 'profile-default' | 'serial'>(),
                        types.equal<RunRequest['measureProcessUsage'], boolean | null>(),
                        types.equal<RunRequest['profile'], string>()
                    ]
                },
                {
                    title: 'types run request execution and recording',
                    assertions: [
                        types.equal<IsEqual<RunRequest['processBudgetOverrides'], ProcessBudgets | null>, true>(),
                        types.equal<IsEqual<RunRequest['timingCollection'], TimingCollectionOverride>, true>(),
                        types.equal<
                            IsEqual<Pick<RunRequest, 'capture' | 'coverage' | 'order'>, {
                                readonly capture: 'buffered' | 'live';
                                readonly coverage: boolean;
                                readonly order: RunOrder;
                            }>,
                            true
                        >(),
                        types.equal<RunOrder, 'lexical' | 'plan' | 'seeded'>(),
                        types.equal<IsEqual<RunRequest['selection'], RunSelection>, true>()
                    ]
                }
            ]
        }),
        test('exposes serializable run execution facts', function (scope) {
            scope.assert(types.equal<RunExecutionFacts['engine']['kind'], 'default' | 'instance' | 'module'>());
            scope.assert(types.equal<RunExecutionFacts['capture'], 'buffered' | 'live'>());
            scope.assert(types.equal<RunExecutionFacts['coverage'], boolean>());
            scope.assert(types.equal<IsEqual<RunExecutionFacts['maxConcurrency'], MaxConcurrency>, true>());
            scope.assert(types.equal<IsEqual<RunExecutionFacts['processModel'], ProcessModel>, true>());
            scope.assert(types.equal<IsEqual<RunExecutionFacts['placementPlan'], PlacementPlan | null>, true>());
            scope.assert(types.equal<RunExecutionFacts['profile'], string>());
            scope.assert(types.equal<IsEqual<RunExecutionFacts['processUsagePolicy'], ProcessUsagePolicy>, true>());
            scope.assert(types.equal<IsEqual<RunExecutionFacts['timingCollection'], TimingCollectionMode>, true>());
            return scope.assert.collect();
        }),
        test('exposes case file set facts', function (scope) {
            scope.assert(types.equal<RunFacts['cases'][number]['fileSet'], string | null>());
            return scope.assert.collect();
        }),
        test('only exposes profile-default and serial execution requests', function (scope) {
            scope.assert(types.equal<IsAssignable<{ readonly mode: 'concurrent'; }, RunRequest['execution']>, false>());
            scope.assert(
                types.equal<IsAssignable<{ readonly mode: 'supervised-process'; }, RunRequest['execution']>, false>()
            );
            return scope.assert.collect();
        }),
        types.table({
            title: 'exposes run scheduling and family facts',
            cases: [
                {
                    title: 'types scheduling and family identity',
                    assertions: [
                        types.equal<IsEqual<RunExecutionFacts['scheduling'], Scheduling>, true>(),
                        types.equal<IsEqual<RunExecutionFacts['testFamily'], RunTestFamily>, true>(),
                        types.equal<
                            IsEqual<
                                Extract<
                                    RunExecutionFacts,
                                    { readonly processModel: 'worker-pool'; }
                                >['workerLifecycle'],
                                WorkerLifecycle
                            >,
                            true
                        >(),
                        types.equal<
                            IsEqual<
                                Extract<
                                    RunExecutionFacts,
                                    { readonly processModel: 'worker-pool'; }
                                >['workDistribution'],
                                WorkDistribution
                            >,
                            true
                        >(),
                        types.equal<
                            IsEqual<
                                Extract<RunExecutionFacts, { readonly processModel: 'worker-pool'; }>['hostProcess'],
                                RunHostProcessFacts
                            >,
                            true
                        >()
                    ]
                },
                {
                    title: 'types work distribution and identity',
                    assertions: [
                        types.equal<IsEqual<HostProcess, ExpectedRunHostProcess>, true>(),
                        types.equal<IsEqual<RunHostProcessFacts, ExpectedRunHostProcessFacts>, true>(),
                        types.equal<
                            RunHostProcessReason,
                            keyof {
                                readonly 'benchmark-isolation': true;
                                readonly debugging: true;
                                readonly 'forced-garbage-collection': true;
                                readonly 'host-isolation': true;
                                readonly 'node-arguments': true;
                                readonly profiling: true;
                            }
                        >(),
                        types.equal<IsEqual<WorkDistribution, ExpectedRunWorkDistribution>, true>(),
                        types.equal<
                            IsEqual<WorkGroup, {
                                readonly fileSets: readonly [string, ...readonly string[]];
                                readonly granularity: WorkGroupGranularity;
                                readonly name: string;
                                readonly order: WorkGroupOrder;
                                readonly scheduling: WorkGroupScheduling;
                                readonly workerLifecycle: WorkGroupWorkerLifecycle;
                            }>,
                            true
                        >()
                    ]
                }
            ]
        }),
        test('exposes worker-pool placement facts', function (scope) {
            scope.assert(types.equal<
                IsEqual<
                    Extract<RunExecutionFacts, { readonly processModel: 'worker-pool'; }>['placementPlan'],
                    PlacementPlan | null
                >,
                true
            >());
            scope.assert(types.equal<
                IsEqual<
                    Extract<RunExecutionFacts, { readonly processModel: 'worker-pool'; }>['dispatchPolicy'],
                    WorkerPoolDispatchPolicy
                >,
                true
            >());
            return scope.assert.collect();
        }),
        types.table({
            title: 'exposes work-unit planning types',
            cases: [
                {
                    title: 'types work-unit identity',
                    assertions: [
                        types.equal<IsEqual<RuntimeId['scenarios'], Readonly<Record<string, string>>>, true>(),
                        types.equal<IsEqual<WorkId['runtimes'], readonly RuntimeId[]>, true>(),
                        types.equal<IsEqual<WorkId['workload'], WorkloadId | null>, true>(),
                        types.equal<IsEqual<WorkUnit['work'], readonly [WorkId, ...readonly WorkId[]]>, true>(),
                        types.equal<IsEqual<WorkUnit['id']['mode'], WorkUnitMode>, true>()
                    ]
                },
                {
                    title: 'types worker placement and dispatch',
                    assertions: [
                        types.equal<IsEqual<WorkUnit['order'], RunOrder>, true>(),
                        types.equal<IsEqual<WorkUnit['scheduling'], Scheduling>, true>(),
                        types.equal<IsEqual<WorkUnit['workerLifecycle'], WorkerLifecycle>, true>(),
                        types.equal<
                            PlacementPlan['lanes'][number]['executor']['kind'],
                            'browser' | 'local-process' | 'local-worker' | 'remote'
                        >(),
                        types.equal<IsEqual<PlacementPlan['assignments'][number]['unit'], WorkUnit['id']>, true>(),
                        types.equal<IsEqual<PlacementPlan['resourceOwnership'], ResourceOwnershipPlan>, true>()
                    ]
                }
            ]
        }),
        test('exposes placement trace entry kinds', function (scope) {
            scope.assert(types.equal<
                IsEqual<
                    Readonly<Record<PlacementTrace['entries'][number]['kind'], true>>,
                    ExpectedPlacementTraceKinds
                >,
                true
            >());
            scope.assert(types.equal<
                IsEqual<DynamicWorkUnitId, {
                    readonly child: string;
                    readonly parent: WorkUnitId;
                }>,
                true
            >());
            scope.assert(types.equal<IsEqual<TraceWorkUnitId, DynamicWorkUnitId | WorkUnitId>, true>());
            return scope.assert.collect();
        })
    ]),
    test('exposes timing collection request types', function (scope) {
        scope.assert(types.equal<TimingCollectionOverride, 'precise' | 'profile-default'>());
        scope.assert(types.equal<TimingCollectionMode, 'precise' | 'summary'>());
        return scope.assert.collect();
    }),
    types.table({
        title: 'Worker-pool placement and leases',
        cases: [
            {
                title: 'exposes worker-count requests',
                assertions: [
                    types.equal<RunRequest['workers'], number | null>()
                ]
            },
            {
                title: 'exposes resolved worker-count facts',
                assertions: [
                    types.equal<
                        IsEqual<
                            Extract<RunExecutionFacts, { readonly processModel: 'worker-pool'; }>['workerCount'],
                            RunWorkerCountFacts
                        >,
                        true
                    >(),
                    types.equal<
                        IsEqual<RunWorkerCountFacts, {
                            readonly hostMaximum: number;
                            readonly profileMaximum: number | null;
                            readonly requested: number | null;
                            readonly resolved: number;
                        }>,
                        true
                    >()
                ]
            },
            {
                title: 'exposes worker-pool profile maximums',
                assertions: [
                    types.equal<
                        [{
                            readonly execution: {
                                readonly maxWorkers: number;
                                readonly processModel: 'worker-pool';
                            };
                            readonly files: ProjectProfileFiles;
                            readonly testFamily: 'integration';
                        }] extends [ProjectIntegrationProfileConfig] ? true : false,
                        true
                    >()
                ]
            },
            {
                title: 'exposes per-executor concurrency limits',
                assertions: [
                    types.equal<MaxConcurrency, number | 'unlimited'>(),
                    types.equal<IsEqual<MicrotestExecution['maxConcurrency'], MaxConcurrency>, true>(),
                    types.equal<IsEqual<IntegrationExecution['maxConcurrency'], MaxConcurrency>, true>(),
                    types.equal<
                        IsAssignable<{
                            readonly maxConcurrency: 'unlimited';
                            readonly processModel: 'in-process';
                        }, ProjectMicrotestExecution>,
                        true
                    >(),
                    types.equal<
                        IsAssignable<{
                            readonly maxConcurrency: 'unlimited';
                            readonly processModel: 'worker-pool';
                        }, ProjectIntegrationExecution>,
                        true
                    >()
                ]
            },
            {
                title: 'exposes worker-pool assignment policy facts',
                assertions: [
                    types.equal<
                        IsEqual<
                            Extract<RunExecutionFacts, { readonly processModel: 'worker-pool'; }>['assignmentPolicy'],
                            WorkerPoolAssignmentPolicy
                        >,
                        true
                    >(),
                    types.equal<
                        WorkerPoolAssignmentPolicy,
                        'case-count-balanced' | 'duration-history-balanced' | 'stable'
                    >(),
                    types.equal<WorkerPoolDispatchPolicy, 'dynamic-lease' | 'static-assignment'>()
                ]
            }
        ]
    })
]);
