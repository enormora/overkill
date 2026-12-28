import { defaultSamplingPolicy } from '../bench/sampling-policy.ts';
import type { WorkId } from '../test-backbone/identity.ts';
import type { BenchmarkExecutionResult } from '../engine/benchmark-result.ts';
import type {
    BenchmarkProfileTarget,
    BenchmarkProfileWindow
} from '../engine/benchmark-profiling.ts';
import type { RunResult } from '../engine/run-result.ts';
import type { AttachmentCoordinator } from '../run/attachment-coordinator-context.ts';
import type { ProfilePublication } from '../run/benchmark-profile-pass.ts';
import { attachmentCoordinationForWork } from './attachment-coordination.ts';
import { diagnosticRun } from './diagnostic-run.ts';
import { runResultFactory } from './run-result-factory.ts';

export const profiledWork: WorkId = {
    case: { file: 'example.bench.ts', params: null, suite: [], title: 'work' },
    familyVariant: null,
    runtimes: [],
    workload: { name: 'small', params: {} }
};
export const profileTarget: BenchmarkProfileTarget = { kind: 'worker', pid: 11, threadId: 2, nodeVersion: '26.9.0' };
export const profileWindow: BenchmarkProfileWindow = { elapsedMilliseconds: 10, limitMilliseconds: 1000 };
export const stagedProfile = {
    status: 'captured',
    target: profileTarget,
    window: profileWindow,
    path: '/staging/temporary.cpuprofile'
} as const;

export const selectedProfileWork = (function () {
    const run = diagnosticRun('plain', false, { mode: 'off', selectors: [] });
    return {
        ...run,
        facts: {
            ...run.facts,
            cases: run.facts.cases.slice(0, 1).map(function profileCase(entry) {
                return { ...entry, workId: profiledWork, id: profiledWork.case };
            })
        }
    };
})();

const measuredBenchmark: BenchmarkExecutionResult = {
    timeline: null,
    normalization: null,
    lifecycle: null,
    samples: 2,
    budgets: [],
    status: 'complete',
    workload: { name: 'small', params: {} },
    policy: defaultSamplingPolicy,
    assumption: 'independent-stationary-observations',
    metrics: {},
    rawSamples: { status: 'omitted', reference: null, reason: 'In-memory result.' }
};
export function measuredProfileWork(work: WorkId): RunResult {
    const run = runResultFactory.build({ perTest: [ { workId: work, id: work.case, verdict: 'pass' } ] });
    return {
        ...run,
        perTest: run.perTest.map(function attachMeasurement(test) {
            return { ...test, benchmark: measuredBenchmark };
        })
    };
}

export function profileAttachmentCoordinator(reject: boolean): AttachmentCoordinator {
    return {
        ...attachmentCoordinationForWork(null, [ profiledWork ]).coordinator,
        async retainBenchmarkProfile({ kind }) {
            if (reject) {
                throw new Error('Artifact quota exhausted.');
            }
            return kind === 'cpu' ? 'retained.cpuprofile' : 'retained.heapprofile';
        }
    };
}

type ProfileFiles = {
    readonly publication: ProfilePublication;
    readonly released: readonly string[];
};
export function profileFiles(contents: unknown, cleanupFailure: boolean): ProfileFiles {
    const released: string[] = [];
    return {
        released,
        publication: {
            async withAttachments() {
                throw new Error('Artifact storage is unavailable.');
            },
            staging: {
                async createDirectory() {
                    return '/staging';
                },
                async readOutcome() {
                    return JSON.stringify(contents);
                },
                async removeDirectory(path) {
                    released.push(path);
                    if (cleanupFailure) {
                        throw new Error('Staging cleanup failed.');
                    }
                }
            }
        }
    };
}
