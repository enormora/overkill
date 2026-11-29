import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { DefinedReporter, FinalResultReporter } from '../engine/engine.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import { createOpenTelemetryReporter } from './reporter-opentelemetry.entry-point.ts';

export const testNode = suite('OpenTelemetry reporting contract', [
    test('returns the public final-result reporter contract', function (scope) {
        const inferredResult = isEqualTo<DefinedReporter<FinalResultReporter>>()(
            createOpenTelemetryReporter({ outputFile: 'traces.jsonl' })
        );
        scope.assert(types.equal<typeof inferredResult, true>());
        return scope.assert.collect();
    })
]);
