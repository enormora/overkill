import { dirname } from 'node:path';
import { StorageBudgetError } from './storage-ledger.ts';
import { compactRunRecord } from './compact-run-record.ts';
import { encodeRecordEvidence } from './record-evidence-wire.ts';
import { recordSourceLocations } from './record-source-locations.ts';
import type { CompactRunRecord, SingleRunRecord } from './run-record-types.ts';

type RunRecordContent = {
    readonly record: CompactRunRecord | SingleRunRecord;
    readonly serialized: string;
};

function describeRunRecordContent(
    value: SingleRunRecord,
    detail: CompactRunRecord['detail'] | SingleRunRecord['detail'],
    directory: string
): RunRecordContent {
    const record = detail === 'compact'
        ? { ...compactRunRecord(value), detailAvailability: 'not-recorded' }
        : value;
    const root = value.environment.projectRoot;
    const evidence = encodeRecordEvidence(record, directory, root);
    return { record, serialized: `${JSON.stringify(recordSourceLocations(evidence, root))}\n` };
}

type RecordEvidenceWrite = {
    readonly filePath: string;
    readonly record: SingleRunRecord;
    readonly detail: 'compact' | 'detailed';
    readonly fallback: () => SingleRunRecord | null;
    readonly write: (file: string, content: string) => Promise<void>;
};

type PublishedEvidence = {
    readonly value: SingleRunRecord;
    readonly record: RunRecordContent['record'];
};

async function writeRecordContent(
    write: RecordEvidenceWrite,
    value: SingleRunRecord
): Promise<PublishedEvidence> {
    const directory = dirname(dirname(write.filePath));
    const content = describeRunRecordContent(value, write.detail, directory);
    await write.write(write.filePath, content.serialized);
    return { value, record: content.record };
}

export async function writeRecordEvidence(write: RecordEvidenceWrite): Promise<PublishedEvidence> {
    try {
        return await writeRecordContent(write, write.record);
    } catch (error: unknown) {
        if (write.detail !== 'detailed' || !(error instanceof StorageBudgetError)) {
            throw error;
        }
        const reduced = write.fallback();
        if (reduced === null) {
            throw error;
        }
        return await writeRecordContent(write, reduced);
    }
}
