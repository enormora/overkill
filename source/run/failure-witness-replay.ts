import path from 'node:path';
import { caseIdentityKey, workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import { artifactsForAttempt } from '../engine/run-artifact.ts';
import type { RunResult, FailureFollowUpAction } from '../engine/run-result.ts';
import type { WitnessFile } from '../test-backbone/witness-file.ts';
import type { CollectedRunCaseEntry } from './collected-run-plan.ts';
import { mayRenderOperand, type InvocationContext } from './failure-rerun.ts';
import { readFollowUpWitness, type FollowUpFiles } from './follow-up-files.ts';
import { assertWitnessSelection } from './replay-planning.ts';
import type { CollectedRunPlan } from './run-types.ts';

type WitnessAction = Pick<
    Extract<FailureFollowUpAction, { readonly kind: 'replay-witness'; }>,
    'artifact' | 'configPath' | 'cwd' | 'diagnosticVolume' | 'kind' | 'path' | 'profile'
>;
type CompletedTest = RunResult['perTest'][number];
type Artifact = RunResult['artifacts'][number];

function witnessTarget(
    plan: CollectedRunPlan,
    cases: readonly CollectedRunCaseEntry[],
    work: WorkId,
    witness: WitnessFile
): boolean {
    const key = workIdentityKey(work);
    const witnessKey = witness.kind === 'property'
        ? workIdentityKey({ case: witness.case, runtimes: witness.runtimes, workload: null, familyVariant: null })
        : null;
    const selected = cases.filter(function matches(entry) {
        return witnessKey === null
            ? caseIdentityKey(entry.id) === caseIdentityKey(witness.case)
            : workIdentityKey(entry.workId) === witnessKey;
    });
    const [ target ] = selected;
    if (target === undefined || selected.length !== 1 || workIdentityKey(target.workId) !== key) {
        return false;
    }
    assertWitnessSelection({ ...plan, files: [ { file: target.file, cases: [ target.testCase ] } ] }, witness);
    return true;
}

type ReplayCollection = {
    readonly plan: CollectedRunPlan;
    readonly cases: readonly CollectedRunCaseEntry[];
    readonly projectRoot: string;
    readonly files: FollowUpFiles;
};

type ReplayTarget = ReplayCollection & { readonly work: WorkId; };

function isProjectRelativeSource(file: string | null): file is string {
    return file !== null && !path.isAbsolute(file) && !file.split(/[\\/]/u).includes('..');
}

async function matchesReplayTarget(file: string, bytes: number, target: ReplayTarget): Promise<boolean> {
    const witness = await readFollowUpWitness(target.files, file, bytes);
    if (witness === null) {
        return false;
    }
    const source = witness.case.file;
    if (!isProjectRelativeSource(source)) {
        return false;
    }
    const sourceInfo = await target.files.stat(path.resolve(target.projectRoot, source));
    return sourceInfo?.isFile() === true && witnessTarget(target.plan, target.cases, target.work, witness);
}

async function canReplay(file: string, bytes: number, target: ReplayTarget): Promise<boolean> {
    try {
        return await matchesReplayTarget(file, bytes, target);
    } catch {
        return false;
    }
}

type WitnessContent = Extract<
    Extract<Artifact['payload'], { readonly kind: 'runtime-attachment'; }>['content'],
    { readonly kind: 'file'; }
>;

function retainedWitnessContent(artifact: Artifact): WitnessContent | null {
    if (artifact.id.subtype !== 'witness' || artifact.payload.kind !== 'runtime-attachment') {
        return null;
    }
    const { content } = artifact.payload;
    return content.kind === 'file' && content.completion.kind === 'complete' ? content : null;
}

async function witnessAction(
    context: InvocationContext,
    target: ReplayTarget,
    artifact: Artifact
): Promise<WitnessAction | null> {
    const content = retainedWitnessContent(artifact);
    if (content === null) {
        return null;
    }
    const file = path.resolve(target.projectRoot, content.path);
    if (!mayRenderOperand(file) || !await canReplay(file, content.byteLength, target)) {
        return null;
    }
    return { ...context, cwd: target.projectRoot, kind: 'replay-witness', artifact: artifact.id, path: file };
}

export async function selectWitnessReplay(
    context: InvocationContext,
    target: ReplayCollection,
    artifacts: RunResult['artifacts'],
    test: CompletedTest
): Promise<WitnessAction | null> {
    const { attempt } = test.attempts.at(-1) ?? test.attempts[0];
    for (const artifact of artifactsForAttempt(artifacts, test.workId, attempt)) {
        const action = await witnessAction(context, { ...target, work: test.workId }, artifact);
        if (action !== null) {
            return action;
        }
    }
    return null;
}
