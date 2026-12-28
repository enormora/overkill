import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import type { ProfileAttachment as ProfileAttachmentDefinition } from '../engine/benchmark-profiling.ts';
import { profileArtifactStorageLimitReason } from '../engine/run-result.ts';
import type { AttachmentLimits, RuntimeAttachmentArtifact } from '../test-backbone/runtime-attachment.ts';
import {
    attachmentScopeKey,
    type AttachmentOperation,
    type AttachmentOwner,
    type AttachmentResponse,
    type AttachmentCloseReason
} from './attachment-protocol.ts';
import { StorageBudgetError } from './storage-ledger.ts';
import type { AttachmentRetention } from './attachment-retention.ts';
import { createStoredRunValue, type StoredRunValue } from './supervised-run-state.ts';

const everyWriteCheckpointBytes = 1_048_576;
const checkpointGrowthDivisor = 8;

type OpenOperation = Extract<AttachmentOperation, { readonly kind: 'open' | 'prepare'; }>;
export type AttachmentScopeBudget = {
    readonly reserve: (limits: AttachmentLimits) => void;
    readonly available: (limits: AttachmentLimits) => number;
    readonly retained: (bytes: number) => void;
    readonly release: (bytes: number) => void;
};
export function createAttachmentScopeBudget(): AttachmentScopeBudget {
    const bytes = createStoredRunValue<number>(0);
    const count = createStoredRunValue<number>(0);
    function reserve(limits: AttachmentLimits): void {
        if (count.read() >= limits.maxScopeAttachments) {
            throw new Error('Attachment count limit exceeded.');
        }
        count.write(count.read() + 1);
    }
    function available(limits: AttachmentLimits): number {
        return limits.maxScopeBytes - bytes.read();
    }
    function retained(retainedBytes: number): void {
        bytes.write(bytes.read() + retainedBytes);
    }

    return {
        reserve,
        available,
        retained,
        release(releasedBytes) {
            bytes.write(Math.max(0, bytes.read() - releasedBytes));
            count.write(Math.max(0, count.read() - 1));
        }
    };
}
export type StoredAttachment = {
    readonly release: () => Promise<void>;
    readonly channel: string;
    readonly branch: string | null;
    readonly owner: AttachmentOwner;
    readonly artifact: () => RuntimeAttachmentArtifact;
    readonly close: (reason: AttachmentCloseReason) => Promise<void>;
    readonly interrupt: (reason: 'interrupted' | 'unclosed') => Promise<AttachmentOwner | null>;
    readonly needsCheckpoint: () => boolean;
    readonly omit: () => void;
    readonly write: (data: string, limits: AttachmentLimits) => Promise<AttachmentResponse>;
};
type StoredAttachmentState = {
    readonly channel: string;
    readonly operation: OpenOperation;
    readonly initial: RuntimeAttachmentArtifact;
    readonly retention: AttachmentRetention;
    readonly budget: AttachmentScopeBudget;
    readonly branch: string | null;
    readonly owner: AttachmentOwner;
    readonly closed: StoredRunValue<boolean>;
    readonly failed: StoredRunValue<boolean>;
    readonly storageOmitted: StoredRunValue<boolean>;
    readonly charged: StoredRunValue<number>;
    readonly checkpointed: StoredRunValue<number>;
};
function storedAttachmentArtifact(state: StoredAttachmentState): RuntimeAttachmentArtifact {
    const { initial, retention } = state;

    return { ...initial, payload: { ...initial.payload, content: retention.content() } };
}
async function storedAttachmentClose(state: StoredAttachmentState, reason: AttachmentCloseReason): Promise<void> {
    const { closed, retention } = state;

    if (closed.read()) {
        return;
    }
    closed.write(true);
    await retention.finish(reason === 'complete' ? { kind: 'complete' } : { kind: 'incomplete', reason });
}
async function storedAttachmentInterrupt(
    state: StoredAttachmentState,
    reason: 'interrupted' | 'unclosed'
): Promise<AttachmentOwner | null> {
    const { closed, retention, failed } = state;

    if (closed.read()) {
        return null;
    }
    closed.write(true);
    await retention.finish({ kind: 'incomplete', reason });
    return failed.read() || state.storageOmitted.read() ? null : state.owner;
}
function storedAttachmentAssertOpen(state: StoredAttachmentState): void {
    const { closed, failed } = state;

    if (closed.read() || failed.read()) {
        throw new Error('Attachment writer is closed.');
    }
}
function storedAttachmentOmit(state: StoredAttachmentState): void {
    const { retention } = state;

    storedAttachmentAssertOpen(state);
    retention.omit();
}
async function storedAttachmentRetain(
    state: StoredAttachmentState,
    bytes: Uint8Array,
    limits: AttachmentLimits
): Promise<number> {
    const { retention, budget, failed } = state;

    try {
        return await retention.retain(bytes, budget.available(limits));
    } catch (error: unknown) {
        if (error instanceof StorageBudgetError && state.initial.id.subtype !== 'witness') {
            state.storageOmitted.write(true);
            await retention.finish({ kind: 'incomplete', reason: 'storage-limit' });
            return 0;
        }
        failed.write(true);
        await storedAttachmentClose(state, 'write-error');
        throw error;
    }
}
function retainChargedBytes(state: StoredAttachmentState, retained: number): void {
    state.budget.retained(retained);
    state.charged.write(state.charged.read() + retained);
}
function attachmentChunkExceedsFileLimit(state: StoredAttachmentState, retained: number, requested: number): boolean {
    return !state.storageOmitted.read() && retained < requested && state.initial.payload.content.kind === 'file';
}

