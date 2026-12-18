import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { z } from 'zod/v4';
import { RunResolutionError } from './run-errors.ts';
import type { HistoryInspectionQuery } from './run-inspection-types.ts';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const snapshotKind = z.enum([ 'detailed', 'compact', 'summary' ]);
const cursorSchema = z.strictObject({
    version: z.literal(1),
    kind: snapshotKind,
    fingerprint: digest,
    query: digest,
    offset: z.number().int().positive()
});
export type InspectionCursor = Readonly<z.infer<typeof cursorSchema>>;
const cursorLengthLimit = 384;

export function rejectInspectionRequest(message: string): never {
    throw new RunResolutionError(message, undefined, 'invalid-request');
}

export function inspectionDigest(value: string): string {
    return createHash('sha256').update(value).digest('hex');
}

export function encodeInspectionCursor(cursor: InspectionCursor): string {
    return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function parseCursorValue(cursor: string): unknown {
    try {
        return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
}

export function decodeInspectionCursor(cursor: string | null): InspectionCursor | null {
    if (cursor === null) {
        return null;
    }
    const result = cursorSchema.safeParse(parseCursorValue(cursor.slice(0, cursorLengthLimit)));
    if (!result.success || encodeInspectionCursor(result.data) !== cursor) {
        return rejectInspectionRequest('Invalid inspection cursor.');
    }
    return result.data;
}

export async function resolveStoreIdentity(directory: string): Promise<string> {
    try {
        return await realpath(directory);
    } catch (error: unknown) {
        if (error instanceof Error && Reflect.get(error, 'code') === 'ENOENT') {
            return directory;
        }
        throw error;
    }
}

export function identifyInspectionQuery(store: string, runId: string, query: HistoryInspectionQuery): string {
    const { projectRoot: _projectRoot, ...selection } = query;
    const identity = [ store, runId, { ...selection, cursor: null } ];
    const projectionRevision = query.sections.includes('artifacts') ? [ 'artifact-projection-v2' ] : [];
    return inspectionDigest(JSON.stringify([ ...identity, ...projectionRevision ]));
}
