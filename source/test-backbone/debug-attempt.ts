import type { AssertionNode } from '../assertion-protocol/assertion-node.ts';
import type { SerializedValue } from '../compare/serialized-value-shape.ts';
import { ambientValue } from '../platform/platform.ts';
import type { WorkId } from './identity.ts';
import type { DebugRecordingProvider, TestDebugPayload, TestDebugScope, TimelineEntry } from './test-debug.ts';

export type DebugModuleObservation = TestDebugPayload['moduleLoads'][number];
type DebugBodyCompletion = { readonly kind: 'rejection'; readonly reason: unknown; } | { readonly kind: 'returned'; };
export type DebugTraceSnapshot = {
    readonly origin: bigint;
    readonly timeline: readonly TimelineEntry[];
    readonly moduleLoads: readonly DebugModuleObservation[];
    readonly overlappingWork: readonly WorkId[];
    readonly asserts: number;
    readonly requires: number;
    readonly declared: number | null;
    readonly dropped: number;
};
export type DebugAttempt = {
    readonly work: WorkId;
    readonly isOpen: () => boolean;
    readonly bodyOrigin: () => bigint | null;
    readonly close: () => void;
    readonly onCheckpoint: (notify: () => void) => void;
    readonly snapshot: () => DebugTraceSnapshot;
    readonly record: (kind: TimelineEntry['kind'], declared: number | null) => void;
    readonly assertion: (assertion: AssertionNode) => void;
    readonly completeBody: (completion: DebugBodyCompletion) => void;
    readonly module: (observation: DebugModuleObservation) => void;
    readonly includeRecording: (provider: DebugRecordingProvider) => void;
    readonly recordingProviders: () => readonly DebugRecordingProvider[];
    readonly overlap: (work: WorkId) => void;
    readonly retainValue: (value: unknown) => SerializedValue | null;
    readonly drop: (count: number) => void;
};

const activeAttempt = ambientValue<DebugAttempt>(Symbol('debug attempt'), 'attempt');

export function currentDebugAttempt(): DebugAttempt | null {
    return activeAttempt.read() ?? null;
}

export function withDebugRecording<Result>(attempt: DebugAttempt, operation: () => Result): Result {
    return activeAttempt.runWith(attempt, operation);
}

export function recordDebugEntry(kind: TimelineEntry['kind'], declared: number | null): void {
    activeAttempt.read()?.record(kind, declared);
}
const inactiveScope: TestDebugScope = {
    includeRecording() {
        return undefined;
    }
};
export function currentTestDebugScope(): TestDebugScope {
    const attempt = activeAttempt.read();
    return attempt === undefined ? inactiveScope : { includeRecording: attempt.includeRecording };
}
export function debugBodyStarted(): void {
    recordDebugEntry('body-start', null);
}
type ObservedBodyCompletion = { readonly kind: 'interrupted' | 'returned'; } | {
    readonly kind: 'threw';
    readonly error: unknown;
};
export function debugBodyCompleted(completion: ObservedBodyCompletion): void {
    if (completion.kind === 'returned') {
        activeAttempt.read()?.completeBody({ kind: 'returned' });
        return;
    }
    const reason = completion.kind === 'threw'
        ? completion.error
        : new Error('Test body interrupted before completion.');
    activeAttempt.read()?.completeBody({ kind: 'rejection', reason });
}
export function recordDebugAssertion(assertion: AssertionNode): void {
    activeAttempt.read()?.assertion(assertion);
}
