import { isDeepStrictEqual } from 'node:util';
import { loadConfig, ConfigError } from '../packages/run/config.entry-point.ts';
import { runExecutionFailure } from './execution-failure.ts';
import { currentExecutionSession } from './execution-session-context.ts';
import { freezeResolvedRunPolicy } from './freeze-run-policy.ts';
import type { FrozenMicrotestPolicy } from './run-types.ts';
import { policyBaselineCommand, frozenPolicyProfile } from './frozen-run-policy.ts';
import { readRunPolicyInput, type RunInputResolutionDependencies } from './run-input-resolution.ts';
import { resolveProcessUsagePolicy, resolveRunScheduling, resolveTimingCollection } from './run-profile-facts.ts';
import { RunResolutionError } from './run-errors.ts';

function policyFacts(policy: FrozenMicrotestPolicy): Readonly<Record<string, unknown>> {
    const command = policyBaselineCommand(policy);
    const profile = frozenPolicyProfile(policy);
    return {
        moduleBoundary: policy.moduleBoundary,
        source: policy.source,
        discovery: {
            cwd: policy.cwd,
            root: policy.projectRoot,
            files: policy.files,
            declarations: policy.profile.files
        },
        loader: policy.loader,
        selection: {
            paths: policy.request.paths,
            profile: policy.request.profile,
            selection: policy.request.selection,
            shard: policy.request.shard,
            order: policy.request.order
        },
        permissions: policy.request.capabilityRestrictions,
        execution: {
            engine: policy.engine,
            processModel: policy.profile.execution.processModel,
            scheduling: resolveRunScheduling(command.request, profile),
            maxConcurrency: policy.profile.execution.maxConcurrency,
            capture: policy.request.capture,
            timeouts: policy.profile.timeouts,
            timingCollection: resolveTimingCollection(command.request, profile),
            coverage: policy.request.coverage,
            coveragePolicy: policy.request.coverage ? policy.profile.coverage : null,
            baselineUpdateMode: policy.request.baselineUpdateMode,
            debug: policy.request.debug
        },
        processUsage: resolveProcessUsagePolicy(command.request, profile),
        history: policy.history,
        runtimeStateDir: policy.runtimeStateDir,
        ...policy.storageProjectRoot === undefined ? {} : { storageProjectRoot: policy.storageProjectRoot }
    };
}

function revalidationFailure(error: unknown): string {
    return error instanceof Error && error.cause instanceof Error
        ? `${String(error)}: ${String(error.cause)}`
        : String(error);
}

async function reevaluatePolicy(
    policy: FrozenMicrotestPolicy,
    dependencies: Pick<RunInputResolutionDependencies, 'discoverRunFilesWithProjectRoot'>,
    load: typeof loadConfig
): Promise<FrozenMicrotestPolicy> {
    if (policy.source.kind === 'memory') {
        return policy;
    }
    try {
        const config = await load(policy.source.request);
        const input = {
            moduleBoundary: policy.moduleBoundary,
            command: { ...policyBaselineCommand(policy), config },
            source: { ...policy.source, resolvedPath: config.configPath }
        };
        const resolved = await readRunPolicyInput(
            { command: input.command, namespace: 'test' },
            dependencies,
            { kind: 'configured-files' }
        );
        return freezeResolvedRunPolicy(input, resolved);
    } catch (error: unknown) {
        throw new RunResolutionError(
            `Frozen policy revalidation failed: ${revalidationFailure(error)}`,
            {
                cause: currentExecutionSession() !== null && error instanceof ConfigError
                    ? { kind: 'configuration-loading', failure: runExecutionFailure(error) }
                    : error
            },
            'invalid-request'
        );
    }
}

function compareStoragePolicy(policy: FrozenMicrotestPolicy, actual: FrozenMicrotestPolicy): FrozenMicrotestPolicy {
    const legacyStorage = policy.storageProjectRoot === undefined && typeof policy.runtimeStateDir === 'string';
    const runtimeStateDir = policy.runtimeStateDir === '.overkill' && actual.runtimeStateDir === null
        ? policy.runtimeStateDir
        : actual.runtimeStateDir;
    return legacyStorage ? { ...actual, runtimeStateDir, storageProjectRoot: undefined } : actual;
}

export async function revalidateFrozenPolicy(
    policy: FrozenMicrotestPolicy,
    dependencies: Pick<RunInputResolutionDependencies, 'discoverRunFilesWithProjectRoot'>,
    load: typeof loadConfig
): Promise<void> {
    const actual = await reevaluatePolicy(policy, dependencies, load);
    if (actual === policy) {
        return;
    }
    const expectedFacts = policyFacts(policy);
    const actualFacts = policyFacts(compareStoragePolicy(policy, actual));
    const conflicts = Object.keys(expectedFacts).filter(function changedFact(field) {
        return !isDeepStrictEqual(expectedFacts[field], actualFacts[field]);
    });
    if (conflicts.length > 0) {
        throw new RunResolutionError(`Frozen policy changed: ${conflicts.join(', ')}.`, undefined, 'invalid-request');
    }
}

export async function validateFrozenPolicySource(
    policy: FrozenMicrotestPolicy,
    dependencies: Pick<RunInputResolutionDependencies, 'discoverRunFilesWithProjectRoot'>
): Promise<void> {
    await revalidateFrozenPolicy(policy, dependencies, loadConfig);
}
