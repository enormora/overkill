import { suite, table, test } from '@overkill-dev/test';
import { completedHistoryRecord } from '../test-support/history-record-fixture.ts';
import { recordsWithRetry } from '../test-support/run-comparison-fixture.ts';
import { historyRecordSchema } from './history-record.ts';
import { decodeInspectionCursor, encodeInspectionCursor, inspectionDigest } from './run-inspection-cursor.ts';
import { detailedInspectionRecordSchema } from './merge-results-schema.ts';
import type { RenderedInspection } from './run-inspection-pagination.ts';
import { readInspectionPage } from './run-inspection-query.ts';
import type { InspectionSnapshot } from './run-inspection-snapshot.ts';
import type { HistoryInspectionQuery } from './run-inspection-types.ts';

const directory = '/retained';
const runId = 'after';
const request: HistoryInspectionQuery = {
    attempts: [],
    failures: [],
    sections: [ 'summary', 'diagnostics' ],
    limit: 1,
    maxBytes: 32_768,
    cursor: null,
    work: []
};

function initialSnapshot(): InspectionSnapshot {
    const [ , stored ] = recordsWithRetry();
    return { kind: 'detailed', record: detailedInspectionRecordSchema.parse(stored), fingerprint: 'a'.repeat(64) };
}

async function readPage(
    snapshot: InspectionSnapshot | null,
    query: HistoryInspectionQuery
): Promise<RenderedInspection> {
    return await readInspectionPage(directory, runId, query, {
        async canonical(path) {
            return path;
        },
        async read() {
            return snapshot;
        }
    });
}

async function startContinuation(snapshot: InspectionSnapshot): Promise<HistoryInspectionQuery> {
    const { page } = await readPage(snapshot, request);
    if (page.kind === 'unavailable' || page.nextCursor === null) {
        throw new Error('Expected a bounded first page.');
    }
    return { ...request, cursor: page.nextCursor };
}

function compactSnapshot(): InspectionSnapshot {
    return {
        kind: 'compact',
        record: historyRecordSchema.parse(completedHistoryRecord(runId)),
        detailAvailability: 'pruned',
        fingerprint: 'b'.repeat(64)
    };
}

export const testNode = suite('retained inspection continuations', [
    test('resumes when equivalent selectors are reordered or duplicated', async function (scope) {
        const snapshot = initialSnapshot();
        const continued = await startContinuation(snapshot);
        const { page } = await readPage(snapshot, { ...continued, sections: [ 'diagnostics', 'summary', 'summary' ] });
        scope.assert.partialDeepEqual(page, { kind: 'detailed', entries: [ { kind: 'work' } ] });
        return scope.assert.collect();
    }),
    test('distinguishes known pruning from an absent run', async function (scope) {
        const query = await startContinuation(initialSnapshot());
        const [ pruned, absent ] = await Promise.all([ readPage(compactSnapshot(), query), readPage(null, query) ]);
        scope.assert.deepEqual(pruned.page, { kind: 'unavailable', runId, reason: 'pruned' });
        scope.assert.deepEqual(absent.page, { kind: 'unavailable', runId, reason: 'unavailable' });
        return scope.assert.collect();
    }),
    test('expires earlier artifact cursors while preserving other continuations', async function (scope) {
        const snapshot = initialSnapshot();
        const projected: HistoryInspectionQuery = { ...request, sections: [ ...request.sections, 'artifacts' ] };
        const { page } = await readPage(snapshot, projected);
        const cursor = page.kind === 'unavailable' ? null : decodeInspectionCursor(page.nextCursor);
        if (cursor === null) {
            throw new Error('Expected a cursor for the artifact projection.');
        }
        const earlierCursor = encodeInspectionCursor({
            ...cursor,
            query: inspectionDigest(JSON.stringify([ directory, runId, projected ]))
        });
        await scope.assert.rejects(async function resumeOldArtifactProjection() {
            return await readPage(snapshot, { ...projected, cursor: earlierCursor });
        }, { message: 'Inspection cursor does not match the query.' });
        const earlierSummaryCursor = encodeInspectionCursor({
            ...cursor,
            query: inspectionDigest(JSON.stringify([ directory, runId, request ]))
        });
        const resumed = await readPage(snapshot, { ...request, cursor: earlierSummaryCursor });
        scope.assert.partialDeepEqual(resumed.page, { entries: [ { kind: 'work' } ] });
        const previousDefaultQuery = {
            work: [], attempts: [], failures: [], sections: [], cursor: null, limit: 100, maxBytes: 32_768
        };
        const earlierDefaultCursor = encodeInspectionCursor({
            ...cursor,
            query: inspectionDigest(JSON.stringify([ directory, runId, previousDefaultQuery ]))
        });
        const resumedDefault = await readPage(snapshot, { ...previousDefaultQuery, cursor: earlierDefaultCursor });
        scope.assert.partialDeepEqual(resumedDefault.page, { entries: [ { kind: 'work' } ] });
        return scope.assert.collect();
    }),
    table({
        title: 'rejects changed snapshots and changed queries',
        cases: [
            { fingerprint: 'b'.repeat(64), limit: 1, reason: 'Inspection cursor is stale. Start the query again.' },
            { fingerprint: 'a'.repeat(64), limit: 2, reason: 'Inspection cursor does not match the query.' }
        ],
        async test(scope) {
            const { fingerprint, limit, reason } = scope.parameters;
            const snapshot = initialSnapshot();
            const query = await startContinuation(snapshot);
            await scope.assert.rejects(async function resume() {
                return await readPage({ ...snapshot, fingerprint }, { ...query, limit });
            }, { message: reason });
            return scope.assert.collect();
        }
    })
]);
