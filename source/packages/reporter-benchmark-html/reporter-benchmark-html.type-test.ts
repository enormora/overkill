import { test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { DefinedReporter, FinalResultReporter } from '../engine/engine.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import { createBenchmarkHtmlReporter, type BenchmarkHtmlReporterSinks } from './reporter-benchmark-html.entry-point.ts';

export const testNode = test('defines a final-result reporter with one file sink', function (scope) {
    const inferredResult = isEqualTo<DefinedReporter<FinalResultReporter<BenchmarkHtmlReporterSinks>>>()(
        createBenchmarkHtmlReporter({ outputFile: 'report.html' })
    );
    scope.assert(types.equal<typeof inferredResult, true>());
    scope.assert(types.rejectsCall('argument-type'), function () {
        return createBenchmarkHtmlReporter({});
    });
    return scope.assert.collect();
});
