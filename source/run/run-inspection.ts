import type { NormalizedConfig } from '../config/types.ts';
import { withFailureFollowUp } from '../engine/failure-follow-up-context.ts';
import { inspectFailureFollowUp } from './retained-failure-follow-up.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import { inspectRunArtifacts } from './run-inspection-artifacts.ts';
import { createNodeRetainedRecordStore, readRetainedRunRecord } from './run-inspection-record.ts';
import { resolveStoredConfig } from './project-store.ts';

type FollowUpRecord = {
    readonly id: string;
    readonly failureFollowUp?: DetailedInspectionRecord['failureFollowUp'];
};
type InspectionCommand = {
    readonly cwd: string;
    readonly config: Pick<NormalizedConfig, 'runtimeStateDir' | 'storageProjectRoot'>;
};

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
    return await inspectFailureFollowUp(record.failureFollowUp, result, artifacts, {
        validation: 'content',
        directory
    });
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
        const config = await resolveStoredConfig(command.cwd, command.config, 'read');
        return await readRecordedFollowUp(config.runtimeStateDir, record.id);
    }, deliver);
}
