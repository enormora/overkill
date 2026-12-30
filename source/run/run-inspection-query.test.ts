import { suite, table, test } from '@overkill-dev/test';
import { comparisonWork, recordsWithRetry } from '../test-support/run-comparison-fixture.ts';
import { decodeInspectionCursor, encodeInspectionCursor, type InspectionCursor } from './run-inspection-cursor.ts';
import { enumerateRunEvidence, type InspectionHeader } from './run-inspection-evidence.ts';
import { detailedInspectionRecordSchema } from './merge-results-schema.ts';
import { paginateInspection, type Pagination } from './run-inspection-pagination.ts';
import type { InspectionSnapshot } from './run-inspection-snapshot.ts';
import { inspectHistoryPage, inspectRun } from './run-inspection-query.ts';
import { describeEntry, type InspectionCandidate } from './run-inspection-selection.ts';
import type { HistoryInspectionQuery } from './run-inspection-types.ts';

const query: HistoryInspectionQuery = {
    work: [],
    attempts: [],
    failures: [],
    sections: [],
    limit: 1,
    maxBytes: 32_768,
    cursor: null
};
const fingerprint = 'a'.repeat(64);
const cursor: InspectionCursor = { version: 1, kind: 'detailed', fingerprint, query: fingerprint, offset: 1 };
const header: InspectionHeader = {
    kind: 'detailed',
    runId: 'historical',
    recordKind: 'single',
    status: 'interrupted',
    startedAt: '2026-01-01T00:00:00Z',
    detailAvailability: 'available',
    sections: {
        summary: 'query-excluded',
        facts: 'query-excluded',
        diagnostics: 'query-excluded',
        diffs: 'query-excluded',
        output: 'available',
        artifacts: 'query-excluded'
    },
    selectionApplied: false,
    diagnosticPreview: false
};

function recordedSnapshot(): InspectionSnapshot {
    const [ , stored ] = recordsWithRetry();
    const record = detailedInspectionRecordSchema.parse(stored);
    return { kind: 'detailed', record, fingerprint };
}

function outputCandidate(text: string): InspectionCandidate {
    return describeEntry('output', {
        kind: 'output',
        owner: { kind: 'run' },
        value: {
            kind: 'captured-output',
            byteLength: Buffer.byteLength(text),
            text,
            stream: 'stdout',
            capture: 'automatic',
            completeness: 'best-effort',
            truncated: true,
            capturedAtMicroseconds: 1
        }
    });
}

const pageCursor = { ...cursor, offset: 0 };
const candidates = [ outputCandidate('first'), outputCandidate('second\u{1B}') ];

function prepareSummaryPage(): Pick<Pagination, 'candidates' | 'cursor' | 'header'> {
    const { entries, sections } = enumerateRunEvidence('.', recordedSnapshot(), query);
    const [ summary ] = entries;
    if (summary?.section !== 'summary') {
        throw new Error('Expected a summary candidate.');
    }
    return { header: { ...header, sections }, cursor: pageCursor, candidates: [ summary, ...candidates ] };
}

