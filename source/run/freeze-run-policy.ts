import type { FreezePolicyInput, FrozenMicrotestPolicy } from './run-types.ts';
import { parseFrozenMicrotestPolicy } from './frozen-run-policy.ts';
import {
    readResolvedRunInput,
    readRunPolicyInput,
    type ResolvedRunInput,
    type RunInputResolutionDependencies,
    type RunInvocation
} from './run-input-resolution.ts';
import { configuredFilesRunCollectionSource } from './run-collection-source.ts';
import { RunResolutionError } from './run-errors.ts';
import { selectTestProfile } from './test-profile.ts';
import { commandWithDebug } from './run-debug.ts';

export function freezeResolvedRunPolicy(input: FreezePolicyInput, resolved: ResolvedRunInput): FrozenMicrotestPolicy {
    if (resolved.profile.testFamily !== 'microtest' || resolved.engine.kind === 'instance') {
        throw new TypeError('Expected a portable microtest policy.');
    }
    const { reporters: _reporters, baselines: _baselines, ...profile } = resolved.profile;
    const { seed: _seed, ...request } = resolved.request;
    const storageProjectRoot = input.command.storageProjectRoot ?? input.command.config.storageProjectRoot;
    return parseFrozenMicrotestPolicy({
        moduleBoundary: input.moduleBoundary,
        source: input.source,
        cwd: input.command.cwd,
        projectRoot: resolved.projectRoot,
        files: resolved.files,
        history: resolved.config.history,
        loader: resolved.config.loader,
        profile,
        request,
        engine: resolved.engine,
        runtimeStateDir: input.command.config.runtimeStateDir,
        ...storageProjectRoot === undefined ? {} : { storageProjectRoot }
    });
}

async function freezePortableRunPolicy(
    input: FreezePolicyInput,
    resolvePolicy: (invocation: RunInvocation) => Promise<ResolvedRunInput>
): Promise<FrozenMicrotestPolicy> {
    if (
        selectTestProfile(input.command.request.profile, input.command.config).testFamily !== 'microtest' ||
        input.command.engine.kind === 'instance'
    ) {
        throw new RunResolutionError(
            'Policy freezing requires a Node microtest profile and a portable engine.',
            undefined,
            'unsupported-request'
        );
    }
    const invocation: RunInvocation = { command: commandWithDebug(input.command), namespace: 'test' };
    return freezeResolvedRunPolicy(input, await resolvePolicy(invocation));
}

export async function freezeRunPolicy(
    input: FreezePolicyInput,
    dependencies: RunInputResolutionDependencies
): Promise<FrozenMicrotestPolicy> {
    return await freezePortableRunPolicy(input, async function resolveIncludingHistory(invocation) {
        return await readResolvedRunInput(invocation, dependencies, configuredFilesRunCollectionSource);
    });
}

export async function freezeRunPolicyWithoutHistory(
    input: FreezePolicyInput,
    dependencies: Pick<RunInputResolutionDependencies, 'discoverRunFilesWithProjectRoot'>
): Promise<FrozenMicrotestPolicy> {
    return await freezePortableRunPolicy(input, async function resolveWithoutHistory(invocation) {
        if (invocation.command.request.lastFailed) {
            throw new RunResolutionError(
                'Policy freezing requires run history for last-failed selection.',
                undefined,
                'unsupported-request'
            );
        }
        return await readRunPolicyInput(invocation, dependencies, configuredFilesRunCollectionSource);
    });
}
