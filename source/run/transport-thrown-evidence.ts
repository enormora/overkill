import { withSerializationBudget } from '../compare/serialization-context.ts';
import type { RunResult } from '../engine/run-result.ts';
import type { FailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';
import type { ReporterEvent } from '../engine/reporter.ts';
import { portableOutcome } from '../test-backbone/portable-outcome.ts';
import type { TestOutcome } from '../test-backbone/test-result.ts';

function projectOutcome(outcome: TestOutcome | null): TestOutcome | null {
    return outcome === null ? null : portableOutcome(outcome);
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
