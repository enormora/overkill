import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod/v4';
import { workIdSchema } from '../engine/identity-schema.ts';
import { workIdentityKey } from '../engine/identity.ts';
import { readHistoryIndex } from './history-storage.ts';
import { RunResolutionError } from './run-errors.ts';
import { createNodeRetainedRecordStore, isRetainedRunId, readRetainedRunRecord } from './run-inspection-record.ts';
import { enumerateRunEvidence, type InspectionSnapshot } from './run-inspection-evidence.ts';
import { renderInspectionEntry, renderInspectionMetadata } from './run-inspection-page-rendering.ts';
import { runInspectionSections, type InspectRunRequest, type RunInspection, type RunInspectionEntry } from './run-inspection-types.ts';

const budget = { limit: 100, maxBytes: 32_768 };
const defaultQuery = { work: [], attempts: [], failures: [], sections: [], cursor: null, ...budget };
const positiveInteger = z.number().int().positive();
const queryFields = {
    attempts: z.array(z.number().int().nonnegative()),
    failures: z.array(z.string().regex(/^[a-f0-9]{64}$/u)),
    sections: z.array(z.enum(runInspectionSections)),
    limit: positiveInteger,
    maxBytes: positiveInteger,
    cursor: z.string().nullable()
};
const typedQuery = z.object({ ...queryFields, work: z.array(workIdSchema) });
const cliQuery = z.object({ ...queryFields, work: z.array(z.string().min(1)) });
export type HistoryInspectionQuery = {
    readonly work: readonly string[];
    readonly attempts: readonly number[];
    readonly failures: readonly string[];
    readonly sections: readonly import('./run-inspection-types.ts').RunInspectionSection[];
    readonly limit: number;
    readonly maxBytes: number;
    readonly cursor: string | null;
};
const snapshotKind = z.enum([ 'detailed', 'compact', 'summary' ]);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const continuation = z.tuple([ z.literal(1), snapshotKind, digest, digest, positiveInteger ]);
type Continuation = z.infer<typeof continuation>;
type ReadablePage = Exclude<RunInspection, { readonly kind: 'unavailable'; }>;

function invalidQuery(message: string): never {
    throw new RunResolutionError(message, undefined, 'invalid-request');
}

function inspectionDigest(value: string): string {
    return createHash('sha256').update(value).digest('hex');
}

