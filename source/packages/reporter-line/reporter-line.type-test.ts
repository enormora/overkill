import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { DefinedReporter, FinalResultReporter, RealTimeReporter } from '../engine/engine.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import {
    createLineProgressReporter,
    createLineReporter,
    createLineTreeReporter
} from './reporter-line.entry-point.ts';

export const testNode = suite('Line reporter modes and output contracts', [
    test('returns the public real-time reporter contract', function (scope) {
        const inferredResult = isEqualTo<DefinedReporter<RealTimeReporter>>()(createLineReporter());
        scope.assert(types.equal<typeof inferredResult, true>());
        const inferredResult2 = isEqualTo<DefinedReporter<RealTimeReporter>>()(createLineReporter({ verbose: true }));
        scope.assert(types.equal<typeof inferredResult2, true>());
        return scope.assert.collect();
    }),
    test('exposes progress and tree presentation variants', function (scope) {
        const inferredResult3 = isEqualTo<DefinedReporter<RealTimeReporter>>()(createLineProgressReporter());
        scope.assert(types.equal<typeof inferredResult3, true>());
        const inferredResult4 = isEqualTo<DefinedReporter<RealTimeReporter>>()(
            createLineProgressReporter({ showPassing: false, verbose: true })
        );
        scope.assert(types.equal<typeof inferredResult4, true>());
        const inferredResult5 = isEqualTo<DefinedReporter<FinalResultReporter>>()(createLineTreeReporter());
        scope.assert(types.equal<typeof inferredResult5, true>());
        const inferredResult6 = isEqualTo<DefinedReporter<FinalResultReporter>>()(
            createLineTreeReporter({ showPassing: false, verbose: true })
        );
        scope.assert(types.equal<typeof inferredResult6, true>());
        return scope.assert.collect();
    })
]);
