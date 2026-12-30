import { suite, table, test } from '@overkill-dev/test';
import type { BenchmarkProfilingRequest } from '../engine/benchmark-profiling.ts';
import {
    measuredProfileWork,
    profileAttachmentCoordinator,
    profileFiles,
    profiledWork,
    profileTarget,
    profileWindow,
    stagedProfile,
    selectedProfileWork as selected
} from '../test-support/benchmark-profile-fixture.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { runWithAttachmentCoordinator, currentAttachmentCoordinator } from './attachment-coordinator-context.ts';
import { collectBenchmarkProfiles, type DiagnosticExecution } from './benchmark-profile-pass.ts';
import { benchmarkProfilingRequest } from './benchmark-profiling-context.ts';
import { formatBenchmarkProfileReport, readBenchmarkProfileReport } from './benchmark-profile-report.ts';
import type { RunResult } from './run-engine-primitives.ts';

const bothKinds: BenchmarkProfilingRequest = { kinds: [ 'heap', 'cpu' ] };
const noDiagnostics: DiagnosticExecution = async function unexpectedDiagnostic() {
    throw new Error('Unexpected diagnostic execution.');
};
const unsupported = { status: 'unavailable', reason: 'Node instrumentation is disabled.' } as const;

function diagnosticExecution(name: string, reason: string, measured: RunResult): DiagnosticExecution {
    return async function execute() {
        if (name === 'diagnostic crash') {
            throw new Error(reason);
        }
        if (name === 'unfinished diagnostic') {
            return runResultFactory.build({});
        }
        return name === 'attributed failure'
            ? {
                ...measured,
                runnerErrors: runResultFactory
                    .build({
                        runnerErrors: [ { message: reason, attributedToWork: profiledWork } ]
                    })
                    .runnerErrors
            }
            : measured;
    };
}

