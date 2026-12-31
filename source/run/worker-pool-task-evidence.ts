import { mergeLeakDiagnostics, unreportedLeakDiagnostics } from '../engine/run-result.ts';
import { mergeResourceVersions } from '../resource-versions.ts';
import { workIdentityKey } from '../test-backbone/identity.ts';
import type { PerTestResult, RunResult } from './run-engine-primitives.ts';

type TaskResults = { readonly flatMap: (readonly RunResult[])['flatMap']; };

export function taskLeakDiagnostics(
    taskResults: TaskResults,
    perTest: readonly PerTestResult[]
): RunResult['leakDiagnostics'] {
    const reportedRuns = taskResults.flatMap(function readRun({ leakDiagnostics, perTest: reported }) {
        return [ { leakDiagnostics, perTest: reported } ];
    });
    const reportedWork = new Set(reportedRuns.flatMap(function readWork(result) {
        return result.perTest.map(function readKey(test) {
            return workIdentityKey(test.workId);
        });
    }));
    const unreportedTests = perTest.filter(function isUnreported(test) {
        return !reportedWork.has(workIdentityKey(test.workId));
    });
    return mergeLeakDiagnostics([
        ...reportedRuns,
        { leakDiagnostics: unreportedLeakDiagnostics, perTest: unreportedTests }
    ]);
}

export function taskResourceVersions(taskResults: TaskResults): RunResult['resourceVersions'] {
    return mergeResourceVersions(taskResults.flatMap(function reportedVersions(result) {
        return result.resourceVersions;
    }));
}
