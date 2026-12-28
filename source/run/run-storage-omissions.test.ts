import { suite, table, test } from '@overkill-dev/test';
import type { CapturedOutputArtifact } from '../engine/run-artifact.ts';
import type { AttachmentContent } from '../test-backbone/runtime-attachment.ts';
import { exchangedAttachment } from '../test-support/attachment-exchange.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { omitOptionalRunEvidence } from './run-storage-omissions.ts';

const captured: CapturedOutputArtifact = {
    id: { ...exchangedAttachment.id, subtype: 'log-capture' },
    source: 'native',
    payload: {
        kind: 'captured-output',
        byteLength: 3,
        capturedAtMicroseconds: 0,
        capture: 'automatic',
        completeness: 'best-effort',
        stream: 'stdout',
        text: 'log',
        truncated: false
    }
};
const complete = { kind: 'complete' } as const;
const file: AttachmentContent = { kind: 'file', byteLength: 4, path: 'required.log', completion: complete };
const empty: AttachmentContent = { kind: 'text', byteLength: 0, text: '', completion: complete };
const json: AttachmentContent = { kind: 'json', byteLength: 4, value: true };
const omitted: AttachmentContent = { kind: 'omitted', limit: 0, reason: 'storage-limit' };

export const testNode = suite('optional run evidence', [
    test('marks discarded captured output and preserves the run status and counts', function (scope) {
        const run = { ...runResultFactory.build({}), artifacts: [ captured ] };
        const projected = omitOptionalRunEvidence(run);
        const expected = {
            ...run,
            artifacts: [ {
                ...captured,
                payload: { ...captured.payload, byteLength: 0, text: '', omission: 'storage-limit', truncated: true }
            } ]
        };
        scope.assert.deepEqual(projected, expected);
        return scope.assert.collect();
    }),
    table({
        title: 'selects optional nonempty inline attachments for omission',
        cases: [
            { content: exchangedAttachment.payload.content, subtype: 'attachment', expected: omitted },
            { content: json, subtype: 'attachment', expected: omitted },
            { content: file, subtype: 'attachment', expected: file },
            { content: empty, subtype: 'attachment', expected: empty },
            { content: json, subtype: 'witness', expected: json }
        ] as const,
        test(scope) {
            const { content, subtype, expected } = scope.parameters;
            const artifact = {
                ...exchangedAttachment,
                id: { ...exchangedAttachment.id, subtype },
                payload: { ...exchangedAttachment.payload, content }
            };
            const run = { ...runResultFactory.build({}), artifacts: [ artifact ] };
            scope.assert.deepEqual(omitOptionalRunEvidence(run).artifacts, [
                { ...artifact, payload: { ...artifact.payload, content: expected } }
            ]);
            return scope.assert.collect();
        }
    }),
    test('preserves a result when its captured output belongs to a witness', function (scope) {
        const witness = { ...captured, id: { ...captured.id, subtype: 'witness' as const } };
        const run = { ...runResultFactory.build({}), artifacts: [ witness ] };
        scope.assert.equal(omitOptionalRunEvidence(run), run);
        return scope.assert.collect();
    }),
    test('preserves already empty log capture', function (scope) {
        const log = { ...captured, payload: { ...captured.payload, byteLength: 0, text: '' } };
        const run = { ...runResultFactory.build({}), artifacts: [ log ] };
        scope.assert.equal(omitOptionalRunEvidence(run), run);
        return scope.assert.collect();
    }),
    test('preserves adapter facts under storage pressure', function (scope) {
        const adapter = {
            id: { ...captured.id, subtype: 'adapter' as const },
            source: 'native' as const,
            payload: { kind: 'adapter' as const, adapter: 'test-runner', facts: { retries: 1 } }
        };
        const run = { ...runResultFactory.build({}), artifacts: [ adapter ] };
        scope.assert.equal(omitOptionalRunEvidence(run), run);
        return scope.assert.collect();
    })
]);
