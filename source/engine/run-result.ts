import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import type { LeakCheck, LeakDiagnostics } from '../test-backbone/leak-diagnostics.ts';
import type { RunnerError } from '../test-backbone/runner-error.ts';
import type { OrphanedNode, PerTestResult } from '../test-backbone/test-result.ts';
import type { BaselineRunReport } from './baseline-report.ts';
import type { AdapterArtifact, DiagnosticArtifact, FailureFollowUp, TestDebugArtifact } from './run-artifact.ts';

import type { RunTimings } from './run-timings.ts';
import type { RunProcessUsage } from './process-usage.ts';
import type { CoverageArtifact, CoverageRunnerErrorCause } from './coverage-artifact.ts';

import type { HedgedConflictArtifact } from './hedged-conflict-artifact.ts';

/* eslint-disable no-barrel-files/no-barrel-files -- This result model preserves its public type surface. */
export type {
    PropertyCaseEvidence,
    TestAttemptResult,
    RetrySummary,
    PerTestResult,
    PassOutcome,
    AssertionTestFailure,
    BodyErrorTestFailure,
    TestContractFailure,
    HedgedDuplicateConflictFailure,
    TestFailure,
    FailOutcome,
    SkipOutcome,
    InconclusiveOutcome,
    TestOutcome,
    TestVerdict
} from '../test-backbone/test-result.ts';
export {
    singleAttemptResult,
    verdictFromOutcome,
    type ExecutedCase,
    type OrphanedNode
} from '../test-backbone/test-result.ts';
export {
    CaseRunnerError,
    isCaseRunnerError,
    type CaseRunnerErrorOptions,
    type RunnerError
} from '../test-backbone/runner-error.ts';
export type {
    HedgedConflictArtifact,
    HedgedConflictArtifactPayload,
    HedgedConflictEvidence
} from './hedged-conflict-artifact.ts';
export type { BaselineReportSummary } from './baseline-report.ts';
export type { FailureFollowUp, FailureFollowUpAction, FailureRerun } from './run-artifact.ts';
/* eslint-enable no-barrel-files/no-barrel-files -- Result behavior follows. */

export type CoverageRunnerError = RunnerError & {
    readonly cause: CoverageRunnerErrorCause;
    readonly subtype: 'coverage';
};

export type RunSummary = {
    readonly crashed: number;
    readonly defined: number;
    readonly discovered: number;
    readonly failed: number;
    readonly inconclusive: number;
    readonly passed: number;
    readonly planned: number;
    readonly processExhausted: number;
    readonly runtimePolicy: number;
    readonly skipped: number;
};

export type RunStatus = 'failed' | 'passed';
export type RunPlanStatus = 'empty-selection' | 'empty-shard' | 'planned';

function failingRunConditions(summary: RunSummary, runnerErrors: readonly RunnerError[]): readonly boolean[] {
    return [
        runnerErrors.length > 0,
        summary.crashed > 0,
        summary.failed > 0,
        summary.planned === 0,
        summary.processExhausted > 0,
        summary.runtimePolicy > 0
    ];
}

export function runStatusFromSummary(
    summary: RunSummary,
    runnerErrors: readonly RunnerError[]
): RunStatus {
    return failingRunConditions(summary, runnerErrors).includes(true) ? 'failed' : 'passed';
}

export function runStatusFromPlan(
    summary: RunSummary,
    runnerErrors: readonly RunnerError[],
    planStatus: RunPlanStatus
): RunStatus {
    const hasNoRunnerErrors = runnerErrors.length === 0;
    return hasNoRunnerErrors && planStatus === 'empty-shard'
        ? 'passed'
        : runStatusFromSummary(summary, runnerErrors);
}

export type RunArtifact = AdapterArtifact | CoverageArtifact | DiagnosticArtifact | HedgedConflictArtifact;

export function isTestDebugArtifact(artifact: RunArtifact): artifact is TestDebugArtifact {
    return artifact.id.subtype === 'debug' && artifact.payload.kind === 'debug';
}

