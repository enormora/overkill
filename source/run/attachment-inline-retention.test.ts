import { suite, test, testDouble } from '@overkill-dev/test';
import { createAttachmentRetention, type AttachmentRetention } from './attachment-retention.ts';

async function createInlineCapture(adjustCaptureSpace: (bytes: number) => Promise<void>): Promise<AttachmentRetention> {
    return await createAttachmentRetention('text', {
        projectRoot: '/project',
        filePath: '/project/state/attachment',
        storage: {
            adjustCaptureSpace,
            create: testDouble.throws(new Error('Unexpected file creation.')),
            append: testDouble.throws(new Error('Unexpected file write.')),
            remove: testDouble.throws(new Error('Unexpected file removal.'))
        }
    }, 64);
}

export const testNode = suite('inline attachment admission', [
    test('holds captured UTF-8 bytes until the capture is discarded', async function (scope) {
        const reservations: number[] = [];
        const capture = await createInlineCapture(async function reserve(bytes) {
            reservations.push(bytes);
        });
        await capture.retain(Buffer.from('é'), 64);
        await capture.discard();
        scope.assert.deepEqual(reservations, [ 2, -2 ]);
        return scope.assert.collect();
    }),
    test('a rejected reservation leaves new bytes out of the capture', async function (scope) {
        const captured = await createInlineCapture(testDouble.throws(new Error('Budget exhausted.')));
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
        });
        const [ write ] = await Promise.allSettled([ capture.retain(Uint8Array.of(255), 64) ]);
        scope.assert.deepEqual([ write.status, reservations ], [ 'rejected', [ 1, -1 ] ]);
        return scope.assert.collect();
    })
]);