function encodeCursor(value: Continuation): string {
    return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decodeCursor(cursor: string | null): Continuation | null {
    if (cursor === null) {
        return null;
    }
    try {
        if (cursor.length <= 256 && /^[A-Za-z0-9_-]+$/u.test(cursor)) {
            const decoded = continuation.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
            if (encodeCursor(decoded) === cursor) {
                return decoded;
            }
        }
    } catch {
        return invalidQuery('Invalid inspection cursor.');
    }
    return invalidQuery('Invalid inspection cursor.');
}

function uniqueSorted<Value extends number | string>(values: readonly Value[]): Value[] {
    return Array.from(new Set(values)).sort();
}

function normalizeQuery(query: HistoryInspectionQuery) {
    return {
        ...query,
        work: uniqueSorted(query.work),
        attempts: uniqueSorted(query.attempts),
        failures: uniqueSorted(query.failures),
        sections: runInspectionSections.filter(function includesSection(section) {
            return query.sections.includes(section);
        })
    };
}
export type NormalizedInspectionQuery = ReturnType<typeof normalizeQuery>;

async function readSnapshot(directory: string, runId: string): Promise<InspectionSnapshot | null> {
    const store = createNodeRetainedRecordStore();
    const evidence = await readRetainedRunRecord(store, directory, runId);
    if (evidence !== null) {
        return evidence;
    }
    const index = await readHistoryIndex(store, directory);
    const summary = index?.summaries.find(function matchesRun(entry) {
        return entry.id === runId;
    });
    return summary === undefined ? null : {
        kind: 'summary', summary, fingerprint: inspectionDigest(JSON.stringify(summary))
    };
}

function outputBytes(lines: readonly string[]): number {
    return lines.reduce(function countBytes(bytes, line) {
        return bytes + Buffer.byteLength(line) + (line.endsWith('\n') ? 0 : 1);
    }, 0);
}

async function readPage(
    directory: string,
    runId: string,
    snapshot: InspectionSnapshot,
    query: NormalizedInspectionQuery,
    queryDigest: string,
    offset: number
): Promise<{ readonly page: ReadablePage; readonly lines: readonly string[]; }> {
    const evidence = enumerateRunEvidence(directory, snapshot, query);
    const total = evidence.entries.length;
    if (offset > 0 && offset >= total) {
        return invalidQuery('Inspection cursor is beyond the retained matches.');
    }
    const entries: RunInspectionEntry[] = [];
    const rendered: string[] = [];
    const base = {
        kind: snapshot.kind, runId, status: evidence.status, startedAt: evidence.startedAt, sections: evidence.sections,
        recordKind: snapshot.kind === 'summary' ? null : snapshot.record.kind,
        selectionApplied: query.work.length + query.attempts.length + query.failures.length > 0,
        diagnosticPreview: query.sections.length === 0 && query.failures.length === 0,
        detailAvailability: snapshot.kind === 'summary' ? 'unavailable' as const :
            snapshot.kind === 'compact' ? snapshot.detailAvailability : 'available' as const
    };

    function describePage(end: number): ReadablePage {
        return {
            ...base, entries, omittedMatches: total - end,
            nextCursor: end < total ? encodeCursor([ 1, snapshot.kind, snapshot.fingerprint, queryDigest, end ]) : null
        };
    }

    let end = offset;
    let entryBytes = 0;
    let renderedBytes = 0;
    for (let index = offset; index < total && entries.length < query.limit; index += 1) {
        const candidate = evidence.entries[index];
        if (candidate === undefined) {
            break;
        }
        const next = describePage(end + 1);
        const envelope = Buffer.byteLength(JSON.stringify({ ...next, entries: [] }));
        function fitLines(entry: RunInspectionEntry, preview: (() => readonly string[]) | null): readonly string[] | null {
            const addedJson = Buffer.byteLength(JSON.stringify(entry)) + (entries.length === 0 ? 0 : 1);
            if (envelope + entryBytes + addedJson > query.maxBytes) {
                return null;
            }
            const lines = renderInspectionEntry(entry, preview);
            const metadataBytes = outputBytes(renderInspectionMetadata({ ...next, entries: [ entry ] }));
            return metadataBytes + renderedBytes + outputBytes(lines) <= query.maxBytes ? lines : null;
        }
        let entry = candidate.read();
        let lines = fitLines(entry, candidate.preview);
        if (lines !== null && candidate.resolve !== null) {
            entry = await candidate.resolve();
            lines = fitLines(entry, candidate.preview);
        }
        if (lines === null) {
            if (entries.length > 0) {
                break;
            }
            entry = { kind: 'response-truncated', section: candidate.section, key: candidate.key };
            lines = fitLines(entry, null);
            if (lines === null) {
                return invalidQuery('The inspection byte limit cannot fit an advancing page. Increase --max-bytes.');
            }
        }
        entryBytes += Buffer.byteLength(JSON.stringify(entry)) + (entries.length === 0 ? 0 : 1);
        renderedBytes += outputBytes(lines);
        entries.push(entry);
        rendered.push(...lines);
        end += 1;
    }
    const page = describePage(end);
    const metadata = renderInspectionMetadata(page);
    if (Buffer.byteLength(JSON.stringify(page)) > query.maxBytes ||
        outputBytes(metadata) + renderedBytes > query.maxBytes) {
        return invalidQuery('The inspection byte limit cannot fit the page metadata. Increase --max-bytes.');
    }
    return { page, lines: [ ...metadata, ...rendered ] };
}

async function inspectSnapshot(runtimeStateDir: string, runId: string, query: NormalizedInspectionQuery) {
    if (!isRetainedRunId(runId)) {
        return invalidQuery('Inspection requires an explicit retained run ID.');
    }
    const directory = path.resolve(runtimeStateDir);
    const cursor = decodeCursor(query.cursor);
    const storeIdentity = await realpath(directory).catch(function allowMissingStore(error: unknown) {
        if (error instanceof Error && Reflect.get(error, 'code') === 'ENOENT') {
            return directory;
        }
        throw error;
    });
    const queryDigest = inspectionDigest(JSON.stringify([ storeIdentity, runId, { ...query, cursor: null } ]));
    if (cursor !== null && cursor[3] !== queryDigest) {
        return invalidQuery('Inspection cursor does not match the query.');
    }
    const snapshot = await readSnapshot(directory, runId);
    if (snapshot === null) {
        return { page: { kind: 'unavailable', runId, reason: 'unavailable' } as const, lines: [] };
    }
    if (cursor !== null) {
        const [, kind, fingerprint ] = cursor;
        if (snapshot.fingerprint !== fingerprint || snapshot.kind !== kind) {
            if (kind !== snapshot.kind && (snapshot.kind === 'summary' ||
                (snapshot.kind === 'compact' && snapshot.detailAvailability === 'pruned'))) {
                const reason = snapshot.kind === 'summary' ? 'unavailable' : 'pruned';
                return { page: { kind: 'unavailable', runId, reason } as const, lines: [] };
            }
            return invalidQuery('Inspection cursor is stale. Start the query again.');
        }
    }
    return await readPage(directory, runId, snapshot, query, queryDigest, cursor?.[4] ?? 0);
}

export async function inspectRun(request: InspectRunRequest): Promise<RunInspection> {
    const result = typedQuery.safeParse('query' in request ? request.query : defaultQuery);
    if (!result.success) {
        return invalidQuery('Invalid run inspection query.');
    }
    const query = normalizeQuery({ ...result.data, work: result.data.work.map(workIdentityKey) });
    return (await inspectSnapshot(request.runtimeStateDir, request.runId, query)).page;
}

export async function inspectHistoryPage(directory: string, runId: string, input: unknown) {
    const result = cliQuery.safeParse(input ?? defaultQuery);
    if (!result.success) {
        return invalidQuery('Invalid history show selectors, sections, or limits.');
    }
    return await inspectSnapshot(directory, runId, normalizeQuery(result.data));
}
