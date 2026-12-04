import { withRunnerInfrastructure } from '../execution-ownership.ts';
import type * as WorkerPool from './run-in-worker-pool.ts';
import type { IsolatedRunCollectionSource } from './run-isolated-command.ts';
import type { IsolatedRunExecution, IsolatedRunResolution, RunIsolation } from './run-isolation-types.ts';
import type { createSupervisedResolvedRun, createSupervisedRunResult } from './run-supervised-process.ts';

function requiresFreshModules(source: IsolatedRunCollectionSource): boolean {
    if (source.kind !== 'replay') {
        return false;
    }
    return source.replay.kind === 'record' || source.replay.moduleGraph === 'fresh';
}

type RunIsolationHosts = {
    readonly createSupervisedResolvedRun: typeof createSupervisedResolvedRun;
    readonly createSupervisedRunResult: typeof createSupervisedRunResult;
};

async function loadWorkerPool(): Promise<typeof WorkerPool> {
    return await withRunnerInfrastructure(async function importWorkerPool() {
        return await import('./run-in-worker-pool.ts');
    });
}

const workerPoolIsolation: RunIsolation = {
    async resolve(command, dependencies, input, options) {
        const { createWorkerPoolResolvedRun } = await loadWorkerPool();
        return await createWorkerPoolResolvedRun(command, dependencies, input, options);
    },
    async run(command, dependencies, options, input) {
        const { createWorkerPoolRunResult } = await loadWorkerPool();
        return await createWorkerPoolRunResult(command, dependencies, options, input);
    }
};

export function createRunIsolation(hosts: RunIsolationHosts): RunIsolation {
    const resolve: RunIsolation['resolve'] = function resolve(
        command,
        dependencies,
        input,
        options
    ): IsolatedRunResolution {
        if (input.profile.execution.processModel === 'supervised-process') {
            return hosts.createSupervisedResolvedRun({
                command,
                dependencies,
                input,
                source: options.source,
                timing: options.timing
            });
        }

        if (input.profile.execution.processModel === 'worker-pool') {
            return workerPoolIsolation.resolve(command, dependencies, input, options);
        }

        return null;
    };

    const run: RunIsolation['run'] = function run(command, dependencies, options, input): IsolatedRunExecution {
        const { processModel } = input.profile.execution;

        if (
            processModel === 'supervised-process' ||
            processModel === 'in-process' && requiresFreshModules(options.source)
        ) {
            return hosts.createSupervisedRunResult({
                baseline: options.baseline,
                record: options.record,
                command,
                dependencies,
                input,
                source: options.source,
                timing: options.timing,
                signal: options.signal
            });
        }

        if (processModel === 'worker-pool') {
            return workerPoolIsolation.run(command, dependencies, options, input);
        }

        return null;
    };

    return { resolve, run };
}
