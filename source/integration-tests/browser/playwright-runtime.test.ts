import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite, table } from '@overkill-dev/test';
import playwrightManifest from 'playwright-core/package.json' with { type: 'json' };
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
import { awaitProcessExit } from '../../test-support/process-exit.ts';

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

async function startBrowserOnce(engine: string): Promise<void> {
    const result = await runBrowserCases({
        engine,
        caseTitle: 'attaches the version of the running browser',
        retries: null,
        hardMilliseconds: 65_000
    });
    if (result.status !== 'passed') {
        throw new Error(`The browser did not start: ${JSON.stringify(result.runnerErrors)}`);
    }
}

function readTextAttachments(result: RunResult): readonly string[] {
    return result.artifacts.flatMap(function readText({ payload }) {
        return payload.kind === 'runtime-attachment' && payload.content.kind === 'text' ? payload.content.text : [];
    });
}

function readBrowserProcesses(result: RunResult): readonly [readonly number[], ...(readonly number[])[]] {
    const [ firstRecord, ...laterRecords ] = readTextAttachments(result).flatMap(function readRecord(text) {
        return text === '' ? [] : [ text.split('\n').map(Number) ];
    });
    if (firstRecord === undefined) {
        throw new Error(`No browser process was recorded: ${JSON.stringify(result.runnerErrors)}`);
    }
    return [ firstRecord, ...laterRecords ];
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
        title: 'records the versions of Playwright and the browser',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const engine = scope.parameters;
            const result = await runBrowserCases({
                engine,
                caseTitle: 'attaches the version of the running browser',
                retries: null,
                hardMilliseconds: 65_000
            });
            const [ browserVersion = 'no attached version' ] = readTextAttachments(result);
            const recordedComponents = result.resourceVersions.map(function readComponents({ components }) {
                return components;
            });
            scope.assert.deepEqual(recordedComponents, [ [
                { name: 'playwright-core', version: playwrightManifest.version },
                { name: engine, version: browserVersion }
            ] ]);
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
            await startBrowserOnce(scope.parameters);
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
