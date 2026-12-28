import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import type { PropertyRunContext } from './property-execution-host.ts';
import type { BenchmarkAttempt } from './benchmark-attempt.ts';
import type { AttemptId } from './identity.ts';
import type { RunnerError } from './runner-error.ts';
import type { PropertyCaseEvidence } from './test-result.ts';
import type { TestPlanCase } from './test-plan.ts';

export type CaseExecutionOptions = {
    readonly seed: bigint;
    readonly propertyRun: PropertyRunContext;
    readonly benchmarkEnvironment: BenchmarkAttempt['benchmarkEnvironment'];
    readonly onPropertyUpdate: (property: PropertyCaseEvidence) => Promise<void>;
    readonly onBenchmarkUpdate: BenchmarkAttempt['updateResult'];
    readonly attempt: AttemptId;
    readonly controller: AbortController;
    readonly runtimePolicy: TestRuntimePolicy | null;
};

export type TestRuntimePolicy = {
    readonly resourceChecks: () => readonly ResourceCheckSnapshot[];
    readonly prepareAttempt: (testCase: TestPlanCase, attempt: AttemptId) => Promise<void>;
    readonly runAttempt: <Value>(
        testCase: TestPlanCase,
        attempt: AttemptId,
        run: () => Promise<Value>
    ) => Promise<Value>;
    readonly completeCase: (testCase: TestPlanCase, attempt: AttemptId) => Promise<void>;
    readonly runLoad: <Value>(run: () => Promise<Value>) => Promise<Value>;
    readonly takeAttemptErrors: (testCase: TestPlanCase, attempt: AttemptId) => readonly RunnerError[];
    readonly takePendingRunErrors: () => readonly RunnerError[];
    readonly takeRunErrors: () => readonly RunnerError[];
};
