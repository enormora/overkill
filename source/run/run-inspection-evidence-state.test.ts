import { suite, table, test } from '@overkill-dev/test';
import { workIdentityKey } from '../engine/identity.ts';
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
        scope.assert.equal(
            new Set(failures.map(function readKey(entry) {
                return entry.key;
            }))
                .size,
            failures.length
        );
        const lines = failures.flatMap(function render(entry) {
            return renderInspectionEntry(entry.read(), entry.preview);
        });
        scope.assert.includes(lines.join('\n'), 'Repeated diagnostic:');
        scope.assert.includes(lines.join('\n'), 'omitted-members=');
        return scope.assert.collect();
    })
]);
