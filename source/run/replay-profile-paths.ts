import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { match } from 'ts-pattern';
import { isDefinedFamilyProfile, type HostProcess, type ProfileConfig } from '../config/types.ts';
import { isPathInside } from './path-containment.ts';
import { invalidRequest } from './run-errors.ts';

type ReplayProfileLocation = { readonly original: string | null; readonly current: string; };
type ProjectProfile = Exclude<ProfileConfig, { readonly testFamily: Readonly<Record<string, unknown>>; }>;

function bindProjectPath(file: string, location: ReplayProfileLocation): string {
    if (!path.isAbsolute(file)) {
        const candidate = path.resolve(location.current, file);
        return isPathInside(location.current, candidate)
            ? file
            : invalidRequest('Recorded profile path is outside the selected project.');
    }
    const { original, current } = location;
    if (original !== null && isPathInside(original, file)) {
        return path.resolve(current, path.relative(original, file));
    }
    return invalidRequest('Recorded profile path requires compatible current configuration.');
}

function profileHost(profile: ProfileConfig | undefined): HostProcess | null {
    return profile?.execution.processModel === 'worker-pool' ? profile.execution.hostProcess : null;
}

function validateHostArguments(saved: ProfileConfig, current: ProfileConfig | undefined): void {
    const host = profileHost(saved);
    if (host?.kind === 'child' && host.nodeArguments.length > 0 && !isDeepStrictEqual(host, profileHost(current))) {
        invalidRequest('Recorded host process arguments require compatible current configuration.');
    }
}

function bindConfiguredPolicy(
    saved: ProjectProfile,
    current: ProfileConfig | undefined,
    location: ReplayProfileLocation
): ProfileConfig {
    const configured = current === undefined || isDefinedFamilyProfile(current) ? null : current.baselines.directory;
    const directory = configured === saved.baselines.directory
        ? configured
        : bindProjectPath(saved.baselines.directory, location);
    return match(saved)
        .with({ testFamily: 'microtest' }, function (profile) {
            return {
                ...profile,
                baselines: { ...profile.baselines, directory },
                coverage: {
                    ...profile.coverage,
                    outputDirectory: current?.testFamily === 'microtest' ? current.coverage.outputDirectory : null
                }
            };
        })
        .with({ testFamily: 'property' }, function (profile) {
            return {
                ...profile,
                baselines: { ...profile.baselines, directory },
                corpus: {
                    ...profile.corpus,
                    checkedIn: profile.corpus.checkedIn.map(function bindCorpus(file) {
                        return current?.testFamily === 'property' && current.corpus.checkedIn.includes(file)
                            ? file
                            : bindProjectPath(file, location);
                    })
                }
            };
        })
        .with({ testFamily: 'benchmark' }, function (profile) {
            return { ...profile, baselines: { ...profile.baselines, directory } };
        })
        .with({ testFamily: 'integration' }, function (profile) {
            return { ...profile, baselines: { ...profile.baselines, directory } };
        })
        .exhaustive();
}

export function bindReplayProfilePaths(
    saved: ProfileConfig,
    current: ProfileConfig | undefined,
    location: ReplayProfileLocation
): ProfileConfig {
    validateHostArguments(saved, current);
    return isDefinedFamilyProfile(saved) ? saved : bindConfiguredPolicy(saved, current, location);
}
