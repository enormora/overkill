import { mkdtempDisposable, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defineCompositeAssertion } from '@overkill-dev/test/assert';

import { suite, test } from '@overkill-dev/test';

import {
    inspectRun,
    mergeResults,
    type MergeResultsCommand,
    type MergedRunRecord
} from '../../../packages/run/run.entry-point.ts';
import { mergeRecordFixture, retainedMergedRecord } from '../../../test-support/merge-record-fixture.ts';
import { isolatedRunStateDirectory, defaultRunConfig } from '../../../test-support/run-command-factory.ts';
import { defineReporter } from '../../../packages/engine/engine.entry-point.ts';

async function prepare(directory: string): Promise<MergeResultsCommand> {
    await writeFile(join(directory, 'first.json'), JSON.stringify(mergeRecordFixture('first', 1, 2)));
    await writeFile(join(directory, 'second.json'), JSON.stringify(mergeRecordFixture('second', 2, 3)));
    return {
        config: defaultRunConfig({ runtimeStateDir: isolatedRunStateDirectory() }),
        cwd: directory,
        inputs: [ { kind: 'directory', path: '.' } ]
    };
}
const assertDiscovery = defineCompositeAssertion({
    name: 'discovery',
    async assert(check, command: MergeResultsCommand, merged: MergedRunRecord) {
        await writeFile(join(command.cwd, 'merged.json'), JSON.stringify(merged));
        const repeated = await mergeResults(command);
        const initialChecks = check.group([
            check.equal(repeated.result.status, 'passed'),
            check.deepEqual(repeated.lineage, merged.lineage)
        ]);
        const explicit = await mergeResults({
            ...command,
            inputs: [
                { kind: 'directory', path: '.' },
                { kind: 'file', path: 'merged.json' }
            ]
        });
        return check.group([ initialChecks, check.equal(explicit.result.status, 'failed') ]);
    }
});
export const testNode = suite('merged record sessions', [
    test('persists aggregate history and skips derived directory records', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-merged-session-'));
        const command = await prepare(directory.path);
        const merged = await mergeResults(command);
        await scope.assert(retainedMergedRecord, command, merged);
        const inspection = await inspectRun({
            runtimeStateDir: resolve(command.cwd, command.config.runtimeStateDir),
            runId: merged.id,
            query: {
                work: [],
                attempts: [],
                failures: [],
                sections: [ 'summary', 'facts' ],
                limit: 2,
                maxBytes: 32_768,
                cursor: null
            }
        });
        scope.assert.deepEqual(
            inspection.kind === 'detailed'
                ? [ inspection.recordKind, inspection.entries[1], inspection.entries[0] ]
                : [ inspection.kind ],
            [
                'merged',
                { kind: 'facts', name: 'lineage', value: merged.lineage },
                { kind: 'summary', value: merged.result.summary }
            ]
        );
        await scope.assert(assertDiscovery, command, merged);
        return scope.assert.collect();
    }),
    test('retains final reporter failures after exactly one delivery and disposal', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-merged-reporters-'));
        const command = await prepare(directory.path);
        const counts = { delivered: 0, disposed: 0 };
        const reporter = defineReporter(function () {
            return {
                kind: 'final-result',
                name: 'failing',
                sinks: [],
                onResult() {
                    counts.delivered += 1;
                    throw new Error('report failed');
                },
                dispose() {
                    counts.disposed += 1;
                }
            };
        });
        const merged = await mergeResults({
            ...command,
            config: { ...command.config, reporters: [ reporter ] }
        });
        scope.assert.deepEqual(counts, { delivered: 1, disposed: 1 });
        scope.assert.equal(merged.result.status, 'failed');
        await scope.assert(retainedMergedRecord, command, merged);
        return scope.assert.collect();
    })
]);
