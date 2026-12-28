import { defaultEngine } from '../../engine/standard-engine.ts';

export type { BaselineRunReport, BaselineReportSummary } from '../../engine/baseline-report.ts';
export type { FailureFollowUp, RunCompletionState, RunReport } from '../../engine/run-result.ts';

export const {
    createPropertyTestCase,
    createBenchmarkTestCase,
    createRoot,
    createSuite,
    createSkippedTestCase,
    createTable,
    createTestCase,
    createThrowingTestCase,
    createWorkloadTestCase,
    createTestPlan,
    createTestPlanFromTestFiles,
    execute,
    prepareFamily,
    ownsTestNode
} = defaultEngine;
export { defineBodyReference } from '../../test-backbone/body-reference.ts';
export { isBodyReference, mapBodyReference } from '../../test-backbone/test-body.ts';
export type { BodyReference } from '../../test-backbone/body-reference.ts';
export type { BodyImplementation } from '../../test-backbone/test-body.ts';
export { defineImplementationReference } from '../../implementation-reference.ts';
export type {
    ImplementationReference,
    ImplementationFacts,
    ImplementationInputContext,
    ImplementationExport,
    ImplementationRealm,
    ModuleReference
} from '../../implementation-reference.ts';
export { prepareImplementation, withPreparedImplementation } from '../../implementation-preparation.ts';
export type {
    PreparedImplementation,
    ImplementationPreparation,
    ImplementationAdmission
} from '../../implementation-preparation.ts';
export type {
    AttachmentMetadata,
    AttachmentWriter,
    AttachmentLimits,
    RuntimeAttachments,
    RuntimeAttachmentArtifact
} from '../../test-backbone/runtime-attachment.ts';
export { attachTestBodyFamily, forwardTestBodyFamily, readTestBodyFamily } from '../../test-backbone/test-body.ts';
export {
    attachTestBodyOrigin,
    captureTestBodyOrigin,
    forwardTestBodyOrigin,
    readTestBodyOrigin,
    isTableBodyOrigin
} from '../../test-backbone/test-body.ts';
export type { TestBodyOrigin, TestBodyFamilyAttachment } from '../../test-backbone/test-body.ts';

export type {
    PropertyPolicy,
    PropertySettings,
    PropertySettingsDeclaration,
    PropertyBodyDefinition,
    PropertyPolicyResolution
} from '../../test-backbone/property-node.ts';

export { attachBenchmarkCalibrationBody, readBenchmarkCalibrationBody } from '../../engine/benchmark-node.ts';
export type { BenchmarkCalibrationBody } from '../../engine/benchmark-node.ts';
export { maximumRetainedSamples, minimumInferentialSamples } from '../../engine/benchmark-limits.ts';
export { resolveBenchmarkGarbageCollection } from '../../engine/benchmark-garbage-collection.ts';
export type {
    BenchmarkDefinitionSummary,
    CalibrationIdentity,
    CalibrationSnapshot,
    CalibrationResult,
    SavedCalibration,
    BenchmarkNormalizationContext,
    NormalizationRuleSummary,
    BenchmarkMetricNormalization,
    BenchmarkNormalizationEvidence,
    BenchmarkGarbageCollectionPolicy,
    BenchmarkGarbageCollectionRequest,
    BenchmarkGarbageCollectionResult,
    ResolvedBenchmarkLifecyclePolicy,
    BenchmarkCooldownPolicy,
    BenchmarkCooldownResult,
    BenchmarkLifecyclePolicy,
    BenchmarkLifecycleResult,
    BenchmarkWorkload,
    BenchmarkBudgetResult,
    BenchmarkExecutionResult,
    BenchmarkMetricSummary,
    BudgetStatistic,
    SamplingPolicy
} from '../../engine/benchmark-result.ts';
export type { MetricProvenance, MetricReading } from '../../engine/benchmark-metrics.ts';

