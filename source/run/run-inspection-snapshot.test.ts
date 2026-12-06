import { suite, test } from '@overkill-dev/test';
import { recordsWithRetry } from '../test-support/run-comparison-fixture.ts';
import { emptyCompactHistory } from './compact-history.ts';
import { enumerateRunEvidence } from './run-inspection-evidence.ts';
import type { RetainedRecordStore } from './run-inspection-record.ts';
import { readInspectionSnapshot } from './run-inspection-snapshot.ts';

const directory = '/retained';
const time = '2026-01-01T00:00:00.000Z';
const summary = {
    id: 'after',
    startedAt: time,
    profile: 'unit',
    testFamily: 'microtest',
    status: 'failed',
    durationMicroseconds: 12,
    replayable: false
} as const;

function retain(files: Readonly<Record<string, string>>): RetainedRecordStore {
    return {
        async read(file) {
            return files[file] ?? null;
        },
        async status(file) {
            if (Object.hasOwn(files, file)) {
                return {
                    isFile() {
                        return true;
                    }
                };
            }
            throw Object.assign(new Error('File is absent'), { code: 'ENOENT' });
        }
    };
}

export const testNode = suite('retained inspection snapshots', [
    test('binds detailed identity to the bytes decoded for that page', async function (scope) {
        const [ , record ] = recordsWithRetry();
        const raw = JSON.stringify(record);
        const first = await readInspectionSnapshot(directory, 'after', retain({ '/retained/runs/after.json': raw }));
        const second = await readInspectionSnapshot(
            directory,
            'after',
            retain({ '/retained/runs/after.json': `${raw}\n` })
        );
        if (first?.kind !== 'detailed' || second?.kind !== 'detailed') {
            throw new Error('Expected the retained detailed snapshot.');
        }
        scope.assert.deepEqual(first.record, second.record);
        scope.assert.notEqual(first.fingerprint, second.fingerprint);
        return scope.assert.collect();
    }),
    test('falls back to the requested summary when no record survives', async function (scope) {
        const index = { ...emptyCompactHistory(time), summaries: [ summary ] };
        const store = retain({ '/retained/history/index.json': JSON.stringify(index) });
        scope.assert.equal(await readInspectionSnapshot(directory, 'unknown', store), null);
        const snapshot = await readInspectionSnapshot(directory, 'after', store);
        if (snapshot?.kind !== 'summary') {
            throw new Error('Expected summary-only evidence.');
        }
        const { entries, sections } = enumerateRunEvidence(directory, snapshot, {
            work: [],
            attempts: [],
            failures: [],
            sections: [ 'summary', 'diagnostics', 'artifacts' ],
            limit: 100,
            maxBytes: 32_768,
            cursor: null
        });
        scope.assert.partialDeepEqual(
            entries.map(function readEntry(entry) {
                return entry.read();
            }),
            [ { kind: 'summary', value: summary, receipt: { selected: null, completed: null, verdicts: null } } ]
        );
        scope.assert.partialDeepEqual(sections, {
            summary: 'available',
            diagnostics: 'unavailable',
            artifacts: 'unavailable'
        });
        return scope.assert.collect();
    })
]);
