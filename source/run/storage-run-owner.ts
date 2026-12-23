import { replaySource } from './replay-context.ts';
import { currentEvidenceWriter } from './storage-identity.ts';
import type { EvidenceWriter, RunBudget, StorageLedger } from './storage-ledger.ts';

type StorageOwner = StorageLedger['owners'][string];

export function assertStorageWriter(ledger: StorageLedger, run: string | null, writer: EvidenceWriter): void {
    const current = run === null ? undefined : ledger.owners[`run:${run}`];
    if (current !== undefined && (current.host !== writer.host || current.pid !== writer.pid)) {
        throw new Error(`Evidence is owned by another writer: ${run}`);
    }
}

function pinnedSources(pins: StorageOwner['pins'], source: string | null): StorageOwner['pins'] {
    return source === null || pins.includes(source) ? pins : [ ...pins, source ];
}

export function retainStorageOwner(
    ledger: StorageLedger,
    run: string,
    writer: EvidenceWriter,
    source: string | null
): StorageLedger {
    const key = `run:${run}`;
    assertStorageWriter(ledger, run, writer);
    const retained: StorageOwner = ledger.owners[key] ?? { ...writer, pins: [] };
    const owner = { ...retained, pins: pinnedSources(retained.pins, source) };
    return { ...ledger, owners: { ...ledger.owners, [key]: owner } };
}

export function retainCurrentRun(ledger: StorageLedger, run: string): StorageLedger {
    return retainStorageOwner(ledger, run, currentEvidenceWriter(), replaySource());
}

function withRunBudget(owner: StorageOwner, runBudget: RunBudget): StorageOwner {
    const { runBudget: _previous, ...policyOwner } = owner;
    return runBudget === 'exempt' ? { ...policyOwner, runBudget } : policyOwner;
}

export function assignRunBudget(ledger: StorageLedger, run: string, runBudget: RunBudget): StorageLedger {
    const key = `run:${run}`;
    const owner = ledger.owners[key];
    return owner === undefined
        ? ledger
        : { ...ledger, owners: { ...ledger.owners, [key]: withRunBudget(owner, runBudget) } };
}
