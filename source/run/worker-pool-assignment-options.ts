import { resolveDebugSelection } from './run-debug.ts';
import { wirePropertyCorpus } from './replay-wire.ts';
import { createWorkerProcessUsageTracker, type createWorkerExecute } from './worker-execution-engine.ts';
import { composeRunRuntimePolicies, engineExecution } from './run-support.ts';
import { createRunPermissionRuntimePolicy } from './permission-denial-runtime-policy.ts';
import { createWorkerResourceAttemptPolicy } from './worker-resource-attempt-policy.ts';
import { prepareLocalOwnerResources } from './worker-pool-worker-resources.ts';
import { createWorkerPoolReporter } from './worker-pool-output.ts';
import type { TestPlan, TestRuntimePolicy } from './run-engine-primitives.ts';
import type { WorkerPoolCommand, WorkerRunTask as WorkerPoolRunTask } from './worker-pool-protocol.ts';

type WorkerAssignmentOptions = NonNullable<Parameters<Awaited<ReturnType<typeof createWorkerExecute>>>[1]>;

function workerProcessBudgets(command: WorkerPoolCommand): WorkerPoolCommand['processBudgets'] {
    return {
        activeResourceCount: command.processBudgets.activeResourceCount,
        javaScriptEngineHeapBytes: command.processBudgets.javaScriptEngineHeapBytes,
        residentSetBytes: null,
        residentSetGrowthBytesPerSecond: null
    };
}

function startedAtIso(startedAtMilliseconds: number): string {
    const startedAt = new Date(startedAtMilliseconds);

    return startedAt.toISOString();
}

export function createWorkerAssignmentOptions(
    task: WorkerPoolRunTask,
    testPlan: TestPlan,
    policy: TestRuntimePolicy
): WorkerAssignmentOptions {
    return {
        debug: resolveDebugSelection(task.command.debug, testPlan.cases),
        seed: BigInt(task.command.seed),
        execution: engineExecution(task.command.scheduling, task.command.maxConcurrency),
        reporters: [ createWorkerPoolReporter(task) ],
        failureArtifacts: task.command.failureArtifacts,
        processUsageSamplingIntervalMilliseconds: task
            .command
            .processUsageSamplingIntervalMilliseconds,
        retryPolicy: task.command.retryPolicy,
        processBudgets: workerProcessBudgets(task.command),
        processUsageTracker: createWorkerProcessUsageTracker(task.command),
        runtimePolicy: composeRunRuntimePolicies(
            createRunPermissionRuntimePolicy(),
            createWorkerResourceAttemptPolicy(policy, task, prepareLocalOwnerResources)
        ),
        propertyRun: {
            corpus: wirePropertyCorpus(task.command.replay),
            seed: BigInt(task.command.seed),
            projectRoot: task.command.cwd
        },
        runFacts: {},
        startedAt: startedAtIso(task.startedAtMilliseconds),
        timeoutPolicy: {
            hardTimeoutMilliseconds: task.command.hardTimeoutMilliseconds,
            timeoutMilliseconds: task.command.timeoutMilliseconds
        }
    };
}
