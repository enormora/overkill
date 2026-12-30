import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export { closeAttemptFailureStreams } from '../../attachments/failure-artifact-stream.ts';
export {
    createTranscriptAttemptScope,
    runWithResourceFailureContext
} from '../../attachments/resource-failure-context.ts';
export { prepareResourceFailureArtifacts, type ResourceFailureCapture } from '../../resources/failure-artifacts.ts';
export {
    callableResourceDefinition,
    createScopedResourceGraph,
    resourceDependencyScopeAllowed,
    resourceEntries,
    type ResourceGraph
} from '../../resources/resource-graph.ts';
export {
    resourceAcquisitionCacheIdentity,
    resourceDescriptorCacheIdentityNode,
    runtimeResourceScopeIdentity,
    type ResourceCacheIdentityNode
} from '../../resources/resource-lifecycle-cache-identity.ts';
export { resourceReferenceCallbacks } from '../../resources/resource-reference-binding.ts';
export {
    acquisitionResourceScenarioBindings,
    bindResourceScenarios,
    exposeResourceHandle,
    resolvedResourceScenarioBindings,
    sourceResourceDefinition
} from '../../resources/resource-scenario-binding.ts';
export { assertWitnessReplaySupported, restoreResourceWitness } from '../../resources/witness-replay.ts';
