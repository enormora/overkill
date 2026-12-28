import { suite, test } from '@overkill-dev/test';
import { attachmentWork as work } from '../test-support/attachment-fixture.ts';
import { openAttachmentWriter } from '../test-support/inline-attachment-writer.ts';
import { defaultAttachmentLimits } from '../test-backbone/runtime-attachment.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { attachmentChunkBytes } from './attachment-protocol.ts';
import { createAttachmentStore } from './attachment-store.ts';
import { createRunEvidenceMemory } from './run-evidence-memory.ts';

installNodePlatform();

const inlineLimitBytes = 67_108_864;

async function checkpointsForAutomaticWrites(writes: number): Promise<number> {
    let checkpoints = 0;
    const store = createAttachmentStore({
        captureTime() {
            return 0;
        },
        async checkpoint() {
            checkpoints += 1;
        },
        directory: '/project/attachments',
        limits: {
            ...defaultAttachmentLimits,
            maxInlineBytes: inlineLimitBytes,
            maxScopeBytes: inlineLimitBytes
        },
        memory: createRunEvidenceMemory(inlineLimitBytes),
        projectRoot: '/project',
        storage: null,
        witnessDirectory: '/project/witnesses',
        work: [ work ]
    });
    const writer = await openAttachmentWriter(store, 'owner', {
        branch: null,
        condition: { kind: 'attempt', work, attempt: { index: 0 } },
        contentKind: 'text',
        kind: 'prepare',
        metadata: { name: 'evidence', mediaType: 'text/plain' },
        owner: { kind: 'case', work, attempt: { index: 0 } },
        producer: { kind: 'case' },
        source: 'instrumented',
        subtype: 'attachment'
    });
    const data = Buffer.alloc(attachmentChunkBytes, 'a').toString('base64');
    for (let write = 0; write < writes; write += 1) {
        await store.exchange('owner', { kind: 'write', writer, data });
    }
    return checkpoints;
}

export const testNode = suite('Automatic attachment checkpoints', [
    test('captures up to the default inline limit are checkpointed after every write', async function (scope) {
        scope.assert.equal(await checkpointsForAutomaticWrites(16), 16);
        return scope.assert.collect();
    }),
    test('larger captures are checkpointed after each eighth of growth', async function (scope) {
        scope.assert.equal(await checkpointsForAutomaticWrites(40), 22);
        return scope.assert.collect();
    })
]);
