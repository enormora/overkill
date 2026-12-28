import path from 'node:path';
import { z } from 'zod/v4';
import { workIdSchema } from '../test-backbone/identity-schema.ts';
import { workIdentityKey } from '../test-backbone/identity.ts';
import {
    decodeInspectionCursor,
    identifyInspectionQuery,
    resolveStoreIdentity,
    type InspectionCursor,
    rejectInspectionRequest
} from './run-inspection-cursor.ts';
import { describeDetailAvailability, enumerateRunEvidence } from './run-inspection-evidence.ts';
import { paginateInspection, type RenderedInspection } from './run-inspection-pagination.ts';
import { type InspectionSnapshot, readNodeInspectionSnapshot } from './run-inspection-snapshot.ts';
import { hasSelection, usesDiagnosticPreview } from './run-inspection-selection.ts';
import {
    type HistoryInspectionQuery,
    type InspectRunRequest,
    type RunInspection,
    runInspectionSections
} from './run-inspection-types.ts';

const defaultQuery = {
    work: [],
    attempts: [],
    failures: [],
    sections: [],
    cursor: null,
    limit: 100,
    maxBytes: 32_768
};
const positiveInteger = z.number().int().positive();
const queryFields = {
    attempts: z.array(z.number().int().nonnegative()),
    failures: z.array(z.string().regex(/^[a-f0-9]{64}$/u)),
    sections: z.array(z.enum(runInspectionSections)),
    limit: positiveInteger,
    maxBytes: positiveInteger,
    cursor: z.string().nullable()
};
const typedRequest = z.object({
    runtimeStateDir: z.string(),
    projectRoot: z.string().optional(),
    runId: z.string(),
    query: z.object({ ...queryFields, work: z.array(workIdSchema) }).prefault(defaultQuery)
});
const cliQuery = z.object({ ...queryFields, work: z.array(z.string().min(1)), projectRoot: z.string().optional() });

function normalizeQuery(query: HistoryInspectionQuery): HistoryInspectionQuery {
    return {
        ...query,
        work: Array.from(new Set(query.work)).toSorted(function compareKeys(left, right) {
            if (left === right) {
                return 0;
            }
            return left < right ? -1 : 1;
        }),
        attempts: Array.from(new Set(query.attempts)).toSorted(function compareAttempts(left, right) {
            return left - right;
        }),
        failures: Array.from(new Set(query.failures)).toSorted(function compareKeys(left, right) {
            if (left === right) {
                return 0;
            }
            return left < right ? -1 : 1;
        }),
        sections: runInspectionSections.filter(function includesSection(section) {
            return query.sections.includes(section);
        })
    };
}

function describeUnavailable(runId: string, reason: 'pruned' | 'unavailable'): RenderedInspection {
    return { page: { kind: 'unavailable', runId, reason }, lines: [] };
}

function describeChangedSnapshot(
    snapshot: InspectionSnapshot,
    cursor: InspectionCursor,
    runId: string
): RenderedInspection {
    if (snapshot.kind === 'summary' && cursor.kind !== 'summary') {
        return describeUnavailable(runId, 'unavailable');
    }
    if (snapshot.kind === 'compact' && cursor.kind === 'detailed' && snapshot.detailAvailability === 'pruned') {
        return describeUnavailable(runId, 'pruned');
    }
    return rejectInspectionRequest('Inspection cursor is stale. Start the query again.');
}

type QueryTarget = {
    readonly directory: string;
    readonly runId: string;
    readonly query: HistoryInspectionQuery;
    readonly cursor: InspectionCursor;
};

