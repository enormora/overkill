import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import type { AttachmentCompletion, AttachmentContent } from '../test-backbone/runtime-attachment.ts';
import { snapshotJson } from '../attachments/json-snapshot.ts';
import type { StorageAdmission } from './storage-admission.ts';
import { StorageBudgetError } from './storage-ledger.ts';
import type { RunEvidenceMemory } from './run-evidence-memory.ts';
import { createStoredRunValue, type StoredRunValue } from './supervised-run-state.ts';

export type AttachmentRetention = {
    readonly content: () => AttachmentContent;
    readonly discard: () => Promise<void>;
    readonly retain: (chunk: Uint8Array, availableBytes: number) => Promise<number>;
    readonly omit: () => void;
    readonly finish: (completion: AttachmentCompletion) => Promise<void>;
};
type AttachmentByteBudget = {
    readonly bytes: StoredRunValue<number>;
    readonly exceeded: StoredRunValue<boolean>;
    readonly remaining: (available: number) => number;
    readonly reserve: (length: number, available: number) => number;
    readonly retained: (bytes: number) => void;
};
function createAttachmentByteBudget(limit: number): AttachmentByteBudget {
    const bytes = createStoredRunValue<number>(0);
    const exceeded = createStoredRunValue<boolean>(false);
    function remaining(available: number): number {
        return Math.max(0, Math.min(available, limit - bytes.read()));
    }
    function reserve(length: number, available: number): number {
        const retainedLength = Math.min(length, remaining(available));
        exceeded.write(exceeded.read() || retainedLength < length);
        return retainedLength;
    }
    function retained(retainedBytes: number): void {
        bytes.write(bytes.read() + retainedBytes);
    }

    return { bytes, exceeded, remaining, reserve, retained };
}
type InlineAttachmentRetentionState = {
    readonly kind: 'json' | 'text';
    readonly limit: number;
    readonly chunks: AttachmentTextChunks;
    readonly decoder: TextDecoder;
    readonly budget: AttachmentByteBudget;
    readonly completion: StoredRunValue<AttachmentCompletion>;
    readonly ended: StoredRunValue<boolean>;
    readonly encodedBytes: StoredRunValue<number>;
    readonly memory: RunEvidenceMemory;
    readonly storage: AttachmentStorage | null;
};
function inlineAttachmentRetentionOmit(state: InlineAttachmentRetentionState): void {
    const { budget } = state;

    budget.exceeded.write(true);
}
function isStorageLimited(completion: AttachmentCompletion): boolean {
    return completion.kind === 'incomplete' && completion.reason === 'storage-limit';
}

function hasCompleteJson(state: InlineAttachmentRetentionState): boolean {
    return state.ended.read() && !state.budget.exceeded.read() && state.completion.read().kind === 'complete';
}

function inlineAttachmentRetentionJson(state: InlineAttachmentRetentionState, text: string): AttachmentContent {
    const { budget, completion } = state;

    const result = completion.read();
    if (isStorageLimited(result)) {
        return { kind: 'omitted', limit: state.limit, reason: 'storage-limit' };
    }
    if (!hasCompleteJson(state)) {
        return { kind: 'omitted', limit: state.limit, reason: 'byte-limit' };
    }
    const value: unknown = JSON.parse(text);
    const snapshot = snapshotJson(value, state.limit);
    return snapshot === null
        ? { kind: 'omitted', limit: state.limit, reason: 'byte-limit' }
        : { byteLength: budget.bytes.read(), kind: 'json', value: snapshot.value };
}
function inlineAttachmentRetentionContent(state: InlineAttachmentRetentionState): AttachmentContent {
    const { chunks, completion } = state;

    const text = chunks.join('');
    return state.kind === 'json'
        ? inlineAttachmentRetentionJson(state, text)
        : { byteLength: Buffer.byteLength(text), completion: completion.read(), kind: 'text', text };
}
function finishAttachmentText(state: InlineAttachmentRetentionState): void {
    const { chunks, decoder, completion } = state;
    try {
        chunks.push(decoder.decode(new Uint8Array(), { stream: false }));
    } catch (error: unknown) {
        completion.write({ kind: 'incomplete', reason: 'write-error' });
        throw error;
    }
}

