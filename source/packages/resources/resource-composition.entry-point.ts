import { startWithoutImplementations } from '../../resources/resource-session-start.ts';
import { createStartResources, type StartResources } from '../../resources/resource-session.ts';

export const startResources: StartResources = createStartResources(startWithoutImplementations);

export { assertPerCaseResourceGraph } from '../../resources/resource-graph.ts';
export { resourceImplementationParticipants } from '../../resources/resource-implementation-participants.ts';
export {
    createWorkloadResourceBinding,
    type WorkloadResourceBinding
} from '../../resources/resource-workload-binding.ts';
export {
    isDefinedResource,
    isDefinedRuntimeGraph,
    resolvedRuntimeScenarioOwners,
    runtimeGraphLeaves
} from '../../resources/resources.ts';
export { defineDocumentRuntime, defineHostRuntime, provisionedResources } from '../../resources/runtime-definition.ts';
export { provisionSelectedDocument } from '../../resources/document-provisioning.ts';
export { bindRuntimeWorkload } from '../../resources/runtime-workload-binding.ts';
export type {
    AnyResourceDefinition,
    ResourceContext,
    RuntimeGraph,
    RuntimeGraphContext,
    RuntimeGraphLeaf,
    RuntimeMatrixDefinition,
    RuntimeResourceMap as ResourceMap,
    RuntimeScopeContext
} from '../../resources/resources.ts';
