import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type { FileStore } from '../file-store.ts';
import { historyRecordSchema, type HistoryRecord } from './history-record.ts';
import {
    detailedInspectionRecordSchema,
    inspectionRecordHeader,
    type DetailedInspectionRecord
} from './merge-results-schema.ts';
import type { MissingEvidence } from './run-inspection-types.ts';
import { currentRunRecordVersion } from './run-record-format.ts';

type CompactEvidence = {
    readonly kind: 'compact';
    readonly record: HistoryRecord;
    readonly detailAvailability: MissingEvidence;
};
type DetailedEvidence = { readonly kind: 'detailed'; readonly record: DetailedInspectionRecord; };
type RetainedRunRecord = CompactEvidence | DetailedEvidence;

export function isRetainedRunId(runId: string): boolean {
    return /^[A-Za-z0-9_-]+$/u.test(runId);
}

async function readRecordMetadata(file: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
    try {
        return await lstat(file);
    } catch (error: unknown) {
        if (error instanceof Error && Reflect.get(error, 'code') === 'ENOENT') {
            return null;
        }
        throw error;
    }
}

function decodeRetainedRunRecord(raw: string): RetainedRunRecord {
    const value: unknown = JSON.parse(raw);
    const header = inspectionRecordHeader.parse(value);
    if (header.version !== currentRunRecordVersion) {
        throw new Error(`Unsupported run record schema version ${header.version}. Use a compatible Overkill version.`);
    }
    return header.detail === 'compact'
        ? { kind: 'compact', record: historyRecordSchema.parse(value), detailAvailability: header.detailAvailability }
        : { kind: 'detailed', record: detailedInspectionRecordSchema.parse(value) };
}

async function readRecord(file: string, store: Pick<FileStore, 'read'>): Promise<string | null> {
    const metadata = await readRecordMetadata(file);
    if (metadata === null) {
        return null;
    }
    if (!metadata.isFile()) {
        throw new Error('Expected a regular run record file.');
    }
    return await store.read(file);
}

export async function readRetainedRunRecord(
    store: Pick<FileStore, 'read'>,
    directory: string,
    runId: string
): Promise<RetainedRunRecord | null> {
    if (!isRetainedRunId(runId)) {
        throw new Error('Invalid history run identity.');
    }
    const file = path.join(directory, 'runs', `${runId}.json`);
    const raw = await readRecord(file, store);
    if (raw === null) {
        return null;
    }

    const evidence = decodeRetainedRunRecord(raw);
    if (evidence.record.id !== runId) {
        throw new Error('Run record identity does not match the requested ID.');
    }
    return evidence;
}
