import { inspect } from 'node:util';
import { MutantRunStatus, type MutantRunResult } from '@stryker-mutator/api/test-runner';
import { executionTermination } from '../../execution-termination.ts';
import { workIdentityKey } from '../../test-backbone/identity.ts';
import type { RunExecutionReply } from '../../run/execution-session-types.ts';
import { canonicalWork, type mutationLifecycleDataSchema } from './mutation-catalog.ts';
import { mutationDiagnostics, hasMutationExecutionError, observeMutationCases } from './mutation-diagnostics.ts';
import { mutationSnapshotError, type MutationInvocationExpectation } from './mutation-observation.ts';
import { hitLimitGuardMessage, isHitLimitGuard, isWrappedHitLimitGuard } from './mutation-hit-limit.ts';

import { isTimeoutInterruption } from './mutation-timeout.ts';

type InterruptedReply = Exclude<RunExecutionReply, { readonly kind: 'result'; }>;
type ParsedLifecycle = ReturnType<typeof mutationLifecycleDataSchema.safeParse>;
type LifecycleData = Readonly<ReturnType<typeof mutationLifecycleDataSchema.parse>>;
type Interruption = { readonly kind: 'error' | 'timeout'; readonly reason: string; };
const hitLimitInterruption = { kind: 'timeout', reason: 'Mutant exceeded its hit limit.' } as const;

function guardOnlyCause(cause: unknown): boolean {
    return cause === null || cause === undefined || isHitLimitGuard(cause);
}

function trackedHitLimitFailure(reply: Extract<InterruptedReply, { readonly kind: 'failure'; }>): boolean {
    if (reply.failure.kind === 'collection-error') {
        return reply.failure.errors.every(function isLoaderGuard(error) {
            return error.subtype === 'loader' && isHitLimitGuard(error.cause);
        });
    }
    if ([ 'config-error', 'resolution-error' ].includes(reply.failure.kind)) {
        return isWrappedHitLimitGuard(reply.failure.cause);
    }
    return reply.failure.kind === 'error' && reply.failure.name === 'Error' &&
        hitLimitGuardMessage(reply.failure.message) && guardOnlyCause(reply.failure.cause);
}

function interruptedBailError(
    data: LifecycleData,
    expectation: Extract<MutationInvocationExpectation, { readonly kind: 'mutant'; }>
): string | null {
    if (!data.bailed) {
        return null;
    }
    if (expectation.disableBail) {
        return 'Execution stopped despite disabled bail.';
    }
    const confirmedKill = data.caseFailures.some(function killed(failure) {
        return failure.kind === 'killed';
    });
    return confirmedKill ? null : 'Execution stopped without a confirmed eligible failure.';
}

function snapshotError(
    root: string,
    data: LifecycleData,
    expectation: Extract<MutationInvocationExpectation, { readonly kind: 'mutant'; }>
): string | null {
    const uncollected = data.catalog.length === 0 && data.selected.length === 0 && data.completed.length === 0 &&
        data.caseFailures.length === 0;
    const observation = uncollected ? null : mutationSnapshotError(root, data, expectation);
    return observation ?? interruptedBailError(data, expectation);
}

function interruptedDiagnostic(reply: InterruptedReply): string {
    if (reply.kind === 'timeout') {
        return 'Mutant invocation exceeded its deadline.';
    }
    return reply.failure.name === 'AggregateError'
        ? `${reply.failure.message}\n${inspect(reply.failure.cause, { depth: 6, maxArrayLength: null })}`
        : reply.failure.message;
}

function describeInterruption(reply: InterruptedReply, data: LifecycleData | null): Interruption {
    return reply.kind === 'failure' && data?.hitLimitExceeded === true && trackedHitLimitFailure(reply)
        ? hitLimitInterruption
        : { kind: reply.kind === 'timeout' ? 'timeout' : 'error', reason: interruptedDiagnostic(reply) };
}

