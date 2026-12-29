import { workIdentityKey } from '../test-backbone/identity.ts';
import type { PerTestResult, TestVerdict } from '../test-backbone/test-result.ts';
import type { RunCompletionState, RunResult } from './run-result.ts';

type VerdictCounts = Readonly<Record<TestVerdict, number>>;
export type EvidenceOmission = 'capture' | 'rendering' | 'serialization' | 'storage';
export type CompletionEvidence = {
    readonly detail: 'available' | 'not-recorded' | 'pruned' | 'unavailable' | null;
    readonly omissions: readonly EvidenceOmission[];
};
export type CompletionReceipt = {
    readonly selected: number | null;
    readonly completed: number | null;
    readonly unfinished: number | null;
    readonly verdicts: VerdictCounts | null;
    readonly execution: RunCompletionState;
    readonly resultStatus: RunResult['status'] | null;
    readonly runnerErrors: number | null;
    readonly evidence: CompletionEvidence;
};
type FinalWork = Pick<PerTestResult, 'verdict' | 'workId'>;
type Selection = number | readonly FinalWork['workId'][] | null;
export type CompletionFacts = {
    readonly selection: Selection;
    readonly finalWork: readonly FinalWork[] | null;
    readonly execution: RunCompletionState;
    readonly resultStatus: CompletionReceipt['resultStatus'];
    readonly runnerErrors: number | null;
    readonly evidence: CompletionEvidence;
};

function uniqueSelection(selection: Selection): ReadonlySet<string> | null {
    return typeof selection === 'number' || selection === null ? null : new Set(selection.map(workIdentityKey));
}

function collectFinalVerdicts(
    work: readonly FinalWork[],
    selected: ReadonlySet<string> | null
): ReadonlyMap<string, TestVerdict> | null {
    const verdicts = new Map<string, TestVerdict>();
    for (const entry of work) {
        const key = workIdentityKey(entry.workId);
        if (selected?.has(key) === false) {
            return null;
        }
        const previous = verdicts.get(key);
        if (previous !== undefined && previous !== entry.verdict) {
            return null;
        }
        verdicts.set(key, entry.verdict);
    }
    return verdicts;
}

function countFinalWork(verdicts: ReadonlyMap<string, TestVerdict> | null): VerdictCounts | null {
    if (verdicts === null) {
        return null;
    }
    const counts = {
        pass: 0,
        fail: 0,
        skip: 0,
        inconclusive: 0,
        crashed: 0,
        'process-exhausted': 0,
        'runtime-policy': 0
    };
    for (const verdict of verdicts.values()) {
        counts[verdict] += 1;
    }
    return counts;
}

function countUnfinished(selected: number | null, completed: number | null): number | null {
    return selected === null || completed === null || completed > selected ? null : selected - completed;
}

export function projectCompletionReceipt(facts: CompletionFacts): CompletionReceipt {
    const identities = uniqueSelection(facts.selection);
    const selected = typeof facts.selection === 'number' ? facts.selection : identities?.size ?? null;
    const finalVerdicts = facts.finalWork === null ? null : collectFinalVerdicts(facts.finalWork, identities);
    const verdicts = countFinalWork(finalVerdicts);
    const completed = verdicts === null ? null : Object.values(verdicts).reduce(function sum(total, count) {
        return total + count;
    }, 0);
    return {
        selected,
        completed,
        unfinished: countUnfinished(selected, completed),
        verdicts,
        execution: facts.execution,
        resultStatus: facts.resultStatus,
        runnerErrors: facts.runnerErrors,
        evidence: facts.evidence
    };
}