export const testNode = suite('benchmark profile publication', [
    test('runs CPU then heap and attaches artifacts without changing the measurement', async function (scope) {
        const measured = measuredProfileWork(profiledWork);
        const files = profileFiles(stagedProfile, false);
        const profiled = await benchmarkProfilingRequest.run(bothKinds, async function collect() {
            return await runWithAttachmentCoordinator(profileAttachmentCoordinator(false), async function () {
                return await collectBenchmarkProfiles(
                    selected,
                    measured,
                    async function runDiagnostic(selection, pass) {
                        scope.assert.equal(currentAttachmentCoordinator(), null);
                        scope.assert.deepEqual(selection, {
                            kind: 'filter',
                            filter: {
                                kind: 'any',
                                filters: [ { kind: 'work-id', id: profiledWork } ]
                            }
                        });
                        scope.assert.equal(pass.directory, '/staging');
                        return measured;
                    },
                    files.publication
                );
            });
        });
        scope.assert.deepEqual(profiled.perTest, measured.perTest);
        scope.assert.deepEqual(files.released, [ '/staging', '/staging' ]);
        scope.assert.deepEqual(formatBenchmarkProfileReport(profiled), [
            'CPU profile for example.bench.ts: work [workload="small"]: "retained.cpuprofile"',
            'Heap profile for example.bench.ts: work [workload="small"]: "retained.heapprofile"'
        ]);
        const report = readBenchmarkProfileReport(profiled);
        scope.assert.deepEqual(
            report?.profiles.map(function nativePath({ kind, outcome }) {
                return [ kind, outcome.status === 'captured' ? outcome.path : null ];
            }) ?? [],
            [ [ 'cpu', 'retained.cpuprofile' ], [ 'heap', 'retained.heapprofile' ] ]
        );
        return scope.assert.collect();
    }),
    table({
        title: 'retains a reason for each diagnostic outcome',
        cases: [
            {
                name: 'target unavailable',
                contents: unsupported,
                reason: unsupported.reason,
                status: 'unavailable',
                evidence: ''
            },
            {
                name: 'unfinished diagnostic',
                contents: stagedProfile,
                reason: 'The diagnostic workload did not complete successfully.',
                status: 'incomplete',
                evidence: ' ("retained.cpuprofile")'
            },
            {
                name: 'missing output',
                contents: null,
                reason: 'The diagnostic workload did not return a profile.',
                status: 'unavailable',
                evidence: ''
            },
            {
                name: 'retention failure',
                contents: stagedProfile,
                reason: 'Artifact quota exhausted.',
                status: 'incomplete',
                evidence: ''
            },
            {
                name: 'interrupted window',
                contents: {
                    status: 'incomplete',
                    reason: 'Window interrupted.',
                    target: profileTarget,
                    window: profileWindow,
                    path: null
                },
                reason: 'Window interrupted.',
                status: 'incomplete',
                evidence: ''
            },
            {
                name: 'diagnostic crash',
                contents: stagedProfile,
                reason: 'Diagnostic worker exited.',
                status: 'incomplete',
                evidence: ' ("retained.cpuprofile")'
            },
            {
                name: 'attributed failure',
                contents: stagedProfile,
                reason: 'Diagnostic workload failed.',
                status: 'incomplete',
                evidence: ' ("retained.cpuprofile")'
            },
            {
                name: 'cleanup failure',
                contents: stagedProfile,
                reason: 'Staging cleanup failed.',
                status: 'unavailable',
                evidence: ''
            }
        ],
        caseTitle({ name }) {
            return name;
        },
        async test(scope) {
            const { name, contents, reason, status, evidence } = scope.parameters;
            const files = profileFiles(contents, name === 'cleanup failure');
            const measured = measuredProfileWork(profiledWork);
            const execute = diagnosticExecution(name, reason, measured);
            const result = await benchmarkProfilingRequest.run({ kinds: [ 'cpu' ] }, async function collect() {
                return await runWithAttachmentCoordinator(
                    profileAttachmentCoordinator(name === 'retention failure'),
                    async function () {
                        return await collectBenchmarkProfiles(selected, measured, execute, files.publication);
                    }
                );
            });
            scope.assert.deepEqual(result.runnerErrors, []);
            scope.assert.deepEqual(files.released, [ '/staging' ]);
            scope.assert.partialDeepEqual(readBenchmarkProfileReport(result)?.profiles[0]?.outcome ?? {}, {
                status,
                reason
            });
            scope.assert.deepEqual(formatBenchmarkProfileReport(result), [
                `CPU profile for example.bench.ts: work [workload="small"] ${status}: "${reason}"${evidence}`
            ]);
            return scope.assert.collect();
        }
    }),
    test('preserves skipped and unfinished workload explanations', async function (scope) {
        const measured = runResultFactory.build({
            perTest: [ {
                id: profiledWork.case,
                workId: profiledWork,
                outcome: { kind: 'skip', reason: 'Skipped by policy.' }
            } ]
        });
        const files = profileFiles(null, false);
        const result = await benchmarkProfilingRequest.run({ kinds: [ 'cpu' ] }, async function collect() {
            return await runWithAttachmentCoordinator(profileAttachmentCoordinator(false), async function () {
                return await collectBenchmarkProfiles(selected, measured, noDiagnostics, files.publication);
            });
        });
        scope.assert.deepEqual(files.released, []);
        scope.assert.deepEqual(formatBenchmarkProfileReport(result), [
            'CPU profile for example.bench.ts: work [workload="small"] unavailable: "Skipped by policy."'
        ]);
        return scope.assert.collect();
    }),
    test('reports an unavailable artifact store without altering a run', async function (scope) {
        const measured = measuredProfileWork(profiledWork);
        const files = profileFiles(null, false);
        const result = await benchmarkProfilingRequest.run({ kinds: [ 'cpu' ] }, async function collect() {
            return await collectBenchmarkProfiles(selected, measured, noDiagnostics, files.publication);
        });
        scope.assert.deepEqual(result.perTest, measured.perTest);
        scope.assert.deepEqual(result.runnerErrors, []);
        scope.assert.deepEqual(formatBenchmarkProfileReport(result), [
            'CPU profile for example.bench.ts: work [workload="small"] unavailable: "Artifact storage is unavailable."'
        ]);
        return scope.assert.collect();
    }),
    test('reports selected workloads that never executed', async function (scope) {
        const measured = runResultFactory.build({});
        const files = profileFiles(null, false);
        const result = await benchmarkProfilingRequest.run({ kinds: [ 'heap' ] }, async function collect() {
            return await runWithAttachmentCoordinator(profileAttachmentCoordinator(false), async function () {
                return await collectBenchmarkProfiles(selected, measured, noDiagnostics, files.publication);
            });
        });
        scope.assert.deepEqual(files.released, []);
        scope.assert.deepEqual(formatBenchmarkProfileReport(result), [
            'Heap profile for example.bench.ts: work [workload="small"] unavailable: "The selected workload did not execute."'
        ]);
        return scope.assert.collect();
    }),
    test('keeps older results readable without profile evidence', function (scope) {
        const result: RunResult = runResultFactory.build({});
        scope.assert.equal(readBenchmarkProfileReport(result), null);
        scope.assert.deepEqual(formatBenchmarkProfileReport(result), []);
        return scope.assert.collect();
    })
]);
