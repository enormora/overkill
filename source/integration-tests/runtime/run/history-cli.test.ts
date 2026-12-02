import { execFile } from 'node:child_process';
import { mkdtemp, rm, mkdir, readFile, readdir, writeFile, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite, test } from '@overkill-dev/test';

import type { RunRecordArtifact } from '../../../run/run-record-outcomes.ts';
import { inspectRun } from '../../../packages/run/run.entry-point.ts';
import { mergeRecordFixture } from '../../../test-support/merge-record-fixture.ts';
import { completedHistoryRecord } from '../../../test-support/history-record-fixture.ts';

type CommandOptions = { readonly cwd: string; };
type CommandOutput = { readonly stdout: string; readonly stderr: string; readonly code: number; };
async function execute(command: string, args: readonly string[], options: CommandOptions): Promise<CommandOutput> {
    return new Promise(function (resolve, reject) {
        execFile(command, args, options, function (error, stdout, stderr) {
            const code: unknown = error === null ? 0 : Reflect.get(error, 'code');
            if (typeof code !== 'number') {
                reject(error ?? new Error('Command failed without an exit code.'));
                return;
            }
            resolve({ code, stdout, stderr });
        });
    });
}
const binary = fileURLToPath(new URL('../../../packages/test/overkill.entry-point.ts', import.meta.url));
async function inProject(operation: (cwd: string) => Promise<void>): Promise<void> {
    const temporary = await mkdtemp(path.join(os.tmpdir(), 'overkill-history-command-'));
    const cwd = await realpath(temporary);
    try {
        await operation(cwd);
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
}
async function prepareRuns(cwd: string): Promise<string> {
    const now = new Date();
    const record = { ...completedHistoryRecord('completed'), startedAt: now.toISOString() };
    const runs = path.join(cwd, '.overkill/runs');
    await mkdir(runs, { recursive: true });
    await writeFile(
        path.join(cwd, 'overkill.config.js'),
        'export const config = { history: { detailedRunLimit: 0 } };'
    );
    await writeFile(path.join(runs, 'completed.json'), JSON.stringify(record));
    await writeFile(
        path.join(runs, 'interrupted.json'),
        JSON.stringify({
            ...record,
            id: 'interrupted',
            status: 'interrupted',
            result: null
        })
    );
    return record.startedAt;
}
type InspectionFixture = {
    readonly runtimeStateDir: string;
    readonly file: string;
    readonly index: string;
    readonly source: string;
};

const retainedArtifact: RunRecordArtifact = {
    id: {
        subtype: 'attachment',
        attempt: null,
        scope: { kind: 'run' },
        runtimes: [],
        workload: null,
        familyVariant: null,
        sequence: 0
    },
    source: 'native',
    payload: {
        kind: 'runtime-attachment',
        name: 'binary evidence',
        mediaType: 'application/octet-stream',
        capturedAtMicroseconds: 1,
        producer: { kind: 'case' },
        capture: 'opt-in',
        content: {
            kind: 'file',
            path: '.overkill/attachment.bin',
            byteLength: 3,
            completion: { kind: 'incomplete', reason: 'interrupted' }
        }
    }
};

function serializeInspectionRecord(cwd: string): string {
    const persisted = mergeRecordFixture('retained', 1, 2);
    const now = new Date();
    return JSON.stringify({
        ...persisted,
        facts: { ...persisted.facts, environment: { ...persisted.facts.environment, projectRoot: cwd } },
        startedAt: now.toISOString(),
        result: { ...persisted.result, artifacts: [ retainedArtifact ] }
    });
}

async function prepareInspection(cwd: string): Promise<InspectionFixture> {
    const runtimeStateDir = path.join(cwd, '.overkill');
    const runs = path.join(runtimeStateDir, 'runs');
    const index = path.join(runtimeStateDir, 'history', 'index.json');
    await Promise.all([ mkdir(runs, { recursive: true }), mkdir(path.dirname(index), { recursive: true }) ]);
    await writeFile(index, 'corrupt index');
    await writeFile(path.join(runtimeStateDir, 'attachment.bin'), Uint8Array.of(0xFF, 0x00, 0xFF));
    const file = path.join(runs, 'retained.json');
    const source = serializeInspectionRecord(cwd);
    await writeFile(file, source);
    return { runtimeStateDir, file, index, source };
}

async function readRecordedRunId(cwd: string): Promise<string> {
    const files = await readdir(path.join(cwd, '.overkill', 'runs'));
    const record = files.find(function (file) {
        return file.endsWith('.json');
    });
    if (record === undefined) {
        throw new Error('The run did not persist a record.');
    }
    return path.basename(record, '.json');
}

async function writeFailingTest(cwd: string): Promise<string> {
    const config = {
        profiles: {
            unit: {
                testFamily: 'microtest',
                execution: { processModel: 'in-process', scheduling: 'serial' }
            }
        }
    };
    await writeFile(path.join(cwd, 'overkill.config.js'), `export const config = ${JSON.stringify(config)};`);
    const testEntry = new URL('../../../packages/test/test.entry-point.ts', import.meta.url);
    const testFile = path.join(cwd, 'example.ts');
    await writeFile(
        testFile,
        [
            `import { test } from ${JSON.stringify(testEntry.href)};`,
            'export const testNode = test("broken", (scope) => {',
            '    scope.assert.equal({ nested: 2 }, { nested: 1 });',
            '    return scope.assert.collect();',
            '});'
        ]
            .join('\n')
    );
    return testFile;
}

export const testNode = suite('history CLI', [
    test('show reports a real recorded failure without replaying it', async function (scope) {
        await inProject(async function showFailure(cwd) {
            const testFile = await writeFailingTest(cwd);

            const run = await execute(
                process.execPath,
                [ binary, 'run', '--profile', 'unit', '--record', 'example.ts' ],
                { cwd }
            );
            scope.assert.equal(run.code, 1);
            const runId = await readRecordedRunId(cwd);
            await rm(testFile);
            const shown = await execute(process.execPath, [ binary, 'history', 'show', runId ], { cwd });
            scope.assert.equal(shown.code, 0);
            scope.assert.includes(shown.stdout, 'attempt 0');
            scope.assert.includes(shown.stdout, 'nested');
            scope.assert.includes(shown.stdout, 'failed=1');
        });
        return scope.assert.collect();
    }),
    test('show reads retained evidence without updating records or the index', async function (scope) {
        await inProject(async function showRun(cwd) {
            const { runtimeStateDir, file, index, source } = await prepareInspection(cwd);
            const inspection = await inspectRun({ runtimeStateDir, runId: 'retained' });
            if (inspection.kind !== 'detailed') {
                throw new Error('Expected detailed evidence.');
            }
            scope.assert.equal(inspection.result?.summary.passed, 2);
            scope.assert.deepEqual(inspection.artifacts, [ {
                artifact: retainedArtifact,
                availability: 'available',
                files: [ { path: '.overkill/attachment.bin', availability: 'available' } ]
            } ]);
            const show = await execute(process.execPath, [ binary, 'history', 'show', 'retained' ], { cwd });
            scope.assert.deepEqual(
                {
                    code: show.code,
                    header: show.stdout.includes('Historical run retained (single) completed'),
                    counts: show.stdout.includes('passed=2'),
                    attachment: show.stdout.includes('attachment.bin (available)'),
                    record: await readFile(file, 'utf8'),
                    index: await readFile(index, 'utf8')
                },
                { code: 0, header: true, counts: true, attachment: true, record: source, index: 'corrupt index' }
            );
        });
        return scope.assert.collect();
    }),
    test('show rejects missing IDs and unsupported records', async function (scope) {
        await inProject(async function rejectRequests(cwd) {
            const absentId = await execute(process.execPath, [ binary, 'history', 'show' ], { cwd });
            scope.assert.equal(absentId.code, 3);
            const { file } = await prepareInspection(cwd);
            await writeFile(file, JSON.stringify({ version: 99 }));
            const unsupported = await execute(process.execPath, [ binary, 'history', 'show', 'retained' ], { cwd });
            scope.assert.equal(unsupported.code, 2);
            scope.assert.includes(unsupported.stderr, 'Unsupported run record schema version 99');
        });
        return scope.assert.collect();
    }),
    test('replay dispatch rejects nonterminals and forwards explicit ids', async function (scope) {
        await inProject(async function replayCommands(cwd) {
            const missing = await execute(process.execPath, [ binary, 'replay' ], { cwd });
            scope.assert.equal(missing.code, 3);
            scope.assert.includes(missing.stderr, 'overkill history list');
            const explicit = await execute(process.execPath, [ binary, 'replay', 'chosen', '--config', 'custom.js' ], {
                cwd
            });
            scope.assert.equal(explicit.code, 3);
            scope.assert.includes(explicit.stderr, 'custom.js');
            const extra = await execute(process.execPath, [ binary, 'replay', 'a', 'b' ], { cwd });
            scope.assert.equal(extra.code, 3);
            const invalid = await execute(process.execPath, [ binary, 'replay', '--yes' ], { cwd });
            scope.assert.notEqual(invalid.code, 0);
        });
        return scope.assert.collect();
    }),
    test('list renders persisted outcomes and prune reports applied removals', async function (scope) {
        await inProject(async function recordedCommands(cwd) {
            const startedAt = await prepareRuns(cwd);
            const compact = await execute(process.execPath, [ binary, 'history', 'compact' ], { cwd });
            scope.assert.equal(compact.code, 0);
            const list = await execute(process.execPath, [ binary, 'history', 'list' ], { cwd });
            scope.assert.includes(list.stdout, `completed\t${startedAt}\tunit\tmicrotest\tpassed\t100\tavailable`);
            scope.assert.includes(
                list.stdout,
                `interrupted\t${startedAt}\tunit\tmicrotest\tinterrupted\t\tavailable-interrupted`
            );
            const prune = await execute(process.execPath, [ binary, 'history', 'prune' ], { cwd });
            scope.assert.equal(prune.code, 0);
            scope.assert.includes(prune.stdout, 'Compacted 2 detailed records.');
        });
        return scope.assert.collect();
    }),
    test('show reads pruned details and retained summaries', async function (scope) {
        await inProject(async function showAfterPrune(cwd) {
            await prepareRuns(cwd);
            await execute(process.execPath, [ binary, 'history', 'compact' ], { cwd });
            await execute(process.execPath, [ binary, 'history', 'prune' ], { cwd });
            const shown = await execute(process.execPath, [ binary, 'history', 'show', 'completed' ], { cwd });
            scope.assert.deepEqual([ shown.code, shown.stdout.includes('Detailed evidence: pruned.') ], [ 0, true ]);
            await rm(path.join(cwd, '.overkill/runs/completed.json'));
            const summary = await execute(process.execPath, [ binary, 'history', 'show', 'completed' ], { cwd });
            scope.assert.deepEqual([ summary.code, summary.stdout.includes('Historical run completed passed') ], [
                0,
                true
            ]);
            const unknown = await execute(process.execPath, [ binary, 'history', 'show', 'unknown' ], { cwd });
            scope.assert.deepEqual([ unknown.code, unknown.stderr.includes('Run unknown is unavailable.') ], [
                2,
                true
            ]);
        });
        return scope.assert.collect();
    }),
    test(
        'binary dispatches compact, list, dry-run and confirmed clear without test profiles',
        async function (scope) {
            await inProject(async function runCommands(cwd) {
                const compact = await execute(process.execPath, [ binary, 'history', 'compact' ], { cwd });
                scope.assert.includes(compact.stdout, 'Compacted 0 retained runs.');
                const list = await execute(process.execPath, [ binary, 'history', 'list' ], { cwd });
                scope.assert.includes(list.stdout, 'REPLAY');
                const prune = await execute(process.execPath, [ binary, 'history', 'prune', '--dry-run' ], { cwd });
                scope.assert.includes(prune.stdout, 'Would remove');
                const clear = await execute(process.execPath, [ binary, 'history', 'clear', '--yes' ], { cwd });
                scope.assert.includes(clear.stdout, 'History cleared.');
            });
            return scope.assert.collect();
        }
    ),
    test('noninteractive clear and unsupported flags fail as argument errors', async function (scope) {
        await inProject(async function rejectCommands(cwd) {
            const clear = await execute(process.execPath, [ binary, 'history', 'clear' ], { cwd });
            scope.assert.equal(clear.code, 3);
            const invalid = await execute(process.execPath, [ binary, 'history', 'list', '--yes' ], { cwd });
            scope.assert.equal(invalid.code, 3);
        });
        return scope.assert.collect();
    })
]);
