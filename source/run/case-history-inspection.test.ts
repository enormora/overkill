import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import {
    completedHistoryRecord,
    historyOrigin,
    historyTimestamp,
    historyWork
} from '../test-support/history-record-fixture.ts';
import { createMemoryHistoryStorage } from '../test-support/memory-history-storage.ts';
import { mergeRecordFixture } from '../test-support/merge-record-fixture.ts';
import { readCaseHistory, readCasesByFileAndTitle } from './case-history-inspection.ts';
import type { LegacyCompactHistory } from './compact-history-schema.ts';
import { readRetainedRunRecord, type RetainedRecordStore } from './run-inspection-record.ts';

const directory = '/project/state';
const indexPath = path.join(directory, 'history', 'index.json');
const identity = { ...historyWork.case, title: 'example account', params: 'usd' };
const otherParameter = { ...identity, params: 'eur' };
const counters = { passed: 6, failed: 1, skipped: 0, inconclusive: 0 };
const detailed = { runId: 'detailed', observedAt: historyTimestamp, status: 'failed' } as const;
const pruned = { runId: 'pruned', observedAt: historyTimestamp, status: 'passed' } as const;
const missing = { runId: 'missing', observedAt: '2026-10-28T00:00:00.000Z', status: 'passed' } as const;
const project = { kind: 'project' } as const;
const request = { runtimeStateDir: directory, caseId: identity };

function runPath(runId: string): string {
    return path.join(directory, 'runs', `${runId}.json`);
}

function retainedCaseIndex(): LegacyCompactHistory {
    return {
        version: 1,
        updatedAt: historyTimestamp,
        durations: { updatedAt: historyTimestamp, entries: [] },
        receipts: [],
        summaries: [],
        cases: [
            { identity, observations: [ missing, pruned, detailed ], counters },
            { identity: { ...identity, file: null }, observations: [ missing ], counters },
            { identity: { ...identity, title: 'other' }, observations: [ missing ], counters },
            { identity: { ...identity, file: 'other.ts' }, observations: [ missing ], counters },
            { identity: otherParameter, observations: [ detailed ], counters }
        ]
    };
}

async function retainedCaseStore(index: LegacyCompactHistory = retainedCaseIndex()): Promise<RetainedRecordStore> {
    const files = createMemoryHistoryStorage();
    const prunedRecord = { ...completedHistoryRecord('pruned'), detail: 'compact', detailAvailability: 'pruned' };
    const detailedRecord = { ...mergeRecordFixture('detailed', 1, 1), startedAt: historyTimestamp };
    const pending = [
        files.write(indexPath, JSON.stringify(index)),
        files.write(runPath('pruned'), JSON.stringify(prunedRecord)),
        files.write(runPath('detailed'), JSON.stringify(detailedRecord))
    ] as const;
    await Promise.all(pending);
    return {
        read: files.read,
        async status(file) {
            if (await files.read(file) === null) {
                throw Object.assign(new Error('File is missing.'), { code: 'ENOENT' });
            }
            return {
                isFile() {
                    return true;
                }
            };
        }
    };
}

function mixedCaseIndex(): LegacyCompactHistory {
    return {
        ...retainedCaseIndex(),
        summaries: [ {
            id: detailed.runId,
            startedAt: detailed.observedAt,
            profile: 'unit',
            testFamily: 'microtest',
            status: 'failed',
            durationMicroseconds: null,
            origins: [ historyOrigin ],
            replayable: true
        } ]
    };
}

