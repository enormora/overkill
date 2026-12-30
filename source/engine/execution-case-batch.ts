import type { TestPlan } from '../test-backbone/test-plan.ts';
import type { ExecutionCaseDependencies, TimingWindow } from './case-attempt-context.ts';
import type { NormalizedExecuteOptions } from './execution-options.ts';
import type { ExecutionSupervision } from './execution-supervision.ts';
import type { ReporterDelivery } from './reporter-dispatcher.ts';
import type { PerTestResult, RunnerError } from './run-result.ts';

export type ExecutedTestPlan = {
    readonly stoppedByPolicy: boolean;
    readonly perTest: readonly PerTestResult[];
    readonly reporterErrors: readonly RunnerError[];
    readonly testExecutionWallTimeMicroseconds: number;
};

type ExecutionReportingContext = {
    readonly dependencies: ExecutionCaseDependencies;
    readonly reporterDelivery: ReporterDelivery;
};

export type ExecuteTestPlanCasesInput = {
    readonly context: ExecutionReportingContext;
    readonly options: NormalizedExecuteOptions;
    readonly supervision: ExecutionSupervision;
    readonly testPlan: TestPlan;
};

export function testExecutionWallTimeMicroseconds(timingWindows: readonly TimingWindow[]): number {
    const starts = timingWindows.map(function toStart(window) {
        return window.startedAtMicroseconds;
    });
    const ends = timingWindows.map(function toEnd(window) {
        return window.endedAtMicroseconds;
    });

    return starts.length === 0 || ends.length === 0
        ? 0
        : Math.max(0, Math.max(...ends) - Math.min(...starts));
}
