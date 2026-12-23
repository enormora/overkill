import { dirname } from 'node:path';
import { StorageBudgetError } from './storage-ledger.ts';
import { compactHistoryRecord } from './compact-run-record.ts';
import { historyRecordSchema, type HistoryRecord } from './history-record.ts';
import { rememberPublishedRecordRetention } from './history-retention-metadata.ts';
import { encodeRecordEvidence } from './record-evidence-wire.ts';
import { recordSourceLocations } from './record-source-locations.ts';
import type { CompactRunRecord, SingleRunRecord } from './run-record-types.ts';

type RunRecordContent = {
    readonly history: HistoryRecord | null;
    readonly serialized: string;
};

class RecordSizeError extends Error {
    public constructor(options: ErrorOptions) {
        super('Run record is too large to serialize.', options);
        this.name = 'RecordSizeError';
    }
}

function serializeRecord(evidence: unknown): string {
    try {
        return `${JSON.stringify(evidence)}\n`;
    } catch (error: unknown) {
        throw error instanceof RangeError ? new RecordSizeError({ cause: error }) : error;
    }
}

function describeRunRecordContent(
    value: SingleRunRecord,
    detail: CompactRunRecord['detail'] | SingleRunRecord['detail'],
    directory: string
): RunRecordContent {
    const history = detail === 'compact'
        ? historyRecordSchema.parse({ ...value, replayPlan: null, replayProfile: null })
        : null;
    const root = value.environment.projectRoot;
    const evidence = history === null
        ? encodeRecordEvidence(value, directory, root)
        : { ...compactHistoryRecord(history), detailAvailability: 'not-recorded' };
    return { history, serialized: serializeRecord(recordSourceLocations(evidence, root)) };
}

type RecordEvidenceWrite = {
    readonly filePath: string;
    readonly record: SingleRunRecord;
    readonly detail: 'compact' | 'detailed';
    readonly fallback: () => SingleRunRecord | null;
    readonly write: (file: string, content: string) => Promise<void>;
};

export type PublishedEvidence = {
    readonly value: SingleRunRecord;
    readonly history: HistoryRecord;
};

async function writeRecordContent(
    write: RecordEvidenceWrite,
    value: SingleRunRecord
): Promise<PublishedEvidence> {
    const directory = dirname(dirname(write.filePath));
    const content = describeRunRecordContent(value, write.detail, directory);
    await write.write(write.filePath, content.serialized);
    const history = content.history === null
        ? historyRecordSchema.parse(value)
        : { ...content.history, detail: 'compact' as const };
    rememberPublishedRecordRetention(write.filePath, content.serialized, history);
    return { value, history };
}

function canReduceEvidence(error: unknown): boolean {
    return error instanceof StorageBudgetError || error instanceof RecordSizeError;
}

export async function writeRecordEvidence(write: RecordEvidenceWrite): Promise<PublishedEvidence> {
    try {
        return await writeRecordContent(write, write.record);
    } catch (error: unknown) {
        if (write.detail !== 'detailed' || !canReduceEvidence(error)) {
            throw error;
        }
        const reduced = write.fallback();
        if (reduced === null) {
            throw error;
        }
        return await writeRecordContent(write, reduced);
    }
}
