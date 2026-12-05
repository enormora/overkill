import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    describeProfileFailure,
    profileExtension,
    profileLocation,
    profileWorkKey
} from './benchmark-profile-evidence.ts';
import type {
    BenchmarkProfileKind,
    BenchmarkProfileOutcome,
    BenchmarkProfilePass,
    BenchmarkProfileReport,
    RunResult
} from './run-engine-primitives.ts';
import { currentAttachmentCoordinator, runWithAttachmentCoordinator } from './attachment-coordinator-context.ts';
import { benchmarkProfilePass, benchmarkProfilingRequest } from './benchmark-profiling-context.ts';
import { benchmarkProfilingAdapter, parseBenchmarkProfileOutcome } from './benchmark-profile-report.ts';
import {
    executeWithProfileAttachments,
    type ProfileRunStorage as ProfileRunStorageDefinition
} from './runtime-attachment-boundary.ts';
import type { ResolvedRun, RunSelection } from './run-types.ts';

type ProfileStaging = {
    readonly createDirectory: () => Promise<string>;
    readonly readOutcome: (path: string) => Promise<string>;
    readonly removeDirectory: (path: string) => Promise<void>;
};
const profileStaging: ProfileStaging = {
    async createDirectory() {
        return await mkdtemp(join(tmpdir(), 'overkill-benchmark-profile-'));
    },
    async readOutcome(path) {
        return await readFile(path, 'utf8');
    },
    async removeDirectory(path) {
        await rm(path, { recursive: true, force: true });
    }
};

export type ProfilePublication = {
    readonly staging: ProfileStaging;
    readonly withAttachments: (resolved: ResolvedRun, collect: () => Promise<RunResult>) => Promise<RunResult>;
};

export function createProfilePublication(storage: ProfileRunStorage): ProfilePublication {
    return {
        staging: profileStaging,
        async withAttachments(resolved, collect) {
            return await executeWithProfileAttachments(resolved, storage.dependencies, collect, storage.record);
        }
    };
}

type MeasuredWork = RunResult['perTest'][number];
type ProfileRow = BenchmarkProfileReport['profiles'][number];
export type ProfileRunStorage = ProfileRunStorageDefinition;
export type DiagnosticExecution = (selection: RunSelection, pass: BenchmarkProfilePass) => Promise<RunResult>;
type DiagnosticFailure = { readonly kind: 'failed'; readonly reason: string; };
type DiagnosticSuccess = { readonly kind: 'finished'; readonly result: RunResult; };
type DiagnosticResult = DiagnosticFailure | DiagnosticSuccess;

function selectCompletedWork(completed: readonly MeasuredWork[]): RunSelection {
    const [ first, ...rest ] = completed.map(function byIdentity(test) {
        return { kind: 'work-id' as const, id: test.workId };
    });
    return first === undefined ? { kind: 'none' } : {
        kind: 'filter',
        filter: { kind: 'any', filters: [ first, ...rest ] }
    };
}

async function retainProfile(measured: MeasuredWork, kind: BenchmarkProfileKind, source: string): Promise<string> {
    const coordinator = currentAttachmentCoordinator();
    const attempt = measured.attempts.at(-1)?.attempt;
    const isMissingRetainBenchmarkProfile = coordinator?.retainBenchmarkProfile === undefined;
    if (isMissingRetainBenchmarkProfile || attempt === undefined) {
        throw new Error('Profile artifact storage is unavailable.');
    }
    return await coordinator.retainBenchmarkProfile({ work: measured.workId, attempt, kind, source });
}

async function readStagedOutcome(
    location: string,
    reason: string | null,
    staging: ProfileStaging
): Promise<BenchmarkProfileOutcome> {
    try {
        return parseBenchmarkProfileOutcome(JSON.parse(await staging.readOutcome(`${location}.json`)));
    } catch {
        return { status: 'unavailable', reason: reason ?? 'The diagnostic workload did not return a profile.' };
    }
}

type StagedProfile = Exclude<BenchmarkProfileOutcome, { readonly status: 'unavailable'; }>;

async function publishProfile(
    outcome: StagedProfile,
    measured: MeasuredWork,
    kind: BenchmarkProfileKind,
    location: string
): Promise<StagedProfile> {
    if (outcome.path === null) {
        return outcome;
    }
    try {
        const path = await retainProfile(measured, kind, `${location}.${profileExtension(kind)}`);
        return { ...outcome, path };
    } catch (error: unknown) {
        return { ...outcome, status: 'incomplete', path: null, reason: describeProfileFailure(error) };
    }
}

async function readProfile(
    pass: BenchmarkProfilePass,
    measured: MeasuredWork,
    reason: string | null,
    staging: ProfileStaging
): Promise<BenchmarkProfileOutcome> {
    const location = profileLocation(pass, measured.workId);
    const outcome = await readStagedOutcome(location, reason, staging);
    if (outcome.status === 'unavailable') {
        return outcome;
    }
    const published = await publishProfile(outcome, measured, pass.kind, location);
    return reason === null || published.status === 'incomplete'
        ? published
        : { ...published, status: 'incomplete', reason };
}

async function executeDiagnostic(
    pass: BenchmarkProfilePass,
    selection: RunSelection,
    execute: DiagnosticExecution
): Promise<DiagnosticResult> {
    try {
        const result = await benchmarkProfilePass.run(pass, async function executeProfilePass() {
            return await runWithAttachmentCoordinator(null, async function executeWithFreshAttachments() {
                return await execute(selection, pass);
            });
        });
        return { kind: 'finished', result };
    } catch (error: unknown) {
        return { kind: 'failed', reason: describeProfileFailure(error) };
    }
}

