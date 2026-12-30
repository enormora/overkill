import { workIdentityKey } from '../test-backbone/identity.ts';
import type { LeakDiagnostics } from '../test-backbone/leak-diagnostics.ts';
import type { TestPlan } from '../test-backbone/test-plan.ts';
import { executionArtifacts } from './execution-observation.ts';
import {
    runStatusFromPlan,
    runStatusFromSummary,
    type RunPlanStatus,
    type RunResult,
    type RunnerError,
    type PerTestResult
} from './run-result.ts';
import type { RunProcessUsage } from './process-usage.ts';
import { summaryRunTimings } from './run-timings.ts';

type RunResultTiming = {
    readonly leakDiagnostics: LeakDiagnostics;
    readonly planStatus: RunPlanStatus;
    readonly processUsage: RunProcessUsage | null;
    readonly startedAtMicroseconds: number;
    readonly testExecutionWallTimeMicroseconds: number;
    readonly completedAtMicroseconds: number;
};

export function appendRunnerErrors(result: RunResult, runnerErrors: readonly RunnerError[]): RunResult {
    if (runnerErrors.length === 0) {
        return result;
    }

    const updatedRunnerErrors = [ ...result.runnerErrors, ...runnerErrors ];

    return {
        ...result,
        runnerErrors: updatedRunnerErrors,
        status: runStatusFromSummary(result.summary, updatedRunnerErrors)
    };
}

export async function throwWithCleanupErrors(
    error: unknown,
    cleanup: () => Promise<readonly unknown[]>
): Promise<never> {
    const cleanupErrors = await cleanup();

    if (cleanupErrors.length > 0) {
        throw new AggregateError(
            [ error, ...cleanupErrors ],
            'Execution failed and reporter cleanup failed.',
            { cause: error }
        );
    }

    throw error;
}

function hasFailed(testResult: PerTestResult): boolean {
    return testResult.verdict === 'fail';
}

function isInconclusive(testResult: PerTestResult): boolean {
    return testResult.verdict === 'inconclusive';
}

function hasPassed(testResult: PerTestResult): boolean {
    return testResult.verdict === 'pass';
}

function wasSkipped(testResult: PerTestResult): boolean {
    return testResult.verdict === 'skip';
}

function processExhausted(testResult: PerTestResult): boolean {
    return testResult.verdict === 'process-exhausted';
}

function crashed(testResult: PerTestResult): boolean {
    return testResult.verdict === 'crashed';
}

function runtimePolicy(testResult: PerTestResult): boolean {
    return testResult.verdict === 'runtime-policy';
}

function countOutcomes(testPlan: TestPlan, perTest: readonly PerTestResult[]): RunResult['summary'] {
    return {
        crashed: perTest.filter(crashed).length,
        defined: testPlan.defined,
        discovered: testPlan.discoveredCases.length,
        failed: perTest.filter(hasFailed).length,
        inconclusive: perTest.filter(isInconclusive).length,
        passed: perTest.filter(hasPassed).length,
        planned: testPlan.cases.length,
        processExhausted: perTest.filter(processExhausted).length,
        runtimePolicy: perTest.filter(runtimePolicy).length,
        skipped: perTest.filter(wasSkipped).length
    };
}

function suiteKey(suitePath: readonly string[]): string {
    return suitePath.join(' > ');
}

function suiteTitles(suitePath: TestPlan['cases'][number]['suitePath']): readonly string[] {
    return suitePath.map(function toTitle(entry) {
        return entry.title;
    });
}

function emptySuiteRunCounts(): RunResult['bySuite'][string] {
    return { discovered: 0, executed: 0, planned: 0 };
}

function incrementSuiteRunCounts(
    counts: RunResult['bySuite'][string],
    field: 'discovered' | 'executed' | 'planned'
): RunResult['bySuite'][string] {
    return {
        discovered: counts.discovered + (field === 'discovered' ? 1 : 0),
        executed: counts.executed + (field === 'executed' ? 1 : 0),
        planned: counts.planned + (field === 'planned' ? 1 : 0)
    };
}

function countSuitePath(
    counts: RunResult['bySuite'],
    suitePath: readonly string[],
    field: 'discovered' | 'executed' | 'planned'
): RunResult['bySuite'] {
    let updatedCounts = counts;

    for (let pathLength = 1; pathLength <= suitePath.length; pathLength += 1) {
        const key = suiteKey(suitePath.slice(0, pathLength));
        updatedCounts = {
            ...updatedCounts,
            [key]: incrementSuiteRunCounts(updatedCounts[key] ?? emptySuiteRunCounts(), field)
        };
    }

    return updatedCounts;
}

function countSuites(testPlan: TestPlan, perTest: readonly PerTestResult[]): RunResult['bySuite'] {
    let counts: RunResult['bySuite'] = {};
    const executedIds = new Set(
        perTest.map(function toId(result) {
            return workIdentityKey(result.workId);
        })
    );

    for (const testCase of testPlan.discoveredCases) {
        counts = countSuitePath(counts, suiteTitles(testCase.suitePath), 'discovered');
    }

    for (const testCase of testPlan.cases) {
        counts = countSuitePath(counts, suiteTitles(testCase.suitePath), 'planned');

        if (executedIds.has(workIdentityKey(testCase.workId))) {
            counts = countSuitePath(counts, suiteTitles(testCase.suitePath), 'executed');
        }
    }

    return counts;
}

export function createRunResult(
    testPlan: TestPlan,
    perTest: readonly PerTestResult[],
    reporterErrors: readonly RunnerError[],
    timing: RunResultTiming
): RunResult {
    const summary = countOutcomes(testPlan, perTest);

    return {
        preparationFacts: null,
        baselineReports: [],
        resourceChecks: [],
        resourceVersions: [],
        artifacts: executionArtifacts(),
        bySuite: countSuites(testPlan, perTest),
        leakDiagnostics: timing.leakDiagnostics,
        orphans: testPlan.orphans,
        perTest,
        planStatus: timing.planStatus,
        processUsage: timing.processUsage,
        runnerErrors: reporterErrors,
        status: runStatusFromPlan(summary, reporterErrors, timing.planStatus),
        summary,
        timings: summaryRunTimings({
            testExecutionWallTimeMicroseconds: timing.testExecutionWallTimeMicroseconds,
            totalWallTimeMicroseconds: timing.completedAtMicroseconds - timing.startedAtMicroseconds
        })
    };
}