export type {
    CollectedFamilyRun,
    FamilyExecuteOptions,
    FamilyRunFacts,
    FamilyPreparationFacts,
    PrepareFamilyRequest,
    PreparedFamilyRun
} from '../../engine/family-run.ts';

export type { Engine, TestPlanFactory, TestPlanFromTestFilesFactory } from '../../engine/engine.ts';
export type {
    BenchmarkGarbageCollectionCapability
} from '../../engine/benchmark-garbage-collection.ts';
export type { Execute, ExecuteExecution, ExecuteOptions } from '../../engine/execution.ts';
export type { ExecuteResultFinalizer } from '../../engine/execution-options.ts';
export type {
    CoverageArtifact,
    CoverageArtifactPayload,
    CoverageMetric,
    CoverageReportFile,
    CoverageRunnerErrorCause,
    CoverageThresholdFailure
} from '../../engine/coverage-artifact.ts';
export type {
    TestPlanFromTestFilesOptions,
    TestPlan,
    TestPlanCase,
    TestPlanCaseBody,
    TestPlanCaseExecution
} from '../../test-backbone/test-plan.ts';
export { formatCaseId, workIdentityKey } from '../../test-backbone/identity.ts';
export { canonicalIdentityJson } from '../../canonical-identity.ts';
export { snapshotValidatedJson } from '../../attachments/json-snapshot.ts';
export type {
    CaseId,
    RuntimeDimensions,
    RuntimeId,
    RuntimeScenarioBindings,
    TestId,
    WorkId,
    WorkloadId,
    AttemptId,
    TestFamilyId
} from '../../test-backbone/identity.ts';
export {
    type DefinedReporter,
    type DirectorySinkDeclaration,
    type FileSinkDeclaration,
    type FinalResultReporter,
    type MemorySinkDeclaration,
    type ManagedStandardOutputSinkDeclaration,
    type RealTimeReporter,
    type Reporter,
    type ReporterEvent,
    type RunFacts,
    type SinkDeclaration,
    type RawStandardOutputSinkDeclaration,
    type StandardOutputSinkDeclaration,
    type StreamSinkDeclaration,
    defineReporter,
    isReporter,
    ReporterSinkConflictError,
    validateReporterSinks
} from '../../engine/reporter.ts';
export type { ReporterDispatcher, ReporterDispatcherDependencies } from '../../engine/reporter-dispatcher.ts';
export type { ReportingContext } from '../../engine/reporting-context.ts';
export {
    formatAssertionSourceLocations,
    formatDefinitionLocations,
    formatSourceLocation,
    relativizeSourceLocationPath
} from '../../engine/reporting-context.ts';
export {
    createPlainOutputRenderer,
    defineOutputRenderer,
    isOutputRenderer
} from '../../engine/reporter-output.ts';
export type {
    DefinedOutputRenderer,
    OutputIntentAnnotation,
    OutputIntentRole,
    OutputIntentSeverity,
    OutputLineIntent,
    OutputLineWriter,
    OutputRenderer,
    ReporterOutput
} from '../../engine/reporter-output.ts';
export type { AssertAssertionFacade } from '../../test-backbone/assertion-facade.ts';
export type { InFlightTask } from '../../test-backbone/async-control.ts';
export type { RequireAssertionFacade } from '../../test-backbone/require-assertion-facade.ts';
export type {
    AssertionOptions,
    AssertionSource,
    DeepComparable,
    FailedCheck,
    FailedCompositeCheck,
    FailedForeignCheck,
    FailedLeafCheck,
    InstanceConstructor,
    KnownSourceLocation,
    NonEmptyReadonlyArray,
    ResolvableSourceLocation,
    ResolvableSourceLocations,
    SourceLocationProvider,
    SourceLocation,
    UnknownSourceLocation
} from '../../assertion-protocol/assertion-node-shape.ts';
export type {
    ArrayDiffOperation,
    ByteDiffRange,
    Diff,
    DiffPathSegment,
    Hunk,
    MapDiffOperation,
    ObjectDiffOperation,
    SetDiffOperation
} from '../../diff/diff-shape.ts';
export { serializeValue, serializeValueWithBudget } from '../../compare/serialized-value.ts';
export { defaultSerializationBudget } from '../../compare/serialized-value-shape.ts';
export type {
    SerializationBudget,
    SerializedMapEntry,
    SerializedProperty,
    SerializedPropertyKey,
    SerializedValue,
    SerializationTruncation
} from '../../compare/serialized-value-shape.ts';
export {
    captureSourceLocation,
    resolveSourceLocation,
    unknownSourceLocation
} from '../../assertion-protocol/source-location.ts';
export { forwardAssertionSourceLocations } from '../../assertion-protocol/source-location-forwarding.ts';
export type {
    ErrorMatcher,
    ExactThrownMatcher,
    SynchronousCallback,
    ThrownAssertionObservation,
    ThrownMatcher
} from '../../assertion-protocol/thrown-matcher.ts';
export type { FalseAssertionNode, TrueAssertionNode } from '../../assertion-protocol/assertions/boolean.ts';
export type {
    EmptinessAssertionNode,
    LengthAssertionNode
} from '../../assertion-protocol/assertions/collection.ts';
export type {
    DeepEqualAssertionNode,
    EqualAssertionNode,
    NotDeepEqualAssertionNode,
    NotEqualAssertionNode
} from '../../assertion-protocol/assertions/equality.ts';
export type { FailAssertionNode } from '../../assertion-protocol/assertions/fail.ts';
export type {
    BetweenAssertionNode,
    NumericComparisonAssertionNode
} from '../../assertion-protocol/assertions/numeric.ts';
export type {
    ArrayContainsPartialAssertionNode,
    MembersPartialDeepEqualAssertionNode,
    PartialDeepEqualAssertionNode
} from '../../assertion-protocol/assertions/partial.ts';
export type {
    DefinedAssertionNode,
    NotNullAssertionNode,
    NullAssertionNode,
    UndefinedAssertionNode
} from '../../assertion-protocol/assertions/presence.ts';
export type {
    MatchAssertionNode,
    StringContainsAssertionNode
} from '../../assertion-protocol/assertions/string.ts';
export type {
    HasPropertyAssertionNode,
    InstanceOfAssertionNode,
    TypeAssertionNode
} from '../../assertion-protocol/assertions/type-shape.ts';
export type { LeakCheck, LeakDiagnostics } from '../../test-backbone/leak-diagnostics.ts';
export {
    type AssertionTestFailure,
    type BodyErrorTestFailure,
    type CaseRunnerErrorOptions,
    type CoverageRunnerError,
    type FailOutcome,
    type HedgedDuplicateConflictFailure,
    type InconclusiveOutcome,
    type OrphanedNode,
    type PassOutcome,
    type PerTestResult,
    type TestAttemptResult,
    type RetrySummary,
    type RunPlanStatus,
    type RunResult,
    type RunnerError,
    type RunSummary,
    type SkipOutcome,
    type SuiteRunCounts,
    type TestContractFailure,
    type TestFailure,
    type TestOutcome,
    type HedgedConflictArtifact,
    type HedgedConflictArtifactPayload,
    type HedgedConflictEvidence,
    type RunArtifact,
    type PropertyCaseEvidence,
    CaseRunnerError,
    isCaseRunnerError,
    singleAttemptResult,
    isTestDebugArtifact
} from '../../engine/run-result.ts';
export {
    type PermissionDeniedRunnerError,
    type PermissionDeniedRunnerErrorCause,
    isPermissionDeniedRunnerError
} from '../../test-backbone/permission-denied-runner-error.ts';
export type { ProcessUsageSnapshot, RunProcessUsage, RunProcessUsageTracker } from '../../engine/process-usage.ts';
export type {
    CapturedOutputArtifact,
    CapturedOutputArtifactPayload,
    AdapterArtifact,
    WorkerCrashArtifact,
    ProcessExhaustionArtifact,
    BoundaryFailureArtifact,
    TestDebugArtifact
} from '../../engine/run-artifact.ts';
export type { RunArtifactId, RunArtifactScope } from '../../test-backbone/run-artifact-id.ts';

