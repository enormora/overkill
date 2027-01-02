import type { Clock } from '@enormora/clock';
import { settleAsyncWork } from '../test-backbone/async-control.ts';
import { runsInBrowserDocument } from '../test-backbone/body-placement.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import { observeCaseResourceOwners } from './resource-owner-observation.ts';
import {
    activeResourceLeakError,
    createAsyncLeakMonitor,
    createDisabledAsyncLeakMonitor,
    type ActiveResourceLeakInput,
    type AsyncLeakMonitor
} from './async-leak-diagnostics.ts';
import { childProcessLeakError } from './child-process-leak.ts';
import { terminateLeftoverChildProcesses } from './child-process-ownership.ts';
import type { ConcurrentCase } from './execution-supervision.ts';
import type { RunnerError, TestContractFailure } from './run-result.ts';

export type AsyncLeakDiagnostics = 'disabled' | 'enabled';

export type AsyncLeakDependencies = {
    readonly asyncLeakMonitor: AsyncLeakMonitor;
    readonly readActiveResourceTypes: () => readonly string[];
    readonly wallClock: Clock;
};

export type AsyncLeakCheckedCase = {
    readonly executedCase: ConcurrentCase;
    readonly runnerErrors: readonly RunnerError[];
};

export type CaseAsyncLeakPolicyInput = {
    readonly readResourceBaseline: () => readonly string[];
    readonly ambiguousResources: () => readonly string[];
    readonly dependencies: AsyncLeakDependencies;
    readonly executedCase: ConcurrentCase;
    readonly includeActiveResourceLeaks: boolean;
    readonly testCase: TestPlanCase;
};

const promiseTrackingContractFailureCodes = new Set<TestContractFailure['code']>([
    'pending-async-assertion',
    'pending-in-flight-task',
    'unobserved-in-flight-task'
]);

export function createExecutionAsyncLeakMonitor(diagnostics: AsyncLeakDiagnostics): AsyncLeakMonitor {
    return diagnostics === 'enabled'
        ? createAsyncLeakMonitor()
        : createDisabledAsyncLeakMonitor();
}

export function hasCasePolicyErrors(errors: readonly RunnerError[]): boolean {
    return errors.some(function caseOwned(error) {
        return error.attributedTo !== null;
    });
}

function runtimePolicyCase(executedCase: ConcurrentCase): ConcurrentCase {
    return {
        result: { ...executedCase.result, outcome: null, verdict: 'runtime-policy' },
        runnerErrors: executedCase.runnerErrors,
        durationMicroseconds: executedCase.durationMicroseconds
    };
}

function hasPromiseTrackingContractFailure(executedCase: ConcurrentCase): boolean {
    const { outcome } = executedCase.result;

    return outcome?.kind === 'fail' && outcome.failures.some(function promiseTrackingFailure(failure) {
        return failure.kind === 'test-contract' && promiseTrackingContractFailureCodes.has(failure.code);
    });
}

type LeakAttribution = Pick<ActiveResourceLeakInput, 'attributedTo' | 'attributedToWork' | 'phase'>;

function attributeLeak(testCase: TestPlanCase, ambiguousResources: readonly string[]): LeakAttribution {
    return ambiguousResources.length > 0
        ? { attributedTo: null, attributedToWork: null, phase: 'run' }
        : { attributedTo: testCase.id, attributedToWork: testCase.workId, phase: 'body' };
}

function caseActiveResourceLeak(input: CaseAsyncLeakPolicyInput): RunnerError | null {
    if (!input.includeActiveResourceLeaks) {
        return null;
    }
    const attribution = attributeLeak(input.testCase, input.ambiguousResources());
    return activeResourceLeakError({
        ...attribution,
        after: input.dependencies.readActiveResourceTypes(),
        before: input.readResourceBaseline()
    });
}

async function caseChildProcessLeaks(
    testCase: TestPlanCase,
    dependencies: AsyncLeakDependencies
): Promise<readonly RunnerError[]> {
    const leftovers = await terminateLeftoverChildProcesses(dependencies);
    return leftovers.map(function toLeakError(leftover) {
        return childProcessLeakError(testCase, leftover);
    });
}

export async function caseWithAsyncLeakPolicy(input: CaseAsyncLeakPolicyInput): Promise<AsyncLeakCheckedCase> {
    if (input.executedCase.result.outcome === null || runsInBrowserDocument(input.testCase.workId)) {
        return {
            executedCase: input.executedCase,
            runnerErrors: []
        };
    }

    await settleAsyncWork();
    const childProcessErrors = await caseChildProcessLeaks(input.testCase, input.dependencies);

    const promiseLeakError = hasPromiseTrackingContractFailure(input.executedCase)
        ? null
        : input.dependencies.asyncLeakMonitor.casePromiseLeakError(input.testCase);
    const activeLeakError = caseActiveResourceLeak(input);
    const runnerErrors = [ ...childProcessErrors, promiseLeakError, activeLeakError ].filter(function isRunnerError(
        error
    ): error is RunnerError {
        return error !== null;
    });

    return {
        executedCase: hasCasePolicyErrors(runnerErrors)
            ? runtimePolicyCase(input.executedCase)
            : input.executedCase,
        runnerErrors
    };
}

type CaseCompletionInput = {
    readonly dependencies: AsyncLeakDependencies;
    readonly includeActiveResourceLeaks: boolean;
    readonly testCase: TestPlanCase;
    readonly complete: () => Promise<readonly RunnerError[]>;
};

type CompletedCaseObservation = Awaited<ReturnType<typeof observeCaseResourceOwners<readonly RunnerError[]>>>;

function completedCaseLeak(input: CaseCompletionInput, observed: CompletedCaseObservation): RunnerError | null {
    if (!input.includeActiveResourceLeaks || runsInBrowserDocument(input.testCase.workId)) {
        return null;
    }
    const attribution = attributeLeak(input.testCase, observed.ambiguousResources);
    return activeResourceLeakError({
        ...attribution,
        after: input.dependencies.readActiveResourceTypes(),
        before: observed.baseline
    });
}

export async function completeCaseWithAsyncLeakPolicy(input: CaseCompletionInput): Promise<readonly RunnerError[]> {
    const observed = await observeCaseResourceOwners(input.dependencies.readActiveResourceTypes, input.complete);
    await settleAsyncWork();
    const childProcessErrors = await caseChildProcessLeaks(input.testCase, input.dependencies);
    const leak = completedCaseLeak(input, observed);
    return [ ...observed.result, ...childProcessErrors, ...leak === null ? [] : [ leak ] ];
}

export async function observeConcurrentResourceLeaks<Value>(
    dependencies: AsyncLeakDependencies,
    execute: () => Promise<Value>
): Promise<{ readonly result: Value; readonly runnerError: RunnerError | null; }> {
    const observed = await observeCaseResourceOwners(dependencies.readActiveResourceTypes, execute);
    await settleAsyncWork();
    return {
        result: observed.result,
        runnerError: activeResourceLeakError({
            after: dependencies.readActiveResourceTypes(),
            before: observed.baseline,
            attributedTo: null,
            attributedToWork: null,
            phase: 'run'
        })
    };
}
