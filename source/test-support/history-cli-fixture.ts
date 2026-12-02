import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
    await Promise.all([
        writeFile(path.join(cwd, 'overkill.config.js'), "export const config = { runtimeStateDir: 'state' };"),
        writeFile(path.join(cwd, 'example.ts'), 'throw new Error("Historical inspection imported a test file");'),
        writeFile(indexPath, JSON.stringify(caseHistoryIndex())),
        writeRetainedCaseRecords(runs, mergedPath)
    ]);
    return { runtimeStateDir, indexPath, mergedPath };
}
