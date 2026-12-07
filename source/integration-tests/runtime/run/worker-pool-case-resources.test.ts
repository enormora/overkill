import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createTestFacade } from '@overkill-dev/test';
import { orchestrator } from '../../../run/run-orchestrator.entry-point.ts';
import {
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest
} from '../../../test-support/run-command-factory.ts';
import { testWorkspace } from '../../../test-support/test-workspace.ts';

const { test } = createTestFacade({ resources: { workspace: testWorkspace } });
const authoring = new URL('../../../packages/test/test.entry-point.ts', import.meta.url);
const resources = new URL('../../../packages/test/resources.entry-point.ts', import.meta.url);
const titles = [ 'alpha', 'bravo' ];

function authorCase(title: string): string {
    const name = JSON.stringify(title);
    return String.raw`
import { appendFile } from 'node:fs/promises';
import { test } from ${JSON.stringify(authoring.href)};
import { defineResource, withResources } from ${JSON.stringify(resources.href)};
const log = new URL('./events.log', import.meta.url);
const fixture = defineResource({
    name: 'lease-resource',
    scope: 'per-case',
    requirements: [],
    async acquire() { await appendFile(log, 'acquire ' + ${name} + '\n'); return ${name}; },
    async dispose(handle) { await appendFile(log, 'dispose ' + handle + '\n'); }
});
export const testNode = test(${name}, withResources({ fixture }, async function checkFixture(scope) {
    scope.assert.equal(scope.resources.fixture, ${name});
    await appendFile(log, 'body ' + scope.resources.fixture + '\n');
    return scope.assert.collect();
}));
`;
}

async function writeCaseFiles(directory: string): Promise<readonly string[]> {
    return await Promise.all(titles.map(async function writeCase(title) {
        const path = join(directory, `${title}.test.mjs`);
        await writeFile(path, authorCase(title));
        return path;
    }));
}

export const testNode = test(
    'reused workers dispose case resources before starting the next file lease',
    async function (scope) {
        const directory = scope.resources.workspace;
        const paths = await writeCaseFiles(directory);
        const result = await orchestrator.run({
            config: defaultRunConfig({
                profiles: {
                    integration: defaultIntegrationProfile({
                        execution: { maxWorkers: 1, workerLifecycle: 'reuse' },
                        timeouts: { collectionMilliseconds: 30_000 }
                    })
                },
                runtimeStateDir: join(directory, 'state')
            }),
            cwd: process.cwd(),
            engine: { kind: 'default' },
            request: defaultRunRequest({ order: 'lexical', paths, profile: 'integration' })
        });
        const events = await readFile(join(directory, 'events.log'), 'utf8');
        scope.assert.equal(result.status, 'passed');
        scope.assert.equal(result.summary.passed, titles.length);
        scope.assert.deepEqual(
            events.trimEnd().split('\n'),
            titles.flatMap(function expectedEvents(title) {
                return [ `acquire ${title}`, `body ${title}`, `dispose ${title}` ];
            })
        );
        return scope.assert.collect();
    }
);
