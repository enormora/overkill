import { z } from 'zod/v4';
import { serializeRunDiagnostics, type SerializedRunDiagnostics } from '../../run/run-record-result.ts';
import { workIdentityKey } from '../../test-backbone/identity.ts';
import type { PerTestResult, RunnerError } from '../../engine/run-result.ts';
import { classifyMutationCase, type MutationCaseClassification } from './mutation-case-classification.ts';
import { canonicalWork, type mutationLifecycleDataSchema } from './mutation-catalog.ts';

type MutationCaseObservation = {
    readonly id: string;
    readonly classification: MutationCaseClassification;
};
type LifecycleData = ReturnType<typeof mutationLifecycleDataSchema.parse>;
type MutationDiagnosticRecorder = {
    readonly record: (
        result: PerTestResult,
        errors: readonly RunnerError[],
        hitLimitExceeded: boolean
    ) => MutationCaseClassification;
    readonly snapshot: () => Pick<LifecycleData, 'caseFailures' | 'diagnostics' | 'infrastructureErrors'>;
};

export function observeMutationCases(
    root: string,
    results: readonly PerTestResult[],
    errors: readonly RunnerError[],
    hitLimitExceeded: (id: string) => boolean
): readonly MutationCaseObservation[] {
    return results.map(function observeCase(result) {
        const id = workIdentityKey(canonicalWork(root, result.workId));
        return { id, classification: classifyMutationCase(root, result, errors, hitLimitExceeded(id)) };
    });
}

export function mutationDiagnostics(
    observations: readonly MutationCaseObservation[],
    errors: readonly RunnerError[]
): Pick<LifecycleData, 'caseFailures' | 'infrastructureErrors'> {
    const attributed = new Set(observations.flatMap(function attributedErrors({ classification }) {
        return classification.kind === 'killed' || classification.kind === 'timeout' ? classification.runnerErrors : [];
    }));
    return {
        caseFailures: observations.flatMap(function failedCase({ id, classification }) {
            if (classification.kind === 'pass' || classification.kind === 'skip') {
                return [];
            }
            return { id, kind: classification.kind, message: classification.message };
        }),
        infrastructureErrors: errors
            .filter(function unclaimedError(error) {
                return !attributed.has(error);
            })
            .map(function errorMessage(error) {
                return error.message;
            })
    };
}

export function hasMutationExecutionError(
    diagnostics: Readonly<Pick<LifecycleData, 'caseFailures' | 'infrastructureErrors'>>
): boolean {
    return diagnostics.infrastructureErrors.length > 0 || diagnostics.caseFailures.some(function invalidCase(failure) {
        return failure.kind === 'error';
    });
}

export function createMutationDiagnostics(root: string, retainDiagnostics: boolean): MutationDiagnosticRecorder {
    const observations: MutationCaseObservation[] = [];
    const observedErrors = new Set<RunnerError>();
    const evidence: SerializedRunDiagnostics[] = [];
    return {
        record(result, errors, hitLimitExceeded) {
            const classification = classifyMutationCase(root, result, errors, hitLimitExceeded);
            observations.push({ id: workIdentityKey(canonicalWork(root, result.workId)), classification });
            for (const error of errors) {
                observedErrors.add(error);
            }
            if (retainDiagnostics && (result.verdict !== 'pass' || errors.length > 0)) {
                evidence.push(serializeRunDiagnostics({
                    resourceChecks: [],
                    artifacts: [],
                    perTest: [ result ],
                    runnerErrors: errors
                }));
            }
            return classification;
        },
        snapshot() {
            return {
                ...mutationDiagnostics(observations, Array.from(observedErrors)),
                diagnostics: retainDiagnostics
                    ? z.json().parse({
                        resourceChecks: [],
                        artifacts: [],
                        perTest: evidence.flatMap(function caseEvidence(entry) {
                            return entry.perTest;
                        }),
                        runnerErrors: evidence.flatMap(function caseErrors(entry) {
                            return entry.runnerErrors;
                        })
                    })
                    : null
            };
        }
    };
}
