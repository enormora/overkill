import { execFile } from 'node:child_process';
import { relative } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { suite, table } from '@overkill-dev/test';
import type { IntegrationProfileConfig } from '../../config/types.ts';
import type { RunResult } from '../../packages/engine/engine.entry-point.ts';
import { orchestrator } from '../../run/run-orchestrator.entry-point.ts';
import { all, runtimeVariant, title } from '../../run/run-selection-filters.ts';
import {
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest,
    isolatedRunStateDirectory
} from '../../test-support/run-command-factory.ts';

type BrowserCaseSelection = {
    readonly engine: string;
    readonly caseTitle: string;
    readonly retries: IntegrationProfileConfig['retries'];
    readonly hardMilliseconds: number;
};

const engines = [ 'chromium', 'firefox', 'webkit' ] as const;
const browserSession = relative(
    process.cwd(),
    fileURLToPath(new URL('./support/browser-session.ts', import.meta.url))
);
const cleanupMilliseconds = 1000;
const pollMilliseconds = 100;
const maximumPolls = 50;

async function runBrowserCases(selection: BrowserCaseSelection): Promise<RunResult> {
    const { engine, caseTitle, retries, hardMilliseconds } = selection;
    const filter = all([ runtimeVariant('browser', engine), title(caseTitle) ]);
    return await orchestrator.run({
        config: defaultRunConfig({
            profiles: {
                browser: {
                    ...defaultIntegrationProfile({
                        execution: { processModel: 'worker-pool', scheduling: 'serial', maxWorkers: 1 },
                        files: { include: [ browserSession ], exclude: [] },
                        timeouts: {
                            collectionMilliseconds: 30_000,
                            softMilliseconds: hardMilliseconds - cleanupMilliseconds,
                            hardMilliseconds
                        }
                    }),
                    retries
                }
            },
            runtimeStateDir: isolatedRunStateDirectory()
        }),
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({
            profile: 'browser',
            paths: [ browserSession ],
            selection: { kind: 'filter', filter },
            workers: 1
        })
    });
}

function readBrowserProcesses(result: RunResult): readonly [readonly number[], ...(readonly number[])[]] {
    const [ firstRecord, ...laterRecords ] = result.artifacts.flatMap(function readRecord({ payload }) {
        return payload.kind === 'runtime-attachment' && payload.content.kind === 'text' && payload.content.text !== ''
            ? [ payload.content.text.split('\n').map(Number) ]
            : [];
    });
    if (firstRecord === undefined) {
        throw new Error(`No browser process was recorded: ${JSON.stringify(result.runnerErrors)}`);
    }
    return [ firstRecord, ...laterRecords ];
}

async function readProcessState(processId: number): Promise<string> {
    return await new Promise(function readState(resolve, reject) {
        execFile('/bin/ps', [ '-o', 'stat=', '-p', String(processId) ], { timeout: 5000 }, function stateRead(
            error,
            state,
            standardError
        ) {
            if (error === null) {
                resolve(state.trim());
            } else if (error.code === 1 && state.trim() === '' && standardError.trim() === '') {
                resolve('');
            } else {
                reject(new Error(`The process state for ${String(processId)} could not be read.`, { cause: error }));
            }
        });
    });
}

async function isRunning(processId: number): Promise<boolean> {
    const state = await readProcessState(processId);
    return state !== '' && !state.startsWith('Z');
}

async function selectRunningProcesses(processIds: readonly number[]): Promise<readonly number[]> {
    const running = await Promise.all(processIds.map(isRunning));
    return processIds.filter(function stillRunning(_processId, index) {
        return running[index] === true;
    });
}

async function awaitProcessExit(processIds: readonly number[]): Promise<readonly number[]> {
    let running = await selectRunningProcesses(processIds);
    for (let poll = 0; poll < maximumPolls && running.length > 0; poll += 1) {
        await wait(pollMilliseconds);
        running = await selectRunningProcesses(processIds);
    }
    return running;
}

export const testNode = suite('Playwright runtime in a real browser', [
    table({
        title: 'controls a page served by a local service',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const result = await runBrowserCases({
                engine: scope.parameters,
                caseTitle: 'reads content from a local service',
                retries: null,
                hardMilliseconds: 65_000
            });
            scope.assert.deepEqual(
                { errors: result.runnerErrors, passed: result.summary.passed, status: result.status },
                { errors: [], passed: 1, status: 'passed' }
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'starts a retry without earlier cookies',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const result = await runBrowserCases({
                engine: scope.parameters,
                caseTitle: 'retries without the cookies of the failed attempt',
                retries: { maxAttempts: 2, artifacts: 'all' },
                hardMilliseconds: 65_000
            });
            scope.assert.deepEqual(
                { errors: result.runnerErrors, passed: result.summary.passed, status: result.status },
                { errors: [], passed: 1, status: 'passed' }
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'shares one browser process between cases',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const result = await runBrowserCases({
                engine: scope.parameters,
                caseTitle: 'shared browser process',
                retries: null,
                hardMilliseconds: 65_000
            });
            const [ firstProcesses, ...laterProcesses ] = readBrowserProcesses(result);
            scope.assert.deepEqual(laterProcesses, [ firstProcesses ]);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'leaves no browser behind after a hard timeout',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const result = await runBrowserCases({
                engine: scope.parameters,
                caseTitle: 'blocks until the runner terminates the worker',
                retries: null,
                hardMilliseconds: 16_000
            });
            const [ browserProcesses ] = readBrowserProcesses(result);
            scope.assert.deepEqual(await awaitProcessExit(browserProcesses), []);
            return scope.assert.collect();
        }
    })
]);
