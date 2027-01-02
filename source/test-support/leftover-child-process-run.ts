import { readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { IntegrationExecution } from '../config/types.ts';
import type { RunResult } from '../engine/run-result.ts';
import { orchestrator } from '../run/run-orchestrator.entry-point.ts';
import { awaitProcessExit } from './process-exit.ts';
import {
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest,
    isolatedRunStateDirectory
} from './run-command-factory.ts';

const scenarioSource = `import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestFacade, suite, test } from '@overkill-dev/test';
import { defineResource } from '@overkill-dev/test/resources';

function startChild() {
    const child = spawn(process.execPath, [ '-e', 'setTimeout(() => {}, 60_000)' ], { stdio: 'ignore' });
    appendFileSync(join(import.meta.dirname, 'process-ids'), child.pid + '\\n');
    return child;
}
const server = defineResource({
    name: 'server', scope: 'per-case', requirements: [], dependencies: {},
    async acquire() { return startChild(); },
    async dispose(child) { child.kill('SIGKILL'); await new Promise(resolve => child.once('exit', resolve)); }
});
const serverTests = createTestFacade({ resources: { server } });
async function hang() { await new Promise(resolve => setTimeout(resolve, 60_000)); }

export const testNode = suite('leftovers', [
    test('finishes', scope => { startChild(); scope.assert.true(true); return scope.assert.collect(); }),
    test('detaches', scope => { startChild().unref(); scope.assert.true(true); return scope.assert.collect(); }),
    test('hangs', async scope => { startChild(); await hang(); return scope.assert.collect(); }),
    serverTests.test('hangs with a resource', async scope => {
        void scope.resources.server; await hang(); return scope.assert.collect();
    }),
    test('passes afterwards', scope => { scope.assert.true(true); return scope.assert.collect(); })
]);
`;

export type LeftoverRun = {
    readonly result: RunResult;
    readonly survivors: () => Promise<readonly number[]>;
    readonly stopSurvivors: () => Promise<void>;
    readonly started: number;
};

export async function runLeftoverScenario(
    directory: string,
    title: string,
    execution: IntegrationExecution
): Promise<LeftoverRun> {
    const file = join(directory, 'leftover.test.ts');
    await writeFile(file, scenarioSource);
    await writeFile(join(directory, 'process-ids'), '');
    const path = relative(process.cwd(), file);
    const result = await orchestrator.run({
        config: defaultRunConfig({
            profiles: {
                integration: defaultIntegrationProfile({
                    execution,
                    files: { include: [ path ], exclude: [] },
                    timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 2000, hardMilliseconds: 3000 }
                })
            },
            reporters: [],
            runtimeStateDir: isolatedRunStateDirectory()
        }),
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({
            profile: 'integration',
            paths: [ path ],
            selection: {
                kind: 'filter',
                filter: {
                    kind: 'any',
                    filters: [
                        { kind: 'equals', field: 'title', value: title },
                        { kind: 'equals', field: 'title', value: 'passes afterwards' }
                    ]
                }
            },
            order: 'lexical',
            workers: execution.processModel === 'worker-pool' ? 1 : null
        })
    });
    const recorded = await readFile(join(directory, 'process-ids'), 'utf8');
    const processIds = recorded.trim().split('\n').filter(Boolean).map(Number);
    return {
        result,
        started: processIds.length,
        async stopSurvivors() {
            const survivors = await awaitProcessExit(processIds);
            for (const processId of survivors) {
                process.kill(processId, 'SIGKILL');
            }
        },
        async survivors() {
            return await awaitProcessExit(processIds);
        }
    };
}