export type { TestRetryPolicy } from '../../engine/retry-policy.ts';
export type {
    AmbientNoiseEstimate,
    ResourceScope,
    RunPreciseTimingReport,
    RunTimingAggregate,
    RunTimingObservationWindow,
    RunTimings,
    RunTimingSpan,
    RunTimingSpanKind,
    RunTimingSummary,
    TimingCollectionOverhead,
    TimingSpanStatus
} from '../../engine/run-timings.ts';
export type {
    AssertAssertionNode,
    AssertionNode,
    AssertionResult,
    CompositeAssertionChildNode,
    CompositeAssertionNode,
    ForeignAssertionNode,
    ForeignAssertionResult,
    RequireAssertionNode
} from '../../assertion-protocol/assertion-node.ts';
export type {
    PropertyTestCaseExecution,
    PropertyTestCaseOptions,
    BenchmarkBody,
    BenchmarkScope,
    BenchmarkTestCaseOptions,
    BuilderTestCaseExecution,
    RootOptions,
    BodyTestCaseExecution,
    Suite,
    SkippedTestCaseExecution,
    SkippedTestCaseOptions,
    SuiteOptions,
    Table,
    TableCase,
    TableCaseOptions,
    TableOptions,
    TestCase,
    TestCaseDefinition,
    TestCaseExecution,
    WorkloadTestCaseExecution,
    WorkloadTestCaseOptions,
    WorkloadTestCaseVariant,
    TestCaseOptions,
    DefinitionLocations,
    TestNode,
    ThrowingTestCaseExecution,
    ThrowingTestCaseOptions
} from '../../test-backbone/test-node.ts';
export type {
    TestRandom,
    TestScopeAssertContext,
    TestBody,
    TestScope,
    ThrowingTestBody,
    ThrowingTestScope
} from '../../test-backbone/test-scope.ts';
export { stampTestNodeFamily, testNodeFamily } from '../../test-backbone/test-node.ts';
export {
    attachTestBodyResourceAttachments,
    hasAttachedResourceDescriptors,
    hasTestBodyResourceAttachments,
    readTestBodyResourceAttachments
} from '../../test-backbone/test-body-resource-attachment.ts';