function diagnosticFailure(diagnostic: DiagnosticResult, key: string): string | null {
    if (diagnostic.kind === 'failed') {
        return diagnostic.reason;
    }
    const error = diagnostic.result.runnerErrors.find(function attributed(incoming) {
        const work = incoming.attributedToWork;
        return work !== undefined && work !== null && profileWorkKey(work) === key;
    });
    if (error !== undefined) {
        return describeProfileFailure(new Error(error.message));
    }
    const test = diagnostic.result.perTest.find(function byIdentity(incoming) {
        return profileWorkKey(incoming.workId) === key;
    });
    return test?.verdict === 'pass' ? null : 'The diagnostic workload did not complete successfully.';
}

async function captureProfileKind(
    pass: BenchmarkProfilePass,
    measured: readonly MeasuredWork[],
    execute: DiagnosticExecution,
    staging: ProfileStaging
): Promise<ReadonlyMap<string, BenchmarkProfileOutcome>> {
    const diagnostic = await executeDiagnostic(pass, selectCompletedWork(measured), execute);
    const outcomes = new Map<string, BenchmarkProfileOutcome>();
    for (const test of measured) {
        const key = profileWorkKey(test.workId);
        outcomes.set(key, await readProfile(pass, test, diagnosticFailure(diagnostic, key), staging));
    }
    return outcomes;
}

async function collectProfileKind(
    kind: BenchmarkProfileKind,
    measured: readonly MeasuredWork[],
    execute: DiagnosticExecution,
    staging: ProfileStaging
): Promise<ReadonlyMap<string, BenchmarkProfileOutcome>> {
    if (measured.length === 0) {
        return new Map();
    }
    const directory = await staging.createDirectory();
    try {
        return await captureProfileKind({ directory, kind }, measured, execute, staging);
    } finally {
        await staging.removeDirectory(directory);
    }
}

function withProfileReport(result: RunResult, profiles: readonly ProfileRow[]): RunResult {
    const facts: BenchmarkProfileReport = { version: 1, profiles };
    return {
        ...result,
        artifacts: [ ...result.artifacts, {
            id: {
                attempt: null,
                familyVariant: null,
                runtimes: [],
                scope: { kind: 'run' },
                sequence: result.artifacts.length,
                subtype: 'adapter',
                workload: null
            },
            payload: { kind: 'adapter', adapter: benchmarkProfilingAdapter, facts },
            source: 'native'
        } ]
    };
}

function unavailableMeasurementReason(test: MeasuredWork | undefined): string {
    if (test === undefined) {
        return 'The selected workload did not execute.';
    }
    const { outcome, verdict } = test;
    if (outcome?.kind === 'skip' || outcome?.kind === 'inconclusive') {
        return describeProfileFailure(new Error(outcome.reason));
    }
    return `The selected workload did not complete ordinary benchmark sampling (${verdict}).`;
}

async function collectProfileRows(
    resolved: ResolvedRun,
    result: RunResult,
    kinds: readonly BenchmarkProfileKind[],
    capture: (
        kind: BenchmarkProfileKind,
        completed: readonly MeasuredWork[]
    ) => Promise<ReadonlyMap<string, BenchmarkProfileOutcome>>
): Promise<RunResult> {
    const completed = result.perTest.filter(function finishedSampling(test) {
        return test.benchmark?.status === 'complete';
    });
    const measured = new Map(result.perTest.map(function selected(test) {
        return [ profileWorkKey(test.workId), test ];
    }));
    const profiles: ProfileRow[] = [];
    for (const kind of kinds) {
        const captured = await capture(kind, completed);
        for (const { workId: work } of resolved.facts.cases) {
            const key = profileWorkKey(work);
            profiles.push({
                work,
                kind,
                outcome: captured.get(key) ?? {
                    status: 'unavailable',
                    reason: unavailableMeasurementReason(measured.get(key))
                }
            });
        }
    }
    return withProfileReport(result, profiles);
}

async function collectWithStorage(
    resolved: ResolvedRun,
    publication: ProfilePublication,
    collect: () => Promise<RunResult>
): Promise<RunResult> {
    if (currentAttachmentCoordinator() !== null || resolved.facts.cases.length === 0) {
        return await collect();
    }
    return await publication.withAttachments(resolved, collect);
}

export async function collectBenchmarkProfiles(
    resolved: ResolvedRun,
    result: RunResult,
    execute: DiagnosticExecution,
    publication: ProfilePublication
): Promise<RunResult> {
    const request = benchmarkProfilingRequest.getStore();
    if (request === undefined || benchmarkProfilePass.getStore() !== undefined) {
        return result;
    }
    const kinds = ([ 'cpu', 'heap' ] as const).filter(function requested(kind) {
        return request.kinds.includes(kind);
    });
    try {
        return await collectWithStorage(resolved, publication, async function collectProfiles() {
            return await collectProfileRows(resolved, result, kinds, async function capture(kind, completed) {
                return await collectProfileKind(kind, completed, execute, publication.staging);
            });
        });
    } catch (error: unknown) {
        const reason = describeProfileFailure(error);
        const profiles = resolved.facts.cases.flatMap(function unavailableProfiles({ workId: work }) {
            return kinds.map(function createUnavailableProfile(kind): ProfileRow {
                return { work, kind, outcome: { status: 'unavailable', reason } };
            });
        });
        return withProfileReport(result, profiles);
    }
}
