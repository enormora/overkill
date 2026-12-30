import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { RunnerError, PerTestResult } from './run-result.ts';
import type { AsyncLeakDependencies } from './execution-async-leak-policy.ts';
import type { ExecutionSupervision } from './execution-supervision.ts';
import type { ExecutionSupervisionDependencies } from './execution-supervision-contract.ts';
import type { NormalizedExecuteOptions } from './execution-options.ts';
import type { ReporterDelivery } from './reporter-dispatcher.ts';

export type ExecutionCaseDependencies = AsyncLeakDependencies & ExecutionSupervisionDependencies;
export type CaseReportingContext = {
    readonly dependencies: ExecutionCaseDependencies;
    readonly reporterDelivery: Pick<ReporterDelivery, 'reportEvent'>;
};
export type ExecuteCaseInput = {
    readonly attempt: number;
    readonly context: CaseReportingContext;
    readonly options: NormalizedExecuteOptions;
    readonly supervision: ExecutionSupervision;
    readonly testCase: TestPlanCase;
};

export type ReportedCase = {
    readonly executionWindow: TimingWindow;
    readonly reporterErrors: readonly RunnerError[];
    readonly runnerErrors: readonly RunnerError[];
    readonly result: PerTestResult;
};

export type TimingWindow = {
    readonly endedAtMicroseconds: number;
    readonly startedAtMicroseconds: number;
};
