import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod/v4';
import { normalizedMicrotestProfileSchema } from '../config/normalized-microtest-schema.ts';
import { familySettings, type DefinedFamilyProfile, type ProfileConfig } from '../config/types.ts';
import { validateFamilyDefinition } from '../config/family-profile.ts';
import { bindFrozenFamilyDefinition, resolveModuleFamily } from './family-resolution.ts';
import { bindReplayModule, type ReplayModuleProject } from './replay-module.ts';
import { recordedIntegrationExecutionSchema } from './replay-profile.ts';
import type { ReplayRunRecord } from './replay-record-types.ts';
import { familyValueSchema } from './family-transport-schema.ts';

const recordedFamilyPolicySchema = normalizedMicrotestProfileSchema.omit({ coverage: true, testFamily: true }).extend({
    settings: familyValueSchema,
    files: normalizedMicrotestProfileSchema.shape.files.unwrap(),
    execution: z.union([ normalizedMicrotestProfileSchema.shape.execution, recordedIntegrationExecutionSchema ])
});

const familySchema = z.strictObject({
    id: z.string().min(1),
    version: z.string().min(1),
    module: z.strictObject({ moduleUrl: z.url(), exportName: z.string().min(1) }).nullable()
});
const recordedFamilyProfileSchema = z.strictObject({
    kind: z.literal('family'),
    family: familySchema,
    policy: z.record(z.string(), z.unknown())
});

export function isRecordedFamilyProfile(value: unknown): boolean {
    return typeof value === 'object' && value !== null && Reflect.get(value, 'kind') === 'family';
}

type RecordedFamilyProfile = Readonly<z.output<typeof recordedFamilyProfileSchema>>;

function configuredReplayFamily(
    saved: RecordedFamilyProfile,
    current: ProfileConfig
): DefinedFamilyProfile['testFamily'] {
    if (typeof current.testFamily === 'string') {
        throw new TypeError('Recorded family configuration changed; collect a new run.');
    }
    if (!isDeepStrictEqual(current.settings, Reflect.get(saved.policy, 'settings'))) {
        throw new TypeError('Recorded family configuration settings changed; collect a new run.');
    }
    return current.testFamily;
}

async function resolveReplayFamily(
    saved: RecordedFamilyProfile,
    current: ProfileConfig | undefined,
    project: ReplayModuleProject | null
): Promise<DefinedFamilyProfile['testFamily']> {
    if (current !== undefined) {
        return configuredReplayFamily(saved, current);
    }
    const { module } = saved.family;
    if (module === null || project === null) {
        throw new TypeError('Recorded family requires an explicit compatible configuration.');
    }
    const moduleUrl = await bindReplayModule(module.moduleUrl, project);
    return await resolveModuleFamily(
        { kind: 'module', module: { ...module, moduleUrl } },
        {
            async importModule(specifier) {
                const namespace: unknown = await import(specifier);
                return namespace;
            }
        }
    );
}

export async function restoreFamilyReplayProfile(
    value: unknown,
    current: ProfileConfig | undefined,
    project: ReplayModuleProject | null
): Promise<DefinedFamilyProfile> {
    const saved = recordedFamilyProfileSchema.parse(value);
    const family = await resolveReplayFamily(saved, current, project);
    const policy = recordedFamilyPolicySchema.parse(saved.policy);
    const binding = bindFrozenFamilyDefinition(
        { ...saved.family, settings: policy.settings },
        family,
        policy.execution.processModel
    );
    const profile: DefinedFamilyProfile = {
        ...policy,
        testFamily: family,
        settings: binding.settings,
        [familySettings]: binding,
        reporters: current?.reporters ?? null
    };
    validateFamilyDefinition(profile);
    return profile;
}

function validateReplayFamilyIdentity(
    saved: ReplayRunRecord['facts']['family'],
    testFamily: DefinedFamilyProfile['testFamily'],
    settings: DefinedFamilyProfile['settings']
): void {
    if (
        saved?.id !== testFamily.id || saved.version !== testFamily.version ||
        !isDeepStrictEqual(saved.settings, settings)
    ) {
        throw new TypeError('Recorded family implementation or settings changed; collect a new run.');
    }
}

export function validateReplayFamilyProfile(record: ReplayRunRecord, profile: ProfileConfig): void {
    const saved = record.facts.family;
    const metadata = record.replayPlan.family;
    if (metadata !== null && !isDeepStrictEqual(metadata.facts, saved)) {
        throw new TypeError('Recorded family and replay plan facts are inconsistent.');
    }
    if (typeof profile.testFamily !== 'string') {
        validateReplayFamilyIdentity(saved, profile.testFamily, profile.settings);
    }
}
