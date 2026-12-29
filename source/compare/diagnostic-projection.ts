import { utf8ByteLength } from '../utf8-byte-length.ts';
import { previewDiagnosticText } from './diagnostic-text.ts';
import type { SerializationBudget, SerializationTruncation, SerializedValue } from './serialized-value-shape.ts';

export const maximumDiagnosticEntries = 4096;
export const maximumDiagnosticDepth = 64;
export const maximumSerializationBudget: SerializationBudget = Object.freeze({
    arrayEntries: maximumDiagnosticEntries,
    depth: maximumDiagnosticDepth,
    objectEntries: maximumDiagnosticEntries,
    operandBytes: 4_194_304,
    stringBytes: 65_536,
    visitedNodes: 16_384
});
const maximumEscapeWidth = 6;
const quoteBytes = 2;

export const diagnosticNodeBytes = 96;
export const diagnosticEntryBytes = 40;

type Cost = { readonly bytes: number; readonly steps: number; };
export type DiagnosticText = { readonly text: string; readonly truncation: SerializationTruncation | null; };
export type DiagnosticLedger = {
    readonly budget: SerializationBudget;
    readonly remaining: () => Cost;
    readonly exhausted: () => SerializationTruncation | null;
    readonly admit: (cost: Cost) => boolean;
    readonly spend: (cost: Cost) => boolean;
};
export type DiagnosticField = {
    readonly key: string;
    readonly fields: () => readonly DiagnosticField[];
};
export type DiagnosticSelection = { readonly depth: number; readonly fields: readonly DiagnosticField[]; };
export type DiagnosticVisitor = (value: unknown, selection: DiagnosticSelection) => SerializedValue;

function boundedLimit(value: number, ceiling: number): number {
    return Number.isSafeInteger(value) ? Math.max(0, Math.min(value, ceiling)) : ceiling;
}

function resolveBudget(budget: SerializationBudget): SerializationBudget {
    return {
        arrayEntries: boundedLimit(budget.arrayEntries, maximumSerializationBudget.arrayEntries),
        depth: boundedLimit(budget.depth, maximumSerializationBudget.depth),
        objectEntries: boundedLimit(budget.objectEntries, maximumSerializationBudget.objectEntries),
        operandBytes: boundedLimit(budget.operandBytes, maximumSerializationBudget.operandBytes),
        stringBytes: boundedLimit(budget.stringBytes, maximumSerializationBudget.stringBytes),
        visitedNodes: boundedLimit(budget.visitedNodes, maximumSerializationBudget.visitedNodes)
    };
}

export function createDiagnosticLedger(request: SerializationBudget): DiagnosticLedger {
    const budget = resolveBudget(request);
    let remaining = { bytes: budget.operandBytes, steps: budget.visitedNodes };
    let exhausted: SerializationTruncation | null = null;

    function admit(cost: Cost): boolean {
        if (exhausted !== null) {
            return false;
        }
        if (cost.steps > remaining.steps) {
            exhausted = { reason: 'visited-nodes', budget: budget.visitedNodes };
        } else if (cost.bytes > remaining.bytes) {
            exhausted = { reason: 'serialized-bytes', budget: budget.operandBytes };
        }
        return exhausted === null;
    }

    return {
        budget,
        remaining() {
            return remaining;
        },
        exhausted() {
            return exhausted;
        },
        admit,
        spend(cost) {
            if (!admit(cost)) {
                return false;
            }
            remaining = { bytes: remaining.bytes - cost.bytes, steps: remaining.steps - cost.steps };
            return true;
        }
    };
}

export function projectDiagnosticText(input: string, ledger: DiagnosticLedger): DiagnosticText {
    const room = Math.floor(ledger.remaining().bytes / maximumEscapeWidth);
    const limit = Math.min(ledger.budget.stringBytes, room);
    const preview = previewDiagnosticText(input, limit);
    const encodedBytes = utf8ByteLength(JSON.stringify(preview.text)) - quoteBytes;
    ledger.spend({ bytes: encodedBytes, steps: 0 });
    const reason = room < ledger.budget.stringBytes ? 'serialized-bytes' : 'string-bytes';
    return { text: preview.text, truncation: preview.truncated ? { reason, budget: limit } : null };
}

export function omitDiagnosticValue(reason: string): SerializedValue {
    return { kind: 'unavailable', reason: `serialization omitted: ${reason}` };
}

export function readOwnDiagnosticValue(value: unknown, key: PropertyKey): unknown {
    if (value === null || typeof value !== 'object' && typeof value !== 'function') {
        return undefined;
    }
    return Object.getOwnPropertyDescriptor(value, key)?.value;
}

export function fixedDiagnosticField(key: string, fields: readonly DiagnosticField[]): DiagnosticField {
    return {
        key,
        fields() {
            return fields;
        }
    };
}
