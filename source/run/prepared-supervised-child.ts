import { isDeepStrictEqual } from 'node:util';
import type { Clock } from '@enormora/clock';
import { profileFamilyId } from '../config/types.ts';
import { observeChildShutdown, startChildShutdown } from './child-process-shutdown.ts';
import type { RunExecutionInvocation, RunPolicyObserver } from './run-input-resolution.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { RunCollectionSource } from './run-types.ts';
import { kill, type SupervisedChildProcess, type SupervisedChildProcessStarter } from './supervised-child-process.ts';

type StartOptions = Parameters<SupervisedChildProcessStarter>[0];

type Candidate = {
    readonly options: StartOptions;
    readonly child: Promise<UnclaimedChild | null>;
};

type UnclaimedChild = {
    readonly claim: () => SupervisedChildProcess | null;
    readonly close: () => Promise<void>;
};

type SupervisedPreparation = {
    readonly close: () => Promise<void>;
    readonly observePolicy: RunPolicyObserver;
    readonly start: SupervisedChildProcessStarter;
};

async function retireUnusedChild(child: SupervisedChildProcess, clock: Clock): Promise<void> {
    await new Promise<void>(function waitForShutdown(resolve) {
        observeChildShutdown(child, clock, function unusedChildTimedOut() {
            return undefined;
        }, resolve);
        startChildShutdown(child);
        try {
            kill(child);
        } catch {}
    });
}

function trackUnclaimedChild(child: SupervisedChildProcess, clock: Clock): UnclaimedChild {
    let available = true;
    let closed = false;
    function retire(): void {
        available = false;
    }

    child.on('error', retire);
    child.on('disconnect', retire);
    child.on('exit', retire);
    child.on('message', retire);
    child.on('close', function closePreparation() {
        retire();
        closed = true;
    });

    return {
        claim() {
            if (!available || child.exitCode !== null || child.signalCode !== null) {
                return null;
            }
            retire();
            return child;
        },
        async close() {
            if (!closed) {
                await retireUnusedChild(child, clock);
            }
        }
    };
}

function snapshotOptions(options: StartOptions): StartOptions {
    return {
        ...options,
        analysis: options.analysis,
        environmentVariables: { ...options.environmentVariables }
    };
}

async function startCandidate(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    options: StartOptions
): Promise<UnclaimedChild | null> {
    if (invocation.signal?.aborted === true) {
        return null;
    }
    try {
        return trackUnclaimedChild(await dependencies.startSupervisedChild(options), dependencies.wallClock);
    } catch {
        return null;
    }
}

async function claimCandidate(candidate: Candidate, requested: StartOptions): Promise<SupervisedChildProcess | null> {
    const child = await candidate.child;
    if (child === null) {
        return null;
    }
    const claimed = isDeepStrictEqual(candidate.options, snapshotOptions(requested)) ? child.claim() : null;
    if (claimed === null) {
        await child.close();
    }
    return claimed;
}

function readPrelaunchEnvironment(
    dependencies: RunOrchestratorDependencies
): StartOptions['environmentVariables'] | null {
    const environment = { ...dependencies.runtimeCapabilityPolicy.readEnvironment() };
    return (environment.NODE_OPTIONS ?? '').trim() === '' && environment.NODE_V8_COVERAGE === undefined
        ? environment
        : null;
}

function isAnalysisProfile(profile: Parameters<RunPolicyObserver>[0]): boolean {
    return typeof profile.testFamily !== 'string' && profile.testFamily.features.execution === 'analysis';
}

function launchProfileOptions(
    profile: Parameters<RunPolicyObserver>[0],
    request: Parameters<RunPolicyObserver>[1]
): Pick<StartOptions, 'analysis' | 'capabilityRestrictions' | 'testFamily'> {
    return {
        analysis: isAnalysisProfile(profile) ? true : undefined,
        capabilityRestrictions: profile.testFamily === 'microtest' || profile.testFamily === 'property'
            ? request.capabilityRestrictions
            : { mode: 'disabled' },
        testFamily: profileFamilyId(profile)
    };
}

function prepareLaunchOptions(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    profile: Parameters<RunPolicyObserver>[0],
    request: Parameters<RunPolicyObserver>[1]
): StartOptions | null {
    if (
        invocation.signal?.aborted === true || request.coverage ||
        profile.execution.processModel !== 'supervised-process'
    ) {
        return null;
    }
    const environmentVariables = readPrelaunchEnvironment(dependencies);
    if (environmentVariables === null) {
        return null;
    }
    return {
        ...launchProfileOptions(profile, request),
        coverage: null,
        cwd: invocation.command.cwd,
        environmentVariables
    };
}

function readSpeculativeLaunchOptions(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    profile: Parameters<RunPolicyObserver>[0],
    request: Parameters<RunPolicyObserver>[1]
): StartOptions | null {
    try {
        return prepareLaunchOptions(invocation, dependencies, profile, request);
    } catch {
        return null;
    }
}

export function prepareSupervisedChild(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    source: RunCollectionSource
): SupervisedPreparation | null {
    if (invocation.namespace !== 'test' || source.kind !== 'configured-files' && source.kind !== 'configured-source') {
        return null;
    }
    let pending: Candidate | null = null;
    return {
        observePolicy(profile, request) {
            if (pending !== null) {
                return;
            }
            const options = readSpeculativeLaunchOptions(invocation, dependencies, profile, request);
            if (options !== null) {
                pending = { options, child: startCandidate(invocation, dependencies, options) };
            }
        },
        async start(requested) {
            const candidate = pending;
            pending = null;
            const child = candidate === null ? null : await claimCandidate(candidate, requested);
            return child ?? await dependencies.startSupervisedChild(requested);
        },
        async close() {
            const candidate = pending;
            pending = null;
            const child = await candidate?.child;
            await child?.close();
        }
    };
}
