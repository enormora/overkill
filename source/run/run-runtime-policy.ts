import type { TestRuntimePolicy } from '../test-backbone/case-execution-context.ts';
import { withExecutionObservation } from '../engine/execution-observation.ts';
import { createRuntimeCapabilityPolicy } from './capability-policy.ts';
import type {
    RuntimeCapabilityPolicyDependencies as RuntimeCapabilityPolicyDependenciesDefinition
} from './capability-policy-snapshots.ts';
import { createRunPermissionRuntimePolicy } from './permission-denial-runtime-policy.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { RunRequest } from './run-types.ts';

export type RuntimeCapabilityPolicyDependencies = RuntimeCapabilityPolicyDependenciesDefinition;

async function withRuntimePolicy<Value>(
    create: () => TestRuntimePolicy,
    execute: (policy: TestRuntimePolicy) => Promise<Value>
): Promise<Value> {
    return await withExecutionObservation(async function observeRuntimePolicy() {
        const policy = create();
        try {
            return await execute(policy);
        } finally {
            policy.takeRunErrors();
        }
    });
}

export async function withCapabilityRestrictions<Value>(
    mode: RunRequest['capabilityRestrictions']['mode'],
    dependencies: RuntimeCapabilityPolicyDependencies,
    execute: (policy: TestRuntimePolicy) => Promise<Value>
): Promise<Value> {
    if (mode === 'disabled') {
        return await withRuntimePolicy(createRunPermissionRuntimePolicy, execute);
    }
    return await withRuntimePolicy(function createConfiguredPolicy() {
        return createRuntimeCapabilityPolicy({
            dependencies,
            observedStderr: false,
            observedStdout: false
        });
    }, execute);
}

export async function observeConfiguredRunPolicy<Value>(
    request: RunRequest,
    dependencies: RunOrchestratorDependencies,
    execute: (policy: TestRuntimePolicy) => Promise<Value>
): Promise<Value> {
    return await withCapabilityRestrictions(
        request.capabilityRestrictions.mode,
        dependencies.runtimeCapabilityPolicy,
        execute
    );
}
