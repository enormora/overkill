import { mkdtemp, mkdtempDisposable, writeFile, mkdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { suite, test } from '@overkill-dev/test';

import { mergeRecordFixture } from '../../../test-support/merge-record-fixture.ts';

import { isolatedRunStateDirectory, defaultRunConfig } from '../../../test-support/run-command-factory.ts';
import { mergeResultsCommand } from '../../../run/merge-results-command.ts';
import {
    mergeResults,
    RunCollectionError,
    RunResolutionError,
    type NormalizedConfig
} from '../../../packages/run/run.entry-point.ts';

async function populateMergeDirectory(directory: string): Promise<void> {
    await writeFile(join(directory, 'second.json'), JSON.stringify(mergeRecordFixture('second', 2, 3)));
    await writeFile(join(directory, 'first.json'), JSON.stringify(mergeRecordFixture('first', 1, 2)));
    await writeFile(join(directory, 'notes.txt'), 'not json');
    await mkdir(join(directory, 'artifacts'));
    await writeFile(join(directory, 'artifacts', 'payload.json'), 'not json');
}

async function loadIsolatedMergeConfig(): Promise<
    NormalizedConfig & { readonly configPath: null; }
> {
    return {
        ...defaultRunConfig({
            runtimeStateDir: isolatedRunStateDirectory()
        }),
        configPath: null
    };
}

function missingSelectionEvidence(directory: string): string {
    const input = join(directory, 'historical.json');
    const diagnostic = `selected-identities: missing-evidence in ${input} (historical) compared with ${input}. ` +
        'Regenerate shard records with selection evidence.';
    return `${diagnostic}\n${diagnostic}`;
}

export const testNode = suite('merge results inputs and CLI', [
    test(
        'rejects a historical input with a regeneration diagnostic through the API and CLI',
        async function (scope) {
            const directory = await mkdtemp(join(tmpdir(), 'overkill-merge-historical-'));
            try {
                const historical = structuredClone(mergeRecordFixture('historical', 1, 1));
                Reflect.deleteProperty(historical.facts.reproducibility, 'selectedIdentities');
                await writeFile(join(directory, 'historical.json'), JSON.stringify(historical));
                await scope.assert.rejects(async function historicalMerge() {
                    await mergeResults({
                        config: defaultRunConfig({
                            runtimeStateDir: isolatedRunStateDirectory()
                        }),
                        cwd: directory,
                        inputs: [ { kind: 'file', path: 'historical.json' } ]
                    });
                }, {
                    message: missingSelectionEvidence(await realpath(directory))
                });
                const result = await mergeResultsCommand(async function config() {
                    return {
                        ...defaultRunConfig({
                            runtimeStateDir: isolatedRunStateDirectory()
                        }),
                        configPath: null
                    };
                }, { cwd: directory, configPath: null, paths: [ 'historical.json' ] });
                scope.assert.deepEqual(
                    {
                        exitCode: result.exitCode,
                        runResult: result.runResult,
                        regeneration: result.fallbackDiagnostics.some(function regeneration(message) {
                            return message.includes('Regenerate shard records with selection evidence.');
                        })
                    },
                    { exitCode: 2, runResult: null, regeneration: true }
                );
                return scope.assert.collect();
            } finally {
                await rm(directory, { recursive: true, force: true });
            }
        }
    ),
    test('retains compatible inputs through the public API and CLI', async function (scope) {
        await using temporary = await mkdtempDisposable(join(tmpdir(), 'overkill-merge-conflict-'));
        const directory = temporary.path;
        const record = mergeRecordFixture('first', 1, 1);
        await writeFile(join(directory, 'first.json'), JSON.stringify(record));
        await writeFile(
            join(directory, 'second.json'),
            JSON.stringify({
                ...record,
                facts: {
                    ...record.facts,
                    reproducibility: {
                        ...record.facts.reproducibility,
                        seed: '999'
                    }
                }
            })
        );
        const merged = await mergeResults({
            config: defaultRunConfig({
                runtimeStateDir: isolatedRunStateDirectory()
            }),
            cwd: directory,
            inputs: [ { kind: 'directory', path: '.' } ]
        });
        scope.assert.deepEqual(
            { status: merged.result.status, passed: merged.result.summary.passed },
            { status: 'failed', passed: 1 }
        );
        const result = await mergeResultsCommand(async function config() {
            return {
                ...defaultRunConfig({
                    runtimeStateDir: isolatedRunStateDirectory()
                }),
                configPath: null
            };
        }, { cwd: directory, configPath: null, paths: [ '.' ] });
        scope.assert.deepEqual(
            {
                exitCode: result.exitCode,
                runResult: result.runResult?.status,
                diagnostic: result.fallbackDiagnostics.some(function seed(message) {
                    return message.includes('seed');
                })
            },
            { exitCode: 2, runResult: 'failed', diagnostic: true }
        );
        return scope.assert.collect();
    }),
    test('records an unbounded merge when one shard asked for unbounded diagnostics', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-merge-volume-'));
        const bounded = mergeRecordFixture('bounded', 1, 1);
        const { facts } = bounded;
        const unbounded = { ...bounded, id: 'unbounded', facts: { ...facts, diagnosticVolume: 'unbounded' } };
        await writeFile(join(directory.path, 'first.json'), JSON.stringify(bounded));
        await writeFile(join(directory.path, 'second.json'), JSON.stringify(unbounded));
        const merged = await mergeResults({
            config: defaultRunConfig({ runtimeStateDir: isolatedRunStateDirectory() }),
            cwd: directory.path,
            inputs: [ { kind: 'directory', path: '.' } ]
        });
        scope.assert.equal(merged.facts.diagnosticVolume, 'unbounded');
        return scope.assert.collect();
    }),
    test('preserves invalid-request errors when an operand has the wrong kind', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-merge-kind-'));
        await writeFile(join(directory.path, 'record.json'), JSON.stringify(mergeRecordFixture('first', 1, 2)));
        for (
            const input of [
                { kind: 'file', path: '.' },
                { kind: 'directory', path: 'record.json' }
            ] as const
        ) {
            await scope.assert.rejects(async function () {
                return await mergeResults({
                    config: defaultRunConfig({
                        runtimeStateDir: isolatedRunStateDirectory()
                    }),
                    cwd: directory.path,
                    inputs: [ input ]
                });
            }, {
                type: RunResolutionError,
                message: `Merge input is not a ${input.kind}: ${join(directory.path, input.path)}`
            });
        }
        return scope.assert.collect();
    }),
    test('rejects directories without direct JSON records', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-merge-empty-'));
        await writeFile(join(directory.path, 'notes.txt'), 'not a run record');
        await scope.assert.rejects(async function () {
            return await mergeResults({
                config: defaultRunConfig({
                    runtimeStateDir: isolatedRunStateDirectory()
                }),
                cwd: directory.path,
                inputs: [ { kind: 'directory', path: '.' } ]
            });
        }, {
            type: RunResolutionError,
            message: 'Merge results requires at least one run-record file.'
        });
        return scope.assert.collect();
    }),
    test('reports malformed records as collection errors with the input path', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-merge-invalid-'));
        const file = join(directory.path, 'record.json');
        await writeFile(file, '{');
        await scope.assert.rejects(async function () {
            return await mergeResults({
                config: defaultRunConfig({
                    runtimeStateDir: isolatedRunStateDirectory()
                }),
                cwd: directory.path,
                inputs: [ { kind: 'file', path: 'record.json' } ]
            });
        }, { type: RunCollectionError, message: `Cannot read merge input: ${await realpath(file)}` });
        return scope.assert.collect();
    }),
    test('maps unreadable inputs to CLI diagnostics', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-merge-missing-'));
        const unreadable = await mergeResultsCommand(loadIsolatedMergeConfig, {
            cwd: directory.path,
            configPath: null,
            paths: [ 'absent-merge-record.json' ]
        });
        scope.assert.equal(unreadable.exitCode, 2);
        scope.assert.equal(unreadable.fallbackDiagnostics.length, 1);
        return scope.assert.collect();
    }),
    test(
        'reads direct JSON children, coalesces file operands, and preserves ordered lineage',
        async function (scope) {
            const directory = await mkdtemp(join(tmpdir(), 'overkill-merge-'));
            try {
                await populateMergeDirectory(directory);
                const merged = await mergeResults({
                    config: defaultRunConfig({
                        runtimeStateDir: isolatedRunStateDirectory()
                    }),
                    cwd: directory,
                    inputs: [ { kind: 'directory', path: '.' }, { kind: 'file', path: 'first.json' } ]
                });

                scope.assert.deepEqual(
                    merged.lineage.map(function id(source) {
                        return source.id;
                    }),
                    [ 'first', 'second' ]
                );
                scope.assert.equal(merged.result.summary.passed, 5);
                scope.assert.deepEqual(merged.runtime, [ null, null ]);

                return scope.assert.collect();
            } finally {
                await rm(directory, { recursive: true, force: true });
            }
        }
    )
]);
