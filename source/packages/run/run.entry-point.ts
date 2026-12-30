import { glob, realpath, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRunIfMain } from '../../run/run-if-main.ts';
import { createDirectProfileResolver } from '../../run/run-if-main-profile.ts';
import { runDirectEntrypoint } from '../../run/run-orchestrator.entry-point.ts';
import type { CaseHistoryInspection, InspectCaseHistoryRequest } from '../../run/case-history-inspection-types.ts';
import type { CompareRunsRequest, RunComparison } from '../../run/run-comparison-types.ts';
import type { InspectRunRequest, RunInspection } from '../../run/run-inspection-types.ts';
import { installNodePlatform } from '../../platform/install-node-platform.ts';
import { loadConfig } from './config.entry-point.ts';

installNodePlatform();

export { parseRunnerResult } from '../../run/runner-result.ts';
export type { RunOrigin } from '../../run-record-header.ts';
export type { RecordEvidenceLocation } from '../../run/record-evidence-location.ts';
export type { RunRecordHeader } from '../../run-record-header.ts';
export { createNodeFileStore, type FileStore } from '../../file-store.ts';

const resolveDirectProfile = createDirectProfileResolver({
    fileURLToPath,
    glob,
    loadConfig,
    realpath,
    stat
});

export const runIfMain = createRunIfMain({
    currentWorkingDirectory() {
        return process.cwd();
    },
    readExitCode() {
        return process.exitCode;
    },
    resolveDirectProfile,
    runDirectEntrypoint,
    setExitCode(exitCode) {
        process.exitCode = exitCode;
    },
    stderr: process.stderr
});