export type {
    ResourceAttachedTestBody,
    ResourceFreeTestBody,
    TestBodyDirectResourceAttachmentSummary,
    TestBodyExecutionRequirementSummary,
    TestBodyLeafRuntimeSummary,
    TestBodyResourceAttachments,
    TestBodyResourceSummary,
    TestBodyRuntimeScenarioBindingSummary,
    TestBodyRuntimeSummary,
    TestBodyScenarioSlotSummary
} from '../../test-backbone/test-body-resource-attachment.ts';
export type {
    CaptureMode,
    DuplicateExecutionControl,
    TestAnnotations,
    TestAnnotationsInput,
    TestControls,
    TestControlsInput
} from '../../test-backbone/test-data.ts';

export type { WorkloadInput, WorkloadParameters } from '../../test-backbone/workload-input.ts';
export {
    attachTestBodyWorkloadResolver,
    forwardTestBodyResources
} from '../../test-backbone/test-body.ts';

export { observeResourceOwnerAcquisition, releaseResourceOwner } from '../../engine/resource-owner-observation.ts';
export type { ResourceOwnerObservation } from '../../engine/resource-owner-observation.ts';

export { snapshotWorkloadInput, workloadParameterIdentity } from '../../test-backbone/workload-input.ts';
export { snapshotWorkloadParameters } from '../../test-backbone/workload-parameters.ts';

