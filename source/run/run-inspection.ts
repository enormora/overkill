import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { createNodeFileStore, type FileStore } from '../file-store.ts';
import { readCompactHistory } from './history-storage.ts';
import { historyRecordSchema } from './history-record.ts';
import { RunCollectionError, RunResolutionError } from './run-errors.ts';
import { currentRunRecordVersion } from './run-record-format.ts';
import {
    detailedInspectionRecordSchema,
    inspectionRecordHeader,
    type DetailedInspectionRecord
} from './merge-results-schema.ts';
import { inspectRunArtifacts } from './run-inspection-artifacts.ts';
import type { InspectRunRequest, RecordedInspection, RunInspection } from './run-inspection-types.ts';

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

function validateInspectionIdentity(
    runId: string,
    record: Pick<DetailedInspectionRecord, 'id' | 'kind' | 'startedAt' | 'status'>
): RecordedInspection {
    if (record.id !== runId) {
        throw new Error('Run record identity does not match the requested ID.');
    }
    return { runId, recordKind: record.kind, status: record.status, startedAt: record.startedAt };
}

async function inspectDetailedRecord(
    runId: string,
    record: DetailedInspectionRecord,
    directory: string
): Promise<RunInspection> {
    const identity = validateInspectionIdentity(runId, record);
    const { facts, identities, result } = record;
    const lineage = record.kind === 'merged' ? record.lineage : null;
    const detail = { ...identity, kind: 'detailed' as const, facts, identities, lineage };
    if (result === null) {
        return { ...detail, result, artifacts: [] };
    }

    const { artifacts, ...observations } = result;
    return {
        ...detail,
        result: observations,
        artifacts: await inspectRunArtifacts(directory, record, artifacts)
    };
}

async function inspectRecord(runId: string, raw: string, directory: string): Promise<RunInspection> {
    const value: unknown = JSON.parse(raw);
    const header = inspectionRecordHeader.parse(value);
    if (header.version !== currentRunRecordVersion) {
        throw new Error(`Unsupported run record schema version ${header.version}. Use a compatible Overkill version.`);
    }
    if (header.detail === 'compact') {
        const record = historyRecordSchema.parse(value);
        return {
            kind: 'compact',
            ...validateInspectionIdentity(runId, record),
            facts: record.facts,
            result: record.result,
            detailAvailability: header.detailAvailability
        };
    }
    return await inspectDetailedRecord(runId, detailedInspectionRecordSchema.parse(value), directory);
}

async function readInspection(runId: string, directory: string): Promise<RunInspection> {
    const store = createNodeFileStore();
    const raw = await readRecord(path.join(directory, 'runs', `${runId}.json`), store);
    if (raw !== null) {
        return await inspectRecord(runId, raw, directory);
    }

    const index = await readCompactHistory(store, directory);
    const summary = index?.summaries.find(function matchesId(entry) {
        return entry.id === runId;
    });
    return summary === undefined
        ? { kind: 'unavailable', runId }
        : { kind: 'summary', runId, summary, detailAvailability: 'unavailable' };
}

export async function inspectRun(input: InspectRunRequest): Promise<RunInspection> {
    if (!/^[A-Za-z0-9_-]+$/u.test(input.runId)) {
        throw new RunResolutionError('Inspection requires an explicit retained run ID.', undefined, 'invalid-request');
    }

    try {
        return await readInspection(input.runId, path.resolve(input.runtimeStateDir));
    } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new RunCollectionError(`Cannot inspect run ${input.runId}: ${reason}`, { cause: error }, 'runtime-state');
    }
}
