import { createCurrentProcessRunInput } from './current-process-run-input.entry-point.ts';
import { createCurrentProcessRunCoordinator } from './current-process-run-orchestrator.entry-point.ts';
import { defaultRunEngine } from './default-run-engine.ts';
import {
    loadRunEngineModule,
    loadRunTestModules,
    runDiscovery
} from './node-run-dependencies.entry-point.ts';
import {
    startSupervisedChild,
    startWorkerPoolHost
} from './node-child-process-starters.ts';
import { createNodeRunOrchestratorDependencies } from './node-run-orchestrator-dependencies.entry-point.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';

const runnerInputs = {
    discoverRunFilesWithProjectRoot: runDiscovery.discoverRunFilesWithProjectRoot,
    loadRunEngineModule,
    loadRunTestModules,
    startSupervisedChild,
    startWorkerPoolHost
};

export function createDefaultRunDependencies(): RunOrchestratorDependencies {
    return createNodeRunOrchestratorDependencies(createCurrentProcessRunInput(defaultRunEngine, runnerInputs));
}

export const {
    orchestrator,
    runDirectEntrypoint
} = createCurrentProcessRunCoordinator(defaultRunEngine, runnerInputs);