export type { BenchmarkExecutionEnvironment } from '../../engine/benchmark-environment.ts';
export type {
    BenchmarkTimeline,
    BenchmarkTimelinePolicy,
    BenchmarkTimelineEvent,
    BenchmarkTimelineEvidence,
    BenchmarkTimelineReport
} from '../../engine/benchmark-timeline.ts';

export { readPropertyExecutionHost } from '../../test-backbone/property-execution-host.ts';
export type {
    PropertyExecutionHost,
    PropertyTrialResult,
    PropertyRunContext
} from '../../test-backbone/property-execution-host.ts';
export {
    propertyScopeContractFailure,
    propertyObservationContractFailure,
    stopPropertyExecution
} from '../../test-backbone/property-control-error.ts';

export { createEngine } from '../../engine/standard-engine.ts';

export type { TestContractFailureCode } from '../../test-backbone/test-contract-failure-code.ts';

export { propertyFailureIdentity, matchPropertyFailure, propertyTrialEvidence } from '../../engine/property-failure.ts';

export type {
    PropertyInvocationSummary,
    PropertyTrialPosition,
    PropertyPhase,
    PropertyInvocationEvidence,
    PropertyFailureObservation,
    PropertyShrinkStatus
} from '../../test-backbone/property-failure-evidence.ts';

export type { PropertyWitnessFile } from '../../test-backbone/witness-file.ts';
export type { PropertyCorpusSnapshot } from '../../test-backbone/property-corpus.ts';

export { parseWitnessFile } from '../../test-backbone/witness-file.ts';
export type {
    EncodedPropertyInput,
    WitnessHeader,
    PropertyWitnessTarget,
    SimulationWitnessFile,
    WitnessFile
} from '../../test-backbone/witness-file.ts';

export { createRunResult } from '../../engine/execution-result.ts';

export { isTestControlError } from '../../test-backbone/test-control-error.ts';

export { defineTestFamily, isDefinedTestFamily } from '../../engine/test-family.ts';
export type {
    TestFamily,
    TestFamilyDefinition,
    DefinedTestFamily,
    FamilyValue,
    FamilyModuleReference,
    FamilyFeatures,
    FamilyVariant,
    FamilyPreparationInput,
    FamilyBackend,
    FamilyPreparation,
    FamilyCollectionInput,
    FamilyCollection,
    FamilyEvent,
    FamilyAnalysisContext
} from '../../engine/test-family.ts';

export { inconclusivePropertyTrial } from '../../test-backbone/property-control-error.ts';

export { defaultFailureArtifactPolicy, type FailureArtifactPolicy } from '../../engine/failure-artifact-policy.ts';

export type {
    ExecuteDebugSelection,
    DebugRecordingProvider,
    TestDebugScope,
    TimelineEntry,
    DebugStats
} from '../../test-backbone/test-debug.ts';

export type { TestPlanCollectionPolicy } from '../../engine/plan-collection-policy.ts';

export type { TestRoot } from '../../test-backbone/test-node.ts';

export type { PortableValue } from '../../portable-value.ts';

export type { ImplementationCatalog, ImplementationDeclaration } from '../../implementation-catalog.ts';

export type {
    MeasurementInvocation,
    MeasurementTargetIdentity,
    CollectorResult,
    CollectorCompleteness,
    MeasurementEvidence,
    MeasurementInvocationEvidence,
    MeasurementComparisonIdentity,
    ReadingAttribution,
    RawBenchmarkSample,
    RawBenchmarkSamples
} from '../../engine/measurement-evidence.ts';

export { rawBenchmarkSamplesVersion } from '../../engine/measurement-evidence.ts';

export type { ResourceCheckFailure } from '../../resource-check-protocol.ts';
export type { ResourceCheckOwner, ResourceCheckSnapshot } from '../../resource-check-protocol.ts';
