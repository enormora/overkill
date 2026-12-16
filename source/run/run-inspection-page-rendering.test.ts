import { suite, table, test } from '@overkill-dev/test';
import { comparisonWork } from '../test-support/run-comparison-fixture.ts';
import { renderInspectionEntry, renderInspectionMetadata } from './run-inspection-page-rendering.ts';
import type { RunInspection, RunInspectionEntry } from './run-inspection-types.ts';

const owner = { kind: 'work', work: comparisonWork.recovery, attempt: 0 } as const;
const value = { kind: 'number', value: 1 } as const;
const difference = { actual: value, expected: value, path: [], summary: 'failed comparison' } as const;
const missingReceipt = {
    selected: null,
    completed: null,
    unfinished: null,
    verdicts: null,
    execution: 'started',
    resultStatus: null,
    runnerErrors: null,
    evidence: { detail: 'available', omissions: [] }
} as const;
const cases: readonly { readonly entry: RunInspectionEntry; readonly snippet: string; }[] = [
    { entry: { kind: 'summary', value: null, receipt: missingReceipt }, snippet: 'No result was recorded.' },
    { entry: { kind: 'facts', name: 'seed', value: 'sample' }, snippet: 'seed: "sample"' },
    { entry: { kind: 'work', owner, verdict: null }, snippet: 'no recorded result' },
    { entry: { kind: 'attempt', owner, verdict: 'fail' }, snippet: 'attempt 0' },
    {
        entry: {
            kind: 'failure',
            key: 'key',
            owner,
            failureKind: 'assertion',
            summary: 'recorded failure',
            location: { kind: 'known', file: 'case.ts', line: 12, column: null },
            evidence: null
        },
        snippet: 'case.ts:12 recorded failure'
    },
    {
        entry: {
            kind: 'resource-finding',
            resource: 'store',
            finding: { target: null, summary: 'quota' }
        },
        snippet: 'resource failure [run] store: quota'
    },
    { entry: { kind: 'diff', key: 'key', owner, check: { ...difference, diff: null } }, snippet: 'expected: 1' },
    {
        entry: {
            kind: 'diff',
            key: 'key',
            owner,
            check: { ...difference, diff: { kind: 'value', actual: value, expected: value } }
        },
        snippet: 'actual: 1'
    },
    {
        entry: {
            kind: 'artifact',
            owner: { kind: 'run' },
            id: {
                subtype: 'attachment',
                scope: { kind: 'run' },
                attempt: null,
                runtimes: [],
                workload: null,
                familyVariant: null,
                sequence: 0
            },
            availability: 'unavailable',
            files: [ { path: 'report.txt', availability: 'unavailable', location: null } ],
            omission: 'byte-limit'
        },
        snippet: 'report.txt (unavailable)'
    },
    {
        entry: { kind: 'response-truncated', section: 'output', key: null },
        snippet: 'omitted by the response byte limit'
    }
];

export const testNode = suite('retained inspection text', [
    table({
        title: 'renders projected entries with their evidence state',
        cases,
        caseTitle({ snippet }) {
            return snippet;
        },
        test(scope) {
            const { entry, snippet } = scope.parameters;
            scope.assert.includes(renderInspectionEntry(entry, null).join('\n'), snippet);
            return scope.assert.collect();
        }
    }),
    test('distinguishes projection, pruning, and continuation in the page', function (scope) {
        const page: Exclude<RunInspection, { readonly kind: 'unavailable'; }> = {
            kind: 'compact',
            recordKind: 'single',
            runId: 'historical',
            status: 'completed',
            startedAt: '2026-01-01T00:00:00.000Z',
            detailAvailability: 'pruned',
            sections: {
                summary: 'available',
                facts: 'query-excluded',
                diagnostics: 'empty',
                diffs: 'pruned',
                output: 'query-excluded',
                artifacts: 'pruned'
            },
            entries: [],
            selectionApplied: true,
            diagnosticPreview: false,
            omittedMatches: 1,
            nextCursor: 'next'
        };
        const text = renderInspectionMetadata(page).join('\n');
        scope.assert.includes(text, 'Sections excluded by query: facts, output.');
        scope.assert.includes(text, 'Detailed evidence: pruned.');
        scope.assert.includes(text, 'diagnostics: no retained matches.');
        scope.assert.includes(text, '1 more matching entries. Continue with --cursor next');
        return scope.assert.collect();
    })
]);
