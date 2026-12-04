import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { FailureFollowUp, FailureFollowUpAction, FailureRerun } from '../engine/run-result.ts';
import { caseIdentityKey, workIdentityKey } from '../engine/identity.ts';
import { artifactsForAttempt } from '../engine/run-artifact.ts';
import { nodeFollowUpFiles, readFollowUpWitness, type FollowUpFiles } from './follow-up-files.ts';
import type { RunRecordResult } from './run-record-types.ts';
import type { RunInspectionArtifact } from './run-inspection-types.ts';

const unavailable = { kind: 'unavailable', reason: 'missing-context', scope: null } as const;

async function availableFile(files: FollowUpFiles, file: string): Promise<boolean> {
    const stats = path.isAbsolute(file) ? await files.stat(file) : null;
    return stats?.isFile() === true;
}

async function isMatchingWitness(
    files: FollowUpFiles,
    file: string,
    bytes: number,
    entry: FailureFollowUp
): Promise<boolean> {
    const witness = await readFollowUpWitness(files, file, bytes);
    if (witness === null || caseIdentityKey(witness.case) !== caseIdentityKey(entry.workId.case)) {
        return false;
    }
    if (witness.kind === 'simulation') {
        return true;
    }
    const witnessedWork = {
        case: witness.case,
        runtimes: witness.runtimes,
        workload: null,
        familyVariant: null
    };
    return workIdentityKey(witnessedWork) === workIdentityKey(entry.workId);
}

type WitnessValidation = 'content' | 'metadata';

type WitnessReplay = Extract<FailureFollowUpAction, { readonly kind: 'replay-witness'; }>;

function isRetainedWitness(entry: FailureFollowUp, action: WitnessReplay, artifact: RunInspectionArtifact): boolean {
    return artifact.availability === 'available' && isDeepStrictEqual(artifact.artifact.id, action.artifact) &&
        artifactsForAttempt([ artifact.artifact ], entry.workId, entry.attempt).length === 1;
}

async function canReplayArtifact(
    entry: FailureFollowUp,
    action: WitnessReplay,
    artifact: RunInspectionArtifact,
    files: FollowUpFiles,
    validation: WitnessValidation
): Promise<boolean> {
    const { payload } = artifact.artifact;
    if (payload.kind !== 'runtime-attachment' || payload.content.kind !== 'file') {
        return false;
    }
    const { content } = payload;
    return content.completion.kind === 'complete' && path.resolve(action.cwd, content.path) === action.path &&
        (validation === 'metadata'
            ? (await files.stat(action.path))?.size === content.byteLength
            : await isMatchingWitness(files, action.path, content.byteLength, entry));
}

async function canReplay(
    entry: FailureFollowUp,
    action: WitnessReplay,
    artifacts: readonly RunInspectionArtifact[],
    files: FollowUpFiles,
    validation: WitnessValidation
): Promise<boolean> {
    const artifact = artifacts.find(function matchingArtifact(candidate) {
        return isRetainedWitness(entry, action, candidate);
    });
    return artifact !== undefined && await canReplayArtifact(entry, action, artifact, files, validation);
}

async function canRun(files: FollowUpFiles, action: FailureRerun | WitnessReplay): Promise<boolean> {
    const cwd = await files.stat(action.cwd);
    return cwd?.isDirectory() === true && await availableFile(files, action.configPath);
}

async function validatedRerun(files: FollowUpFiles, action: FailureRerun | null): Promise<FailureFollowUpAction> {
    return action !== null && await canRun(files, action) && await availableFile(files, action.file)
        ? action
        : unavailable;
}

async function currentAction(
    entry: FailureFollowUp,
    artifacts: readonly RunInspectionArtifact[],
    files: FollowUpFiles,
    validation: WitnessValidation
): Promise<FailureFollowUpAction> {
    const { action } = entry;
    if (action.kind === 'unavailable') {
        return action;
    }
    if (action.kind === 'replay-witness') {
        return await canRun(files, action) && await canReplay(entry, action, artifacts, files, validation)
            ? action
            : await validatedRerun(files, action.fallback);
    }
    return await validatedRerun(files, action);
}

export async function resolveRetainedFollowUp(
    entries: readonly FailureFollowUp[],
    result: Pick<RunRecordResult, 'perTest'>,
    artifacts: readonly RunInspectionArtifact[],
    files: FollowUpFiles,
    validation: WitnessValidation = 'content'
): Promise<readonly FailureFollowUp[]> {
    const failed = new Map(
        result
            .perTest
            .filter(function failedTest(test) {
                return test.verdict === 'fail';
            })
            .map(function identity(test) {
                return [ workIdentityKey(test.workId), test.attempts.at(-1)?.attempt.index ];
            })
    );
    return await Promise.all(
        entries
            .filter(function hasFailedAttempt(entry) {
                return failed.get(workIdentityKey(entry.workId)) === entry.attempt.index;
            })
            .map(async function resolve(entry) {
                return { ...entry, action: await currentAction(entry, artifacts, files, validation) };
            })
    );
}

export async function inspectFailureFollowUp(
    entries: readonly FailureFollowUp[],
    result: Pick<RunRecordResult, 'perTest'>,
    artifacts: readonly RunInspectionArtifact[],
    validation: WitnessValidation
): Promise<readonly FailureFollowUp[]> {
    return await resolveRetainedFollowUp(entries, result, artifacts, nodeFollowUpFiles, validation);
}
