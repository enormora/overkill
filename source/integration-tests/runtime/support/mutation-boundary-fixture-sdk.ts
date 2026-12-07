import type { createPlainOutputRenderer as createSdkOutputRenderer } from '../../../packages/engine/engine.entry-point.ts';
import type { createMutationSandbox as createSdkMutationSandbox } from '../../../packages/stryker-runner/mutation-sandbox.ts';
import type { initializeMutationPolicy as initializeSdkMutationPolicy } from '../../../packages/stryker-runner/mutation-policy-process.ts';
import { integrationSdkEntryPoint } from '../../../test-support/integration-sdk-build.ts';
import { engineUrl } from './stryker-fixture-modules.ts';

const { createPlainOutputRenderer } = await import(engineUrl) as {
    readonly createPlainOutputRenderer: typeof createSdkOutputRenderer;
};
const { createMutationSandbox } = await import(
    integrationSdkEntryPoint('stryker-runner/mutation-sandbox').href
) as { readonly createMutationSandbox: typeof createSdkMutationSandbox; };
const { initializeMutationPolicy } = await import(
    integrationSdkEntryPoint('stryker-runner/mutation-policy-process').href
) as { readonly initializeMutationPolicy: typeof initializeSdkMutationPolicy; };

export const mutationBoundaryFixtureSdk = {
    createPlainOutputRenderer,
    createMutationSandbox,
    initializeMutationPolicy
};
