import type { MaxConcurrency, NormalizedConfig, ProfileConfig, Scheduling } from '../config/types.ts';
import { currentLateAssertionSink, withLateAssertionFallback } from '../test-backbone/late-assertion-delivery.ts';
import { runWithWorkerAttachments as executeWorkerAttachments } from './attachment-worker-context.ts';
import type {
    TestRuntimePolicy,
    RunnerError,
    RunResult,
    TestPlanCase,
    ReporterDispatcher
} from './run-engine-primitives.ts';
import { observeConfiguredRunPolicy } from './run-runtime-policy.ts';
import type { RunCommand, RunEngineFacts, ResolvedRun } from './run-types.ts';
import { withBenchmarkErrorMetadata } from './benchmark-report-metadata.ts';
import { createResourceLifecycleRuntimePolicy } from './resource-lifecycle.ts';

export type RunResultSession = {
    readonly prepareResult: (result: RunResult) => RunResult;
    readonly finalize: (result: RunResult) => Promise<RunResult>;
    readonly reporterDispatcher: ReporterDispatcher;
};

export type RunRuntimePolicy = TestRuntimePolicy;
type RunEngineSelection = RunCommand['engine'];

type ConcurrentEngineExecution = {
    readonly maxConcurrency: MaxConcurrency;
    readonly mode: 'concurrent-in-process';
};
type SerialEngineExecution = { readonly mode: 'serial-in-process'; };
type EngineExecution = ConcurrentEngineExecution | SerialEngineExecution;

export function engineExecution(
    scheduling: Scheduling,
    maxConcurrency: MaxConcurrency
): EngineExecution {
    return scheduling === 'concurrent'
        ? { maxConcurrency, mode: 'concurrent-in-process' as const }
        : { mode: 'serial-in-process' as const };
}

export type ResolvedRunResultFinalizer = (resolvedRun: ResolvedRun, result: RunResult) => Promise<RunResult>;

export function composeRunRuntimePolicies(
    firstPolicy: TestRuntimePolicy | null,
    secondPolicy: TestRuntimePolicy | null
): TestRuntimePolicy | null {
    if (firstPolicy === null) {
        return secondPolicy;
    }

    if (secondPolicy === null) {
        return firstPolicy;
    }

    return {
        resourceChecks() {
            return [ ...firstPolicy.resourceChecks(), ...secondPolicy.resourceChecks() ];
        },
        resourceVersions() {
            return [ ...firstPolicy.resourceVersions(), ...secondPolicy.resourceVersions() ];
        },
        async prepareAttempt(testCase, attempt) {
            await secondPolicy.prepareAttempt(testCase, attempt);
            await firstPolicy.prepareAttempt(testCase, attempt);
        },
        async completeCase(testCase, attempt) {
            try {
                await secondPolicy.completeCase(testCase, attempt);
            } finally {
                await firstPolicy.completeCase(testCase, attempt);
            }
        },
        async runAttempt(testCase, attempt, run) {
            return await firstPolicy.runAttempt(testCase, attempt, async function runSecondPolicy() {
                return await secondPolicy.runAttempt(testCase, attempt, run);
            });
        },
        async runLoad<Value>(run: () => Promise<Value>): Promise<Value> {
            return await firstPolicy.runLoad(async function runSecondPolicyLoad() {
                return await secondPolicy.runLoad(run);
            });
        },
        takeAttemptErrors(testCase, attempt) {
            return [
                ...firstPolicy.takeAttemptErrors(testCase, attempt),
                ...secondPolicy.takeAttemptErrors(testCase, attempt)
            ];
        },
        takePendingRunErrors() {
            return [
                ...firstPolicy.takePendingRunErrors(),
                ...secondPolicy.takePendingRunErrors()
            ];
        },
        takeRunErrors() {
            return [
                ...firstPolicy.takeRunErrors(),
                ...secondPolicy.takeRunErrors()
            ];
        }
    };
}

export function createRunResourceRuntimePolicy(
    testCases: readonly TestPlanCase[],
    runtimePolicy: TestRuntimePolicy | null,
    timing: Parameters<typeof createResourceLifecycleRuntimePolicy>[1]
): TestRuntimePolicy {
    const resourcePolicy = createResourceLifecycleRuntimePolicy(testCases, timing);
    return composeRunRuntimePolicies(runtimePolicy, resourcePolicy) ?? resourcePolicy;
}

export function resolveRunReporters(
    profile: ProfileConfig,
    fallbackReporters: NormalizedConfig['reporters']
): NonNullable<NormalizedConfig['reporters']> {
    return profile.reporters ?? fallbackReporters ?? [];
}

export function runEngineFacts(engine: RunEngineSelection): RunEngineFacts {
    if (engine.kind === 'instance') {
        return { kind: 'instance' };
    }

    if (engine.kind === 'module') {
        return {
            exportKind: engine.exportKind,
            exportName: engine.exportName,
            kind: 'module',
            moduleUrl: engine.moduleUrl
        };
    }

    return { kind: 'default' };
}

export const observeRunRuntimePolicy: typeof observeConfiguredRunPolicy = observeConfiguredRunPolicy;

export const runWithWorkerAttachments: typeof executeWorkerAttachments = executeWorkerAttachments;

export async function withRunErrorMetadata(
    result: RunResult,
    command: RunCommand,
    host: ResolvedRun['facts']['benchmarkHost']
): Promise<RunResult> {
    const profile = command.config.profiles[command.request.profile];
    if (profile?.testFamily !== 'benchmark') {
        return result;
    }
    return withBenchmarkErrorMetadata(result, command, host);
}

export async function withSupervisedLateAssertionDelivery<Value>(
    send: (error: RunnerError) => void,
    run: () => Promise<Value>
): Promise<Value> {
    const warn = currentLateAssertionSink();
    return await withLateAssertionFallback(function forwardLateAssertion(error) {
        if (process.connected) {
            send(error);
        } else {
            warn(error);
        }
    }, run);
}
