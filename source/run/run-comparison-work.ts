import { workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import type { TestVerdict } from '../test-backbone/test-result.ts';
import type { RunComparisonWork, RunVerdictTransition, UnfinishedRunWork } from './run-comparison-types.ts';
import type { RunRecordResult } from './run-record-types.ts';
import { HistoryReadError } from './history-state-error.ts';

type RecordedTest = RunRecordResult['perTest'][number];
type WorkState = UnfinishedRunWork['after'];
type WorkGroups = { readonly [Group in keyof RunComparisonWork]: RunComparisonWork[Group][number][]; };

export type ComparableWork = {
    readonly planned: ReadonlyMap<string, WorkId>;
    readonly final: ReadonlyMap<string, RecordedTest>;
};

export function indexComparableWork(
    runId: string,
    identities: readonly WorkId[],
    result: RunRecordResult
): ComparableWork {
    const planned = new Map(identities.map(function plannedWork(work) {
        return [ workIdentityKey(work), work ] as const;
    }));
    const final = new Map<string, RecordedTest>();
    for (const test of result.perTest) {
        const key = workIdentityKey(test.workId);
        if (final.has(key)) {
            throw new HistoryReadError(
                `Cannot compare run ${runId}: duplicate final outcomes for ${key}.`,
                {},
                'corrupt'
            );
        }
        final.set(key, test);
    }
    return { planned, final };
}

const failureVerdicts: ReadonlySet<TestVerdict> = new Set([ 'fail', 'crashed', 'process-exhausted', 'runtime-policy' ]);

function workState(work: ComparableWork, key: string): WorkState {
    const test = work.final.get(key);
    if (test !== undefined) {
        return { kind: 'observed', observation: { verdict: test.verdict, outcome: test.outcome } };
    }
    return { kind: work.planned.has(key) ? 'unfinished' : 'unobserved' };
}

function recordTransition(groups: WorkGroups, transition: RunVerdictTransition): void {
    const { before, after } = transition;
    if (before.verdict === 'pass' && failureVerdicts.has(after.verdict)) {
        groups.newlyFailing.push(transition);
    } else if (after.verdict === 'pass' && failureVerdicts.has(before.verdict)) {
        groups.recovered.push(transition);
    } else if (before.verdict !== after.verdict) {
        groups.otherTransitions.push(transition);
    }
}

type ComparedWork = { readonly workId: WorkId; readonly before: WorkState; readonly after: WorkState; };

function isUnfinished(work: ComparedWork): work is UnfinishedRunWork {
    return work.before.kind === 'unfinished' || work.after.kind === 'unfinished';
}

function recordWork(groups: WorkGroups, work: ComparedWork): void {
    const { workId, before, after } = work;
    if (isUnfinished(work)) {
        groups.unfinished.push(work);
    } else if (before.kind === 'observed' && after.kind === 'observed') {
        recordTransition(groups, { workId, before: before.observation, after: after.observation });
    } else if (before.kind === 'observed') {
        groups.oneSided.push({ workId, side: 'before', observation: before.observation });
    } else if (after.kind === 'observed') {
        groups.oneSided.push({ workId, side: 'after', observation: after.observation });
    }
}

export function compareRecordedWork(before: ComparableWork, after: ComparableWork): RunComparisonWork {
    const identities = new Map([ ...before.planned, ...after.planned ]);
    for (const [ key, test ] of [ ...before.final, ...after.final ]) {
        identities.set(key, test.workId);
    }
    const groups: WorkGroups = { newlyFailing: [], recovered: [], otherTransitions: [], oneSided: [], unfinished: [] };
    const ordered = Array.from(identities).toSorted(function byKey([ left ], [ right ]) {
        const order = left.localeCompare(right, 'en');
        return order === 0 ? Number(left > right) - Number(left < right) : order;
    });
    for (const [ key, workId ] of ordered) {
        recordWork(groups, { workId, before: workState(before, key), after: workState(after, key) });
    }
    return groups;
}
