import type { RunResult } from '../engine/run-result.ts';
import type { CoverageRunnerErrorCause } from '../engine/coverage-artifact.ts';
import type { CoveragePolicy, ProfileConfig } from '../config/types.ts';
import type { StorageAdmission } from './storage-admission.ts';
import type { CoverageSession, CoverageSessionRequest } from './coverage-collection.ts';
import { RunCollectionError } from './run-errors.ts';

const interruptedCoverageErrorSubtypes = new Set<string>([ 'crash', 'loader', 'process-exhaustion' ]);

async function ignoreCoverageDisposalFailure(session: CoverageSession): Promise<void> {
    try {
        await session.dispose();
    } catch {
        return undefined;
    }

    return undefined;
}

function coverageSetupError(error: unknown): RunCollectionError {
    const cause: CoverageRunnerErrorCause = {
        error,
        kind: 'coverage-operation',
        phase: 'setup'
    };

    return new RunCollectionError(
        error instanceof Error ? `Coverage setup failed: ${error.message}` : 'Coverage setup failed.',
        { cause },
        'coverage'
    );
}

export async function openCoverageSession(
    request: CoverageSessionRequest,
    load: (request: CoverageSessionRequest) => Promise<CoverageSession>
): Promise<CoverageSession> {
    let session: CoverageSession | null = null;

    try {
        session = await load(request);
        await session.start();

        return session;
    } catch (error: unknown) {
        if (session !== null) {
            await ignoreCoverageDisposalFailure(session);
        }

        throw coverageSetupError(error);
    }
}

export function microtestCoveragePolicy(profile: ProfileConfig): CoveragePolicy {
    if (profile.testFamily !== 'microtest') {
        throw new Error('Coverage policy requires a microtest profile.');
    }

    return profile.coverage;
}

export function coverageExecutionCompleted(result: RunResult): boolean {
    return result.summary.crashed === 0 && result.summary.processExhausted === 0 &&
        result.runnerErrors.every(function coverageWasNotInterrupted(error) {
            return !interruptedCoverageErrorSubtypes.has(error.subtype);
        });
}

export async function startCoverageSession(
    request: CoverageSessionRequest,
    storage: StorageAdmission | null
): Promise<CoverageSession> {
    return await openCoverageSession(request, async function loadCoverageSession(input) {
        const coverage = await import('./coverage-session.ts');
        return await coverage.createCoverageSession(input, storage);
    });
}
