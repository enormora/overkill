import { createClock } from '@enormora/clock';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { defaultTestNodes } from '../test-backbone/test-node-registry.ts';
import {
    createEngine as createEngineFromDependencies,
    createEngineForNodes,
    type Engine,
    type EngineDependencies
} from './engine.ts';
import { createExecute } from './execution.ts';
import { createReporterDispatcher } from './reporter-dispatcher.ts';

installNodePlatform();

function writeStdoutLine(line: string): void {
    process.stdout.write(`${line}\n`);
}

function writeStderrLine(line: string): void {
    process.stderr.write(`${line}\n`);
}

function readActiveResourceTypes(): readonly string[] {
    return process.getActiveResourcesInfo();
}

function createEngineDependencies(): EngineDependencies {
    const wallClock = createClock();

    return {
        execute: createExecute({
            benchmarkEnvironment: null,
            asyncLeakDiagnostics: 'enabled',
            readActiveResourceTypes,
            reporterDispatcher: createReporterDispatcher({
                stderr: { writeLine: writeStderrLine },
                stdout: { writeLine: writeStdoutLine },
                wallClock
            }),
            wallClock
        }),
        wallClock
    };
}

export function createEngine(): Engine {
    return createEngineFromDependencies(createEngineDependencies());
}

const defaultEngineKey = Symbol.for('@overkill-dev/engine/defaultEngine/v3');
const engineMethods: readonly (keyof Engine)[] = [
    'createPropertyTestCase',
    'createBenchmarkTestCase',
    'createRoot',
    'createSuite',
    'createSkippedTestCase',
    'createTable',
    'createTestCase',
    'createThrowingTestCase',
    'createWorkloadTestCase',
    'createTestPlan',
    'createTestPlanFromTestFiles',
    'execute',
    'prepareFamily',
    'formatCaseId',
    'ownsTestNode'
];

function isEngine(value: unknown): value is Engine {
    return typeof value === 'object' && value !== null && engineMethods.every(function (name) {
        return typeof Reflect.get(value, name) === 'function';
    });
}

function sharedDefaultEngine(): Engine {
    const existing: unknown = Reflect.get(globalThis, defaultEngineKey);

    if (isEngine(existing)) {
        return existing;
    }

    const engine = createEngineForNodes(createEngineDependencies(), defaultTestNodes());
    Reflect.set(globalThis, defaultEngineKey, engine);

    return engine;
}

export const defaultEngine = sharedDefaultEngine();
