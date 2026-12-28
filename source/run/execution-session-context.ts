import { AsyncLocalStorage } from 'node:async_hooks';
import type { JsonValue } from 'type-fest';
import type { WorkId } from '../test-backbone/identity.ts';
import type { SnapshotRun } from './snapshot-wire.ts';
import type { RunExecutionLifecycleReference } from './run-request-types.ts';

export type RunExecutionTransport = {
    readonly lifecycle: RunExecutionLifecycleReference;
    readonly data: JsonValue;
};

const execution = new AsyncLocalStorage<RunExecutionTransport>();
export const currentExecutionSession = function (): RunExecutionTransport | null {
    return execution.getStore() ?? null;
};
export async function withExecutionSession<Value>(
    transport: RunExecutionTransport,
    run: () => Promise<Value>
): Promise<Value> {
    return await execution.run(transport, run);
}

export type SnapshotExecution = {
    readonly wire: SnapshotRun;
    readonly runAttempt: <Value>(work: WorkId, run: () => Promise<Value>) => Promise<Value>;
};

const runs = new AsyncLocalStorage<SnapshotExecution>();

export function currentSnapshotRun(): SnapshotRun | null {
    return runs.getStore()?.wire ?? null;
}

export async function runWithSnapshotRun<Value>(
    snapshot: SnapshotExecution,
    run: () => Promise<Value>
): Promise<Value> {
    return await runs.run(snapshot, run);
}

export async function runSnapshotAttempt<Value>(work: WorkId, run: () => Promise<Value>): Promise<Value> {
    const snapshot = runs.getStore();
    return snapshot === undefined ? await run() : await snapshot.runAttempt(work, run);
}
