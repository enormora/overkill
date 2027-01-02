import { messageWithReasons } from '../compare/failure-reasons.ts';
import { runStatusFromSummary, type PerTestResult, type RunResult } from '../engine/run-result.ts';
import type { PropertyCorpusSnapshot } from '../test-backbone/property-corpus.ts';
import type { CorpusDiagnostic } from './property-corpus-cache.ts';

function appendCorpusDiagnostics(testCase: PerTestResult, diagnostics: readonly CorpusDiagnostic[]): PerTestResult {
    if (testCase.property === null) {
        return testCase;
    }
    const property = {
        invocations: testCase.property.invocations.map(function diagnosedInvocation(invocation) {
            return {
                ...invocation,
                diagnostics: [
                    ...invocation.diagnostics,
                    ...diagnostics.map(function diagnostic(item) {
                        return { reason: item.reason, observation: null };
                    })
                ]
            };
        })
    };
    return { ...testCase, property };
}

export function confirmedWitnesses(result: RunResult): PropertyCorpusSnapshot['localCache'] {
    return result.perTest.flatMap(function caseWitnesses(testCase) {
        return testCase.property?.invocations.flatMap(function confirmed(invocation) {
            return invocation.confirmedWitness === null ? [] : [ invocation.confirmedWitness ];
        }) ?? [];
    });
}

export function resultWithCorpusDiagnostics(result: RunResult, diagnostics: readonly CorpusDiagnostic[]): RunResult {
    return {
        ...result,
        perTest: result.perTest.map(function diagnosed(testCase) {
            return appendCorpusDiagnostics(testCase, diagnostics);
        })
    };
}

export function resultWithCorpusWriteFailure(result: RunResult, cause: unknown): RunResult {
    const runnerErrors = [ ...result.runnerErrors, {
        attributedToAttempt: null,
        attributedTo: null,
        cause,
        diagnostics: [],
        message: messageWithReasons('Failed to write property corpus.', cause),
        subtype: 'runtime-state' as const
    } ];

    return { ...result, runnerErrors, status: runStatusFromSummary(result.summary, runnerErrors) };
}
