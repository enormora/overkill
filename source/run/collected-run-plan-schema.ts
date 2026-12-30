import { z } from 'zod/v4';
import { implementationCatalogSchema, implementationDeclarationSchema } from '../implementation-catalog.ts';
import { propertyPolicySchema, propertySettingsDeclarationSchema } from '../engine/property-policy.ts';
import { createDefaultWorkId } from '../test-backbone/identity.ts';
import {
    annotationsSchema,
    bodyTargetSchema,
    controlsSchema,
    sourceLocationsSchema,
    suitePathSchema,
    workIdSchema
} from '../test-backbone/identity-schema.ts';
import type { WorkloadParameters } from '../test-backbone/workload-input.ts';
import { snapshotWorkloadParameters } from '../test-backbone/workload-parameters.ts';
import { collectedFamilyMetadataSchema } from './family-transport-schema.ts';
import { benchmarkDefinitionSchema } from './benchmark-definition-schema.ts';
import type { CollectedRunPlan, FrozenWorkloadInput } from './run-types.ts';

const workloadParametersSchema: z.ZodType<WorkloadParameters | null> = z
    .unknown()
    .transform(snapshotWorkloadParameters)
    .nullable();
export const workloadInputsSchema: z.ZodType<readonly FrozenWorkloadInput[]> = z.array(z.strictObject({
    work: workIdSchema,
    parameters: workloadParametersSchema
}));

const requirementSchema = z.record(z.string(), z.unknown());
const directResourceSchema = z.strictObject({ key: z.string(), resourceName: z.string() });
const scenarioSchema = z.strictObject({
    default: z.string(),
    name: z.string(),
    timing: z.enum([ 'acquire', 'request-routed' ]),
    values: z.array(z.string())
});
const resourceSchema = z.strictObject({
    dependencies: z.array(z.string()),
    handleTransport: z.enum([ 'local', 'projected' ]),
    name: z.string(),
    requirements: z.array(requirementSchema),
    scenarios: z.array(scenarioSchema),
    scope: z.string(),
    workload: z.enum([ 'independent', 'required' ]).default('independent')
});
const ownerSchema = z.strictObject({ path: z.array(z.string()), resourceName: z.string() });
const scenarioBindingsVariantSchema = scenarioSchema.extend({
    owner: ownerSchema,
    value: z.string()
});
const scenarioBindingsSchema = z.array(
    scenarioBindingsVariantSchema
);
const runtimeSchema = z.strictObject({
    bodyTarget: bodyTargetSchema,
    dimensions: z.record(z.string(), z.string()),
    kind: z.literal('runtime').default('runtime'),
    name: z.string(),
    requirements: z.array(requirementSchema),
    resources: z.array(directResourceSchema),
    scenarioBindings: scenarioBindingsSchema
});
const variantsSchema = z.array(z.strictObject({ id: z.string(), runtime: runtimeSchema }));
const runtimeMatrixSchema = z.strictObject({
    kind: z.literal('runtime-matrix'),
    name: z.string(),
    resources: z.array(directResourceSchema),
    variants: variantsSchema
});
const runtimeGraphsVariantSchema = z.union([
    runtimeSchema,
    runtimeMatrixSchema
]);
const runtimeGraphsSchema = z.array(
    runtimeGraphsVariantSchema
);
const attachmentsSchema = z.strictObject({
    directResources: z.array(directResourceSchema),
    resourceGraph: z.array(resourceSchema),
    runtimeGraphs: runtimeGraphsSchema
});
const propertySchema = z
    .strictObject({
        definition: z.strictObject({
            kind: z.enum([ 'property', 'nested' ]),
            settingsDeclarations: z.tuple([ propertySettingsDeclarationSchema ]).rest(
                propertySettingsDeclarationSchema
            )
        }),
        policy: propertyPolicySchema
    });
const casesVariantSchema = z.strictObject({
    implementationDeclaration: implementationDeclarationSchema.nullable().default(null),
    skipReason: z.string().nullable().default(null),
    property: propertySchema
        .nullable()
        .default(null),
    benchmark: benchmarkDefinitionSchema.nullable().default(null),
    annotations: annotationsSchema,
    controls: controlsSchema,
    definitionLocations: sourceLocationsSchema,
    params: z.string().nullable(),
    workloadParameters: workloadParametersSchema.default(null),
    resourceAttachments: attachmentsSchema,
    suitePath: suitePathSchema,
    testFamily: z.string().nullable(),
    title: z.string(),
    workId: workIdSchema.optional()
});
const casesSchema = z.array(casesVariantSchema);
const fileSchema = z
    .strictObject({
        cases: casesSchema,
        file: z.string()
    })
    .transform(function normalizeWorkIdentities(file) {
        return {
            ...file,
            cases: file.cases.map(function normalizeCase(testCase) {
                return {
                    ...testCase,
                    workId: testCase.workId ??
                        createDefaultWorkId({
                            file: file.file,
                            params: testCase.params,
                            suite: testCase.suitePath.map(function suiteTitle(suite) {
                                return suite.title;
                            }),
                            title: testCase.title
                        })
                };
            })
        };
    });
const orphansSchema = z.array(
    z.strictObject({
        definitionLocations: sourceLocationsSchema,
        file: z.string().nullable(),
        kind: z.enum([ 'suite', 'table', 'test' ]),
        title: z.string()
    })
);
export const collectedRunPlanSchema: z.ZodType<CollectedRunPlan> = z.strictObject({
    implementations: implementationCatalogSchema.nullable().default(null),
    family: collectedFamilyMetadataSchema.nullable().default(null),
    defined: z.number(),
    discoveredFiles: z.array(fileSchema),
    files: z.array(fileSchema),
    orphans: orphansSchema,
    root: z.strictObject({ annotations: annotationsSchema, controls: controlsSchema, title: z.string() })
});

export const assignedPropertyPoliciesSchema = z.array(
    z.strictObject({ work: workIdSchema, policy: propertyPolicySchema })
);
