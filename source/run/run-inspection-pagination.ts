import { encodeInspectionCursor, type InspectionCursor, rejectInspectionRequest } from './run-inspection-cursor.ts';
import type { InspectionHeader } from './run-inspection-evidence.ts';
import { renderInspectionEntry, renderInspectionMetadata } from './run-inspection-page-rendering.ts';
import type { InspectionCandidate } from './run-inspection-selection.ts';
import type { HistoryInspectionQuery, RunInspection, RunInspectionEntry } from './run-inspection-types.ts';

type ReadablePage = Exclude<RunInspection, { readonly kind: 'unavailable'; }>;
export type RenderedInspection = { readonly page: RunInspection; readonly lines: readonly string[]; };

export type Pagination = {
    readonly header: InspectionHeader;
    readonly cursor: InspectionCursor;
    readonly candidates: readonly InspectionCandidate[];
    readonly budget: Pick<HistoryInspectionQuery, 'limit' | 'maxBytes'>;
};
type Item = { readonly entry: RunInspectionEntry; readonly lines: readonly string[]; };
type Capacity = { readonly json: number; readonly rendered: number; };

function outputBytes(lines: readonly string[]): number {
    return lines.reduce(function countBytes(bytes, line) {
        return bytes + Buffer.byteLength(line) + (line.endsWith('\n') ? 0 : 1);
    }, 0);
}

function structuredBytes(value: unknown): number {
    return Buffer.byteLength(JSON.stringify(value));
}

function describePage(input: Pagination, entries: readonly RunInspectionEntry[], end: number): ReadablePage {
    const omittedMatches = input.candidates.length - end;
    const nextCursor = omittedMatches > 0 ? encodeInspectionCursor({ ...input.cursor, offset: end }) : null;
    return { ...input.header, entries, omittedMatches, nextCursor };
}

function measureCapacity(input: Pagination, items: readonly Item[], next: number, entry: RunInspectionEntry): Capacity {
    const page = describePage(
        input,
        items.map(function projectEntry(item) {
            return item.entry;
        }),
        next
    );
    const jsonBytes = structuredBytes(page) + (items.length === 0 ? 0 : 1);
    const metadataBytes = outputBytes(renderInspectionMetadata({ ...page, entries: [ entry ] }));
    const entryBytes = items.reduce(function countRendered(bytes, item) {
        return bytes + outputBytes(item.lines);
    }, 0);
    return { json: input.budget.maxBytes - jsonBytes, rendered: input.budget.maxBytes - metadataBytes - entryBytes };
}

function fitEntry(entry: RunInspectionEntry, preview: InspectionCandidate['preview'], capacity: Capacity): Item | null {
    if (structuredBytes(entry) > capacity.json) {
        return null;
    }
    const lines = renderInspectionEntry(entry, preview);
    return outputBytes(lines) > capacity.rendered ? null : { entry, lines };
}

async function fitCandidate(
    candidate: InspectionCandidate,
    entry: RunInspectionEntry,
    capacity: Capacity
): Promise<Item | null> {
    const item = fitEntry(entry, candidate.preview, capacity);
    if (item === null || candidate.resolve === null) {
        return item;
    }
    return fitEntry(await candidate.resolve(), candidate.preview, capacity);
}

function omitOversized(candidate: InspectionCandidate, capacity: Capacity): Item {
    const item = fitEntry(
        { kind: 'response-truncated', section: candidate.section, key: candidate.key },
        null,
        capacity
    );
    return item ??
        rejectInspectionRequest('The inspection byte limit cannot fit an advancing page. Increase --max-bytes.');
}

async function collectPageItems(input: Pagination): Promise<readonly Item[]> {
    const items: Item[] = [];
    const candidates = input.candidates.slice(input.cursor.offset, input.cursor.offset + input.budget.limit);
    for (const candidate of candidates) {
        const entry = candidate.read();
        const capacity = measureCapacity(input, items, input.cursor.offset + items.length + 1, entry);
        const item = await fitCandidate(candidate, entry, capacity);
        if (item === null && items.length > 0) {
            break;
        }
        items.push(item ?? omitOversized(candidate, capacity));
    }
    return items;
}

function renderPage(input: Pagination, items: readonly Item[]): RenderedInspection {
    const entries = items.map(function projectEntry(item) {
        return item.entry;
    });
    const page = describePage(input, entries, input.cursor.offset + entries.length);
    const lines = [
        ...renderInspectionMetadata(page),
        ...items.flatMap(function projectLines(item) {
            return item.lines;
        })
    ];
    if (structuredBytes(page) > input.budget.maxBytes || outputBytes(lines) > input.budget.maxBytes) {
        return rejectInspectionRequest('The inspection byte limit cannot fit the page metadata. Increase --max-bytes.');
    }
    return { page, lines };
}

export async function paginateInspection(input: Pagination): Promise<RenderedInspection> {
    const { offset } = input.cursor;
    if (offset > 0 && offset >= input.candidates.length) {
        return rejectInspectionRequest('Inspection cursor is beyond the retained matches.');
    }
    return renderPage(input, await collectPageItems(input));
}
