import path from 'node:path';
import { withFailureFollowUp } from '../engine/failure-follow-up-context.ts';
import { inspectFailureFollowUp } from './retained-failure-follow-up.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import { inspectRunArtifacts } from './run-inspection-artifacts.ts';
import { createNodeRetainedRecordStore, readRetainedRunRecord } from './run-inspection-record.ts';

type FollowUpRecord = {
    readonly id: string;
    readonly failureFollowUp?: DetailedInspectionRecord['failureFollowUp'];
};
type InspectionCommand = { readonly cwd: string; readonly config: { readonly runtimeStateDir: string; }; };

type RetainedFollowUp = DetailedInspectionRecord['failureFollowUp'];

async function resolveRecordedFollowUp(directory: string, runId: string): Promise<RetainedFollowUp> {
    const evidence = await readRetainedRunRecord(createNodeRetainedRecordStore(), directory, runId);
    if (evidence?.kind !== 'detailed') {
        return [];
    }
    const { record } = evidence;
    const { result } = record;
    if (result === null) {
        return [];
    }
    const artifacts = await inspectRunArtifacts(
        directory,
        record,
        result.artifacts.map(function withOrdinal(artifact, ordinal) {
            return { artifact, ordinal };
        })
    );
    return await inspectFailureFollowUp(record.failureFollowUp, result, artifacts, 'content');
}

async function readRecordedFollowUp(directory: string, runId: string): Promise<RetainedFollowUp> {
    try {
        return await resolveRecordedFollowUp(directory, runId);
    } catch {
        return [];
    }
}

export async function withInspectedFailureFollowUp(
    record: FollowUpRecord,
    command: InspectionCommand,
    deliver: () => Promise<void>
): Promise<void> {
    await withFailureFollowUp(async function resolve() {
        if ((record.failureFollowUp?.length ?? 0) === 0) {
            return [];
        }
        return await readRecordedFollowUp(path.resolve(command.cwd, command.config.runtimeStateDir), record.id);
    }, deliver);
}
