import { isAbsolute } from 'node:path';
import { isProxy } from 'node:util/types';
import { z } from 'zod/v4';
import { workIdSchema } from '../test-backbone/identity-schema.ts';
import { maxJsonDepth, snapshotPortableJsonValue } from '../attachments/json-snapshot.ts';
import { isPortableValueSnapshot, validatePortableValue } from '../portable-value.ts';
import type { FamilyValue } from '../engine/test-family.ts';
import type { CollectedFamilyMetadata, FrozenFamilyDefinition } from './family-catalog.ts';
import { isFrozenRunValue, retainFrozenRunValue } from './run-value-snapshot.ts';

function invalidFamilyEvidence(reason: string): never {
    throw new TypeError('Family settings require lossless, acyclic JSON.', {
        cause: new TypeError('Portable inputs require lossless, acyclic JSON.', {
            cause: new TypeError(reason)
        })
    });
}

function verifyFamilyScalar(value: unknown): void {
    if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) {
        invalidFamilyEvidence('Portable inputs require lossless JSON numbers.');
    }
}

function freezeFamilyEvidence(value: unknown, depth: number): asserts value is FamilyValue {
    if (typeof value !== 'object' || value === null) {
        verifyFamilyScalar(value);
        return;
    }
    if (depth > maxJsonDepth) {
        invalidFamilyEvidence('Attachments require finite, acyclic JSON values with depth at most 64.');
    }
    if (Object.hasOwn(value, '__proto__')) {
        Reflect.deleteProperty(value, '__proto__');
    }
    for (const child of Object.values(value)) {
        freezeFamilyEvidence(child, depth + 1);
    }
    Object.freeze(value);
}

export function retainDecodedFamilyValue(value: unknown): FamilyValue {
    freezeFamilyEvidence(value, 0);
    return retainFrozenRunValue(value);
}

export const encodedFamilyValueSchema = z.string().transform(function decodeFamilyEvidence(encoded, context) {
    try {
        const value: unknown = JSON.parse(encoded);
        return retainDecodedFamilyValue(value);
    } catch (error: unknown) {
        context.addIssue({
            code: 'custom',
            message: error instanceof Error ? error.message : 'Invalid encoded family evidence.'
        });
        return z.NEVER;
    }
});

const familyEvidenceSchema = z.union([
    z.custom<FamilyValue>(isFrozenRunValue),
    z.json().transform(retainDecodedFamilyValue)
]);
function validateFamilyTransportValue(value: unknown): void {
    if (typeof value === 'object' && value !== null && (isProxy(value) || Object.hasOwn(value, '__proto__'))) {
        throw new TypeError('Expected plain transport data.');
    }
    validatePortableValue(value);
}

function containsPrototypeKey(value: FamilyValue): boolean {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    return Object.hasOwn(value, '__proto__') || Object.values(value).some(containsPrototypeKey);
}

function isTransportableSnapshot(value: unknown): value is FamilyValue {
    return isPortableValueSnapshot(value) && !containsPrototypeKey(value);
}

export const familyValueSchema = z.preprocess(function prepareFamilyEvidence(value) {
    if (typeof value !== 'object' || value === null || isFrozenRunValue(value)) {
        return value;
    }
    if (isTransportableSnapshot(value)) {
        return retainFrozenRunValue(value);
    }
    try {
        return retainFrozenRunValue(snapshotPortableJsonValue(value, validateFamilyTransportValue, null));
    } catch {
        return value;
    }
}, familyEvidenceSchema);
const familyPreparationSchema = z.strictObject({
    id: z.string(),
    version: z.string(),
    settings: familyValueSchema,
    preparation: familyValueSchema
});
const familyCheckpointSchema = z.strictObject({
    preparation: familyPreparationSchema,
    catalog: familyValueSchema
});
const moduleSchema = z.strictObject({
    kind: z.literal('module'),
    module: z.strictObject({ moduleUrl: z.url(), exportName: z.string().min(1) })
});
const sourceSchema = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('builtin'),
        id: z.enum([ 'benchmark', 'integration', 'microtest', 'property' ])
    }),
    z.strictObject({ kind: z.literal('config-file'), configPath: z.string().min(1), profile: z.string().min(1) }),
    moduleSchema
]);
const familyDefinitionSchema = z.strictObject({
    checkpoint: familyCheckpointSchema.nullable().default(null),
    processModel: z.enum([ 'in-process', 'supervised-process', 'worker-pool' ]),
    definitionLocationCapture: z.enum([ 'enabled', 'disabled' ]),
    projectRoot: z.string().refine(isAbsolute),
    selection: z.array(workIdSchema).nullable().default(null),
    id: z.string().min(1),
    version: z.string().min(1),
    settings: familyValueSchema,
    source: sourceSchema
});

export const frozenFamilyDefinitionSchema: z.ZodType<FrozenFamilyDefinition> = familyDefinitionSchema;

export const familyRunFactsSchema = z.strictObject({
    id: z.string().min(1),
    version: z.string().min(1),
    settings: familyValueSchema,
    preparation: familyValueSchema,
    collection: familyValueSchema
});
const checkpointSchema = familyCheckpointSchema
    .extend({
        preparation: z.union([ z.literal('family-facts'), familyPreparationSchema ])
    });
const collectedFamilyDefinitionSchema = familyDefinitionSchema.extend({
    checkpoint: checkpointSchema
        .nullable()
        .default(null)
});

export const collectedFamilyMetadataSchema: z.ZodType<CollectedFamilyMetadata> = z
    .strictObject({
        definition: collectedFamilyDefinitionSchema,
        facts: familyRunFactsSchema
    })
    .transform(function restorePreparation({ definition, facts }) {
        const { checkpoint } = definition;
        const complete = checkpoint === null
            ? null
            : {
                catalog: checkpoint.catalog,
                preparation: checkpoint.preparation === 'family-facts'
                    ? { id: facts.id, version: facts.version, settings: facts.settings, preparation: facts.preparation }
                    : checkpoint.preparation
            };
        return { definition: { ...definition, checkpoint: complete }, facts };
    });
