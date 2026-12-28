import { suite, test } from '@overkill-dev/test';
import { workIdentityKey } from '../test-backbone/identity.ts';
import type { CapturedOutputArtifact } from '../engine/run-artifact.ts';
import { comparisonWork, recordsWithRetry } from '../test-support/run-comparison-fixture.ts';
import { detailedInspectionRecordSchema } from './merge-results-schema.ts';
import { enumerateRunEvidence } from './run-inspection-evidence.ts';
import { renderInspectionEntry } from './run-inspection-page-rendering.ts';
import type { InspectionSnapshot } from './run-inspection-snapshot.ts';
import type { HistoryInspectionQuery } from './run-inspection-types.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';

const runtimeStateDir = '/retained';
const query: HistoryInspectionQuery = {
    work: [],
    attempts: [],
    failures: [],
    sections: [],
    limit: 100,
    maxBytes: 32_768,
    cursor: null
};
const fingerprint = 'a'.repeat(64);

function readOutput(attempt: number, title: string): CapturedOutputArtifact {
    const { case: id, familyVariant, runtimes, workload } = comparisonWork.recovery;
    return {
        id: {
            scope: { kind: 'case', case: id, activeCases: [ id ], confidence: 'active-case' },
            subtype: 'log-capture',
            attempt: { index: attempt },
            sequence: 0,
            familyVariant,
            runtimes,
            workload
        },
        source: 'native',
        payload: {
            kind: 'captured-output',
            text: title,
            stream: 'stdout',
            byteLength: Buffer.byteLength(title),
            completeness: 'best-effort',
            truncated: false,
            capture: 'automatic',
            capturedAtMicroseconds: 1
        }
    };
}

function readAttachment(output: CapturedOutputArtifact): RunRecordArtifact {
    return {
        ...output,
        id: { ...output.id, subtype: 'attachment' },
        payload: {
            kind: 'runtime-attachment',
            name: 'recorded attachment',
            mediaType: 'text/plain',
            content: { kind: 'omitted', limit: 1, reason: 'byte-limit' },
            capture: 'opt-in',
            producer: { kind: 'case' },
            capturedAtMicroseconds: 1
        }
    };
}

function snapshotWithRetry(): InspectionSnapshot {
    const [ , stored ] = recordsWithRetry();
    const failingOutput = readOutput(0, 'failing attempt');
    const record = detailedInspectionRecordSchema.parse({
        ...stored,
        result: {
            ...stored.result,
            artifacts: [ failingOutput, readOutput(1, 'passing attempt'), readAttachment(failingOutput) ]
        }
    });
    return { kind: 'detailed', record, fingerprint };
}

function matchFailure(snapshot: InspectionSnapshot): string {
    const { entries } = enumerateRunEvidence(runtimeStateDir, snapshot, {
        ...query,
        work: [ workIdentityKey(comparisonWork.recovery) ],
        attempts: [ 0 ],
        sections: [ 'diagnostics' ]
    });
    const candidate = entries.find(function isFailure(entry) {
        return entry.key !== null;
    });
    const isMissingKey = candidate?.key === null;
    if (isMissingKey || candidate === undefined) {
        throw new Error('Expected the retained retry failure.');
    }
    return candidate.key;
}

export const testNode = suite('retained inspection evidence', [
    test('keeps projected output and artifacts with the selected failure attempt', function (scope) {
        const snapshot = snapshotWithRetry();
        const key = matchFailure(snapshot);
        const selected = enumerateRunEvidence(runtimeStateDir, snapshot, {
            ...query,
            failures: [ key ],
            sections: [ 'output', 'artifacts' ]
        });
        scope.assert.partialDeepEqual(
            selected.entries.map(function readEntry(entry) {
                return entry.read();
            }),
            [
                { kind: 'output', value: { text: 'failing attempt' }, owner: { attempt: 0 } },
                { kind: 'artifact', omission: 'byte-limit', owner: { attempt: 0 } }
            ]
        );
        return scope.assert.collect();
    }),
    test('projects a successful attempt without opening excluded artifact references', function (scope) {
        const selected = enumerateRunEvidence(runtimeStateDir, snapshotWithRetry(), {
            ...query,
            attempts: [ 1 ],
            sections: [ 'output' ]
        });
        scope.assert.deepEqual(
            selected
                .entries
                .flatMap(function render(entry) {
                    return renderInspectionEntry(entry.read(), entry.preview);
                })
                .map(function text(line) {
                    return line.endsWith('attempt 1] passing attempt');
                }),
            [ true ]
        );
        scope.assert.equal(selected.sections.artifacts, 'query-excluded');
        return scope.assert.collect();
    }),
    test('retains the work identity of an unfinished run', function (scope) {
        const [ , stored ] = recordsWithRetry();
        const record = detailedInspectionRecordSchema.parse({ ...stored, result: null });
        const selected = enumerateRunEvidence(
            runtimeStateDir,
            { kind: 'detailed', record, fingerprint },
            { ...query, work: [ workIdentityKey(comparisonWork.recovery) ] }
        );
        scope.assert.equal(selected.sections.diagnostics, 'not-recorded');
        scope.assert.partialDeepEqual(
            selected.entries.map(function readEntry(entry) {
                return entry.read();
            }),
            [
                { kind: 'summary', value: null, receipt: { completed: null, unfinished: null, verdicts: null } },
                { kind: 'work', verdict: null, owner: { work: comparisonWork.recovery } }
            ]
        );
        return scope.assert.collect();
    })
]);
