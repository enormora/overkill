export type {
    AttachmentMetadata,
    AttachmentWriter,
    AttachmentLimits,
    RuntimeAttachments,
    RuntimeAttachmentArtifact
} from '../engine/test-backbone.entry-point.ts';

export {
    composeRuntimeContext,
    composeRuntimes,
    createLocalHttpServiceResource,
    createLocalProcessServiceResource,
    createSimulatedHttpServerResource,
    createTemporaryDirectoryResource,
    defineLocalServiceResource,
    defineResource,
    defineResourceReference,
    defineResourceOwnerReference,
    defineResourceConsumerReference,
    defineImplementationReference,
    defineRuntime,
    defineRuntimeMatrix,
    ResourceLifecycleError,
    startRuntime
} from '../resources/resources.entry-point.ts';
export type {
    ImplementationReference,
    ImplementationFacts,
    ImplementationInputContext,
    ModuleReference,
    PortableValue,
    ResourceReference,
    ResourceReferenceDeclaration,
    ResourceOwnerReference,
    ResourceConsumerReference,
    ResourceOwnerImplementation,
    ResourceConsumerImplementation,
    AnyResourceDefinition,
    ComposedRuntimeGraph,
    EmptyResourceDependencies,
    ExecutionRequirement,
    ResourceContext,
    ResourceCreationContext,
    ResourceDependencies,
    ResourceDefinition,
    ResourceDefinitionInput,
    ResourceDisposalContext,
    ResourceHandle,
    ResourceProjectionContext,
    ResourceProjectionPayload,
    ResourceLifecycleFailure,
    ResourceLifecyclePhase,
    ResourceMap,
    ResourceScope,
    ResourceScenarioBindings,
    ResourceScenarioSlot,
    ResourceScenarioSlotInput,
    ResourceScenarioSlotInputs,
    ResourceScenarioSlots,
    ResourceScenarioSlotsFromInputs,
    RuntimeContext,
    RuntimeContextComposition,
    RuntimeDefinition,
    RuntimeDefinitionInput,
    RuntimeDimensions,
    RuntimeGraphContext,
    RuntimeGraph,
    RuntimeGraphLeaf,
    RuntimeId,
    RuntimeMatrixDefinition,
    RuntimeMatrixDefinitionInput,
    RuntimeMatrixVariant,
    RuntimeMatrixVariantMap,
    RuntimeResourceMap,
    RuntimeScopeContext,
    RuntimeScenarioOwner,
    ScenarioTiming,
    SharedRuntimeMatrixDefinitionInput,
    RuntimeSession,
    RuntimeSessionDisposalContext,
    StartRuntimeRequest,
    SimulatedHttpServerResource,
    SimulatedHttpServerResourceHandle,
    SimulatedHttpServerResourceOptions,
    HttpHeadersSnapshot,
    HttpInteraction,
    HttpInteractionOutcome,
    HttpRequestSnapshot,
    HttpResponseSnapshot,
    HttpTranscript,
    HttpTranscriptEntry,
    RecordedHttpBody,
    RecordedHttpError,
    TranscriptCaptureErrorEntry,
    TranscriptView,
    TemporaryDirectoryFiles,
    TemporaryDirectoryHandle,
    TemporaryDirectoryOptions,
    WorkloadTemporaryDirectoryOptions
} from '../resources/resources.entry-point.ts';
export type {
    LocalServiceAddress,
    LocalServiceAddressRequest,
    LocalServiceCreationContext,
    LocalServiceDisposalContext,
    LocalServiceHostAddressRequest,
    LocalServiceLoopbackAddressRequest,
    LocalServiceResourceDefinitionInput,
    LocalOnlyLocalServiceResourceDefinitionInput,
    ProjectedLocalServiceResourceDefinitionInput
} from '../resources/resources.entry-point.ts';
export type {
    LocalHttpServiceHandle,
    LocalHttpServiceResourceInput,
    LocalHttpResourceHandle,
    LocalHttpTranscriptPolicy,
    LocalProcessCommand,
    LocalProcessOutput,
    LocalProcessOutputBuffer,
    LocalProcessOwner,
    LocalProcessServiceResourceInput,
    LocalProcessShutdown,
    LocalProcessSignal
} from '../resources/resources.entry-point.ts';
export type {
    TestBodyDirectResourceAttachmentSummary,
    TestBodyExecutionRequirementSummary,
    TestBodyResourceAttachments,
    TestBodyResourceSummary,
    TestBodyRuntimeSummary
} from '../engine/test-backbone.entry-point.ts';

export { withResource, withResources, withRuntime } from './resource-wrappers.ts';
export type {
    ResourceScopeContext,
    ResourceTestBody,
    ResourceTestScope,
    ResourceWrappedTestBody,
    RuntimeTestBody,
    RuntimeTestScope,
    RuntimeWrappedTestBody
} from './resource-wrappers.ts';

export { withWitnessReplay } from '../resources/resources.entry-point.ts';
export type { ResourceWitnessReplay } from '../resources/resources.entry-point.ts';

export {
    withFailureArtifacts,
    withResourceChecks,
    defineResourceCheckObserverReference
} from '../resources/resources.entry-point.ts';
export type {
    FailureArtifactAttachments,
    ResourceFailureCapture,
    SimulationWitnessArtifact,
    SimulationWitnessInput
} from '../resources/resources.entry-point.ts';

export type { ResourceWorkload, ResourceWorkloadParser } from '../resources/resources.entry-point.ts';
export type { WorkloadInput, WorkloadParameters } from '../../test-backbone/workload-input.ts';
