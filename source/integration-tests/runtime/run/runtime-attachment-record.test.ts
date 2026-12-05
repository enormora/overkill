import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { suite, test, type TestScope } from '@overkill-dev/test';

import { z } from 'zod/v4';

import { attachmentRunFixture } from '../../../test-support/attachment-run-fixture.ts';
import { executeWithAttachments } from '../../../run/attachment-run.ts';
import { currentAttachmentCoordinator } from '../../../run/attachment-coordinator-context.ts';
import { createAttachmentConnection } from '../../../run/attachment-connection.ts';

const fileContentSchema = z.object({
    kind: z.literal('file'),
    path: z.string(),
    byteLength: z.literal(3),
    completion: z.object({ kind: z.literal('incomplete'), reason: z.literal('unclosed') })
});
const payloadSchema = z.object({
    content: fileContentSchema
});
const artifactsVariantSchema = z.object({
    payload: payloadSchema
});
const artifactsSchema = z.array(artifactsVariantSchema);
const resultSchema = z.object({
    artifacts: artifactsSchema
});
const interruptedRecordSchema = z.object({
    status: z.literal('interrupted'),
    result: resultSchema
});

async function interruptRemoteWriter(): Promise<never> {
    const coordinator = currentAttachmentCoordinator();
    if (coordinator === null) {
        throw new Error('Expected an active attachment run.');
    }
    const connection = createAttachmentConnection(coordinator.endpoint);
    const opened = await connection.exchange({
        kind: 'open',
        branch: null,
        contentKind: 'binary',
        owner: { kind: 'run' },
        producer: { kind: 'resource', name: 'service' },
        metadata: { name: 'last screenshot', mediaType: 'image/png' }
    });
    if (opened.kind !== 'opened') {
        throw new Error('Expected an attachment writer.');
    }
    await connection.exchange({
        kind: 'write',
        writer: opened.writer,
        data: Buffer.from([ 1, 2, 3 ]).toString('base64')
    });
    throw new Error('Run interrupted after its last attachment write.');
}

async function retainedAttachmentBytes(file: string): Promise<readonly number[]> {
    return Array.from(await readFile(path.resolve(file)));
}

export const testNode = suite('Runtime attachment record', [
    test(
        'interrupted runs persist the final prefix and byte count of remote attachments',
        async function (scope: TestScope) {
            const { resolved, dependencies, writes } = await attachmentRunFixture(scope.cleanup);
            await scope.assert.rejects(async function runInterruptedSession() {
                await executeWithAttachments(resolved, dependencies, interruptRemoteWriter, null);
            }, { message: 'Run interrupted after its last attachment write.' });
            const content = Array.from(writes.values()).at(-1);
            scope.require.defined(content);
            const record = interruptedRecordSchema.parse(JSON.parse(content));
            scope.assert.equal(record.result.artifacts.length, 1);
            const artifact = record.result.artifacts[0];
            scope.require.defined(artifact);
            scope.assert.deepEqual(await retainedAttachmentBytes(artifact.payload.content.path), [
                1,
                2,
                3
            ]);

            return scope.assert.collect();
        }
    )
]);