export const testNode = suite('retained inspection paging', [
    test('binds continuation to the next occurrence and counts remaining evidence', async function (scope) {
        const first = await paginateInspection({ header, cursor: pageCursor, candidates, budget: query });
        const next = first.page.kind === 'unavailable' ? null : decodeInspectionCursor(first.page.nextCursor);
        if (next === null) {
            throw new Error('Expected the next retained occurrence.');
        }
        scope.assert.deepEqual(next, cursor);
        scope.assert.partialDeepEqual(first.page, {
            entries: [ { kind: 'output', value: { text: 'first' } } ],
            omittedMatches: 1
        });
        const second = await paginateInspection({ header, cursor: next, candidates, budget: query });
        scope.assert.partialDeepEqual(second.page, {
            entries: [ { kind: 'output', value: { text: 'second\u{1B}' } } ],
            nextCursor: null,
            omittedMatches: 0
        });
        scope.assert.deepEqual(second.lines, [
            'Historical run historical (single) interrupted 2026-01-01T00:00:00Z',
            'Sections excluded by query: summary, facts, diagnostics, diffs, artifacts.',
            String.raw`stdout [run] (capture truncated) second\u{1b}`
        ]);
        return scope.assert.collect();
    }),
    test('marks a summary receipt that cannot fit without losing the next match', async function (scope) {
        const pagination = prepareSummaryPage();
        const first = await paginateInspection({ ...pagination, budget: { limit: 1, maxBytes: 800 } });
        scope.assert.partialDeepEqual(first.page, {
            entries: [ { kind: 'response-truncated', section: 'summary' } ],
            omittedMatches: 2
        });
        const next = first.page.kind === 'unavailable' ? null : decodeInspectionCursor(first.page.nextCursor);
        if (next === null) {
            throw new Error('Expected a continuation past the receipt.');
        }
        const second = await paginateInspection({ ...pagination, cursor: next, budget: query });
        scope.assert.partialDeepEqual(second.page, { entries: [ { kind: 'output', value: { text: 'first' } } ] });
        return scope.assert.collect();
    }),
    test('advances past an oversized structured entry', async function (scope) {
        const oversized = [ outputCandidate('🧪'.repeat(1024)), ...candidates ];
        const budget = { limit: 1, maxBytes: 1024 };
        const { page, lines } = await paginateInspection({ header, cursor: pageCursor, candidates: oversized, budget });
        scope.assert.partialDeepEqual(page, {
            entries: [ { kind: 'response-truncated', section: 'output' } ],
            omittedMatches: 2
        });
        scope.assert.true(Buffer.byteLength(JSON.stringify(page)) <= budget.maxBytes);
        scope.assert.true(Buffer.byteLength(lines.join('\n')) < budget.maxBytes);
        return scope.assert.collect();
    }),
    test('rejects budgets that cannot represent the advancing entry', async function (scope) {
        await scope.assert.rejects(async function readTinyPage() {
            return await paginateInspection({
                header,
                cursor: pageCursor,
                candidates,
                budget: { limit: 1, maxBytes: 1 }
            });
        }, { message: 'The inspection byte limit cannot fit an advancing page. Increase --max-bytes.' });
        return scope.assert.collect();
    }),
    table({
        title: 'rejects malformed or nonadvancing cursors',
        cases: [ '!', encodeInspectionCursor(pageCursor), `${encodeInspectionCursor(cursor)}=` ],
        test(scope) {
            scope.assert.throws(function readCursor() {
                decodeInspectionCursor(scope.parameters);
            }, { message: 'Invalid inspection cursor.' });
            return scope.assert.collect();
        }
    }),
    test('projects a retry and keeps its failure separate from the final verdict', function (scope) {
        const record = recordedSnapshot();
        const all = enumerateRunEvidence('/retained', record, { ...query, sections: [ 'diagnostics', 'diffs' ] });
        const subset = enumerateRunEvidence('/retained', record, {
            ...query,
            work: [ JSON.stringify([
                comparisonWork.recovery.case.file,
                comparisonWork.recovery.case.suite,
                comparisonWork.recovery.case.title,
                comparisonWork.recovery.case.params
            ]) ],
            attempts: [ 0 ],
            sections: [ 'diagnostics', 'diffs' ]
        });
        scope.assert.equal(all.sections.summary, 'query-excluded');
        scope.assert.true(all.entries.length > subset.entries.length);
        scope.assert.partialDeepEqual(
            subset.entries.map(function readEntry(candidate) {
                return candidate.read();
            }),
            [
                { kind: 'attempt', verdict: 'fail', owner: { work: comparisonWork.recovery, attempt: 0 } },
                { kind: 'failure', owner: { work: comparisonWork.recovery, attempt: 0 } }
            ]
        );
        return scope.assert.collect();
    }),
    test('rejects invalid limits before reading runtime state', async function (scope) {
        await scope.assert.rejects(async function invalidTypedQuery() {
            return await inspectRun({
                runtimeStateDir: '/retained',
                runId: 'one',
                query: { ...query, limit: 0, work: [] }
            });
        }, { message: 'Invalid run inspection query.' });
        await scope.assert.rejects(async function invalidCliQuery() {
            return await inspectHistoryPage('/retained', 'one', { ...query, attempts: [ -1 ] });
        }, { message: 'Invalid history show selectors, sections, or limits.' });
        return scope.assert.collect();
    })
]);
