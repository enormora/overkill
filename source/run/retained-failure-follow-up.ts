import { promises, type Stats } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { FailureFollowUp, FailureFollowUpAction, FailureRerun } from '../engine/run-result.ts';
import { parseWitnessFile, type WitnessFile } from '../engine/witness-file.ts';
import { caseIdentityKey, workIdentityKey } from '../engine/identity.ts';
import { artifactsForAttempt } from '../engine/run-artifact.ts';
import { readWitnessReplayFile } from './replay-input.ts';
import type { RunRecordResult } from './run-record-types.ts';
import type { RunInspectionArtifact } from './run-inspection-types.ts';

const unavailable = { kind: 'unavailable', reason: 'missing-context', scope: null } as const;

async function readFileStats(file: string): Promise<Stats | null> {
    try {
        return await promises.stat(file);
    } catch {
        return null;
    }
}

async function availableFile(file: string): Promise<boolean> {
    const stats = path.isAbsolute(file) ? await readFileStats(file) : null;
    return stats?.isFile() === true;
}

async function matchingWitness(file: string, bytes: number): Promise<WitnessFile | null> {
    const metadata = await readFileStats(file);
    if (metadata?.isFile() !== true || metadata.size !== bytes) {
        return null;
    }
    return parseWitnessFile(await readWitnessReplayFile(file));
}

async function readWitnessSafely(file: string, bytes: number): Promise<WitnessFile | null> {
    try {
        return await matchingWitness(file, bytes);
    } catch {
        return null;
    }
}

async function isMatchingWitness(file: string, bytes: number, entry: FailureFollowUp): Promise<boolean> {
    const witness = await readWitnessSafely(file, bytes);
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

type WitnessReplay = Extract<FailureFollowUpAction, { readonly kind: 'replay-witness'; }>;

function isRetainedWitness(entry: FailureFollowUp, action: WitnessReplay, artifact: RunInspectionArtifact): boolean {
    return artifact.availability === 'available' && isDeepStrictEqual(artifact.artifact.id, action.artifact) &&
        artifactsForAttempt([ artifact.artifact ], entry.workId, entry.attempt).length === 1;
}

async function canReplayArtifact(
    entry: FailureFollowUp,
    action: WitnessReplay,
    artifact: RunInspectionArtifact
): Promise<boolean> {
    const { payload } = artifact.artifact;
    if (payload.kind !== 'runtime-attachment' || payload.content.kind !== 'file') {
        return false;
    }
    const { content } = payload;
    return content.completion.kind === 'complete' && path.resolve(action.cwd, content.path) === action.path &&
        await isMatchingWitness(action.path, content.byteLength, entry);
}

async function canReplay(
    entry: FailureFollowUp,
    action: WitnessReplay,
    artifacts: readonly RunInspectionArtifact[]
): Promise<boolean> {
    const artifact = artifacts.find(function matchingArtifact(candidate) {
        return isRetainedWitness(entry, action, candidate);
    });
    return artifact !== undefined && await canReplayArtifact(entry, action, artifact);
}

async function canRun(action: FailureRerun | WitnessReplay): Promise<boolean> {
    const cwd = await readFileStats(action.cwd);
    return cwd?.isDirectory() === true && await availableFile(action.configPath);
}

async function validatedRerun(action: FailureRerun | null): Promise<FailureFollowUpAction> {
    return action !== null && await canRun(action) && await availableFile(action.file) ? action : unavailable;
}

async function currentAction(
    entry: FailureFollowUp,
    artifacts: readonly RunInspectionArtifact[]
): Promise<FailureFollowUpAction> {
    const { action } = entry;
    if (action.kind === 'unavailable') {
        return action;
    }
    if (action.kind === 'replay-witness') {
        return await canRun(action) && await canReplay(entry, action, artifacts)
            ? action
            : await validatedRerun(action.fallback);
    }
    return await validatedRerun(action);
}

export async function inspectFailureFollowUp(
    entries: readonly FailureFollowUp[],
    result: Pick<RunRecordResult, 'perTest'>,
    artifacts: readonly RunInspectionArtifact[]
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
                return { ...entry, action: await currentAction(entry, artifacts) };
            })
    );
}
