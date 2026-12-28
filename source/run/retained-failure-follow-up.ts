import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { artifactsForAttempt } from '../engine/run-artifact.ts';
import { caseIdentityKey, workIdentityKey } from '../test-backbone/identity.ts';
import type { FailureFollowUp, FailureFollowUpAction, FailureRerun } from '../engine/run-result.ts';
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
type FollowUpReader = {
    readonly files: FollowUpFiles;
    readonly validation: WitnessValidation;
    readonly directory: string | null;
};

async function matchesWitness(
    reader: FollowUpReader,
    file: string,
    bytes: number,
    entry: FailureFollowUp
): Promise<boolean> {
    if (reader.validation === 'metadata') {
        const metadata = await reader.files.stat(file);
        return metadata?.size === bytes;
    }
    return await isMatchingWitness(reader.files, file, bytes, entry);
}

type WitnessReplay = Extract<FailureFollowUpAction, { readonly kind: 'replay-witness'; }>;

function isRetainedWitness(entry: FailureFollowUp, action: WitnessReplay, artifact: RunInspectionArtifact): boolean {
    return artifact.availability === 'available' && isDeepStrictEqual(artifact.artifact.id, action.artifact) &&
        artifactsForAttempt([ artifact.artifact ], entry.workId, entry.attempt).length === 1;
}

function resolveRetainedWitnessPath(
    reader: FollowUpReader,
    artifact: RunInspectionArtifact,
    action: WitnessReplay,
    legacy: string
): string {
    const [ file ] = artifact.files;
    return reader.directory !== null && file?.location?.kind === 'store-relative'
        ? path.resolve(reader.directory, file.location.path)
        : path.resolve(action.cwd, legacy);
}

async function canReplayArtifact(
    entry: FailureFollowUp,
    action: WitnessReplay,
    artifact: RunInspectionArtifact,
    reader: FollowUpReader
): Promise<boolean> {
    const { payload } = artifact.artifact;
    if (payload.kind !== 'runtime-attachment' || payload.content.kind !== 'file') {
        return false;
    }
    const { content } = payload;
    const retainedPath = resolveRetainedWitnessPath(reader, artifact, action, content.path);
    return content.completion.kind === 'complete' && retainedPath === action.path &&
        await matchesWitness(reader, retainedPath, content.byteLength, entry);
}

async function canReplay(
    entry: FailureFollowUp,
    action: WitnessReplay,
    artifacts: readonly RunInspectionArtifact[],
    reader: FollowUpReader
): Promise<boolean> {
    const artifact = artifacts.find(function matchingArtifact(candidate) {
        return isRetainedWitness(entry, action, candidate);
    });
    return artifact !== undefined && await canReplayArtifact(entry, action, artifact, reader);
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
    reader: FollowUpReader
): Promise<FailureFollowUpAction> {
    const { action } = entry;
    const { files } = reader;
    if (action.kind === 'unavailable') {
        return action;
    }
    if (action.kind === 'replay-witness') {
        return await canRun(files, action) && await canReplay(entry, action, artifacts, reader)
            ? action
            : await validatedRerun(files, action.fallback);
    }
    return await validatedRerun(files, action);
}

async function resolveWithReader(
    entries: readonly FailureFollowUp[],
    result: Pick<RunRecordResult, 'perTest'>,
    artifacts: readonly RunInspectionArtifact[],
    reader: FollowUpReader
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
                return { ...entry, action: await currentAction(entry, artifacts, reader) };
            })
    );
}

export async function resolveRetainedFollowUp(
    entries: readonly FailureFollowUp[],
    result: Pick<RunRecordResult, 'perTest'>,
    artifacts: readonly RunInspectionArtifact[],
    files: FollowUpFiles
): Promise<readonly FailureFollowUp[]> {
    return await resolveWithReader(entries, result, artifacts, { files, validation: 'content', directory: null });
}

export async function inspectFailureFollowUp(
    entries: readonly FailureFollowUp[],
    result: Pick<RunRecordResult, 'perTest'>,
    artifacts: readonly RunInspectionArtifact[],
    access: Pick<FollowUpReader, 'directory' | 'validation'>
): Promise<readonly FailureFollowUp[]> {
    return await resolveWithReader(entries, result, artifacts, { files: nodeFollowUpFiles, ...access });
}
