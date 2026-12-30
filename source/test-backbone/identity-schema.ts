import { z } from 'zod/v4';
import { diagnosticOmissionSchema } from './diff-schema.ts';

const text = z.string();
const nullableText = text.nullable();
const nonemptyText = text.min(1);
const textList = z.array(text);
const textRecord = z.record(text, text);

export const caseIdSchema = z.strictObject({
    file: nullableText,
    params: nullableText,
    suite: textList,
    title: text
});
export const bodyTargetSchema = z.enum([ 'browser-document', 'host' ]).nullable().default(null);
export const runtimeIdSchema = z.strictObject({
    bodyTarget: bodyTargetSchema,
    dimensions: textRecord,
    name: text,
    scenarios: textRecord,
    variantId: nullableText
});
export const workloadIdSchema = z.strictObject({ name: text, params: textRecord });
export const familyVariantSchema = z.strictObject({ family: nonemptyText, key: nonemptyText }).nullable();
const workIdentity = {
    case: caseIdSchema,
    runtimes: z.array(runtimeIdSchema),
    workload: workloadIdSchema.nullable()
};
export const executableWorkIdSchema = z.strictObject({ ...workIdentity, familyVariant: familyVariantSchema });
const legacyCompilerWorkIdSchema = z.lazy(function loadCompilerIdentity() {
    return z
        .strictObject({
            ...workIdentity,
            compiler: z.strictObject({ name: z.literal('typescript'), version: nonemptyText })
        })
        .transform(function migrateCompilerIdentity(work) {
            const { compiler, ...identity } = work;
            return {
                ...identity,
                familyVariant: { family: '@overkill-dev/type-test', key: `typescript@${compiler.version}` }
            };
        });
});
export const workIdSchema = z.union([
    z.strictObject({ ...workIdentity, familyVariant: familyVariantSchema.default(null) }),
    legacyCompilerWorkIdSchema
]);
export const attemptIdSchema = z.strictObject({ index: z.number().int().nonnegative() });
const nullableCoordinate = z.number().nullable();
export const sourceLocationSchema = z.union([
    z.strictObject({ kind: z.literal('unknown') }),
    z.strictObject({ kind: z.literal('unknown'), omission: diagnosticOmissionSchema }),
    z.strictObject({
        column: nullableCoordinate,
        file: text,
        kind: z.literal('known'),
        line: nullableCoordinate
    })
]);
export const sourceLocationsSchema = z.tuple([ sourceLocationSchema ]).rest(sourceLocationSchema);
export const annotationsSchema = z.strictObject({ ownership: textList, tags: textList });
export const controlsSchema = z.strictObject({
    capture: z.enum([ 'buffered', 'live' ]).nullable(),
    duplicateExecution: z.enum([ 'forbidden', 'idempotent' ]).nullable(),
    timeoutMilliseconds: z.number().nullable()
});
export const suitePathSchema = z.array(
    z.strictObject({ definitionLocations: sourceLocationsSchema, title: text })
);
