import { installPagePlatform } from '../../platform/install-page-platform.ts';

installPagePlatform();

export {
    composeRuntimeContext,
    composeRuntimes,
    createLocalHttpServiceResource,
    createLocalProcessServiceResource,
    createSimulatedHttpServerResource,
    createTemporaryDirectoryResource,
    defineImplementationReference,
    defineLocalServiceResource,
    defineResource,
    defineResourceCheckObserverReference,
    defineResourceConsumerReference,
    defineResourceOwnerReference,
    defineResourceReference,
    defineRuntime,
    defineRuntimeMatrix,
    ResourceLifecycleError,
    startRuntime,
    withFailureArtifacts,
    withResourceChecks,
    withWitnessReplay
} from '../resources/in-page.entry-point.ts';
export { withResource, withResources, withRuntime } from './resource-wrappers.ts';
