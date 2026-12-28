import { AsyncLocalStorage } from 'node:async_hooks';
import type { WitnessFile } from '../test-backbone/witness-file.ts';
import type { ReplayRunRecord } from './replay-record-types.ts';

export type ReplayExecution = {
    readonly kind: 'record';
    readonly record: ReplayRunRecord;
} | {
    readonly kind: 'witness';
    readonly witness: WitnessFile;
    readonly sourceRunId: string | null;
    readonly moduleGraph: 'current' | 'fresh';
};
type ReplayInvocation = { readonly execution: ReplayExecution; readonly signal: Readonly<AbortSignal> | null; };
const replayContext = new AsyncLocalStorage<ReplayInvocation>();
export function currentReplay(): ReplayExecution | null {
    return replayContext.getStore()?.execution ?? null;
}
export function currentReplayWitness(): WitnessFile | null {
    const replay = currentReplay();
    if (replay === null) {
        return null;
    }
    return replay.kind === 'witness' ? replay.witness : replay.record.replayWitness;
}
export async function withReplay<Value>(
    replay: ReplayExecution,
    signal: Readonly<AbortSignal> | null,
    execute: () => Promise<Value>
): Promise<Value> {
    return await replayContext.run({ execution: replay, signal }, execute);
}

export function currentReplaySignal(): Readonly<AbortSignal> | null {
    return replayContext.getStore()?.signal ?? null;
}

export function replaySource(): string | null {
    const replay = currentReplay();
    return replay?.kind === 'record' ? replay.record.id : replay?.sourceRunId ?? null;
}
