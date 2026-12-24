import { suite, test, testDouble } from '@overkill-dev/test';
import { createAttachmentRetention, type AttachmentRetention } from './attachment-retention.ts';
import { createRunEvidenceMemory, type RunEvidenceMemory } from './run-evidence-memory.ts';

async function createInlineCapture(
    adjustCaptureSpace: (bytes: number) => Promise<void>,
    memory: RunEvidenceMemory
): Promise<AttachmentRetention> {
    return await createAttachmentRetention('text', {
        projectRoot: '/project',
        filePath: '/project/state/attachment',
        memory,
        storage: {
            adjustCaptureSpace,
            create: testDouble.throws(new Error('Unexpected file creation.')),
            append: testDouble.throws(new Error('Unexpected file write.')),
            remove: testDouble.throws(new Error('Unexpected file removal.'))
        }
    }, 64);
}

async function acceptReservation(): Promise<void> {
    return undefined;
}

export const testNode = suite('inline attachment admission', [
    test('holds captured UTF-8 bytes until the capture is discarded', async function (scope) {
        const reservations: number[] = [];
        const capture = await createInlineCapture(async function reserve(bytes) {
            reservations.push(bytes);
        }, createRunEvidenceMemory(1024));
        await capture.retain(Buffer.from('é'), 64);
        await capture.discard();
        scope.assert.deepEqual(reservations, [ 2, -2 ]);
        return scope.assert.collect();
    }),
    test('a rejected reservation leaves new bytes out of the capture', async function (scope) {
        const captured = await createInlineCapture(
            testDouble.throws(new Error('Budget exhausted.')),
            createRunEvidenceMemory(1024)
        );
        const [ write ] = await Promise.allSettled([ captured.retain(Buffer.from('too large'), 64) ]);
        scope.assert.deepEqual(
            [ write.status, captured.content() ],
            [ 'rejected', {
                kind: 'text',
                byteLength: 0,
                text: '',
                completion: { kind: 'incomplete', reason: 'unclosed' }
            } ]
        );
        return scope.assert.collect();
    }),
    test('releases the reservation when UTF-8 decoding fails', async function (scope) {
        const reservations: number[] = [];
        const capture = await createInlineCapture(async function reserve(bytes) {
            reservations.push(bytes);
        }, createRunEvidenceMemory(1024));
        const [ write ] = await Promise.allSettled([ capture.retain(Uint8Array.of(255), 64) ]);
        scope.assert.deepEqual([ write.status, reservations ], [ 'rejected', [ 1, -1 ] ]);
        return scope.assert.collect();
    }),
    test('truncates a capture that no longer fits the run memory', async function (scope) {
        const capture = await createInlineCapture(acceptReservation, createRunEvidenceMemory(4));
        await capture.retain(Buffer.from('ab"cd'), 64);
        await capture.finish({ kind: 'complete' });
        scope.assert.deepEqual(capture.content(), {
            kind: 'text',
            byteLength: 3,
            text: 'ab"',
            completion: { kind: 'truncated', reason: 'byte-limit' }
        });
        return scope.assert.collect();
    }),
    test('returns run memory when a capture is discarded', async function (scope) {
        const memory = createRunEvidenceMemory(4);
        const capture = await createInlineCapture(acceptReservation, memory);
        await capture.retain(Buffer.from('full'), 64);
        await capture.discard();
        scope.assert.equal(memory.retain(Buffer.from('next'), 0).byteLength, 4);
        return scope.assert.collect();
    })
]);
