import { withRunnerInfrastructure } from '../execution-ownership.ts';
import { copyConfig } from '../config/snapshot.ts';
import { readCollectionFiles } from './run-collection-source.ts';
import { copyRunEngineSelection, freezeValue } from './run-value-snapshot.ts';
import { selectBenchmarkProfile, selectTestProfile } from './test-profile.ts';
import { copyRunRequest } from './request-snapshot.ts';
import type { RunCommand, RunRequest, RunCollectionSource, RunFacts } from './run-types.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { assertProfileRequestSupported, assertSupportedProcessEngine, validateRunInput } from './run-validation.ts';

export type RunInputResolutionDependencies = Pick<
    RunOrchestratorDependencies,
    'createHistoryStorage' |
    'discoverRunFilesWithProjectRoot' |
    'resolveStoredCheckout' |
    'resolveStoredConfig' |
    'wallClock'
>;

export type RunInvocation = {
    readonly command: RunCommand;
    readonly namespace: 'baseline' | 'bench' | 'bench-calibrate' | 'test';
};

export type RunExecutionInvocation = RunInvocation & {
    readonly signal: Readonly<AbortSignal> | null;
};

export type ResolvedRunInput = {
    readonly benchmarkPurpose: 'capture' | 'compare';
    readonly benchmarkHost: RunFacts['benchmarkHost'];
    readonly benchmarkCalibration: RunFacts['benchmarkCalibration'];
    readonly benchmarkNormalization: RunFacts['benchmarkNormalization'];
    readonly config: RunCommand['config'];
    readonly engine: RunCommand['engine'];
    readonly files: Awaited<ReturnType<RunOrchestratorDependencies['discoverRunFilesWithProjectRoot']>>['files'];
    readonly profile: RunCommand['config']['profiles'][string];
    readonly projectRoot: string;
    readonly request: RunRequest;
};

export type RunPolicyObserver = (profile: ResolvedRunInput['profile'], request: RunRequest) => void;

type CheckRunPersistence = (request: RunRequest, profile: ResolvedRunInput['profile']) => boolean;

type ObserveRunPolicy = {
    readonly observePolicy: RunPolicyObserver | null;
    readonly shouldPersist: CheckRunPersistence | null;
};

function snapshotRunPolicy(
    invocation: RunInvocation
): Pick<ResolvedRunInput, 'config' | 'engine' | 'profile' | 'request'> {
    const { command, namespace } = invocation;
    validateRunInput(command);
    const request = freezeValue(copyRunRequest(command.request));
    const config = freezeValue(copyConfig(
        command.storageProjectRoot === undefined
            ? command.config
            : { ...command.config, storageProjectRoot: command.storageProjectRoot }
    ));
    const profile = namespace === 'test' || namespace === 'baseline'
        ? selectTestProfile(request.profile, config)
        : selectBenchmarkProfile(request.profile, config);
    assertProfileRequestSupported(request, profile, namespace, config.reporters);
    assertSupportedProcessEngine(command, profile);
    const engine = freezeValue(copyRunEngineSelection(command.engine));
    return { config, engine, profile, request };
}

async function readObservedRunPolicyInput(
    invocation: RunInvocation,
    dependencies: Pick<RunInputResolutionDependencies, 'discoverRunFilesWithProjectRoot'>,
    source: RunCollectionSource,
    observePolicy: RunPolicyObserver | null
): Promise<ResolvedRunInput> {
    const policy = snapshotRunPolicy(invocation);
    observePolicy?.(policy.profile, policy.request);
    const discovery = freezeValue(await readCollectionFiles(invocation.command, policy.profile, dependencies, source));
    return {
        ...policy,
        benchmarkPurpose: invocation.namespace === 'bench-calibrate' ? 'capture' : 'compare',
        benchmarkHost: null,
        benchmarkCalibration: null,
        benchmarkNormalization: null,
        files: discovery.files,
        projectRoot: discovery.projectRoot
    };
}

export async function readRunPolicyInput(
    invocation: RunInvocation,
    dependencies: Pick<RunInputResolutionDependencies, 'discoverRunFilesWithProjectRoot'>,
    source: RunCollectionSource
): Promise<ResolvedRunInput> {
    return await readObservedRunPolicyInput(invocation, dependencies, source, null);
}

async function readRunStorage(
    input: ResolvedRunInput,
    lastFailed: boolean,
    shouldPersist: CheckRunPersistence | null,
    dependencies: RunInputResolutionDependencies
): Promise<ResolvedRunInput['config']> {
    if (shouldPersist?.(input.request, input.profile) === true) {
        return await dependencies.resolveStoredConfig(input.projectRoot, input.config, 'write');
    }
    const { execution } = input.profile;
    const needsDuration = execution.processModel === 'worker-pool' &&
        execution.assignmentPolicy === 'duration-history-balanced';
    return lastFailed || needsDuration
        ? await dependencies.resolveStoredConfig(input.projectRoot, input.config, 'read')
        : input.config;
}

export async function readObservedRunInput(
    invocation: RunInvocation,
    dependencies: RunInputResolutionDependencies,
    source: RunCollectionSource,
    observation: ObserveRunPolicy
): Promise<ResolvedRunInput> {
    const policy = await readObservedRunPolicyInput(invocation, dependencies, source, observation.observePolicy);
    const needsLastFailed = policy.request.lastFailed && source.kind !== 'frozen-policy';
    const config = await readRunStorage(policy, needsLastFailed, observation.shouldPersist, dependencies);
    const input = { ...policy, config };
    if (!needsLastFailed) {
        return input;
    }
    const { readLastFailedSelection } = await import('./last-failed-selection.ts');
    const selection = await readLastFailedSelection(input.request.selection, input, dependencies);
    return { ...input, request: freezeValue({ ...input.request, selection }) };
}

export async function readResolvedRunInput(
    invocation: RunInvocation,
    dependencies: RunInputResolutionDependencies,
    source: RunCollectionSource
): Promise<ResolvedRunInput> {
    return await readObservedRunInput(invocation, dependencies, source, { observePolicy: null, shouldPersist: null });
}

export function resolveRunRequestSeed(request: RunRequest, createSeed: () => bigint): RunRequest {
    return request.seed.value === null
        ? { ...request, seed: { value: withRunnerInfrastructure(createSeed) } }
        : request;
}
