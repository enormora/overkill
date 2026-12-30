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
const cases: readonly {
    readonly entry: RunInspectionEntry;
    readonly title: string;
    readonly lines: readonly string[];
}[] = [
    {
        entry: { kind: 'summary', value: null, receipt: missingReceipt },
        title: 'missing summary',
        lines: [
            'No result was recorded.',
            'Result status=? selected=? completed=? unfinished=? passed=? failed=? skipped=? inconclusive=? processExhausted=? runtimePolicy=? crashed=? execution=started runnerErrors=? evidence=unverified detail=available'
        ]
    },
    {
        entry: { kind: 'facts', name: 'seed', value: 'sample' },
        title: 'fact',
        lines: [
            'seed: "sample"'
        ]
    },
    {
        entry: { kind: 'work', owner, verdict: null },
        title: 'work without a verdict',
        lines: [
            'no recorded result ["missing-test.ts",[],"recovery",null] attempt 0'
        ]
    },
    {
        entry: { kind: 'attempt', owner, verdict: 'fail' },
        title: 'failed attempt',
        lines: [
            'fail ["missing-test.ts",[],"recovery",null] attempt 0'
        ]
    },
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
        title: 'located failure',
        lines: [
            'failure key [["missing-test.ts",[],"recovery",null] attempt 0] case.ts:12 recorded failure'
        ]
    },
    {
        entry: {
            kind: 'resource-finding',
            resource: 'store',
            finding: { target: null, summary: 'quota' }
        },
        title: 'resource finding',
        lines: [
            'resource failure [run] store: quota'
        ]
    },
    {
        entry: { kind: 'diff', key: 'key', owner, check: { ...difference, diff: null } },
        title: 'difference without a diff',
        lines: [
            'diff key [["missing-test.ts",[],"recovery",null] attempt 0] failed comparison',
            'expected: 1',
            'actual: 1'
        ]
    },
    {
        entry: {
            kind: 'diff',
            key: 'key',
            owner,
            check: { ...difference, diff: { kind: 'value', actual: value, expected: value } }
        },
        title: 'difference with a value diff',
        lines: [
            'diff key [["missing-test.ts",[],"recovery",null] attempt 0] failed comparison',
            'expected: 1',
            'actual: 1'
        ]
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
        title: 'unavailable artifact',
        lines: [
            'artifact attachment [run] unavailable (byte-limit)',
            '  report.txt (unavailable)'
        ]
    },
    {
        entry: { kind: 'response-truncated', section: 'output', key: null },
        title: 'truncated response',
        lines: [
            'output entry omitted by the response byte limit.'
        ]
    }
];

export const testNode = suite('retained inspection text', [
    table({
        title: 'renders projected entries with their evidence state',
        cases,
        caseTitle({ title }) {
            return title;
        },
        test(scope) {
            const { entry, lines } = scope.parameters;
            scope.assert.deepEqual(renderInspectionEntry(entry, null), lines);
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
        scope.assert.deepEqual(renderInspectionMetadata(page), [
            'Historical run historical (single) completed 2026-01-01T00:00:00.000Z',
            'Detailed evidence: pruned.',
            'diagnostics: no retained matches.',
            'diffs: pruned.',
            'artifacts: pruned.',
            'Sections excluded by query: facts, output.',
            'Evidence outside the requested selection is excluded.',
            '1 more matching entries. Continue with --cursor next'
        ]);
        return scope.assert.collect();
    })
]);
