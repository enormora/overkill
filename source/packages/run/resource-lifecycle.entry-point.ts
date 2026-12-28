import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export {
    activeManagedLifecycle
} from '../../run/resource-lifecycle-state.ts';
export {
    combinedResourceEntries,
    composedResourceSession,
    directResourceEntries,
    resourceMapFromEntries,
    resourceContextForStep,
    runtimeContextForStep,
    stepRuntimeGraphs
} from '../../run/resource-lifecycle-composition.ts';
export {
    resourceWrapperErrorFromUnknown,
    resourceWrapperLifecycleError
} from '../../run/resource-lifecycle-error.ts';
export type {
    ComposedResourceSession,
    LifecycleMessages,
    ResourceWrapperStep
} from '../../run/resource-lifecycle-composition.ts';