async function rejectLargeAttachmentChunk(state: StoredAttachmentState): Promise<AttachmentResponse> {
    state.failed.write(true);
    await state.retention.finish({ kind: 'incomplete', reason: 'byte-limit' });
    return { kind: 'error', message: 'Binary attachment byte limit exceeded.', reason: 'byte-limit' };
}

async function storedAttachmentWrite(
    state: StoredAttachmentState,
    data: string,
    limits: AttachmentLimits
): Promise<AttachmentResponse> {
    storedAttachmentAssertOpen(state);
    if (state.storageOmitted.read()) {
        return { kind: 'written' };
    }
    const bytes = Buffer.from(data, 'base64');
    const retained = await storedAttachmentRetain(state, bytes, limits);
    retainChargedBytes(state, retained);
    if (attachmentChunkExceedsFileLimit(state, retained, bytes.length)) {
        return await rejectLargeAttachmentChunk(state);
    }
    return { kind: 'written' };
}
function storedAttachmentNeedsCheckpoint(state: StoredAttachmentState): boolean {
    const { charged, checkpointed } = state;
    const bytes = charged.read();
    const growth = bytes - checkpointed.read();
    if (bytes > everyWriteCheckpointBytes && growth * checkpointGrowthDivisor < bytes) {
        return false;
    }
    checkpointed.write(bytes);
    return true;
}
type StoredAttachmentContent = {
    readonly initial: RuntimeAttachmentArtifact;
    readonly retention: AttachmentRetention;
    readonly budget: AttachmentScopeBudget;
};
export function createStoredAttachment(
    channel: string,
    operation: OpenOperation,
    content: StoredAttachmentContent
): StoredAttachment {
    const { initial, retention, budget } = content;
    const branch: string | null = operation.branch;
    const owner: AttachmentOwner = operation.owner;
    const closed = createStoredRunValue<boolean>(false);
    const failed = createStoredRunValue<boolean>(false);
    const state: StoredAttachmentState = {
        channel,
        operation,
        initial,
        retention,
        budget,
        branch,
        owner,
        closed,
        failed,
        charged: createStoredRunValue<number>(0),
        checkpointed: createStoredRunValue<number>(0),
        storageOmitted: createStoredRunValue<boolean>(false)
    };
    return {
        async release() {
            await retention.discard();
            budget.release(state.charged.read());
        },
        channel: state.channel,
        branch: state.branch,
        owner: state.owner,
        artifact: storedAttachmentArtifact.bind(null, state),
        close: storedAttachmentClose.bind(null, state),
        interrupt: storedAttachmentInterrupt.bind(null, state),
        needsCheckpoint: storedAttachmentNeedsCheckpoint.bind(null, state),
        omit: storedAttachmentOmit.bind(null, state),
        write: storedAttachmentWrite.bind(null, state)
    };
}

type AttachmentStorageLocation = { readonly directory: string; readonly witnessDirectory: string; };
export function retainedAttachmentPath(
    options: AttachmentStorageLocation,
    operation: OpenOperation,
    writer: number,
    extension: string
): string {
    const folder = createHash('sha256').update(attachmentScopeKey(operation.owner)).digest('hex');
    return operation.kind === 'prepare' && operation.subtype === 'witness'
        ? path.join(
            options.witnessDirectory,
            folder,
            operation.owner.kind === 'case' ? `attempt-${operation.owner.attempt.index}` : 'run',
            `${writer}.witness.json`
        )
        : path.join(options.directory, folder, `${writer}.${extension}`);
}

export type ProfileAttachment = ProfileAttachmentDefinition;

export function profileAttachmentOperation(profile: ProfileAttachment, extension: string): OpenOperation {
    return {
        kind: 'open',
        owner: { kind: 'case', work: profile.work, attempt: profile.attempt },
        producer: { kind: 'case' },
        branch: null,
        metadata: { name: `benchmark.${extension}`, mediaType: `application/vnd.overkill.${extension}+json` },
        contentKind: 'binary'
    };
}

export function createProfileStorageLimitError(): Error {
    return new Error(profileArtifactStorageLimitReason);
}

export async function copyCompleteProfile(
    source: string,
    retained: StoredAttachment,
    limits: AttachmentLimits
): Promise<string> {
    for await (const chunk of createReadStream(source)) {
        await retained.write(Buffer.from(chunk).toString('base64'), limits);
    }
    await retained.close('complete');
    const { content } = retained.artifact().payload;
    if (content.kind !== 'file' || content.completion.kind !== 'complete') {
        throw createProfileStorageLimitError();
    }
    return content.path;
}
