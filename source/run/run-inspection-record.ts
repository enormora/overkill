import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { createNodeFileStore, type FileStore } from '../file-store.ts';
import { supportedRunRecordVersionSchema } from '../run-record-header.ts';
import { historyRecordSchema, type HistoryRecord } from './history-record.ts';
import {
    detailedInspectionRecordSchema,
    inspectionRecordHeader,
    type DetailedInspectionRecord
} from './merge-results-schema.ts';
import type { MissingEvidence } from './run-inspection-types.ts';
import { HistoryReadError, parseHistoryJson, parsedSchemaVersion } from './history-state-error.ts';

type CompactEvidence = {
    readonly kind: 'compact';
    readonly record: HistoryRecord;
    readonly detailAvailability: MissingEvidence;
};
type DetailedEvidence = { readonly kind: 'detailed'; readonly record: DetailedInspectionRecord; };
type RetainedRunRecord = CompactEvidence | DetailedEvidence;

type RecordFileStatus = { readonly isFile: () => boolean; };
export type RetainedRecordStore = Pick<FileStore, 'read'> & {
    readonly status: (file: string) => Promise<RecordFileStatus>;
};

export function createNodeRetainedRecordStore(): RetainedRecordStore {
    return { read: createNodeFileStore().read, status: lstat };
}

export function isRetainedRunId(runId: unknown): runId is string {
    return typeof runId === 'string' && /^[A-Za-z0-9_-]+$/u.test(runId);
}

async function readRecordMetadata(store: RetainedRecordStore, file: string): Promise<RecordFileStatus | null> {
    try {
        return await store.status(file);
    } catch (error: unknown) {
        if (error instanceof Error && Reflect.get(error, 'code') === 'ENOENT') {
            return null;
        }
        throw error;
    }
}

type InspectionRecordHeader = ReturnType<typeof inspectionRecordHeader.parse>;

function decodeHistoryRecord(value: unknown, header: InspectionRecordHeader): HistoryRecordEvidence {
    return { record: historyRecordSchema.parse(value), detailAvailability: header.detailAvailability };
}

type RetainedSnapshot = RetainedRunRecord & { readonly fingerprint: string; };

function decodeRetainedRunRecord(value: unknown, header: InspectionRecordHeader, raw: string): RetainedSnapshot {
    const fingerprint = createHash('sha256').update(raw).digest('hex');
    return header.detail === 'compact'
        ? { kind: 'compact', ...decodeHistoryRecord(value, header), fingerprint }
        : { kind: 'detailed', record: detailedInspectionRecordSchema.parse(value), fingerprint };
}

async function readRegularRecord(store: RetainedRecordStore, file: string, runId: string): Promise<string | null> {
    const metadata = await readRecordMetadata(store, file);
    if (metadata === null) {
        return null;
    }
    if (!metadata.isFile()) {
        throw new HistoryReadError(`Cannot read run ${runId}: Expected a regular run record file.`, {}, 'corrupt');
    }
    return await store.read(file);
}

async function readRecord(store: RetainedRecordStore, file: string, runId: string): Promise<string | null> {
    try {
        return await readRegularRecord(store, file, runId);
    } catch (error: unknown) {
        if (error instanceof HistoryReadError) {
            throw error;
        }
        throw new HistoryReadError(`Cannot read run ${runId}.`, { cause: error }, 'unreadable');
    }
}

function assertReadableRecordVersion(value: unknown, runId: string): void {
    const version = parsedSchemaVersion(value);
    if (version !== null && !supportedRunRecordVersionSchema.safeParse(version).success) {
        const diagnostic = `Cannot read run ${runId}: Unsupported run record schema version ${version}.`;
        throw new HistoryReadError(`${diagnostic} Use a compatible Overkill version.`, {}, 'unsupported');
    }
}

type RecordDecoder<Evidence> = (value: unknown, header: InspectionRecordHeader, raw: string) => Evidence;

function decodeRecord<Evidence>(raw: string, runId: string, decode: RecordDecoder<Evidence>): Evidence {
    const diagnostic = `Cannot read run ${runId}: Corrupt run record.`;
    const value = parseHistoryJson(raw, diagnostic);
    assertReadableRecordVersion(value, runId);
    try {
        return decode(value, inspectionRecordHeader.parse(value), raw);
    } catch (error: unknown) {
        throw new HistoryReadError(diagnostic, { cause: error }, 'corrupt');
    }
}

async function readDecodedRecord<Evidence extends { readonly record: { readonly id: string; }; }>(
    store: RetainedRecordStore,
    directory: string,
    runId: string,
    decode: RecordDecoder<Evidence>
): Promise<Evidence | null> {
    if (!isRetainedRunId(runId)) {
        throw new HistoryReadError('Invalid history run identity.', {}, 'corrupt');
    }
    const raw = await readRecord(store, path.join(directory, 'runs', `${runId}.json`), runId);
    if (raw === null) {
        return null;
    }
    const evidence = decodeRecord(raw, runId, decode);
    if (evidence.record.id !== runId) {
        throw new HistoryReadError(
            `Cannot read run ${runId}: Run record identity does not match the requested ID.`,
            {},
            'corrupt'
        );
    }
    return evidence;
}

export async function readRetainedRunRecord(
    store: RetainedRecordStore,
    directory: string,
    runId: string
): Promise<RetainedSnapshot | null> {
    return await readDecodedRecord(store, directory, runId, decodeRetainedRunRecord);
}

export type HistoryRecordEvidence = {
    readonly record: HistoryRecord;
    readonly detailAvailability: MissingEvidence;
};

export async function readHistoryRecord(
    store: RetainedRecordStore,
    directory: string,
    runId: string
): Promise<HistoryRecordEvidence | null> {
    return await readDecodedRecord(store, directory, runId, decodeHistoryRecord);
}
