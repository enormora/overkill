import { z } from 'zod/v4';
import type { PerTestResult } from '../../../test-backbone/test-result.ts';

const text = z.string();
const testSummarySchema = z.object({ outcome: text, title: text, verdict: text }).readonly();
const pageErrorSchema = z.object({ attributed: z.boolean(), message: text, rootCause: text.nullable() }).readonly();
const pageRunSchema = z.object({
    errors: z.array(pageErrorSchema).readonly(),
    location: text,
    summary: testSummarySchema
})
    .readonly();

export const testSummariesSchema = z.array(testSummarySchema).readonly();
export const pageRunsSchema = z.array(pageRunSchema).readonly();

export type TestSummary = z.output<typeof testSummarySchema>;
export type PageRun = z.output<typeof pageRunSchema>;

const realmSpecificFields: ReadonlySet<string> = new Set([
    'column',
    'definitionLocations',
    'line',
    'location',
    'locations',
    'sourceLocation',
    'sourceLocations',
    'stack'
]);

function withoutRealmSpecifics(key: string, value: unknown): unknown {
    if (realmSpecificFields.has(key)) {
        return undefined;
    }
    return typeof value === 'bigint' ? String(value) : value;
}

export function summarizeResult(result: PerTestResult): TestSummary {
    return {
        outcome: JSON.stringify(result.outcome, withoutRealmSpecifics),
        title: result.id.title,
        verdict: result.verdict
    };
}
