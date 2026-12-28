import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import type { TestScope } from '@overkill-dev/test';
import { createDefaultWorkId, type WorkId } from '../test-backbone/identity.ts';
import type { AttachmentLimits } from '../test-backbone/runtime-attachment.ts';
import { createRunEvidenceMemory } from '../run/run-evidence-memory.ts';
import { createAttachmentStore, type AttachmentStore } from '../run/attachment-store.ts';
import { createAttachmentExecution, type AttachmentExecution } from '../run/attachment-execution.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';

installNodePlatform();

export const attachmentWork = createDefaultWorkId({
    file: 'attachments.test.ts',
    params: null,
    suite: [],
    title: 'attachment'
});
export const attachmentPeerWork = createDefaultWorkId({
    file: 'attachments.test.ts',
    params: null,
    suite: [],
    title: 'peer'
});
export type AttachmentFixture = {
    readonly directory: string;
    readonly execution: AttachmentExecution;
    readonly store: AttachmentStore;
};
function createAttachmentFixture(
    directory: string,
    projectRoot: string,
    limits: AttachmentLimits,
    work: readonly WorkId[]
): AttachmentFixture {
    const store = createAttachmentStore({
        memory: createRunEvidenceMemory(268_435_456),
        storage: null,
        witnessDirectory: `${directory}/witnesses`,
        captureTime() {
            return 0;
        },
        checkpoint: async function checkpointArtifacts() {
            return undefined;
        },
        directory,
        limits,
        projectRoot,
        work
    });
    const execution = createAttachmentExecution(async function exchangeAttachment(operation) {
        return await store.exchange('test', operation);
    }, limits);
    return { directory, execution, store };
}

export async function attachmentFixtureForWork(
    cleanup: TestScope['cleanup'],
    limits: AttachmentLimits,
    work: readonly WorkId[]
): Promise<AttachmentFixture> {
    await mkdir('target/attachment-tests', { recursive: true });
    const directory = await mkdtemp('target/attachment-tests/run-');
    const fixture = createAttachmentFixture(directory, process.cwd(), limits, work);
    cleanup(async function removeAttachmentRun() {
        try {
            await fixture.store.finish(null);
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    });
    return fixture;
}

export function inlineAttachmentFixture(limits: AttachmentLimits, work: readonly WorkId[]): AttachmentFixture {
    return createAttachmentFixture('/project/attachments', '/project', limits, work);
}

export async function attachmentFixture(
    cleanup: TestScope['cleanup'],
    limits: AttachmentLimits
): Promise<AttachmentFixture> {
    return attachmentFixtureForWork(cleanup, limits, [ attachmentWork, attachmentPeerWork ]);
}
