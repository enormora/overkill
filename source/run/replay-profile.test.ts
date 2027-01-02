import { suite, test } from '@overkill-dev/test';
import { z } from 'zod';
import { defaultPropertyPolicy } from '../engine/property-policy.ts';
import { normalizeConfig, type ProfileConfig } from '../packages/run/run.entry-point.ts';
import { recordedReplayProfile } from './run-record-input.ts';
import { restoreReplayProfile } from './replay-profile.ts';

const recordedFieldsSchema = z.record(z.string(), z.unknown());

function integrationProfile(): ProfileConfig {
    const { service } = normalizeConfig({
        profiles: { service: { testFamily: 'integration', files: { include: [ 'service.test.ts' ] } } }
    })
        .profiles;
    if (service === undefined) {
        throw new Error('Missing profile fixture.');
    }
    return service;
}

function recordWithPropertyBudget(profile: ProfileConfig, property: unknown): unknown {
    return { ...recordedFieldsSchema.parse(recordedReplayProfile(profile)), property };
}

export const testNode = suite('recorded integration profiles', [
    test('restores records that carry an empty property budget', function (scope) {
        const profile = integrationProfile();
        scope.assert.deepEqual(restoreReplayProfile(recordWithPropertyBudget(profile, null), profile), profile);
        return scope.assert.collect();
    }),
    test('rejects records that ran properties in an integration profile', function (scope) {
        const profile = integrationProfile();
        scope.assert.throws(function restoreRemovedBudget() {
            restoreReplayProfile(recordWithPropertyBudget(profile, defaultPropertyPolicy), profile);
        }, { message: 'This record ran properties in an integration profile, which is no longer supported.' });
        return scope.assert.collect();
    })
]);
