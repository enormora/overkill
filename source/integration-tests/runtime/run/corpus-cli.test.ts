import { mkdtemp, writeFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { propertyWitnessSchema, type PropertyWitnessFile } from '../../../test-backbone/witness-file.ts';
import { commandLineRunner } from '../../../packages/run/command-line.entry-point.ts';
import { dispatchOverkillCommand } from '../../../packages/test/command-line-commands.ts';
import { capturePropertyInput } from '../../../property/property-graph.ts';
import { propertyCorpusEntry } from '../../../test-support/property-corpus.ts';
import { readFixtureJson } from '../../../test-support/read-fixture-json.ts';

async function createCorpusProject(cleanup: TestScope['cleanup']): Promise<string> {
    const cwd = await mkdtemp(path.join(tmpdir(), 'overkill-corpus-cli-'));
    cleanup(async function remove() {
        await rm(cwd, { recursive: true, force: true });
    });
    await writeFile(
        path.join(cwd, 'witness.json'),
        JSON.stringify({
            ...propertyCorpusEntry,
            counterexample: capturePropertyInput(42, null, function () {
                return undefined;
            })
        })
    );
    return cwd;
}
async function readWitness(directory: string, file: string): Promise<PropertyWitnessFile> {
    return propertyWitnessSchema.parse(await readFixtureJson(path.join(directory, file)));
}

export const testNode = suite('corpus CLI', [
    test('promotion delivers its preview before publishing the named destination', async function (scope) {
        const cwd = await createCorpusProject(scope.cleanup);
        const result = await dispatchOverkillCommand(
            [ 'corpus', 'promote', 'witness.json', '--to', 'output.json' ],
            async function () {
                return commandLineRunner;
            },
            cwd,
            async function preview(lines) {
                scope.assert.true(lines.join('').includes('overkill-property-graph'));
                await scope.assert.rejects(async function unpublished() {
                    await access(path.join(cwd, 'output.json'));
                }, { message: /ENOENT/v });
            }
        );
        if (result.kind !== 'command-result') {
            throw new Error('Expected a corpus command result.');
        }
        scope.assert.equal(result.result.exitCode, 0);
        scope.assert.deepEqual(await readWitness(cwd, 'output.json'), await readWitness(cwd, 'witness.json'));
        return scope.assert.collect();
    }),
    test(
        'inspection and migration expose their results through the corpus namespace',
        async function (scope) {
            const cwd = await createCorpusProject(scope.cleanup);
            for (const verb of [ 'inspect', 'migrate' ]) {
                const args = [
                    'corpus',
                    verb,
                    'witness.json',
                    ...verb === 'migrate' ? [ '--to', 'migrated.json' ] : []
                ];
                const result = await dispatchOverkillCommand(
                    args,
                    async function () {
                        return commandLineRunner;
                    },
                    cwd,
                    async function () {
                        return undefined;
                    }
                );
                if (result.kind !== 'command-result') {
                    throw new Error('Expected a corpus result.');
                }
                scope.assert.equal(result.result.exitCode, 0);
                scope.assert.true(result.result.stdoutLines.length > 0);
            }
            scope.assert.deepEqual(await readWitness(cwd, 'migrated.json'), await readWitness(cwd, 'witness.json'));
            return scope.assert.collect();
        }
    ),
    test('preview delivery failures return runner errors without publishing files', async function (scope) {
        const cwd = await createCorpusProject(scope.cleanup);
        const result = await dispatchOverkillCommand(
            [ 'corpus', 'promote', 'witness.json', '--to', 'failed.json' ],
            async function () {
                return commandLineRunner;
            },
            cwd,
            async function failedSink() {
                throw new Error('output unavailable');
            }
        );
        if (result.kind !== 'command-result') {
            throw new Error('Expected a corpus error result.');
        }
        scope.assert.equal(result.result.exitCode, 2);
        await scope.assert.rejects(async function unpublished() {
            await access(path.join(cwd, 'failed.json'));
        }, { message: /ENOENT/v });
        return scope.assert.collect();
    }),
    test('missing destinations and codec modules produce argument errors', async function (scope) {
        const cwd = await createCorpusProject(scope.cleanup);
        const results = await Promise.all([
            dispatchOverkillCommand(
                [ 'corpus', 'promote', 'witness.json' ],
                async function () {
                    return commandLineRunner;
                },
                cwd,
                async function () {
                    return undefined;
                }
            ),
            dispatchOverkillCommand(
                [ 'corpus', 'inspect', 'witness.json', '--codec-export', 'named' ],
                async function () {
                    return commandLineRunner;
                },
                cwd,
                async function () {
                    return undefined;
                }
            )
        ]);
        for (const result of results) {
            if (result.kind !== 'command-result') {
                throw new Error('Expected an argument error result.');
            }
            scope.assert.equal(result.result.exitCode, 3);
        }
        return scope.assert.collect();
    })
]);
