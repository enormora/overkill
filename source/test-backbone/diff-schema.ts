import { z } from 'zod/v4';
import type { Diff } from '../diff/diff-shape.ts';
import { serializedPropertyKeySchema, serializedValueSchema } from '../compare/serialized-value-schema.ts';

const diffPathVariantSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('byte'), offset: z.number() }),
    z.strictObject({ kind: z.literal('index'), index: z.number() }),
    z.strictObject({ kind: z.enum([ 'map-key', 'map-value' ]), key: serializedValueSchema }),
    z.strictObject({ kind: z.literal('property'), key: serializedPropertyKeySchema }),
    z.strictObject({ kind: z.literal('set-value'), value: serializedValueSchema })
]);
export const diffPathSchema = z.array(diffPathVariantSchema);
const add = z.strictObject({ operation: z.literal('add'), path: diffPathSchema, value: serializedValueSchema });
const remove = z.strictObject({ operation: z.literal('remove'), path: diffPathSchema, value: serializedValueSchema });
const replace = z.strictObject({
    operation: z.literal('replace'),
    path: diffPathSchema,
    from: serializedValueSchema,
    to: serializedValueSchema
});
const member = z.strictObject({ operation: z.literal('missing-member'), value: serializedValueSchema });

const operationsVariantSchema = z.union([
    add,
    remove,
    replace,
    member,
    z.strictObject({ operation: z.literal('missing-index'), index: z.number(), value: serializedValueSchema })
]);
const operationsSchema = z.array(operationsVariantSchema);
const arraySchema = z.strictObject({
    kind: z.literal('array'),
    operations: operationsSchema
});
const operations2VariantSchema = z.union([
    add,
    remove,
    replace,
    z.strictObject({
        operation: z.literal('missing-entry'),
        key: serializedValueSchema,
        value: serializedValueSchema
    })
]);
const operations2Schema = z.array(operations2VariantSchema);
const mapSchema = z.strictObject({
    kind: z.literal('map'),
    operations: operations2Schema
});
const operations3VariantSchema = z.union([
    add,
    remove,
    replace,
    z.strictObject({
        operation: z.literal('missing-property'),
        path: diffPathSchema,
        value: serializedValueSchema
    })
]);
const operations3Schema = z.array(operations3VariantSchema);
const objectSchema = z.strictObject({
    kind: z.literal('object'),
    operations: operations3Schema
});
const setSchema = z.strictObject({ kind: z.literal('set'), operations: z.array(z.union([ add, remove, member ])) });
const rangesVariantSchema = z.strictObject({
    actual: z.array(z.number()),
    expected: z.array(z.number()),
    offset: z.number()
});
const rangesSchema = z.array(
    rangesVariantSchema
);
const binarySchema = z.strictObject({
    kind: z.literal('binary'),
    actualHash: z.string(),
    actualSize: z.number(),
    expectedHash: z.string(),
    expectedSize: z.number(),
    ranges: rangesSchema
});
const hunksVariantSchema = z.strictObject({
    actualStart: z.number(),
    added: z.array(z.string()),
    expectedStart: z.number(),
    removed: z.array(z.string())
});
const hunksSchema = z.array(hunksVariantSchema);
const stringSchema = z.strictObject({
    kind: z.literal('string'),
    actual: z.string(),
    expected: z.string(),
    hunks: hunksSchema
});
const completeDiffSchema = z.discriminatedUnion('kind', [
    arraySchema,
    mapSchema,
    objectSchema,
    setSchema,
    binarySchema,
    stringSchema,
    z.strictObject({ kind: z.literal('value'), actual: serializedValueSchema, expected: serializedValueSchema })
]);

export const diagnosticOmissionSchema = z.strictObject({
    stage: z.literal('serialization'),
    reason: z.enum([ 'collection-diff', 'diff-input', 'path-bytes', 'stack-accessor' ]),
    limit: z.number().nullable()
});

export const diffSchema: z.ZodType<Diff> = z.union([
    completeDiffSchema,
    z.strictObject({
        kind: z.literal('partial'),
        preview: completeDiffSchema.nullable(),
        omission: diagnosticOmissionSchema
    })
]);
