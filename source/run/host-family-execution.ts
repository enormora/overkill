import { createPlainOutputRenderer } from '../engine/reporter-output.ts';
import { createExecute, type ExecuteDependencies, type RuntimeExecute } from '../engine/execution.ts';
import { loadRuntimeExecution } from '../engine/family-execution.ts';
import type { TestPlan } from '../engine/test-plan.ts';
import type { SupervisedRunCommand } from './supervised-protocol.ts';
import { executeHostFamily } from './host-family-plan.ts';

export type HostExecutionInput = {
    readonly command: Pick<
        SupervisedRunCommand,
        'analysis' | 'benchmarkGarbageCollection' | 'benchmarkNormalization' | 'benchmarkProfilePass' | 'testFamily'
    >;
    readonly processModel: 'direct' | 'hosted-worker' | 'supervised-process';
    readonly readActiveResourceTypes: ExecuteDependencies['readActiveResourceTypes'];
    readonly sourcePlan: TestPlan;
    readonly reporterDispatcher: ExecuteDependencies['reporterDispatcher'];
    readonly wallClock: ExecuteDependencies['wallClock'];
};

async function hostBenchmarkEnvironment(
    input: HostExecutionInput
): Promise<ExecuteDependencies['benchmarkEnvironment']> {
    if (input.command.testFamily !== 'benchmark') {
        return null;
    }
    const { createBenchmarkExecutionEnvironment } = await import('./benchmark-execution-environment.ts');
    const environment = createBenchmarkExecutionEnvironment(
        input.command.benchmarkGarbageCollection,
        input.processModel,
        input.command.benchmarkNormalization
    );
    const profiling = input.command.benchmarkProfilePass;
    return environment === null || profiling === undefined ? environment : { ...environment, profiling };
}

export async function createHostExecutionDriver(input: HostExecutionInput): Promise<RuntimeExecute> {
    if (input.command.analysis !== true) {
        await loadRuntimeExecution();
    }
    const benchmarkEnvironment = await hostBenchmarkEnvironment(input);
    const execute = createExecute({
        benchmarkEnvironment,
        asyncLeakDiagnostics: 'enabled',
        readActiveResourceTypes: input.readActiveResourceTypes,
        reporterDispatcher: input.reporterDispatcher,
        wallClock: input.wallClock
    });
    return async function executeSelectedFamily(plan, options) {
        return options === undefined
            ? await execute(plan)
            : await executeHostFamily(input.sourcePlan, plan, execute, {
                ...options,
                outputRenderer: createPlainOutputRenderer()
            });
    };
}
