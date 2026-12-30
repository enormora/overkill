import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createResourcesModule, type ResourcesModule } from '../../resources/resources.ts';
import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export type {
    AttachmentMetadata,
    AttachmentWriter,
    AttachmentLimits,
    RuntimeAttachments,
    RuntimeAttachmentArtifact
} from '../../test-backbone/runtime-attachment.ts';

export {
    defineLocalServiceResource
} from '../../resources/local-service-resource.ts';
export {
    createLocalHttpServiceResource
} from '../../resources/local-http-service-resource.ts';
export {
    createLocalProcessServiceResource
} from '../../resources/local-process-service-resource.ts';

const resourcesModule = createResourcesModule({
    async createTemporaryDirectory(_resource, parentDirectory) {
        const parent = resolve(parentDirectory ?? tmpdir());
        await mkdir(parent, { recursive: true });

        return await mkdtemp(join(parent, 'overkill-temporary-directory-'));
    },
    async removeDirectory(path) {
        await rm(path, { force: true, recursive: true });
    },
    async writeFiles(directory, files) {
        for (const [ filePath, content ] of Object.entries(files)) {
            const target = join(directory, filePath);
            await mkdir(dirname(target), { recursive: true });
            await writeFile(target, content);
        }
    }
});

export const composeRuntimeContext: ResourcesModule['composeRuntimeContext'] = resourcesModule.composeRuntimeContext;
export const composeRuntimes: ResourcesModule['composeRuntimes'] = resourcesModule.composeRuntimes;
export const createTemporaryDirectoryResource: ResourcesModule['createTemporaryDirectoryResource'] =
    resourcesModule.createTemporaryDirectoryResource;
export const defineResource: ResourcesModule['defineResource'] = resourcesModule.defineResource;
export const defineRuntime: ResourcesModule['defineRuntime'] = resourcesModule.defineRuntime;
export const defineRuntimeMatrix: ResourcesModule['defineRuntimeMatrix'] = resourcesModule.defineRuntimeMatrix;

export {
    createSimulatedHttpServerResource
} from '../../resources/simulated-http-server-resource.ts';
export {
    isDefinedResource,
    isDefinedRuntime,
    isDefinedRuntimeGraph,
    isDefinedRuntimeMatrix,
    resolvedRuntimeScenarioOwners,
    runtimeGraphLeaves
} from '../../resources/resources.ts';
export {
    assertPerCaseResourceGraph,
    assertResourceDependencyScopes
} from '../../resources/resource-graph.ts';
export { startResources } from '../../resources/host-resource-sessions.ts';
export {
    ResourceLifecycleError
} from '../../resources/resource-lifecycle-error.ts';
export { startRuntime } from '../../resources/host-resource-sessions.ts';
export type {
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
    ResourceScope,
    ResourceScenarioBindings,
    ResourceScenarioSlot,
    ResourceScenarioSlotInput,
    ResourceScenarioSlotInputs,
    ResourceScenarioSlotsFromInputs,
    ResourceScenarioSlots,
    RuntimeContext,
    RuntimeContextComposition,
    RuntimeDefinition,
    RuntimeDefinitionInput,
    RuntimeDimensions,
    RuntimeGraph,
    RuntimeGraphLeaf,
    RuntimeGraphContext,
    RuntimeId,
    RuntimeScenarioBindings,
    RuntimeMatrixDefinition,
    RuntimeMatrixDefinitionInput,
    RuntimeMatrixVariant,
    RuntimeMatrixVariantMap,
    RuntimeResourceMap,
    RuntimeScopeContext,
    RuntimeScenarioOwner,
    ScenarioTiming,
    SharedRuntimeMatrixDefinitionInput,
    TemporaryDirectoryHandle
} from '../../resources/resources.ts';
export type { TemporaryDirectoryFiles } from '../../resources/temporary-directory-files.ts';
export type {
    TemporaryDirectoryOptions,
    WorkloadTemporaryDirectoryOptions
} from '../../resources/temporary-directory-resource.ts';
export type { ResourceHandleExposureContext } from '../../resources/resource-definition-types.ts';
export type { ResourceScenarioBindingsForTiming } from '../../resources/resource-scenario.ts';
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
} from '../../resources/local-service-resource.ts';
export type {
    LocalHttpResourceHandle,
    LocalHttpServiceHandle,
    LocalHttpServiceResourceInput,
    LocalHttpTranscriptPolicy
} from '../../resources/local-http-service-descriptor.ts';
export type {
    LocalProcessCommand,
    LocalProcessOwner,
    LocalProcessServiceResourceInput,
    LocalProcessShutdown,
    LocalProcessSignal
} from '../../resources/local-process-service-descriptor.ts';
export type {
    SimulatedHttpServerResource,
    SimulatedHttpServerResourceHandle,
    SimulatedHttpServerResourceOptions
} from '../../resources/simulated-http-server-descriptor.ts';
export type {
    HttpHeadersSnapshot,
    HttpInteraction,
    HttpInteractionOutcome,
    HttpRequestSnapshot,
    HttpResponseSnapshot,
    HttpTranscript,
    HttpTranscriptEntry,
    RecordedHttpBody,
    RecordedHttpError,
    TranscriptEntry,
    TranscriptView,
    TranscriptCaptureErrorEntry
} from '../simulation/transcript.entry-point.ts';
export type {
    RuntimeDefinition as Runtime,
    RuntimeResourceMap as ResourceMap
} from '../../resources/resources.ts';
export type {
    ResourceLifecycleFailure,
    ResourceLifecyclePhase
} from '../../resources/resource-lifecycle-error.ts';
export type {
    ResourceSession,
    ResourceSessionDisposalContext,
    StartResourcesRequest
} from '../../resources/resource-session.ts';
export type {
    RuntimeSession,
    RuntimeSessionDisposalContext,
    StartRuntimeRequest
} from '../../resources/runtime-lifecycle.ts';

