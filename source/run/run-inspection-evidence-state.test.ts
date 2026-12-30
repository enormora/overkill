import { suite, table, test } from '@overkill-dev/test';
import { workIdentityKey } from '../test-backbone/identity.ts';
import { completedHistoryRecord, historyWork } from '../test-support/history-record-fixture.ts';
import { recordsWithRetry } from '../test-support/run-comparison-fixture.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { historyRecordSchema, type HistoryRecord } from './history-record.ts';
import { detailedInspectionRecordSchema } from './merge-results-schema.ts';
import { enumerateRunEvidence } from './run-inspection-evidence.ts';
import { renderInspectionEntry } from './run-inspection-page-rendering.ts';
import type { HistoryInspectionQuery } from './run-inspection-types.ts';

const directory = '/retained';
const fingerprint = 'a'.repeat(64);
const query: HistoryInspectionQuery = {
    work: [],
    attempts: [],
    failures: [],
    sections: [],
    limit: 100,
    maxBytes: 32_768,
    cursor: null
};

function compactRecord(): HistoryRecord {
    const stored = completedHistoryRecord('retained');
    const { runnerErrors } = runResultFactory.build({
        runnerErrors: [
            { message: 'run error' },
            { message: 'work error', attributedTo: historyWork.case, attributedToWork: historyWork },
            { message: 'case-only error', attributedTo: historyWork.case }
        ]
    });
    return historyRecordSchema.parse({ ...stored, result: { ...stored.result, runnerErrors } });
}

function groupedPreview(keys: ReadonlySet<string | null>): readonly string[] {
    const [ first, second, third, fourth ] = keys;
    const recovery = '["missing-test.ts",[],"recovery",null] attempt 0';
    const skipped = '["missing-test.ts",[],"skipped",null] attempt 0';
    const variant = String
        .raw`["family","type-test","5.9","[\"missing-test.ts\",[],\"unchanged\",null]"] attempt 0`;
    const runtime = String
        .raw`["[\"missing-test.ts\",[],\"unchanged\",null]",[["node",null,[["version","26"]],[]]],null] attempt 0`;
    const members = [ recovery, skipped, variant ].map(function describeMember(member) {
        return `${member} failure 0`;
    });
    return [
        `failure ${first} [${recovery}] source/example.test.ts:? Check failed`,
        `Repeated diagnostic: Check failed occurrences=4 omitted-members=1 members=${members.join('; ')}`,
        'Full diagnostic membership is available through inspectRun for "before".',
        `failure ${second} [${skipped}] source/example.test.ts:? repeated diagnostic`,
        `failure ${third} [${variant}] source/example.test.ts:? repeated diagnostic`,
        `failure ${fourth} [${runtime}] source/example.test.ts:? repeated diagnostic`
    ];
}

export const testNode = suite('retained inspection evidence states', [
    table({
        title: 'distinguishes known lack of detailed evidence while retaining scoped errors',
        cases: [ 'not-recorded', 'pruned', 'unavailable' ] as const,
        test(scope) {
            const selected = enumerateRunEvidence(
                directory,
                { kind: 'compact', record: compactRecord(), detailAvailability: scope.parameters, fingerprint },
                { ...query, work: [ workIdentityKey(historyWork) ], sections: [ 'diagnostics', 'diffs', 'artifacts' ] }
            );
            scope.assert.partialDeepEqual(selected.sections, {
                diagnostics: 'available',
                diffs: scope.parameters,
                artifacts: scope.parameters
            });
            scope.assert.partialDeepEqual(
                selected.entries.map(function readEntry(entry) {
                    return entry.read();
                }),
                [
                    { kind: 'runner-error', owner: { kind: 'run' }, error: { message: 'run error' } },
                    {
                        kind: 'runner-error',
                        owner: { kind: 'work', work: historyWork },
                        error: { message: 'work error' }
                    }
                ]
            );
            return scope.assert.collect();
        }
    }),
    test('renders the grouped preview while keeping individual failure keys', function (scope) {
        const [ stored ] = recordsWithRetry();
        const record = detailedInspectionRecordSchema.parse(stored);
        const selected = enumerateRunEvidence(directory, { kind: 'detailed', record, fingerprint }, query);
        const failures = selected.entries.filter(function isFailure(entry) {
            return entry.key !== null;
        });
        const keys = new Set(failures.map(function readKey(entry) {
            return entry.key;
        }));
        scope.assert.equal(keys.size, failures.length);
        const lines = failures.flatMap(function render(entry) {
            return renderInspectionEntry(entry.read(), entry.preview);
        });
        scope.assert.deepEqual(lines, groupedPreview(keys));
        return scope.assert.collect();
    })
]);