export { orchestrator } from '../../run/run-orchestrator.entry-point.ts';
export {
    createInvocationBudget,
    InvocationDeadlineExceededError,
    isInvocationCancellation,
    type InvocationBudget
} from '../../invocation-budget.ts';
export { executionTermination } from '../../execution-termination.ts';
export { parseRunExecutionFailure } from '../../run/execution-failure-schema.ts';
export { runExecutionFailure, restoreRunExecutionFailure } from '../../run/execution-failure.ts';
export type { RunExecutionFailure } from '../../run/execution-failure-schema.ts';
export type {
    RunExecutionLifecycle,
    RunExecutionLifecycleFactory,
    RunExecutionSessionOptions
} from '../../run/run-types.ts';
export type {
    RunExecutionInvocation,
    RunExecutionReply,
    RunExecutionSession
} from '../../run/execution-session-types.ts';
export { parseFrozenMicrotestPolicy } from '../../run/frozen-run-policy.ts';
export { createRandomRunSeed } from '../../run/run-seed.ts';
export { parseRunSelection } from '../../run/run-selection-schema.ts';
export {
    serializeRunDiagnostics,
    parseSerializedRunDiagnostics,
    type SerializedRunDiagnostics
} from '../../run/run-record-result.ts';
export { parseRunArtifacts } from '../../run/run-artifact-schema.ts';
export type { RunnerResult } from '../../run/run-types.ts';
export { parseRunResult, parseRunnerError } from '../../run/run-result-schema.ts';
export { workIdentityKey } from '../../test-backbone/identity.ts';
export type { PerTestResult, RunnerError } from '../../run/run-engine-primitives.ts';
export { withFileModuleBoundary } from '../../run/file-module-boundary.ts';
export type { FileModuleBoundary } from '../../run/run-types.ts';
export type {
    FreezePolicyInput,
    FrozenMicrotestPolicy,
    FrozenRunCommand,
    RunPolicySource
} from '../../run/run-types.ts';
export {
    defineConfig,
    normalizeConfig,
    loadConfig,
    ConfigError
} from './config.entry-point.ts';
export { RunCollectionError, RunExecutionPlanError, RunResolutionError } from '../../run/run-errors.ts';
export type {
    IntegrationRetryPolicy,
    RetryArtifactPolicy,
    ProjectIntegrationRetryPolicy
} from './config.entry-point.ts';
export type {
    PlannedResourceOwner,
    ResourceOwnerPlacement,
    ResourceOwnershipPlan
} from '../../run/resource-ownership-plan.ts';
export type {
    ProjectCoverageOutput,
    ProjectCoveragePolicy,
    ProjectCoverageSources,
    ProjectCoverageThresholds,
    ProjectAttachmentLimits,
    Config,
    ProjectIntegrationExecution,
    ProjectIntegrationProfileConfig,
    ProjectMeasuredProcessUsage,
    ProjectMicrotestExecution,
    ProjectMicrotestProfileConfig,
    ProjectPropertyProfileConfig,
    ProjectProfileFiles,
    ProjectProfileConfig,
    ProjectProfilesConfig,
    ProjectProcessBudgets,
    ProjectProcessUsageConfig,
    ProjectTimingProfilePolicy,
    ProjectTimeoutConfig,
    ProjectUnmeasuredProcessUsage
} from '../../config/config.ts';
export type {
    LoadedConfig,
    ConfigLoader,
    ConfigLoaderDependencies,
    ConfigLoadRequest
} from '../../config/config-loader.ts';
export type {
    RunIfMain,
    RunIfMainDependencies
} from '../../run/run-if-main.ts';
export type {
    RunIfMainProfileResolver,
    RunIfMainProfileResolverDependencies
} from '../../run/run-if-main-profile.ts';
export type {
    RunIfMainOptions,
    RunIfMainRootOptions
} from '../../run/run-if-main-options.ts';
export type {
    ExecutionPlanResourceFacts,
    RunExecutionPlanConflict,
    RunResolutionErrorCode
} from '../../run/run-errors.ts';
export type { RunInvocationTimingOptions } from '../../run/run-timing-collection.ts';
export type {
    RuntimeDimensions,
    RuntimeId,
    RuntimeScenarioBindings,
    WorkId,
    WorkloadId
} from '../../test-backbone/identity.ts';
export type {
    DynamicWorkUnitId,
    PlacementAttemptId,
    PlacementAttemptInterruptionCause,
    PlacementAttemptReason,
    PlacementRecoveryDecision,
    PlacementTrace,
    PlacementTraceEntry,
    PlacementWorkerId,
    TraceWorkUnitId
} from '../../run/placement-trace.ts';
export type {
    CollectedRun,
    CollectedRunInvocation,
    InitializedRun,
    CollectedRunCase,
    CollectedRunFile,
    CollectedRunPlan,
    ExecutorDescriptor,
    PlacementAssignment,
    PlacementLane,
    PlacementPlan,
    ResolvedRun,
    ResolvedRunPlan,
    RunCaseFacts,
    RunCommand,
    RunCommandInput,
    ConfiguredRunCommand,
    RunInvocationOptions,
    RunDebugRequest,
    RunEngineFacts,
    RunEnvironmentFacts,
    RunExecutionRequest,
    RunExecutionFacts,
    RunFacts,
    RunHostProcessFacts,
    RunHostProcessReason,
    BenchmarkOrchestrator,
    BenchmarkBaselineCommand,
    BenchmarkBaselineListCommand,
    BenchmarkBaselineOrchestrator,
    BenchmarkBaselineRunResult,
    RunReporterDeliveryResult,
    RunReproducibilityFacts,
    RunRequest,
    RunSeed,
    RunShard,
    RunTestFamily,
    RunWorkerCountFacts,
    SerializedValue,
    DuplicateExecutionSafety,
    WorkUnitId,
    WorkUnit,
    WorkUnitMode
} from '../../run/run-types.ts';
export type { RunOrchestrator } from '../../run/run-orchestrator-types.ts';
export type {
    CoverageOutput,
    NormalizedConfig,
    CoveragePolicy,
    CoverageSourcePolicy,
    CoverageThresholds,
    HostProcess,
    IntegrationExecution,
    IntegrationProfileConfig,
    LoaderConfig,
    MaxConcurrency,
    MicrotestExecution,
    MicrotestProfileConfig,
    RunOrder,
    ProcessModel,
    ProfileConfig,
    BenchmarkExecution,
    BenchmarkProfileConfig,
    TestProfileConfig,
    PropertyProfileConfig,
    ProfileFiles,
    ProfilesConfig,
    ProcessBudgets,
    ProcessUsagePolicy,
    Scheduling,
    TimeoutPolicy,
    TimingCollectionMode,
    TimingCollectionOverride,
    TimingProfilePolicy,
    WorkDistribution,
    WorkGroup,
    WorkGroupGranularity,
    WorkGroupOrder,
    WorkGroupScheduling,
    WorkGroupWorkerLifecycle,
    WorkerPoolAssignmentPolicy,
    WorkerPoolDispatchPolicy,
    WorkerPoolHedgingPolicy,
    WorkerLifecycle
} from '../../config/types.ts';
export type { RunEngineSelection } from '../../run/run-request-types.ts';
export type {
    RunFilter,
    RunRuntimeDimensionFilter,
    RunRuntimeFilter,
    RunRuntimeScenarioFilter,
    RunRuntimeVariantFilter,
    RunSelection,
    RunStringFilterField
} from '../../run/run-request-types.ts';
export type {
    ResolvedRuntime,
    RunRecord,
    CompactRunRecord,
    CompactRunResult,
    SingleRunRecord,
    RunRecordCoverage,
    RunRecordRequest,
    RunRecordResult,
    RunRecordVersions
} from '../../run/run-record-types.ts';

export type { ProjectBenchmarkProfileConfig } from '../../config/schema.ts';
export type { BenchmarkHostLimits, BenchmarkHostPolicy } from '../../config/benchmark-host.ts';
export type {
    BenchmarkHostAssessment,
    BenchmarkPlacementFacts,
    BenchmarkPlacementLimit,
    BenchmarkHostCheck,
    BenchmarkHostSnapshot,
    HostReading
} from '../../bench/benchmark-host-snapshot.ts';

