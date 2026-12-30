import type { Clock } from '@enormora/clock';
import type { RunTestCaseOptions } from '../test-backbone/case-execution-context.ts';
import type { ExecutionGlobalErrorObserver } from './execution-global-error-observer.ts';

export type ExecutionSupervisionDependencies = {
    readonly benchmarkEnvironment: RunTestCaseOptions['benchmarkEnvironment'];
    readonly globalErrorObserver: ExecutionGlobalErrorObserver;
    readonly runtimePolicy?: RunTestCaseOptions['runtimePolicy'];
    readonly wallClock: Clock;
};

export type ExecuteTimeoutPolicy = {
    readonly hardTimeoutMilliseconds: number;
    readonly timeoutMilliseconds: number;
};
