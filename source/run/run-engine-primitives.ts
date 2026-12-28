import type {
    BenchmarkProfilingRequest as BenchmarkProfilingRequestDefinition,
    BenchmarkProfilePass as BenchmarkProfilePassDefinition,
    BenchmarkProfileKind as BenchmarkProfileKindDefinition,
    BenchmarkProfileOutcome as BenchmarkProfileOutcomeDefinition,
    BenchmarkProfileReport as BenchmarkProfileReportDefinition
} from '../engine/benchmark-profiling.ts';

import type { AttachmentLimits as AttachmentLimitsDefinition } from '../test-backbone/runtime-attachment.ts';
import type {
    TestFamilyId as TestFamilyIdDefinition,
    AttemptId as AttemptIdDefinition,
    WorkId as WorkIdDefinition,
    RuntimeId as RuntimeIdDefinition,
    WorkloadId as WorkloadIdDefinition
} from '../test-backbone/identity.ts';
import type {
    ExecutionDriver as ExecuteDefinition,
    ExecuteDependencies as ExecuteDependenciesDefinition
} from '../engine/execution.ts';
import type {
    ReporterDelivery as ReporterDeliveryDefinition,
    ReporterDispatcher as ReporterDispatcherDefinition
} from '../engine/reporter-dispatcher.ts';
import type { ReporterEvent as ReporterEventDefinition } from '../engine/reporter.ts';
import type {
    RunReport as RunReportDefinition,
    OrphanedNode as OrphanedNodeDefinition,
    RunArtifact as RunArtifactDefinition,
    RunResult as RunResultDefinition,
    RunnerError as RunnerErrorDefinition,
    PerTestResult as PerTestResultDefinition
} from '../engine/run-result.ts';
import type {
    ProcessUsageSnapshot as ProcessUsageSnapshotDefinition,
    RunProcessUsage as RunProcessUsageDefinition,
    RunProcessUsageTracker as RunProcessUsageTrackerDefinition
} from '../engine/process-usage.ts';
import type {
    TestPlanRootOptions as TestPlanRootOptionsDefinition,
    TestPlan as TestPlanDefinition,
    TestPlanCase as TestPlanCaseDefinition
} from '../test-backbone/test-plan.ts';
import type {
    PropertyCorpusSnapshot as PropertyCorpusSnapshotDefinition,
    ImplementationCatalog as ImplementationCatalogDefinition,
    ImplementationDeclaration as ImplementationDeclarationDefinition,
    Engine as EngineDefinition,
    FamilyRunFacts as FamilyRunFactsDefinition,
    NonEmptyReadonlyArray as NonEmptyReadonlyArrayDefinition,
    SourceLocation as SourceLocationDefinition,
    SerializedValue as SerializedValueDefinition
} from '../packages/engine/engine.entry-point.ts';

export type PropertyCorpusSnapshot = PropertyCorpusSnapshotDefinition;

export type Engine = EngineDefinition;
export type Execute = ExecuteDefinition;
export type PerTestResult = PerTestResultDefinition;
export type ReporterDelivery = ReporterDeliveryDefinition;
export type ReporterDispatcher = ReporterDispatcherDefinition;
export type ReporterEvent = ReporterEventDefinition;
export type ProcessUsageSnapshot = ProcessUsageSnapshotDefinition;
export type RunArtifact = RunArtifactDefinition;
export type RunProcessUsage = RunProcessUsageDefinition;
export type RunProcessUsageTracker = RunProcessUsageTrackerDefinition;
export type RunResult = RunResultDefinition;
export type RunReport = RunReportDefinition;
export type RunnerError = RunnerErrorDefinition;
export type TestPlan = TestPlanDefinition;
export type TestPlanCase = TestPlanCaseDefinition;

export type TestRuntimePolicy = NonNullable<NonNullable<Parameters<ExecuteDefinition>[1]>['runtimePolicy']>;
export type AttachmentLimits = AttachmentLimitsDefinition;
export type AttemptId = AttemptIdDefinition;
export type WorkId = WorkIdDefinition;
export type RuntimeId = RuntimeIdDefinition;
export type WorkloadId = WorkloadIdDefinition;
export type OrphanedNode = OrphanedNodeDefinition;
export type TestPlanRootOptions = TestPlanRootOptionsDefinition;

type PropertyExecution = Extract<TestPlanCaseDefinition['execution'], { readonly bodyMode: 'property'; }>;
export type PropertyBodyDefinition = PropertyExecution['definition'];
export type PropertyPolicy = Extract<PropertyExecution['policy'], { readonly kind: 'resolved'; }>['policy'];

export type ExecuteDependencies = ExecuteDependenciesDefinition;

export type TestFamilyId = TestFamilyIdDefinition;

export type FamilyRunFacts = FamilyRunFactsDefinition;
export type NonEmptyReadonlyArray<Value> = NonEmptyReadonlyArrayDefinition<Value>;
export type SourceLocation = SourceLocationDefinition;
export type SerializedValue = SerializedValueDefinition;

export type ImplementationCatalog = ImplementationCatalogDefinition;
export type ImplementationDeclaration = ImplementationDeclarationDefinition;

export type BenchmarkProfilingRequest = BenchmarkProfilingRequestDefinition;
export type BenchmarkProfilePass = BenchmarkProfilePassDefinition;
export type BenchmarkProfileKind = BenchmarkProfileKindDefinition;
export type BenchmarkProfileOutcome = BenchmarkProfileOutcomeDefinition;
export type BenchmarkProfileReport = BenchmarkProfileReportDefinition;
