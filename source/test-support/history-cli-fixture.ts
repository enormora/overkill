import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestScope } from '@overkill-dev/test';
import { emptyCompactHistory } from '../run/compact-history.ts';
import type { CompactHistory } from '../run/compact-history-schema.ts';
import { completedHistoryRecord } from './history-record-fixture.ts';
import { mergeRecordFixture } from './merge-record-fixture.ts';

export async function inHistoryProject(operation: (cwd: string) => Promise<void>): Promise<void> {
    const temporary = await mkdtemp(path.join(os.tmpdir(), 'overkill-history-command-'));
    const cwd = await realpath(temporary);
    try {
        await operation(cwd);
    } finally {
        await rm(cwd, { force: true, recursive: true });
    }
}

export async function snapshotRuntimeState(directory: string): Promise<readonly string[]> {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    const files = await Promise.all(entries.map(async function snapshot(entry) {
        const file = path.join(entry.parentPath, entry.name);
        const relative = path.relative(directory, file);
        if (entry.isDirectory()) {
            return `${relative}/`;
        }
        const content = await readFile(file, 'base64');
        return `${relative} ${content}`;
    }));
    return files.toSorted(function comparePaths(left, right) {
        return left.localeCompare(right);
    });
}

export async function markUnexpectedTestImport(cwd: string, file: string): Promise<void> {
    await writeFile(
        path.join(cwd, file),
        [
            "import { writeFileSync } from 'node:fs';",
            "writeFileSync(new URL('./test-imported', import.meta.url), 'unexpected test import');",
            "throw new Error('Historical inspection imported a test file');"
        ]
            .join('\n')
    );
}

const first = { file: 'example.ts', suite: [ 'accounts' ], title: 'broken account', params: 'usd' };
const second = { ...first, suite: [ 'accounts' ], params: 'eur' };
const third = { ...first, suite: [ 'orders' ] };
export const matchingCaseIds = [ second, first, third ] as const;

const startedAt = '2026-11-02T00:00:00.000Z';
const failure = { runId: 'merged', observedAt: startedAt, status: 'failed' } as const;
export const recordedCase = {
    identity: first,
    counters: { passed: 12, failed: 1, skipped: 0, inconclusive: 0 },
    observations: [
        { runId: 'legacy', observedAt: '2026-11-01T00:00:00.000Z', status: 'passed' },
        failure,
        { runId: 'ordinary', observedAt: startedAt, status: 'passed' }
    ]
} as const;

function caseHistoryIndex(): CompactHistory {
    const { counters } = recordedCase;
    return {
        ...emptyCompactHistory(startedAt),
        cases: [
            { identity: third, observations: [ failure ], counters },
            recordedCase,
            { identity: { ...first, file: null }, observations: [ failure ], counters },
            { identity: { ...first, file: 'other.ts' }, observations: [ failure ], counters },
            { identity: { ...first, title: 'unrelated' }, observations: [ failure ], counters },
            { identity: second, observations: [ failure ], counters }
        ]
    };
}

async function writeRetainedCaseRecords(runs: string, mergedPath: string): Promise<void> {
    const merged = {
        ...mergeRecordFixture('merged', 1, 2),
        kind: 'merged',
        startedAt,
        lineage: [ { id: 'shard', path: 'shard.json' } ],
        runtime: [ null ]
    };
    const ordinary = { ...completedHistoryRecord('ordinary'), detail: 'compact', detailAvailability: 'not-recorded' };
    const legacy = { ...completedHistoryRecord('legacy'), detail: 'compact' };
    await Promise.all([
        writeFile(mergedPath, JSON.stringify(merged)),
        writeFile(path.join(runs, 'ordinary.json'), JSON.stringify(ordinary)),
        writeFile(path.join(runs, 'legacy.json'), JSON.stringify(legacy))
    ]);
}

type CaseHistoryFixture = {
    readonly runtimeStateDir: string;
    readonly indexPath: string;
    readonly mergedPath: string;
};

export async function prepareCaseHistory(cwd: string): Promise<CaseHistoryFixture> {
    const runtimeStateDir = path.join(cwd, 'state');
    const indexDirectory = path.join(runtimeStateDir, 'history');
    const runs = path.join(runtimeStateDir, 'runs');
    const indexPath = path.join(indexDirectory, 'index.json');
    const mergedPath = path.join(runs, 'merged.json');
    await Promise.all([ mkdir(indexDirectory, { recursive: true }), mkdir(runs, { recursive: true }) ]);
    const pending = [
        writeFile(path.join(cwd, 'overkill.config.js'), "export const config = { runtimeStateDir: 'state' };"),
        markUnexpectedTestImport(cwd, 'example.ts'),
        writeFile(indexPath, JSON.stringify(caseHistoryIndex())),
        writeRetainedCaseRecords(runs, mergedPath)
    ] as const;
    await Promise.all(pending);
    return { runtimeStateDir, indexPath, mergedPath };
}

type CommandOptions = { readonly cwd: string; };
export type CommandOutput = { readonly stdout: string; readonly stderr: string; readonly code: number; };
export async function execute(
    command: string,
    args: readonly string[],
    options: CommandOptions
): Promise<CommandOutput> {
    return new Promise(function (resolve, reject) {
        execFile(command, [ '--disable-warning=PERM0004', ...args ], options, function (error, stdout, stderr) {
            const code: unknown = error === null ? 0 : Reflect.get(error, 'code');
            if (typeof code !== 'number') {
                reject(error ?? new Error('Command failed without an exit code.'));
                return;
            }
            resolve({ code, stdout, stderr });
        });
    });
}
export const historyTestBinary = fileURLToPath(new URL('../packages/test/overkill.entry-point.ts', import.meta.url));

type HistoryContinuationSource = { readonly file: string; readonly source: string; };

export async function assertCliContinuation(
    assert: TestScope['assert'],
    cwd: string,
    args: readonly string[],
    fixture: HistoryContinuationSource
): Promise<void> {
    const nextPage = await execute(process.execPath, args, { cwd });
    assert.equal(nextPage.code, 0);
    assert.includes(nextPage.stdout, 'stdout [run] (capture truncated) retained text');
    assert.false(nextPage.stdout.includes('Continue with'));
    const mismatch = await execute(process.execPath, [ ...args, '--attempt', '0' ], { cwd });
    assert.equal(mismatch.code, 3);
    await writeFile(fixture.file, `${fixture.source}\n`);
    const stale = await execute(process.execPath, args, { cwd });
    assert.equal(stale.code, 3);
    assert.includes(stale.stderr, 'cursor is stale');
}