export type { BenchmarkGarbageCollectionPolicy } from '../../engine/benchmark-result.ts';

export type {
    RunRecordPersistenceFacts,
    RunRecordPersistenceMode,
    RunRecordPersistenceReason,
    RunRecordProfilePolicy
} from '../../config/types.ts';

export async function inspectRun(request: InspectRunRequest): Promise<RunInspection> {
    const inspection = await import('../../run/run-inspection-query.ts');
    return await inspection.inspectRun(request);
}

export type { CompletionReceipt } from '../../engine/completion-receipt.ts';

export type {
    InspectRunRequest,
    RunInspection,
    RunInspectionArtifact,
    RunInspectionEntry,
    RunInspectionEvidenceState,
    RunInspectionOwner,
    RunInspectionQuery,
    RunInspectionSection
} from '../../run/run-inspection-types.ts';

export async function inspectCaseHistory(request: InspectCaseHistoryRequest): Promise<CaseHistoryInspection> {
    const inspection = await import('../../run/case-history-inspection.ts');
    return await inspection.inspectCaseHistory(request);
}

export type {
    CaseHistoryInspection,
    CaseHistoryObservation,
    InspectCaseHistoryRequest
} from '../../run/case-history-inspection-types.ts';

export async function compareRuns(request: CompareRunsRequest): Promise<RunComparison> {
    const comparison = await import('../../run/run-comparison.ts');
    return await comparison.compareRuns(request);
}

export type {
    CompareRunsRequest,
    OneSidedRunObservation,
    RunComparison,
    RunVerdictTransition,
    UnavailableRunComparisonSide,
    UnfinishedRunWork
} from '../../run/run-comparison-types.ts';
export type { RunConditionDifference } from '../../run/run-comparison-conditions.ts';

export { HistoryReadError } from '../../run/history-state-error.ts';
export { createHistory } from '../../run/history.ts';
export type {
    History,
    HistoryOptions,
    HistoryRunSummary,
    HistoryScope,
    HistoryPruneResult,
    HistoryClearResult,
    HistoryPruneRequest,
    HistoryClearRequest
} from '../../run/history-types.ts';

export { inspectCorpus, promoteWitness, migrateCorpus } from '../../run/corpus.ts';
export { CorpusOperationError } from '../../run/corpus-types.ts';
export type {
    CorpusSource,
    CorpusCodec,
    CorpusRequest,
    CorpusEntryInspection,
    CorpusInspection,
    CorpusWritePreview,
    CorpusWriteRequest,
    CorpusWriteResult,
    CorpusOperationErrorCode
} from '../../run/corpus-types.ts';

export type {
    ReplayContext,
    ReplayRunCommand,
    ReplayWitnessInput,
    ReplayOperations
} from '../../run/replay-types.ts';

export type { ReplayWitnessRequest, ReplayWitnessCommand } from '../../run/witness-replay-request.ts';

export { selectedTestPlan as selectTestPlan } from '../../run/run-selection.ts';

export { defineBaselineAdapter } from '../../run/baseline-adapter.ts';
export type {
    BaselineAdapterDefinition,
    BaselinePayload,
    OrdinaryBaselineAdapter,
    OrdinaryBaselineEvaluation,
    OrdinaryBaselineSubtype,
    OrdinaryObservationInput
} from '../../baselines/ordinary-baseline-adapter.ts';

export type {
    BaselineCommand,
    BaselineListCommand,
    BaselineOrchestrator,
    BaselineRunResult
} from '../../run/baseline-types.ts';
export { readOrdinaryBaselineReport } from '../../run/baseline-report.ts';
export type { OrdinaryBaselineReport } from '../../run/baseline-report.ts';
export type { StoredOrdinaryBaseline } from '../../run/baseline-record.ts';

export { parseAdapterFacts } from '../../config/adapter-facts.ts';

export { packageVersion, type PackageVersion } from '../../package-version.ts';

export {
    planTestSelection,
    type TestPlanSelection,
    type TestPlanSelectionOptions
} from '../../run/test-plan-selection.ts';
export { expandRuntimeMatrices as expandTestPlanRuntimes } from '../../test-backbone/runtime-matrix-expansion.ts';

export type {
    FamilySettingsOf,
    ProjectFamilyProfileConfig,
    CommonFamilyProfileConfig
} from '../../config/profile-config.ts';
export type { DefinedFamilyProfile } from '../../config/types.ts';

export { mergeResults } from '../../run/merge-results.ts';
export type { MergeResultsCommand, MergeResultsInput, MergedRunRecord } from '../../run/merge-results-types.ts';

export { readBenchmarkProfileReport } from '../../run/benchmark-profile-report.ts';
export type { BenchmarkInvocationOptions } from '../../run/run-types.ts';
export type { BenchmarkProfileReport, BenchmarkProfilingRequest } from '../../engine/benchmark-profiling.ts';
