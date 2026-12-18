import { compactRunRecord } from './compact-run-record.ts';
import { encodeRecordEvidence } from './record-evidence-wire.ts';
import { recordSourceLocations } from './record-source-locations.ts';
import type { CompactRunRecord, SingleRunRecord } from './run-record-types.ts';

type RunRecordContent = {
    readonly record: CompactRunRecord | SingleRunRecord;
    readonly serialized: string;
};

export function describeRunRecordContent(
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
