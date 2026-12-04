import { withRunnerInfrastructure } from '../execution-ownership.ts';
import type { ExecuteDependencies, ExecutionDriver } from './execution.ts';

export function createLazyExecution(dependencies: ExecuteDependencies): ExecutionDriver {
    let driver: Promise<ExecutionDriver> | null = null;
    async function loadDriver(): Promise<ExecutionDriver> {
        const { createExecute } = await import('./execution.ts');
        return createExecute(dependencies);
    }

    return async function execute(input, options) {
        driver = driver ?? withRunnerInfrastructure(loadDriver);
        const executePlan = await driver;
        return await executePlan(input, options);
    };
}
