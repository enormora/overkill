import { serializeValue } from '../compare/serialized-value.ts';
import { withSerializationBudget } from '../compare/serialization-context.ts';
import type { RunResult, TestFailure, TestOutcome } from '../engine/run-result.ts';
import type { FailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';
import type { ReporterEvent } from '../engine/reporter.ts';

function projectFailure(failure: TestFailure): TestFailure {
    if (failure.kind !== 'body-error' && failure.kind !== 'cleanup-error') {
        return failure;
    }
    const { error } = failure;
    return error.thrownEncoding === 'serialized' ? failure : {
        ...failure,
        error: { ...error, thrown: serializeValue(error.thrown), thrownEncoding: 'serialized' }
    };
}

function projectOutcome(outcome: TestOutcome | null): TestOutcome | null {
    if (outcome?.kind !== 'fail') {
        return outcome;
    }
    const [ first, ...remaining ] = outcome.failures;
    return { ...outcome, failures: [ projectFailure(first), ...remaining.map(projectFailure) ] };
}

export function projectTransportEvent(event: ReporterEvent): ReporterEvent {
    return event.kind === 'test-end' ? { ...event, outcome: projectOutcome(event.outcome) } : event;
}

export function projectTransportResult(result: RunResult, policy: FailureArtifactPolicy): RunResult {
    return withSerializationBudget(policy.serialization, function projectOutcomes() {
        return {
            ...result,
            perTest: result.perTest.map(function projectTest(test) {
                const [ first, ...remaining ] = test.attempts;
                return {
                    ...test,
                    outcome: projectOutcome(test.outcome),
                    attempts: [
                        { ...first, outcome: projectOutcome(first.outcome) },
                        ...remaining.map(function (attempt) {
                            return { ...attempt, outcome: projectOutcome(attempt.outcome) };
                        })
                    ]
                };
            })
        };
    });
}
