import type { Clock } from '@enormora/clock';
import { createDisabledExecutionGlobalErrorObserver } from '../engine/execution-global-error-observer.ts';
import type { ExecuteTimeoutPolicy } from '../engine/execution-supervision-contract.ts';
import { executeCaseBody, type ConcurrentCase, type ExecutionSupervision } from '../engine/execution-supervision.ts';
import { createTestEngine, type EngineCaseBody } from './create-test-engine.ts';

export type SupervisedCase = {
    readonly clock: Clock;
    readonly supervision: ExecutionSupervision;
    readonly timeoutPolicy: ExecuteTimeoutPolicy | null;
    readonly controls: { readonly timeoutMilliseconds?: number; };
    readonly body: EngineCaseBody;
};

async function ignoreUpdate(): Promise<void> {
    return undefined;
}

export async function runSupervisedCase(supervisedCase: SupervisedCase): Promise<ConcurrentCase> {
    const { clock, supervision, timeoutPolicy, controls, body } = supervisedCase;
    const engine = createTestEngine();
    const root = engine.createRoot({
        title: 'root',
        annotations: {},
        controls: {},
        children: [ engine.createTestCase({
            title: 'case',
            body,
            annotations: {},
            controls,
            definitionLocations: [ { kind: 'unknown' } ]
        }) ]
    });
    return await executeCaseBody({
        seed: 0n,
        propertyRun: { seed: 0n, projectRoot: null },
        onPropertyUpdate: ignoreUpdate,
        onBenchmarkUpdate: ignoreUpdate,
        testCase: engine.createTestPlan(root).cases[0],
        timeoutPolicy,
        supervision,
        attempt: { index: 0 },
        dependencies: {
            benchmarkEnvironment: null,
            globalErrorObserver: createDisabledExecutionGlobalErrorObserver(),
            wallClock: clock
        }
    });
}
