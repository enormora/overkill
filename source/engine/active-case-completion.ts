import type { Clock } from '@enormora/clock';
import { createTerminalCase } from '../test-backbone/case-completion.ts';
import type { WorkId } from '../test-backbone/identity.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import {
    findProcessBudgetBreach,
    processExhaustionError,
    type ProcessBudgetBreach,
    type ProcessExhaustionCause
} from './execution-process-budget-breach.ts';
import {
    crashError,
    recordNativeBoundaryFailure,
    type ActiveCase as SupervisedActiveCase,
    type CrashCause,
    type ExecutionSupervision
} from './execution-supervision-state.ts';
import { clearSupervisionTimeout } from './supervision-timeout.ts';
import type { ExecuteProcessBudgets, ProcessUsageSnapshot } from './process-usage.ts';
import type { PerTestResult } from './run-result.ts';

type ActiveCaseDependencies = { readonly wallClock: Clock; };

type ProcessUsageSampleInput = {
    readonly budgets: ExecuteProcessBudgets | null | undefined;
    readonly dependencies: ActiveCaseDependencies;
    readonly previousSample: ProcessUsageSnapshot | null;
    readonly sample: ProcessUsageSnapshot;
    readonly supervision: ExecutionSupervision;
};

function activeCaseIds(activeCases: ReadonlyMap<string, SupervisedActiveCase>): readonly TestPlanCase['id'][] {
    return Array.from(activeCases.values(), function toCaseId(activeCase) {
        return activeCase.testCase.id;
    });
}

function activeWorkIds(activeCases: ReadonlyMap<string, SupervisedActiveCase>): readonly WorkId[] {
    return Array.from(activeCases.values(), function toWorkId(activeCase) {
        return activeCase.testCase.workId;
    });
}

function completeActiveCasesAs(
    supervision: ExecutionSupervision,
    verdict: PerTestResult['verdict'],
    dependencies: ActiveCaseDependencies
): void {
    supervision.stopAcceptingCases();

    for (const [ key, activeCase ] of supervision.activeCases) {
        supervision.removeActiveCase(key);
        activeCase.closeAssertionRecording();
        activeCase.controller.abort();
        clearSupervisionTimeout(dependencies.wallClock, activeCase.hardTimeout);
        activeCase.completion.complete(createTerminalCase(
            activeCase.testCase,
            verdict,
            Number(dependencies.wallClock.currentMonotonicMicroseconds) - activeCase.startedAtMicroseconds,
            activeCase.benchmark.read()
        ));
    }
}

export function completeActiveCasesWithCrash(
    supervision: ExecutionSupervision,
    dependencies: ActiveCaseDependencies
): void {
    const cause: CrashCause = {
        activeAttempts: Array.from(supervision.activeCases.values(), function attempt(active) {
            return active.attempt;
        }),
        activeCases: activeCaseIds(supervision.activeCases),
        activeWork: activeWorkIds(supervision.activeCases),
        reason: 'hard-timeout',
        termination: 'hard-timeout'
    };

    if (cause.activeCases.length > 0) {
        recordNativeBoundaryFailure(
            {
                kind: 'worker-crash',
                reason: cause.reason,
                exitCode: null,
                signal: null,
                coreDumpPath: null,
                nativeAddons: null
            },
            supervision,
            dependencies.wallClock
        );
        supervision.recordRunnerError(crashError(cause));
        completeActiveCasesAs(supervision, 'crashed', dependencies);
    }
}

export function completeActiveCasesAfterGlobalError(
    supervision: ExecutionSupervision,
    dependencies: ActiveCaseDependencies
): void {
    supervision.stopAcceptingCases();

    if (supervision.activeCases.size > 0) {
        completeActiveCasesAs(supervision, 'crashed', dependencies);
    }
}

function completeActiveCasesWithProcessExhaustion(
    breach: ProcessBudgetBreach,
    supervision: ExecutionSupervision,
    dependencies: ActiveCaseDependencies,
    previousSample: ProcessUsageSnapshot | null
): void {
    supervision.stopAcceptingCases();

    const cause: ProcessExhaustionCause = {
        ...breach,
        activeAttempts: Array.from(supervision.activeCases.values(), function attempt(active) {
            return active.attempt;
        }),
        activeCases: activeCaseIds(supervision.activeCases),
        activeWork: activeWorkIds(supervision.activeCases),
        enforcement: 'sampled'
    };

    recordNativeBoundaryFailure(
        {
            kind: 'process-exhaustion',
            metric: breach.metric,
            budget: breach.budget,
            observed: breach.observed,
            enforcement: cause.activeCases.length === 0 ? 'post-test-diagnostic' : 'sampled',
            processUsageSamplingIntervalMilliseconds: null,
            samples: previousSample === null ? [ breach.sample ] : [ previousSample, breach.sample ]
        },
        supervision,
        dependencies.wallClock
    );
    if (cause.activeCases.length === 0) {
        supervision.recordRunnerError(processExhaustionError({
            ...cause,
            enforcement: 'post-test-diagnostic'
        }));
        return;
    }

    supervision.recordRunnerError(processExhaustionError(cause));
    completeActiveCasesAs(supervision, 'process-exhausted', dependencies);
}

export function recordProcessUsageSample(input: ProcessUsageSampleInput): boolean {
    const breach = findProcessBudgetBreach(input.budgets, input.sample, input.previousSample);

    if (breach === null) {
        return false;
    }

    completeActiveCasesWithProcessExhaustion(breach, input.supervision, input.dependencies, input.previousSample);

    return true;
}
