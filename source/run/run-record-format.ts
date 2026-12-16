import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod/v4';
import { currentRunRecordVersion, runOriginSchema, supportedRunRecordVersionSchema } from '../run-record-header.ts';
import { isStoreRelativePath } from './record-evidence-location.ts';

function recordFields(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null;
}
function hasImplementationEvidence(value: unknown): value is { readonly implementations: unknown; } {
    return recordFields(value) && Object.hasOwn(value, 'implementations');
}
function requireImplementationEvidence(value: unknown, context: Readonly<z.RefinementCtx>): void {
    if (value !== null && !hasImplementationEvidence(value)) {
        context.addIssue({ code: 'custom', message: 'Current records require explicit implementation provenance.' });
    }
}
function evidenceMatches(value: Readonly<Record<string, unknown>>): boolean {
    return !hasImplementationEvidence(value.facts) || !hasImplementationEvidence(value.replayPlan) ||
        isDeepStrictEqual(value.facts.implementations, value.replayPlan.implementations);
}
function validateResourceCheckRecord(
    value: Readonly<Record<string, unknown>>,
    context: Readonly<z.RefinementCtx>
): void {
    if (
        supportedRunRecordVersionSchema.safeParse(value.version).success && recordFields(value.result) &&
        !Object.hasOwn(value.result, 'resourceChecks')
    ) {
        context.addIssue({ code: 'custom', message: 'Current records require explicit resource-check evidence.' });
    }
}
function validateCurrentImplementationRecord(
    value: Readonly<Record<string, unknown>>,
    context: Readonly<z.RefinementCtx>
): void {
    if (supportedRunRecordVersionSchema.safeParse(value.version).success) {
        requireImplementationEvidence(value.facts, context);
        if (Object.hasOwn(value, 'replayPlan')) {
            requireImplementationEvidence(value.replayPlan, context);
        }
    }
}
const runOriginsSchema = z.array(runOriginSchema);

function hasPortableProvenance(record: Readonly<Record<string, unknown>>): boolean {
    if (record.kind === 'merged') {
        return runOriginsSchema.safeParse(record.origins).success;
    }
    return record.detail === 'compact'
        ? runOriginsSchema.nonempty().safeParse(record.origins).success
        : runOriginSchema.safeParse(record.origin).success;
}

function isCollectionDirectory(value: unknown): boolean {
    return value === null || value === '.' || typeof value === 'string' && isStoreRelativePath(value);
}

function validatePortableRecord(record: Readonly<Record<string, unknown>>, context: Readonly<z.RefinementCtx>): void {
    if (record.version !== currentRunRecordVersion) {
        return;
    }
    if (!hasPortableProvenance(record)) {
        context.addIssue({
            code: 'custom',
            message: 'Portable records require valid project and checkout provenance.'
        });
    }
    if (
        record.kind === 'single' && record.detail === 'detailed' &&
        !isCollectionDirectory(record.collectionDirectory)
    ) {
        context.addIssue({ code: 'custom', message: 'Portable records require a valid collection directory.' });
    }
}
export function validateImplementationRecord(value: unknown, context: Readonly<z.RefinementCtx>): void {
    if (!recordFields(value)) {
        return;
    }
    validatePortableRecord(value, context);
    validateResourceCheckRecord(value, context);
    validateCurrentImplementationRecord(value, context);
    if (
        !evidenceMatches(value)
    ) {
        context.addIssue({ code: 'custom', message: 'Recorded implementation provenance is inconsistent.' });
    }
}