async function readInspection(target: QueryTarget, snapshot: InspectionSnapshot): Promise<RenderedInspection> {
    const { directory, runId, query, cursor } = target;
    if (snapshot.fingerprint !== cursor.fingerprint || snapshot.kind !== cursor.kind) {
        return describeChangedSnapshot(snapshot, cursor, runId);
    }
    const evidence = enumerateRunEvidence(directory, snapshot, query);
    const identity = snapshot.kind === 'summary' ? snapshot.summary : snapshot.record;
    return await paginateInspection({
        header: {
            kind: snapshot.kind,
            runId,
            status: identity.status,
            startedAt: identity.startedAt,
            sections: evidence.sections,
            recordKind: snapshot.kind === 'summary' ? null : snapshot.record.kind,
            selectionApplied: hasSelection(query),
            diagnosticPreview: usesDiagnosticPreview(query),
            detailAvailability: describeDetailAvailability(snapshot)
        },
        candidates: evidence.entries,
        cursor,
        budget: query
    });
}

type InspectionSource = {
    readonly canonical: (directory: string) => Promise<string>;
    readonly read: (directory: string, runId: string) => Promise<InspectionSnapshot | null>;
};
const nodeInspection: InspectionSource = { canonical: resolveStoreIdentity, read: readNodeInspectionSnapshot };

function matchesPreviousDefaultQuery(
    cursor: InspectionCursor,
    canonical: string,
    runId: string,
    query: HistoryInspectionQuery
): boolean {
    return query.sections.length === 0 && !hasSelection(query) &&
        query.limit === defaultQuery.limit && query.maxBytes === defaultQuery.maxBytes &&
        cursor.query === identifyInspectionQuery(canonical, runId, defaultQuery);
}

async function inspectSnapshot(
    runtimeStateDir: string,
    runId: string,
    query: HistoryInspectionQuery,
    source: InspectionSource
): Promise<RenderedInspection> {
    const directory = path.resolve(runtimeStateDir);
    const cursor = decodeInspectionCursor(query.cursor);
    const canonical = await source.canonical(directory);
    const queryIdentity = identifyInspectionQuery(canonical, runId, query);
    if (
        cursor !== null && cursor.query !== queryIdentity &&
        !matchesPreviousDefaultQuery(cursor, canonical, runId, query)
    ) {
        return rejectInspectionRequest('Inspection cursor does not match the query.');
    }
    const snapshot = await source.read(directory, runId);
    if (snapshot === null) {
        return describeUnavailable(runId, 'unavailable');
    }
    return await readInspection({
        directory,
        runId,
        query,
        cursor: cursor === null
            ? { version: 1, kind: snapshot.kind, fingerprint: snapshot.fingerprint, query: queryIdentity, offset: 0 }
            : { ...cursor, query: queryIdentity }
    }, snapshot);
}

export async function inspectRun(request: InspectRunRequest): Promise<RunInspection> {
    const result = typedRequest.safeParse(request);
    if (!result.success) {
        return rejectInspectionRequest('Invalid run inspection query.');
    }
    const { runtimeStateDir, runId, query, projectRoot } = result.data;
    const normalized = normalizeQuery({
        ...query,
        ...projectRoot === undefined ? {} : { projectRoot: path.resolve(projectRoot) },
        work: query.work.map(workIdentityKey)
    });
    const inspection = await inspectSnapshot(runtimeStateDir, runId, normalized, nodeInspection);
    return inspection.page;
}

export async function readInspectionPage(
    directory: string,
    runId: string,
    input: unknown,
    source: InspectionSource
): Promise<RenderedInspection> {
    const result = cliQuery.safeParse(input ?? defaultQuery);
    if (!result.success) {
        return rejectInspectionRequest('Invalid history show selectors, sections, or limits.');
    }
    const { projectRoot, ...query } = result.data;
    return await inspectSnapshot(
        directory,
        runId,
        normalizeQuery({
            ...query,
            ...projectRoot === undefined ? {} : { projectRoot: path.resolve(projectRoot) }
        }),
        source
    );
}

export async function inspectHistoryPage(
    directory: string,
    runId: string,
    input: unknown,
    projectRoot: string | null = null
): Promise<RenderedInspection> {
    const query = projectRoot === null ? input : {
        ...defaultQuery,
        ...typeof input === 'object' ? input : {},
        projectRoot
    };
    return await readInspectionPage(directory, runId, query, nodeInspection);
}
