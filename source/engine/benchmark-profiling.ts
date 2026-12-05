import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import type { AttemptId, WorkId } from './identity.ts';

export const profileArtifactStorageLimitReason = 'Profile exceeded the remaining artifact storage limit.';

export type BenchmarkProfileKind = 'cpu' | 'heap';
export type BenchmarkProfilingRequest = {
    readonly kinds: NonEmptyReadonlyArray<BenchmarkProfileKind>;
};
export type BenchmarkProfileTarget = {
    readonly kind: 'node-child' | 'supervised-process' | 'worker';
    readonly pid: number;
    readonly threadId: number;
    readonly nodeVersion: string;
};
export type BenchmarkProfileWindow = {
    readonly elapsedMilliseconds: number;
    readonly limitMilliseconds: number;
};
type CapturedProfile = {
    readonly status: 'captured';
    readonly target: BenchmarkProfileTarget;
    readonly window: BenchmarkProfileWindow;
    readonly path: string;
};
type IncompleteProfile = {
    readonly status: 'incomplete';
    readonly target: BenchmarkProfileTarget;
    readonly window: BenchmarkProfileWindow;
    readonly reason: string;
    readonly path: string | null;
};
type UnavailableProfile = { readonly status: 'unavailable'; readonly reason: string; };
export type BenchmarkProfileOutcome = CapturedProfile | IncompleteProfile | UnavailableProfile;
export type BenchmarkProfileReport = {
    readonly version: 1;
    readonly profiles: readonly {
        readonly work: WorkId;
        readonly kind: BenchmarkProfileKind;
        readonly outcome: BenchmarkProfileOutcome;
    }[];
};
export type BenchmarkProfilePass = {
    readonly kind: BenchmarkProfileKind;
    readonly directory: string;
};

export type ProfileAttachment = {
    readonly work: WorkId;
    readonly attempt: AttemptId;
    readonly kind: BenchmarkProfileKind;
    readonly source: string;
};
export type RetainBenchmarkProfile = (profile: ProfileAttachment) => Promise<string>;
