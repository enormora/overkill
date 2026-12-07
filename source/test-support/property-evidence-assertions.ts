import {
    defineCompositeAssertion,
    type CompositeAssertionReturn,
    type CompositeCheckBuilder
} from '@overkill-dev/test/assert';
import type { PerTestResult, RunResult } from '../packages/engine/engine.entry-point.ts';

export function checkedInCorpusChecks(
    check: CompositeCheckBuilder<'assert'>,
    result: PerTestResult | undefined
): CompositeAssertionReturn<'assert'> {
    const evidence = result?.property?.invocations[0];
    if (evidence === undefined) {
        return check.defined(evidence);
    }
    if (evidence.summary === null) {
        return check.notNull(evidence.summary);
    }
    return check.greaterThan(evidence.summary.accounting.phases['checked-in-corpus'].executed, 0);
}

export const capturedPropertyFailure = defineCompositeAssertion({
    name: 'captures property failures without runner errors',
    assert(check, result: RunResult, expected: number) {
        return check.group([ check.equal(result.summary.failed, expected), check.deepEqual(result.runnerErrors, []) ]);
    }
});
