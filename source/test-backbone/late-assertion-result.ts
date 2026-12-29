import type { PerTestResult, TestContractFailure } from './test-result.ts';

function lateAssertionOutcome(
    outcome: PerTestResult['outcome'],
    lateFailures: readonly TestContractFailure[]
): Extract<PerTestResult['outcome'], { readonly kind: 'fail'; }> | null {
    const current = outcome?.kind === 'fail' ? outcome.failures : [];
    const failures = Array.from(new Set([ ...current, ...lateFailures ]));
    const [ first, ...rest ] = failures;
    return first === undefined || failures.length === current.length
        ? null
        : { kind: 'fail', failures: [ first, ...rest ] };
}

export function retainLateAssertionFailures<Executed extends { readonly result: PerTestResult; }>(
    executed: Executed,
    lateFailures: readonly TestContractFailure[]
): Executed {
    const { result } = executed;
    const outcome = lateAssertionOutcome(result.outcome ?? result.attempts[0].outcome, lateFailures);
    if (outcome === null) {
        return executed;
    }
    const verdict = [ 'pass', 'inconclusive' ].includes(result.verdict) ? 'fail' : result.verdict;
    const isMissingOutcome = result.outcome === null;
    const caseOutcome = isMissingOutcome && verdict !== 'fail' ? null : outcome;
    return {
        ...executed,
        result: {
            ...result,
            outcome: caseOutcome,
            verdict,
            attempts: [ { ...result.attempts[0], outcome, verdict } ]
        }
    };
}
