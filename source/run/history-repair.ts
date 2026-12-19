import path from 'node:path';
import type { HistoryOptions, HistoryRepairResult } from './history-types.ts';
import { emptyCompactHistory, ingestCompactRecord, retainCompactHistory } from './compact-history.ts';
import { compactHistorySchema, type CompactHistory } from './compact-history-schema.ts';
import { decodeHistoryIndex } from './history-storage.ts';
import { attributeUnknownHistory } from './legacy-compact-history.ts';
import { recordedCheckout } from './history-outcome-sources.ts';
import { historyRecordSchema, type HistoryRecord } from './history-record.ts';
import {
    historyStateError,
    assertSupportedHistoryVersion
} from './history-state-error.ts';
import type { HistoryStorage } from './history-storage-types.ts';

type RepairContext = {
    readonly directory: string;
    readonly policy: HistoryOptions['config']['history'];
    readonly mode: 'automatic' | 'explicit';
    readonly now: string;
};
type RepairPart<T> = { readonly value: T; readonly dataLoss: boolean; readonly diagnostics: readonly string[]; };
type RepairState = {
    readonly index: CompactHistory;
    readonly rebuiltRunCount: number;
    readonly checkoutEvidence: ReadonlyMap<string, string>;
    readonly rememberCheckout: (id: string, checkout: string) => void;
    readonly dataLoss: boolean;
    readonly diagnostics: readonly string[];
};
const automaticRepairBudgetMilliseconds = 2000;

type RepairDeadline = { readonly expiresAtMilliseconds: number; readonly now: () => number; };
function assertBudget(deadline: RepairDeadline): void {
    if (deadline.now() > deadline.expiresAtMilliseconds) {
        throw historyStateError('Automatic history repair exceeded its two-second budget.');
    }
}

async function recoverIndex(store: HistoryStorage, context: RepairContext): Promise<RepairPart<CompactHistory>> {
    const source = await store.read(path.join(context.directory, 'history', 'index.json'));
    if (source === null) {
        return { value: emptyCompactHistory(context.now), dataLoss: false, diagnostics: [] };
    }
    assertSupportedHistoryVersion(source, compactHistorySchema.shape.version.value);
    try {
        return { value: decodeHistoryIndex(source), dataLoss: false, diagnostics: [] };
    } catch (error: unknown) {
        if (context.mode === 'automatic') {
            throw historyStateError(error);
        }
        return {
            value: emptyCompactHistory(context.now),
            dataLoss: true,
            diagnostics: [
                'Unreadable compact history was rebuilt. Pruned summaries, observations, and counters may be lost.'
            ]
        };
    }
}

async function repairState(store: HistoryStorage, context: RepairContext): Promise<RepairState> {
    const index = await recoverIndex(store, context);
    const checkoutEvidence = new Map<string, string>();
    return {
        index: index.value,
        rebuiltRunCount: 0,
        checkoutEvidence,
        rememberCheckout(id, checkout) {
            checkoutEvidence.set(id, checkout);
        },
        dataLoss: index.dataLoss,
        diagnostics: index.diagnostics
    };
}

function missingRecordFamily(state: RepairState, record: HistoryRecord, context: RepairContext): RepairState {
    if (context.mode === 'automatic') {
        throw historyStateError(`Cannot recover test family for ${record.id}.`);
    }
    return {
        ...state,
        index: ingestCompactRecord(state.index, record, { ...context, testFamily: null }),
        dataLoss: true,
        diagnostics: [
            ...state.diagnostics,
            `Unresolved record ${record.id} has no recoverable test family; its summary could not be restored.`
        ]
    };
}

function recoverRecord(state: RepairState, record: HistoryRecord, context: RepairContext): RepairState {
    const previous = state.index.summaries.find(function matchingRun(value) {
        return value.id === record.id;
    });
    const testFamily = record.facts?.execution.testFamily ?? previous?.testFamily;
    if (testFamily === undefined) {
        return missingRecordFamily(state, record, context);
    }
    return { ...state, index: ingestCompactRecord(state.index, record, { ...context, testFamily }) };
}

async function rebuildRecord(
    store: HistoryStorage,
    context: RepairContext,
    state: RepairState,
    recordPath: string
): Promise<RepairState> {
    const source = await store.read(recordPath);
    if (source === null) {
        throw historyStateError(`Record disappeared during repair: ${recordPath}`);
    }
    const record = historyRecordSchema.parse(JSON.parse(source));
    const checkout = recordedCheckout(record);
    if (checkout !== null && record.status === 'completed' && !record.request.recordForMerge) {
        state.rememberCheckout(record.id, checkout);
    }
    return record.request.recordForMerge
        ? state
        : recoverRecord({ ...state, rebuiltRunCount: state.rebuiltRunCount + 1 }, record, context);
}

async function rebuildRecords(
    store: HistoryStorage,
    context: RepairContext,
    paths: readonly string[],
    deadline: RepairDeadline
): Promise<RepairState> {
    let state = await repairState(store, context);
    for (const recordPath of paths) {
        assertBudget(deadline);
        state = await rebuildRecord(store, context, state, recordPath);
    }
    if (context.mode === 'automatic' && state.rebuiltRunCount === 0 && state.index.summaries.length === 0) {
        throw historyStateError('Retained records are insufficient for automatic repair.');
    }
    return state;
}

type RepairPublication = { readonly paths: readonly string[]; readonly deadline: RepairDeadline; };

async function publishRepair(
    store: HistoryStorage,
    context: RepairContext,
    state: RepairState,
    publication: RepairPublication
): Promise<void> {
    const { paths, deadline } = publication;
    const available = new Set(paths);
    const index = retainCompactHistory(
        {
            ...attributeUnknownHistory(state.index, state.checkoutEvidence),
            summaries: state
                .index
                .summaries
                .map(function replayAvailability(summary) {
                    return {
                        ...summary,
                        replayable: summary.replayable &&
                            available.has(path.join(context.directory, 'runs', `${summary.id}.json`))
                    };
                })
        },
        context.policy,
        context.now
    );
    const validIndex = compactHistorySchema.parse(index);
    assertBudget(deadline);
    await store.write(path.join(context.directory, 'history', 'index.json'), JSON.stringify(validIndex));
}

export type HistoryRepair = (store: HistoryStorage, context: RepairContext) => Promise<HistoryRepairResult>;
export function createHistoryRepair(now: () => number): HistoryRepair {
    return async function repairHistory(store, context) {
        try {
            return await store.withLock(async function rebuildRetainedHistory() {
                const deadline: RepairDeadline = {
                    expiresAtMilliseconds: context.mode === 'automatic'
                        ? now() + automaticRepairBudgetMilliseconds
                        : Number.POSITIVE_INFINITY,
                    now
                };
                const listed = await store.list(path.join(context.directory, 'runs'));
                const paths = listed.toSorted(function alphabetical(left, right) {
                    return left.localeCompare(right);
                });
                const state = await rebuildRecords(store, context, paths, deadline);
                assertBudget(deadline);
                await publishRepair(store, context, state, { paths, deadline });
                return {
                    rebuiltRunCount: state.rebuiltRunCount,
                    diagnostics: state.diagnostics,
                    dataLoss: state.dataLoss
                };
            });
        } catch (error: unknown) {
            throw historyStateError(error);
        }
    };
}
export const repairHistory = createHistoryRepair(performance.now.bind(performance));
