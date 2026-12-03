import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { caseIdentityKey, workIdentityKey, type WorkId } from '../engine/identity.ts';
import { artifactsForAttempt } from '../engine/run-artifact.ts';
import type { FailureFollowUpAction, RunResult } from '../engine/run-result.ts';
import { parseWitnessFile, type WitnessFile } from '../engine/witness-file.ts';
import type { CollectedRunCaseEntry } from './collected-run-plan.ts';
import { mayRenderOperand, type InvocationContext } from './failure-rerun.ts';
import { assertWitnessSelection } from './replay-context.ts';
import type { CollectedRunPlan } from './run-types.ts';

type WitnessAction = Pick<
    Extract<FailureFollowUpAction, { readonly kind: 'replay-witness'; }>,
    'artifact' | 'configPath' | 'cwd' | 'kind' | 'path' | 'profile'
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
    if (selected.length !== 1 || target === undefined || workIdentityKey(target.workId) !== key) {
        return false;
    }
    assertWitnessSelection({ ...plan, files: [ { file: target.file, cases: [ target.testCase ] } ] }, witness);
    return true;
}

type ReplayCollection = {
    readonly plan: CollectedRunPlan;
    readonly cases: readonly CollectedRunCaseEntry[];
    readonly projectRoot: string;
};

type ReplayTarget = ReplayCollection & { readonly work: WorkId; };

async function readWitness(file: string, bytes: number): Promise<WitnessFile | null> {
    const info = await stat(file);
    if (!info.isFile() || info.size !== bytes) {
        return null;
    }
    return parseWitnessFile(JSON.parse(await readFile(file, 'utf8')) as unknown);
}

async function matchesReplayTarget(file: string, bytes: number, target: ReplayTarget): Promise<boolean> {
    const witness = await readWitness(file, bytes);
    if (witness === null) {
        return false;
    }
    const source = witness.case.file;
    if (source === null || path.isAbsolute(source) || source.split(/[\\/]/u).includes('..')) {
        return false;
    }
    const sourceInfo = await stat(path.resolve(target.projectRoot, source));
    return sourceInfo.isFile() && witnessTarget(target.plan, target.cases, target.work, witness);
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
