import type { AttemptId, CaseId, RuntimeId, WorkId, WorkloadId } from './identity.ts';

export const runArtifactSubtypes = [
    'debug',
    'adapter',
    'attachment',
    'coverage',
    'hedged-conflict',
    'log-capture',
    'witness',
    'worker-crash',
    'process-exhaustion'
] as const;
type RunArtifactSubtype = typeof runArtifactSubtypes[number];

export type RunArtifactScope = {
    readonly activeCases: readonly CaseId[];
    readonly case: CaseId;
    readonly confidence: 'active-case' | 'concurrent-active';
    readonly kind: 'case';
} | {
    readonly kind: 'run';
};

type RunArtifactBaseId = {
    readonly familyVariant: WorkId['familyVariant'];
    readonly runtimes: readonly RuntimeId[];
    readonly sequence: number;
    readonly subtype: RunArtifactSubtype;
    readonly workload: WorkloadId | null;
};

export type CaseArtifactId = RunArtifactBaseId & {
    readonly attempt: AttemptId;
    readonly scope: Extract<RunArtifactScope, { readonly kind: 'case'; }>;
};

type RunScopedArtifactId = RunArtifactBaseId & {
    readonly attempt: null;
    readonly scope: { readonly kind: 'run'; };
};

export type RunArtifactId = CaseArtifactId | RunScopedArtifactId;