export { withFailureArtifacts } from '../../resources/failure-artifacts.ts';
export type {
    FailureArtifactAttachments,
    ResourceFailureCapture,
    SimulationWitnessArtifact,
    SimulationWitnessInput
} from '../../resources/failure-artifacts.ts';

export type { ResourceWorkload, ResourceWorkloadParser } from '../../resources/resources.ts';
export type { WorkloadInput, WorkloadParameters } from '../../test-backbone/workload-input.ts';

export { createWorkloadResourceBinding, resourceWorkloadIdentity } from '../../resources/resource-workload-binding.ts';
export type { WorkloadResourceBinding } from '../../resources/resource-workload-binding.ts';
export { bindRuntimeWorkload } from '../../resources/runtime-workload-binding.ts';

export { withWitnessReplay } from '../../resources/witness-replay.ts';
export type { ResourceWitnessReplay } from '../../resources/witness-replay.ts';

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
export type { PortableValue } from '../../portable-value.ts';

export { defineResourceReference } from '../../resources/resource-reference.ts';
export type { ResourceReference, ResourceReferenceDeclaration } from '../../resources/resource-reference.ts';
export {
    defineResourceOwnerReference,
    defineResourceConsumerReference
} from '../../resources/resource-implementation-reference.ts';
export type {
    ResourceOwnerReference,
    ResourceConsumerReference,
    ResourceOwnerImplementation,
    ResourceConsumerImplementation
} from '../../resources/resource-implementation-reference.ts';
export { resourceImplementationParticipants } from '../../resources/resource-implementation-participants.ts';

export { withResourceChecks } from '../../resources/resource-check-registration.ts';
export type {
    ResourceCheckObserverReference,
    ResourceCheckObserver,
    ResourceCheckInstaller,
    ResourceCheckInstallationContext,
    ResourceCheckObservation
} from '../../resources/resource-check-registration.ts';
export type {
    ResourceCheckInterval,
    ResourceCheckIntervalContext,
    ResourceCheckCompleteness,
    ResourceCheckFinding,
    ResourceCheckWriter,
    ResourceCheckStopCause,
    ResourceCheckSnapshot
} from '../../resource-check-protocol.ts';

export { defineResourceCheckObserverReference } from '../../resources/resource-check-reference.ts';

export { ResourceCheckError } from '../../resources/resource-check-error.ts';
export type { ResourceCheckOwner } from '../../resource-check-protocol.ts';
export type { LocalProcessOutput, LocalProcessOutputBuffer } from '../../resources/local-process-output.ts';
