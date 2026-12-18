import { profileFamilyId, type ProfileConfig } from '../config/types.ts';
import { bindReplayProfilePaths } from './replay-profile-paths.ts';
import {
    isRecordedFamilyProfile,
    restoreFamilyReplayProfile,
    validateReplayFamilyProfile
} from './replay-family-profile.ts';
import { restoreReplayProfile } from './replay-profile.ts';
import { invalidRequest } from './run-errors.ts';
import { decodeReplayInput } from './replay-input.ts';
import type { ReplayRunRecord } from './replay-record-types.ts';

export async function bindReplayProfile(
    record: ReplayRunRecord,
    current: ProfileConfig | undefined,
    cwd: string
): Promise<ProfileConfig> {
    const location = { original: record.historicalProjectRoot, current: cwd };
    const restored = isRecordedFamilyProfile(record.replayProfile)
        ? await restoreFamilyReplayProfile(record.replayProfile, current, location)
        : decodeReplayInput(record.replayProfile, function (value) {
            return restoreReplayProfile(value, current);
        });
    const profile = bindReplayProfilePaths(restored, current, location);
    if (
        profileFamilyId(profile) !== record.facts.execution.testFamily ||
        profile.execution.processModel !== record.facts.execution.processModel
    ) {
        invalidRequest('Recorded profile and execution facts are inconsistent.');
    }
    validateReplayFamilyProfile(record, profile);
    return profile;
}
