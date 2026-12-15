import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { TestScope } from '@overkill-dev/test';
import { integrationSdkEntryPoint } from '../../../test-support/integration-sdk.ts';

import { readFixtureJson } from '../../../test-support/read-fixture-json.ts';

export async function readRecordedProjectRecords(directory: string): Promise<readonly unknown[]> {
    const folder = join(directory, '.overkill', 'runs');
    const entries = await readdir(folder);
    const names = entries.filter(function recordFile(name) {
        return name.endsWith('.json');
    });
    return await Promise.all(names.map(async function readRecord(name) {
        return await readFixtureJson(join(folder, name));
    }));
}

const engineUrl = integrationSdkEntryPoint('engine/engine.entry-point');
const authoringUrl = integrationSdkEntryPoint('test/test.entry-point');

export type ExecutionMode = 'in-process' | 'supervised-process' | 'worker-pool';

export async function createRecordedProject(
    cleanup: TestScope['cleanup'],
    processModel: ExecutionMode
): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'overkill-record-policy-'));
    cleanup(async function removeProject() {
        await rm(directory, { recursive: true, force: true });
    });
    const config = {
        reporters: [],
        profiles: {
            tests: {
                testFamily: processModel === 'worker-pool' ? 'integration' : 'microtest',
                files: { include: [ 'case.test.ts' ] },
                timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 5000, hardMilliseconds: 10_000 },
                execution: {
                    processModel,
                    scheduling: 'serial',
                    maxConcurrency: 1,
                    ...processModel === 'worker-pool' ? { maxWorkers: 1 } : {}
                }
            }
        }
    };
    await writeFile(
        join(directory, 'overkill.config.ts'),
        `import { defineReporter } from ${JSON.stringify(engineUrl.href)};
const reporter = defineReporter(() => ({
    kind: 'real-time', name: 'record-policy', dispose: null, onEvent() {},
    onFinish: null, sinks: [ { kind: 'memory' } ]
}));
export const config = { ...${JSON.stringify(config)}, reporters: [ reporter ] };`
    );
    await writeFile(
        join(directory, 'case.test.ts'),
        `
import { readdirSync, readFileSync } from 'node:fs';
import { test } from ${JSON.stringify(authoringUrl.href)};
const recordFolder = new URL('./.overkill/runs/', import.meta.url);
const recordFiles = readdirSync(recordFolder);
if (recordFiles.length !== 1) throw new Error('Expected a record before importing tests.');
const record = JSON.parse(readFileSync(new URL(recordFiles[0], recordFolder), 'utf8'));
if (record.status !== 'started') throw new Error('Expected an active record while importing tests.');
export const testNode = test('persisted case', ({ assert }) => {
    assert.equal(4, 4);
    return assert.collect();
});
`
    );
    return directory;
}

type ChangeOutcome = (passing: boolean) => Promise<void> | void;

async function writeRecordedCase(directory: string, imports: string, outcome: string): Promise<void> {
    await writeFile(
        join(directory, 'case.test.ts'),
        `
import { test } from ${JSON.stringify(authoringUrl.href)};
${imports}
export const testNode = test('persisted case', ({ assert }) => {
    assert.equal(${outcome}, true);
    return assert.collect();
});
`
    );
}

export async function prepareRecordedOutcome(
    directory: string,
    sharesProcess: boolean,
    initialOutcome: boolean
): Promise<ChangeOutcome> {
    if (sharesProcess) {
        const statePath = join(directory, 'outcome-state.mjs');
        await writeFile(
            statePath,
            `
let passing = ${String(initialOutcome)};
export function readOutcome() { return passing; }
export function changeOutcome(value) { passing = value; }
`
        );
        const { changeOutcome } = await import(pathToFileURL(statePath).href) as {
            readonly changeOutcome: ChangeOutcome;
        };
        await writeRecordedCase(directory, "import { readOutcome } from './outcome-state.mjs';", 'readOutcome()');
        return changeOutcome;
    }
    await writeRecordedCase(directory, '', String(initialOutcome));
    return async function changeOutcome(passing) {
        await writeRecordedCase(directory, '', String(passing));
    };
}
