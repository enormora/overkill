import { serializeValue } from '../compare/serialized-value.ts';
import type { TestFailure, TestOutcome } from './test-result.ts';

function portableFailure(failure: TestFailure): TestFailure {
    if (failure.kind !== 'body-error' && failure.kind !== 'cleanup-error') {
        return failure;
    }
    const { error } = failure;
    return error.thrownEncoding === 'serialized' ? failure : {
        ...failure,
        error: { ...error, thrown: serializeValue(error.thrown), thrownEncoding: 'serialized' }
    };
}

export function portableOutcome(outcome: TestOutcome): TestOutcome {
    if (outcome.kind !== 'fail') {
        return outcome;
    }
    const [ first, ...remaining ] = outcome.failures;
    return { ...outcome, failures: [ portableFailure(first), ...remaining.map(portableFailure) ] };
}
