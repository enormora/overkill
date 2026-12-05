import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { isEqualTo } from '../../test-support/type-relations.ts';
import type { DefinedReporter, FinalResultReporter } from '../engine/engine.entry-point.ts';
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