function interruptedSnapshotResult(
    root: string,
    data: LifecycleData | null,
    expectation: Extract<MutationInvocationExpectation, { readonly kind: 'mutant'; }>,
    interruption: Interruption
): MutantRunResult {
    const invalid = data === null ? null : snapshotError(root, data, expectation);
    const diagnostics = data ?? mutationDiagnostics([], []);
    const message = [
        invalid,
        interruption.reason,
        ...diagnostics.infrastructureErrors,
        ...diagnostics.caseFailures.map(function caseMessage(failure) {
            return failure.message;
        })
    ]
        .filter(function presentMessage(part) {
            return part !== null;
        })
        .join('\n');
    if (invalid !== null || hasMutationExecutionError(diagnostics)) {
        return { status: MutantRunStatus.Error, errorMessage: message };
    }
    if (interruption.kind === 'timeout') {
        return { status: MutantRunStatus.Timeout, reason: message };
    }
    return { status: MutantRunStatus.Error, errorMessage: message };
}

export function hitLimitCollectionResult(
    root: string,
    reply: Extract<RunExecutionReply, { readonly kind: 'result'; }>,
    data: LifecycleData | null,
    expectation: Extract<MutationInvocationExpectation, { readonly kind: 'mutant'; }>
): MutantRunResult | null {
    const errors = reply.result.runnerErrors;
    const guardOnly = errors.length > 0 && errors.every(function collectionGuard(error) {
        return error.subtype === 'loader' && isWrappedHitLimitGuard(error.cause);
    });
    return guardOnly && data?.hitLimitExceeded === true && reply.result.perTest.length === 0
        ? interruptedSnapshotResult(root, data, expectation, hitLimitInterruption)
        : null;
}

export function interruptedMutantResult(
    root: string,
    reply: InterruptedReply,
    expectation: Extract<MutationInvocationExpectation, { readonly kind: 'mutant'; }>,
    parsed: ParsedLifecycle
): MutantRunResult {
    if (reply.data === null) {
        return interruptedSnapshotResult(root, null, expectation, describeInterruption(reply, null));
    }
    if (!parsed.success) {
        return {
            status: MutantRunStatus.Error,
            errorMessage: `${interruptedDiagnostic(reply)}\nInvalid mutation lifecycle data: ${parsed.error.message}`
        };
    }
    return interruptedSnapshotResult(root, parsed.data, expectation, describeInterruption(reply, parsed.data));
}

export function interruptedCompletedMutant(
    root: string,
    reply: Extract<RunExecutionReply, { readonly kind: 'result'; }>,
    expectation: Extract<MutationInvocationExpectation, { readonly kind: 'mutant'; }>,
    parsed: ParsedLifecycle
): MutantRunResult {
    const errors = reply.result.runnerErrors.filter(function independentFailure(error) {
        return !isTimeoutInterruption(error) ||
            !reply.deadlineExceeded && executionTermination(error.cause) !== 'hard-timeout';
    });
    const completed = new Set(parsed.data?.completed);
    const cases = reply.result.perTest.filter(function completedCase(result) {
        return completed.has(workIdentityKey(canonicalWork(root, result.workId)));
    });
    const diagnostics = mutationDiagnostics(
        observeMutationCases(root, cases, reply.result.runnerErrors, function hitLimit() {
            return parsed.data?.hitLimitExceeded === true;
        }),
        errors
    );
    if (hasMutationExecutionError(diagnostics)) {
        return interruptedMutantResult(
            root,
            {
                kind: 'failure',
                artifacts: reply.result.artifacts,
                data: reply.data,
                failure: {
                    kind: 'error',
                    name: 'Error',
                    stack: null,
                    cause: null,
                    message: diagnostics.infrastructureErrors.join('\n')
                }
            },
            expectation,
            parsed
        );
    }
    return interruptedMutantResult(
        root,
        { kind: 'timeout', artifacts: reply.result.artifacts, data: reply.data },
        expectation,
        parsed
    );
}
