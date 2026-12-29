import { type WorkId, workIdentityKey } from '../test-backbone/identity.ts';
import type {
    HistoryInspectionQuery,
    RunInspectionEntry,
    RunInspectionOwner,
    RunInspectionSection
} from './run-inspection-types.ts';

export type WorkOwner = Extract<RunInspectionOwner, { readonly kind: 'work'; }>;
export const runOwner = { kind: 'run' } as const;

export type InspectionCandidate = {
    readonly section: RunInspectionSection;
    readonly key: string | null;
    readonly preview: (() => readonly string[]) | null;
    readonly read: () => RunInspectionEntry;
    readonly resolve: (() => Promise<RunInspectionEntry>) | null;
};

export function describeEntry(section: RunInspectionSection, entry: RunInspectionEntry): InspectionCandidate {
    const key: unknown = Reflect.get(entry, 'key');
    return {
        section,
        key: typeof key === 'string' ? key : null,
        preview: null,
        read() {
            return entry;
        },
        resolve: null
    };
}

export function assignWorkOwner(work: WorkId, attempt: number | null): WorkOwner {
    return { kind: 'work', work, attempt };
}

export function identifyOwner(owner: WorkOwner): string {
    return JSON.stringify([ workIdentityKey(owner.work), owner.attempt ]);
}

export function hasSelection(query: HistoryInspectionQuery): boolean {
    return query.work.length + query.attempts.length + query.failures.length > 0;
}

function matchesAttempt(attempt: number | null, attempts: readonly number[]): boolean {
    return attempts.length === 0 || attempt !== null && attempts.includes(attempt);
}

export function matchesOwner(owner: RunInspectionOwner, query: HistoryInspectionQuery): boolean {
    if (owner.kind === 'run') {
        return true;
    }
    const workMatches = query.work.length === 0 ||
        owner.kind === 'work' && query.work.includes(workIdentityKey(owner.work));
    return workMatches && matchesAttempt(owner.attempt, query.attempts);
}

export function matchesFailureOwner(owner: RunInspectionOwner, owners: ReadonlySet<string>): boolean {
    return owner.kind === 'work' && owners.has(identifyOwner(owner));
}

export function usesDiagnosticPreview(query: HistoryInspectionQuery): boolean {
    return query.sections.length === 0 && query.failures.length === 0;
}
