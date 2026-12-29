import { withImplementationPlan } from '../engine/body-reference-plan.ts';
import { createDefaultWorkId, workIdentityKey, type CaseId, type WorkId } from '../test-backbone/identity.ts';
import type {
    BenchmarkProfileConfig,
    IntegrationProfileConfig,
    MaxConcurrency,
    ProcessBudgets,
    Scheduling
} from '../config/types.ts';
import type { SnapshotRun } from './snapshot-wire.ts';
import { assertFrozenAssignmentInputs } from './workload-input-validation.ts';
import type {
    FrozenFamilyDefinition,
    ReplayWire,
    FrozenWorkloadInput,
    RunFacts,
    FrozenMicrotestPolicy,
    CollectedRunPlan,
    RunCommand,
    RunRequest,
    RunCollectionRoot,
    RunTestFamily
} from './run-types.ts';
import type { RunExecutionTransport } from './execution-session-context.ts';
import type {
    BenchmarkProfilePass,
    PropertyCorpusSnapshot,
    PropertyPolicy,
    ReporterEvent,
    RunResult,
    ProcessUsageSnapshot,
    TestPlan
} from './run-engine-primitives.ts';
import type { AttachmentEndpoint } from './attachment-protocol.ts';
import { projectTransportEvent, projectTransportResult } from './transport-thrown-evidence.ts';

type AnalysisCollection = NonNullable<RunFacts['family']>['collection'];
type RunEngineSelection = RunCommand['engine'];

type SupervisedCommandBase = {
    readonly analysis?: true | undefined;
    readonly implementations: RunFacts['implementations'];
    readonly implementationContext: { readonly projectRoot: string; };
    readonly snapshots: SnapshotRun | null;
    readonly replay: ReplayWire | null;
    readonly seed: string;
    readonly benchmarkProfilePass?: BenchmarkProfilePass | undefined;
    readonly benchmarkNormalization: RunFacts['benchmarkNormalization'];
    readonly benchmarkGarbageCollection: BenchmarkProfileConfig['garbageCollection'] | null;
    readonly propertyPolicy: PropertyPolicy | null;
    readonly debug: RunFacts['execution']['debug'];
    readonly failureArtifacts: RunFacts['execution']['failureArtifacts'];
    readonly retryPolicy: IntegrationProfileConfig['retries'];
    readonly capabilityRestrictions: {
        readonly mode: 'disabled' | 'enabled';
    };
    readonly capture: RunRequest['capture'];
    readonly collectionTimeoutMilliseconds: number;
    readonly cwd: string;
    readonly definitionLocationCapture: FrozenFamilyDefinition['definitionLocationCapture'];
    readonly engine: Exclude<RunEngineSelection, { readonly kind: 'instance'; }>;
    readonly paths: readonly string[];
    readonly hardTimeoutMilliseconds: number;
    readonly maxConcurrency: MaxConcurrency;
    readonly processBudgets: ProcessBudgets;
    readonly processUsageSamplingIntervalMilliseconds: number | null;
    readonly root: RunCollectionRoot;
    readonly scheduling: Scheduling;
    readonly family: FrozenFamilyDefinition | null;
    readonly testFamily: RunTestFamily;
    readonly timeoutMilliseconds: number;
};

type SupervisedCollectionMode = {
    readonly kind: 'collect';
} | { readonly kind: 'collect-frozen'; readonly policy: FrozenMicrotestPolicy; };
type OrdinarySupervisedExecution = {
    readonly kind: 'run';
} | {
    readonly kind: 'run-frozen';
    readonly policy: FrozenMicrotestPolicy;
} | {
    readonly kind: 'run-session';
    readonly policy: FrozenMicrotestPolicy;
    readonly session: RunExecutionTransport;
};
type WitnessSupervisedExecution = {
    readonly kind: 'run';
    readonly propertyReplay: PropertyCorpusSnapshot['checkedIn'][number];
};
export type SupervisedExecutionMode = OrdinarySupervisedExecution | WitnessSupervisedExecution;

export type SupervisedCollectCommand = SupervisedCollectionMode & SupervisedCommandBase;
export type SupervisedRunCommand = SupervisedCommandBase & SupervisedExecutionMode;

export type SupervisedChildCommand = SupervisedCollectCommand | SupervisedRunCommand;

export const supervisedChildCorrelationId = 'supervised-run';
export const supervisedCancellationCorrelationId = 'supervised-run-cancellation';

type WorkAssignmentCommand = {
    readonly analysisCollection?: AnalysisCollection | undefined;
    readonly implementations: RunFacts['implementations'];
    readonly corpus: PropertyCorpusSnapshot;
    readonly propertyPolicies: readonly { readonly work: WorkId; readonly policy: PropertyPolicy; }[];
    readonly workloadInputs: readonly FrozenWorkloadInput[];
    readonly attachmentEndpoint: AttachmentEndpoint | null;
    readonly assignedWork: readonly WorkId[];
    readonly kind: 'assign';
};

type LegacyCaseAssignmentCommand = {
    readonly implementations: RunFacts['implementations'];
    readonly attachmentEndpoint: AttachmentEndpoint | null;
    readonly assignedCases: readonly CaseId[];
    readonly kind: 'assign';
};