const cases2 = [
    test('checkout scope includes only observations attributed to that checkout', async function (scope) {
        const store = await retainedCaseStore(mixedCaseIndex());
        const history = await readCaseHistory(store, request, { kind: 'checkout', checkout: historyOrigin.checkout });
        scope.assert.deepEqual(history, {
            kind: 'recorded',
            caseId: identity,
            counters: { ...counters, passed: 0 },
            observations: [ { ...detailed, checkout: historyOrigin.checkout, detailAvailability: 'available' } ]
        });
        return scope.assert.collect();
    }),
    test('project scope combines attributed and unknown counters for the same case', async function (scope) {
        const store = await retainedCaseStore(mixedCaseIndex());
        const history = await readCaseHistory(store, request, project);
        scope.assert.partialDeepEqual(history, { kind: 'recorded', counters });
        return scope.assert.collect();
    }),
    test('checkout scope without an identity excludes unknown-origin observations', async function (scope) {
        const history = await readCaseHistory(await retainedCaseStore(), request, { kind: 'checkout', checkout: null });
        scope.assert.deepEqual(history, { kind: 'unavailable', caseId: identity });
        return scope.assert.collect();
    }),
    test('preserves counters and orders exact case observations by time and run ID', async function (scope) {
        const store = await retainedCaseStore();
        const inspected = await readCaseHistory(store, request, project);
        scope.assert.deepEqual(inspected, {
            kind: 'recorded',
            caseId: identity,
            counters,
            observations: [
                { ...detailed, checkout: null, detailAvailability: 'available' },
                { ...pruned, checkout: null, detailAvailability: 'pruned' },
                { ...missing, checkout: null, detailAvailability: 'unavailable' }
            ]
        });
        const unknown = { ...identity, suite: [ 'unknown' ] };
        scope.assert.deepEqual(await readCaseHistory(store, { ...request, caseId: unknown }, project), {
            kind: 'unavailable',
            caseId: unknown
        });
        return scope.assert.collect();
    }),
    test('projects every stored case selected by file and title', async function (scope) {
        const store = await retainedCaseStore();
        const results = await readCasesByFileAndTitle(store, directory, { file: 'TEST.TS', title: 'EXAMPLE' }, project);
        scope.assert.deepEqual(
            results.map(function caseParameters(history) {
                return history.caseId.params;
            }),
            [ 'eur', 'usd' ]
        );
        scope.assert.deepEqual(
            results.map(function firstDetail(history) {
                return history.observations[0]?.detailAvailability;
            }),
            [ 'available', 'available' ]
        );
        return scope.assert.collect();
    }),
    test('rejects invalid IDs and non-file records', async function (scope) {
        const store = await retainedCaseStore();
        const nonFile = {
            ...store,
            async status() {
                return {
                    isFile() {
                        return false;
                    }
                };
            }
        };
        await scope.assert.rejects(async function inspectInvalidId() {
            await readRetainedRunRecord(store, directory, '../pruned');
        }, { message: 'Invalid history run identity.' });
        await scope.assert.rejects(async function inspectNonFile() {
            await readCaseHistory(nonFile, request, project);
        }, { message: 'Cannot read run detailed: Expected a regular run record file.' });
        return scope.assert.collect();
    }),
    table({
        title: 'wraps referenced record errors with the run ID',
        cases: [
            {
                name: 'unsupported version',
                raw: '{"version":99}',
                message:
                    'Cannot read run detailed: Unsupported run record schema version 99. Use a compatible Overkill version.'
            },
            { name: 'invalid JSON', raw: '{', message: 'Cannot read run detailed: Corrupt run record.' },
            {
                name: 'mismatched identity',
                raw: JSON.stringify({ ...completedHistoryRecord('different'), detail: 'compact' }),
                message: 'Cannot read run detailed: Run record identity does not match the requested ID.'
            }
        ],
        caseTitle(example) {
            return example.name;
        },
        async test(scope) {
            const store = await retainedCaseStore();
            const { raw, message } = scope.parameters;
            const corrupted = {
                ...store,
                async read(file: string) {
                    return file === runPath('detailed') ? raw : await store.read(file);
                }
            };
            await scope.assert.rejects(async function inspectCorruptHistory() {
                await readCaseHistory(corrupted, request, project);
            }, { message });
            return scope.assert.collect();
        }
    })
] as const;
export const testNode = suite('retained case inspection', cases2);