async function inlineAttachmentRetentionFinish(
    state: InlineAttachmentRetentionState,
    requestedCompletion: AttachmentCompletion
): Promise<void> {
    const { ended, completion, budget } = state;

    if (ended.read()) {
        return;
    }
    ended.write(true);
    completion.write(
        budget.exceeded.read() && requestedCompletion.kind === 'complete'
            ? { kind: 'truncated', reason: 'byte-limit' }
            : requestedCompletion
    );
    if (!budget.exceeded.read() && !isStorageLimited(requestedCompletion)) {
        finishAttachmentText(state);
    }
}
async function retainInlineChunk(state: InlineAttachmentRetentionState, chunk: Uint8Array): Promise<void> {
    const { chunks, decoder, storage } = state;
    await storage?.adjustCaptureSpace(chunk.byteLength);
    try {
        chunks.push(decoder.decode(chunk, { stream: true }));
    } catch (error: unknown) {
        state.completion.write({ kind: 'incomplete', reason: 'write-error' });
        state.ended.write(true);
        await storage?.adjustCaptureSpace(-chunk.byteLength);
        throw error;
    }
}

async function inlineAttachmentRetentionRetain(
    state: InlineAttachmentRetentionState,
    chunk: Uint8Array,
    availableBytes: number
): Promise<number> {
    const { budget, encodedBytes, memory } = state;

    const fitting = memory.retain(chunk.subarray(0, budget.remaining(availableBytes)), 0);
    encodedBytes.write(encodedBytes.read() + fitting.encodedBytes);
    const length = budget.reserve(chunk.byteLength, fitting.byteLength);
    if (length > 0) {
        await retainInlineChunk(state, chunk.subarray(0, length));
    }
    budget.retained(length);
    return length;
}
function createInlineAttachmentRetention(
    kind: 'json' | 'text',
    limit: number,
    destination: Pick<AttachmentDestination, 'memory' | 'storage'>
): AttachmentRetention {
    const { memory, storage } = destination;
    const chunks: string[] = [];
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const budget: AttachmentByteBudget = createAttachmentByteBudget(limit);
    const completion = createStoredRunValue<AttachmentCompletion>({ kind: 'incomplete', reason: 'unclosed' });
    const ended = createStoredRunValue<boolean>(false);
    const encodedBytes = createStoredRunValue<number>(0);
    const state: InlineAttachmentRetentionState = {
        kind,
        limit,
        chunks,
        decoder,
        budget,
        completion,
        encodedBytes,
        ended,
        memory,
        storage
    };
    return {
        omit: inlineAttachmentRetentionOmit.bind(null, state),
        content: inlineAttachmentRetentionContent.bind(null, state),
        finish: inlineAttachmentRetentionFinish.bind(null, state),
        retain: inlineAttachmentRetentionRetain.bind(null, state),
        async discard() {
            memory.release(encodedBytes.read());
            const retained = budget.bytes.read();
            if (retained > 0) {
                await storage?.adjustCaptureSpace(-retained);
            }
        }
    };
}
type AttachmentFileWrite = { readonly bytesWritten: number; };
export type AttachmentFile = {
    readonly write: (chunk: Uint8Array) => Promise<AttachmentFileWrite>;
    readonly close: () => Promise<void>;
};
type FileAttachmentRetentionState = {
    readonly file: AttachmentFile;
    readonly filePath: string;
    readonly limit: number;
    readonly budget: AttachmentByteBudget;
    readonly completion: StoredRunValue<
        { readonly kind: 'complete'; } | {
            readonly kind: 'incomplete';
            readonly reason:
                'byte-limit' |
                'capture-limit' |
                'interrupted' |
                'storage-limit' |
                'unclosed' |
                'write-error';
        }
    >;
    readonly ended: StoredRunValue<boolean>;
};
function fileAttachmentRetentionOmit(): void {
    throw new TypeError('Binary attachments cannot be omitted as JSON.');
}
function fileAttachmentRetentionContent(state: FileAttachmentRetentionState): AttachmentContent {
    const { budget, completion } = state;

    return { byteLength: budget.bytes.read(), completion: completion.read(), kind: 'file', path: state.filePath };
}
function fileCompletion(
    requested: AttachmentCompletion,
    exceeded: boolean
): Exclude<AttachmentCompletion, { readonly kind: 'truncated'; }> {
    if (requested.kind === 'truncated' || exceeded && !isStorageLimited(requested)) {
        return { kind: 'incomplete', reason: 'byte-limit' };
    }
    return requested;
}