export type SupervisedAssignmentCommand = LegacyCaseAssignmentCommand | WorkAssignmentCommand;
export type SupervisedAnalysisSelection = {
    readonly kind: 'select-analysis';
    readonly workIds: readonly WorkId[];
};
export type SupervisedWorkCommand = SupervisedAnalysisSelection | SupervisedAssignmentCommand;
export type SupervisedParentMessage = SupervisedChildCommand | SupervisedWorkCommand;
export type CollectSupervisedAnalysis = (workIds: readonly WorkId[]) => Promise<AnalysisCollection>;

function hasAssignedWork(assignment: SupervisedAssignmentCommand): assignment is WorkAssignmentCommand {
    return Object.hasOwn(assignment, 'assignedWork');
}

export function assignedAnalysisCollection(assignment: SupervisedAssignmentCommand): AnalysisCollection | undefined {
    return hasAssignedWork(assignment) ? assignment.analysisCollection : undefined;
}

export function assignedPropertyCorpus(assignment: SupervisedAssignmentCommand): PropertyCorpusSnapshot {
    return hasAssignedWork(assignment) ? assignment.corpus : { checkedIn: [], localCache: [], diagnostics: [] };
}

function hasSupervisedPropertyReplay(
    command: SupervisedRunCommand
): command is SupervisedCommandBase & WitnessSupervisedExecution {
    return Object.hasOwn(command, 'propertyReplay');
}

export function supervisedPropertyReplay(
    command: SupervisedRunCommand
): WitnessSupervisedExecution['propertyReplay'] | null {
    return hasSupervisedPropertyReplay(command) ? command.propertyReplay : null;
}

export function supervisedAssignedWork(assignment: SupervisedAssignmentCommand): readonly WorkId[] {
    return hasAssignedWork(assignment)
        ? assignment.assignedWork
        : assignment.assignedCases.map(createDefaultWorkId);
}

export type SupervisedChildMessage = {
    readonly collectedPlan: CollectedRunPlan;
    readonly kind: 'collected';
    readonly runnerErrors: readonly RunResult['runnerErrors'][number][];
} | {
    readonly event: ReporterEvent;
    readonly kind: 'event';
} | {
    readonly kind: 'analysis-collected';
    readonly collection: AnalysisCollection;
} | {
    readonly kind: 'execution-checkpoint';
    readonly data: RunExecutionTransport['data'];
} | {
    readonly kind: 'execution-data';
    readonly data: RunExecutionTransport['data'];
} | {
    readonly kind: 'result';
    readonly result: RunResult;
} | {
    readonly kind: 'sample';
    readonly sample: ProcessUsageSnapshot;
} | {
    readonly kind: 'timing';
    readonly span: NonNullable<RunResult['timings']['precise']>['spans'][number];
};

export function supervisedEventMessage(event: ReporterEvent): SupervisedChildMessage {
    return { kind: 'event', event: projectTransportEvent(event) };
}

export function supervisedResultMessage(
    result: RunResult,
    policy: SupervisedRunCommand['failureArtifacts']
): SupervisedChildMessage {
    return { kind: 'result', result: projectTransportResult(result, policy) };
}

export function frozenSupervisedPolicy(command: SupervisedChildCommand): FrozenMicrotestPolicy | null {
    return command.kind === 'collect' || command.kind === 'run' ? null : command.policy;
}

function casesByIdentity(testPlan: TestPlan): ReadonlyMap<string, TestPlan['cases'][number]> {
    return new Map(testPlan.cases.map(function toEntry(testCase) {
        return [ workIdentityKey(testCase.workId), testCase ];
    }));
}

function assignedTestPlanCase(
    casesByKey: ReadonlyMap<string, TestPlan['cases'][number]>,
    work: WorkId
): TestPlan['cases'][number] {
    const assigned = casesByKey.get(workIdentityKey(work));

    if (assigned === undefined) {
        throw new Error('Supervised child test plan did not match assigned work identities.');
    }

    return assigned;
}

function selectAssignedCases(
    testPlan: TestPlan,
    assignedWork: readonly WorkId[]
): TestPlan {
    const casesByKey = casesByIdentity(testPlan);
    const cases = assignedWork.map(function toAssignedCase(work) {
        return assignedTestPlanCase(casesByKey, work);
    });

    const first = cases[0];

    if (first === undefined) {
        throw new Error('Supervised child test plan did not match assigned work identities.');
    }

    return {
        ...testPlan,
        cases: [ first, ...cases.slice(1) ]
    };
}

function isWorkAssignment(assignment: SupervisedAssignmentCommand): assignment is WorkAssignmentCommand {
    return Object.hasOwn(assignment, 'assignedWork');
}

export function supervisedAssignedPlan(testPlan: TestPlan, assignment: SupervisedAssignmentCommand): TestPlan {
    const selected = selectAssignedCases(testPlan, supervisedAssignedWork(assignment));
    assertFrozenAssignmentInputs(
        selected,
        isWorkAssignment(assignment) ? assignment.workloadInputs : [],
        isWorkAssignment(assignment) ? assignment.propertyPolicies : []
    );
    return withImplementationPlan(selected, { catalog: assignment.implementations, admission: 'all' });
}
