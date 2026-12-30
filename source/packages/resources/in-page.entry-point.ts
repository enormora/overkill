import { rejectOutsideHostRealm } from '../../in-page/host-only-resources.ts';
import { startWithoutImplementations } from '../../resources/resource-session-start.ts';
import { createResourcesModule, type ResourcesModule } from '../../resources/resources.ts';
import { createStartRuntime, type StartRuntime } from '../../resources/runtime-lifecycle.ts';

const resourcesModule = createResourcesModule({
    createTemporaryDirectory: rejectOutsideHostRealm,
    removeDirectory: rejectOutsideHostRealm,
    writeFiles: rejectOutsideHostRealm
});

export const composeRuntimeContext: ResourcesModule['composeRuntimeContext'] = resourcesModule.composeRuntimeContext;
export const composeRuntimes: ResourcesModule['composeRuntimes'] = resourcesModule.composeRuntimes;
export const createTemporaryDirectoryResource: ResourcesModule['createTemporaryDirectoryResource'] =
    resourcesModule.createTemporaryDirectoryResource;
export const defineResource: ResourcesModule['defineResource'] = resourcesModule.defineResource;
export const defineRuntime: ResourcesModule['defineRuntime'] = resourcesModule.defineRuntime;
export const defineRuntimeMatrix: ResourcesModule['defineRuntimeMatrix'] = resourcesModule.defineRuntimeMatrix;
export const startRuntime: StartRuntime = createStartRuntime(startWithoutImplementations);

export {
    createLocalHttpServiceResource,
    createLocalProcessServiceResource,
    createSimulatedHttpServerResource
} from '../../in-page/host-only-resources.ts';
export { withFailureArtifacts } from '../../resources/failure-artifacts.ts';
export { defineLocalServiceResource } from '../../resources/local-service-resource.ts';
export { defineResourceCheckObserverReference } from '../../resources/resource-check-reference.ts';
export { withResourceChecks } from '../../resources/resource-check-registration.ts';
export {
    defineResourceConsumerReference,
    defineResourceOwnerReference
} from '../../resources/resource-implementation-reference.ts';
export { ResourceLifecycleError } from '../../resources/resource-lifecycle-error.ts';
export { defineResourceReference } from '../../resources/resource-reference.ts';
export { withWitnessReplay } from '../../resources/witness-replay.ts';
export { defineImplementationReference } from '../engine/resource-binding.entry-point.ts';