async function fileAttachmentRetentionFinish(
    state: FileAttachmentRetentionState,
    requestedCompletion: AttachmentCompletion
): Promise<void> {
    const { ended, completion, budget, file } = state;

    if (ended.read()) {
        return;
    }
    ended.write(true);
    completion.write(fileCompletion(requestedCompletion, budget.exceeded.read()));
    await file.close();
}
async function fileAttachmentRetentionWrite(state: FileAttachmentRetentionState, chunk: Uint8Array): Promise<void> {
    const { file, budget } = state;

    let offset = 0;
    while (offset < chunk.byteLength) {
        const result = await file.write(chunk.subarray(offset));
        if (result.bytesWritten === 0) {
            throw new Error('Attachment file write made no progress.');
        }
        offset += result.bytesWritten;
        budget.retained(result.bytesWritten);
    }
}
async function fileAttachmentRetentionRetain(
    state: FileAttachmentRetentionState,
    chunk: Uint8Array,
    availableBytes: number
): Promise<number> {
    const { budget } = state;

    const length = budget.reserve(chunk.byteLength, availableBytes);
    try {
        await fileAttachmentRetentionWrite(state, chunk.subarray(0, length));
    } catch (error: unknown) {
        if (!(error instanceof StorageBudgetError)) {
            await fileAttachmentRetentionFinish(state, { kind: 'incomplete', reason: 'write-error' });
        }
        throw error;
    }
    return length;
}
export function createFileAttachmentRetention(
    file: AttachmentFile,
    filePath: string,
    limit: number
): AttachmentRetention {
    const budget: AttachmentByteBudget = createAttachmentByteBudget(limit);
    const completion = createStoredRunValue<Exclude<AttachmentCompletion, { readonly kind: 'truncated'; }>>({
        kind: 'incomplete',
        reason: 'unclosed'
    });
    const ended = createStoredRunValue<boolean>(false);
    const state: FileAttachmentRetentionState = { file, filePath, limit, budget, completion, ended };
    return {
        omit: fileAttachmentRetentionOmit,
        content: fileAttachmentRetentionContent.bind(null, state),
        finish: fileAttachmentRetentionFinish.bind(null, state),
        retain: fileAttachmentRetentionRetain.bind(null, state),
        async discard() {
            return undefined;
        }
    };
}
type AttachmentStorage = Pick<StorageAdmission, 'adjustCaptureSpace' | 'append' | 'create' | 'remove'>;
export type AttachmentDestination = {
    readonly filePath: string;
    readonly projectRoot: string;
    readonly memory: RunEvidenceMemory;
    readonly storage: AttachmentStorage | null;
};

export async function createAttachmentRetention(
    kind: 'binary' | 'json' | 'text',
    destination: AttachmentDestination,
    limit: number
): Promise<AttachmentRetention> {
    if (kind !== 'binary') {
        return createInlineAttachmentRetention(kind, limit, destination);
    }
    const { filePath, projectRoot, storage } = destination;
    const relative = path.relative(projectRoot, filePath).split(path.sep).join('/');
    if (storage !== null) {
        await storage.create(filePath, '');
        return createFileAttachmentRetention(
            {
                async write(chunk) {
                    await storage.append(filePath, chunk);
                    return { bytesWritten: chunk.byteLength };
                },
                async close() {
                    return undefined;
                }
            },
            relative,
            limit
        );
    }
    await mkdir(path.dirname(filePath), { recursive: true });
    return createFileAttachmentRetention(await open(filePath, 'wx'), relative, limit);
}

type AttachmentTextChunks = { readonly push: (chunk: string) => number; readonly join: (separator: string) => string; };
