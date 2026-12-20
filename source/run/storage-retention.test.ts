import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import type { FileStore } from '../file-store.ts';
import { completedHistoryRecord, historyTimestamp } from '../test-support/history-record-fixture.ts';
import { compactRunRecord } from './compact-run-record.ts';
import { emptyCompactHistory } from './compact-history.ts';
import {
    createStorageLedger,
    registerCompletedEvidence,
    retainStorageOwner,
    type StorageLedger
} from './storage-ledger.ts';
import {
    acquireUnreferencedCorpusEntry,
    readCompletedEvidence,
    readReclamationCandidates,
    recoverCompletedEvidence
} from './storage-retention.ts';

const root = path.resolve('/evidence');
const initial = createStorageLedger({ maxRunBytes: 64, maxStoreBytes: 64 });
const entry = 'a'.repeat(64);
const corpus = path.join('corpus', 'b'.repeat(64), 'inputs', `${entry}.json`);
const indexFile = path.join('history', 'index.json');

function recordFile(run: string): string {
    return path.join('runs', `${run}.json`);
}

function storedFile(file: string, run: string | null): StorageLedger['files'] {
    return { [`file:${file}`]: { run, bytes: 1 } };
}

function reader(files: Readonly<Record<string, string>>): FileStore['read'] {
    return async function read(file: string): Promise<string | null> {
        return files[path.relative(root, file)] ?? null;
    };
}

function historyIndex(): string {
    return JSON.stringify({
        ...emptyCompactHistory(historyTimestamp),
        receipts: [
            { id: 'completed', startedAt: historyTimestamp, state: 'completed' },
            { id: 'interrupted', startedAt: historyTimestamp, state: 'interrupted' }
        ]
    });
}

function completedRuns(ids: readonly string[]): StorageLedger {
    return ids.reduce(function register(ledger, id) {
        const startedAt = id === 'newer' ? '2026-10-30T00:00:00.000Z' : historyTimestamp;
        return registerCompletedEvidence(ledger, { id, startedAt }).ledger;
    }, initial);
}

function managedCandidates(): StorageLedger {
    const ledger = completedRuns([ 'newer', 'pinned', 'replay', 'older-b', 'older-a', 'active' ]);
    const writer = { host: 'runner', pid: 42 };
    const active = retainStorageOwner(ledger, 'active', writer, 'pinned');
    return {
        ...active,
        files: {
            ...storedFile(path.join('runs', 'older-a', 'attachment'), 'older-a'),
            ...storedFile(path.join('runs', 'older-a', 'retention.json'), 'older-a'),
            ...storedFile(path.join('witnesses', 'older-a', 'unreferenced'), 'older-a'),
            ...storedFile(path.join('witnesses', 'older-b', 'required'), 'older-b'),
            ...storedFile(corpus, 'old-property-run'),
            ...storedFile(path.join('checked-in', 'input.json'), 'older-a')
        }
    };
}

type ReceiptCase = {
    readonly id: string;
    readonly recordForMerge: boolean;
    readonly expected: boolean;
};
const receipts: readonly ReceiptCase[] = [
    { id: 'completed', recordForMerge: false, expected: true },
    { id: 'interrupted', recordForMerge: false, expected: false },
    { id: 'exported', recordForMerge: true, expected: true },
    { id: 'absent', recordForMerge: false, expected: false }
];

export const testNode = suite('storage retention', [
    test(
        'orders reclaimable evidence by run age and protects replay sources and required witnesses',
        async function (scope) {
            const compact = compactRunRecord(completedHistoryRecord('older-a'));
            const read = reader({
                [recordFile('older-a')]: JSON.stringify(compact),
                [recordFile('older-b')]: JSON.stringify(completedHistoryRecord('older-b'))
            });
            const candidates = await Array.fromAsync(
                readReclamationCandidates(root, managedCandidates(), 'replay', read)
            );
            scope.assert.deepEqual(
                candidates.map(function (candidate) {
                    return candidate.file;
                }),
                [
                    path.join('runs', 'older-a', 'attachment'),
                    recordFile('older-a'),
                    recordFile('older-b'),
                    recordFile('newer'),
                    path.join('witnesses', 'older-a', 'unreferenced'),
                    corpus
                ]
            );
            return scope.assert.collect();
        }
    ),
    table({
        title: 'recovers committed evidence from the history and merge records',
        cases: receipts.slice(0, 3),
        async test(scope) {
            const { id, recordForMerge, expected } = scope.parameters;
            const record = completedHistoryRecord(id);
            const file = recordFile(id);
            const ledger = { ...initial, files: { ...storedFile(file, id), ...storedFile('index.json', null) } };
            const read = reader({
                [indexFile]: historyIndex(),
                [file]: JSON.stringify({ ...record, request: { ...record.request, recordForMerge } })
            });
            const recovered = await recoverCompletedEvidence(root, ledger, read);
            scope.assert.deepEqual(Object.keys(recovered.completed), expected ? [ `run:${id}` ] : []);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'recognizes completed receipts and exported records',
        cases: receipts,
        async test(scope) {
            const { id, recordForMerge, expected } = scope.parameters;
            const record = completedHistoryRecord(id);
            const read = reader({
                [indexFile]: historyIndex(),
                [recordFile(id)]: JSON.stringify({ ...record, request: { ...record.request, recordForMerge } })
            });
            const evidence = await readCompletedEvidence(root, id, { read });
            scope.assert.deepEqual([ evidence ], [ expected ? { id, startedAt: historyTimestamp } : null ]);
            return scope.assert.collect();
        }
    }),
    test('returns no evidence when the record is absent', async function (scope) {
        scope.assert.equal(await readCompletedEvidence(root, 'absent', { read: reader({}) }), null);
        return scope.assert.collect();
    }),
    table({
        title: 'keeps a corpus lease only for entries absent from the partition index',
        cases: [
            { content: { version: 1, entries: [] }, beforeRelease: false },
            { content: { version: 1, entries: [ { id: entry, savedAt: historyTimestamp } ] }, beforeRelease: true },
            { content: null, beforeRelease: true }
        ],
        async test(scope) {
            const { content, beforeRelease } = scope.parameters;
            let released = false;
            const lease = await acquireUnreferencedCorpusEntry(root, corpus, async function () {
                return content === null
                    ? null
                    : JSON.stringify(content);
            }, async function lock() {
                return async function unlock() {
                    released = true;
                };
            });
            const wasReleased = released;
            await lease?.();
            scope.assert.deepEqual([ wasReleased, lease === null, released ], [ beforeRelease, beforeRelease, true ]);
            return scope.assert.collect();
        }
    }),
    test('preserves corpus entries while another process holds the partition lock', async function (scope) {
        const lease = await acquireUnreferencedCorpusEntry(root, corpus, reader({}), async function lock() {
            throw Object.assign(new Error('Corpus is locked'), { code: 'ELOCKED' });
        });
        scope.assert.equal(lease, null);
        return scope.assert.collect();
    })
]);
