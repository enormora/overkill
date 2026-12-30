import { AsyncLocalStorage } from 'node:async_hooks';
import { createTranscriptAttemptScope } from '../attachments/resource-failure-context.ts';
import { runWithTranscriptScope } from '../transcript/transcript-store.ts';
import { workIdentityKey, type WorkId, type AttemptId } from '../test-backbone/identity.ts';
import { runWithAttachmentContext } from '../packages/resources/attachment-context.entry-point.ts';
import type { ManagedResourceLifecycle } from '../resources/managed-resource-lifecycle.ts';
import type { ResourceWrapperStep } from '../resources/resource-lifecycle-composition.ts';
import type { RunnerError, TestPlanCase, TestRuntimePolicy } from './run-engine-primitives.ts';
import { runSnapshotAttempt } from './execution-session-context.ts';
import type { AttachmentExecution } from './attachment-execution.ts';

export type ManagedRunnerError = RunnerError;

type ManagedResourceScopeAcquisition = {
    readonly boundaryKeys: ReadonlySet<string>;
    readonly scopes: ReadonlySet<string>;
    readonly signal: AbortSignal;
    readonly steps: readonly ResourceWrapperStep[];
    readonly testCase: TestPlanCase;
};

export type ManagedLifecycleState = ManagedResourceLifecycle & {
    readonly resourceChecks: TestRuntimePolicy['resourceChecks'];
    readonly resourceVersions: TestRuntimePolicy['resourceVersions'];
    readonly prepareAttempt: (testCase: TestPlanCase, attempt: AttemptId) => Promise<void>;
    readonly completeCase: (testCase: TestPlanCase, attempt: AttemptId) => Promise<void>;
    readonly acquireResourceScopes: (request: ManagedResourceScopeAcquisition) => Promise<void>;
    readonly disposeAll: (signal: AbortSignal) => Promise<readonly ManagedRunnerError[]>;
    readonly runAttempt: <Value>(
        testCase: TestPlanCase,
        attempt: AttemptId,
        run: () => Promise<Value>
    ) => Promise<Value>;
    readonly takeAttemptErrors: (testCase: TestPlanCase, attempt: AttemptId) => readonly ManagedRunnerError[];
    readonly takePendingRunErrors: () => readonly ManagedRunnerError[];
    readonly takeRunErrors: () => readonly ManagedRunnerError[];
};

const runningCase = new AsyncLocalStorage<{ readonly testCase: TestPlanCase; readonly attempt: AttemptId; }>();

export function currentLifecycleCase(): TestPlanCase | null {
    return runningCase.getStore()?.testCase ?? null;
}

export function currentLifecycleAttempt(): AttemptId | null {
    return runningCase.getStore()?.attempt ?? null;
}

const transcriptAttempts = new WeakMap<TestPlanCase, Map<number, Readonly<Record<string, unknown>>>>();
function transcriptAttemptScope(testCase: TestPlanCase, attempt: AttemptId): Readonly<Record<string, unknown>> {
    const attempts = transcriptAttempts.get(testCase) ?? new Map<number, Readonly<Record<string, unknown>>>();
    const scope = attempts.get(attempt.index) ?? createTranscriptAttemptScope(testCase.workId, attempt);
    attempts.set(attempt.index, scope);
    transcriptAttempts.set(testCase, attempts);
    return scope;
}

export async function runWithLifecycleCase<Value>(
    testCase: TestPlanCase,
    attempt: AttemptId,
    run: () => Promise<Value>
): Promise<Value> {
    return await runningCase.run({ testCase, attempt }, async function runScopedCase() {
        return await runSnapshotAttempt(testCase.workId, async function executeSnapshotAttempt() {
            return await runWithTranscriptScope(transcriptAttemptScope(testCase, attempt), run);
        });
    });
}

const executionContext = new AsyncLocalStorage<AttachmentExecution>();

export function currentAttachmentExecution(): AttachmentExecution | null {
    return executionContext.getStore() ?? null;
}

export async function runWithAttachmentExecution<Value>(
    execution: AttachmentExecution,
    run: () => Promise<Value>
): Promise<Value> {
    return await executionContext.run(execution, async function runAttachmentBoundary() {
        return await runWithAttachmentContext(execution.context, run);
    });
}

export async function prepareOwnedAttempt(
    lifecycle: ManagedLifecycleState,
    testCases: readonly TestPlanCase[],
    work: WorkId,
    attempt: AttemptId
): Promise<readonly ManagedRunnerError[]> {
    const testCase = testCases.find(function ownsWork(candidate) {
        return workIdentityKey(candidate.workId) === workIdentityKey(work);
    });
    if (testCase === undefined) {
        throw new TypeError('Resource preparation is outside the owner session.');
    }
    const prepare = async function prepareOwnedResources(): Promise<void> {
        await runWithLifecycleCase(testCase, attempt, async function prepareScopedResources() {
            await lifecycle.prepareAttempt(testCase, attempt);
        });
    };
    const attachments = currentAttachmentExecution();
    await (attachments === null ? prepare() : attachments.runAttempt(work, attempt, prepare));
    return [
        ...lifecycle.takeAttemptErrors(testCase, attempt),
        ...attachments?.takeErrors({ kind: 'case', work, attempt }) ?? []
    ];
}