export type SuiteRunCounts = {
    readonly discovered: number;
    readonly executed: number;
    readonly planned: number;
};

export type RunResult = {
    readonly preparationFacts: Readonly<Record<string, unknown>> | null;
    readonly baselineReports: readonly BaselineRunReport[];
    readonly resourceChecks: readonly ResourceCheckSnapshot[];
    readonly artifacts: readonly RunArtifact[];
    readonly bySuite: Readonly<Record<string, SuiteRunCounts>>;
    readonly leakDiagnostics: LeakDiagnostics;
    readonly orphans: readonly OrphanedNode[];
    readonly perTest: readonly PerTestResult[];
    readonly planStatus: RunPlanStatus;
    readonly processUsage: RunProcessUsage | null;
    readonly runnerErrors: readonly RunnerError[];
    readonly status: RunStatus;
    readonly summary: RunSummary;
    readonly timings: RunTimings;
};

export function leaksNotChecked(reason: string): LeakDiagnostics {
    return {
        activeResources: { kind: 'unavailable', reason },
        promises: { kind: 'unavailable', reason }
    };
}

export const unreportedLeakDiagnostics: LeakDiagnostics = Object.freeze(
    leaksNotChecked('The process that ran the tests ended before it reported its leak checks.')
);

export const noTestLeakDiagnostics: LeakDiagnostics = Object.freeze(leaksNotChecked('No test ran.'));

function mergeChecks(checks: readonly LeakCheck[]): LeakCheck {
    const reasons = new Set<string>();
    for (const check of checks) {
        if (check.kind === 'unavailable') {
            reasons.add(check.reason);
        }
    }
    return reasons.size === 0
        ? { kind: 'observed' }
        : { kind: 'unavailable', reason: Array.from(reasons).join(' ') };
}

export function mergeLeakDiagnostics(runs: readonly Pick<RunResult, 'leakDiagnostics' | 'perTest'>[]): LeakDiagnostics {
    const diagnostics = runs.flatMap(function readDiagnostics(run) {
        return run.perTest.length === 0 ? [] : [ run.leakDiagnostics ];
    });
    if (diagnostics.length === 0) {
        return noTestLeakDiagnostics;
    }
    return {
        activeResources: mergeChecks(diagnostics.map(function readCheck(entry) {
            return entry.activeResources;
        })),
        promises: mergeChecks(diagnostics.map(function readCheck(entry) {
            return entry.promises;
        }))
    };
}

export type RunCompletionState = 'completed' | 'interrupted' | 'not-started' | 'started' | 'unknown';
type StopState = Extract<RunCompletionState, 'interrupted' | 'not-started'>;

export const profileArtifactStorageLimitReason = 'Profile exceeded the remaining artifact storage limit.';

const completionDiagnostic = 'Execution completion';

export function markRunStop(error: RunnerError, state: StopState): RunnerError {
    return { ...error, diagnostics: [ ...error.diagnostics, { label: completionDiagnostic, value: state } ] };
}

export function describeRunCompletion(
    errors: readonly RunnerError[],
    fallback: RunCompletionState
): RunCompletionState {
    const marks = new Set(errors.flatMap(function completionMarks(error) {
        return error
            .diagnostics
            .filter(function describesCompletion(item) {
                return item.label === completionDiagnostic;
            })
            .map(function completion(item) {
                return item.value;
            });
    }));
    if (fallback === 'interrupted' || marks.has('interrupted')) {
        return 'interrupted';
    }
    return marks.has('not-started') ? 'not-started' : fallback;
}

export type RunReport = {
    readonly failureFollowUp?: readonly FailureFollowUp[];
    readonly context: {
        readonly id: string | null;
        readonly startedAt: string | null;
        readonly execution?: RunCompletionState;
        readonly facts: RunResult['preparationFacts'];
    };
    readonly result: RunResult;
};
