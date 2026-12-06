import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { DefinedReporter, FinalResultReporter, RealTimeReporter } from '../engine/engine.entry-point.ts';
import type {
    createBriefFinalResultReporter,
    createBriefReporter,
    BriefReporterSinks
} from './reporter-brief.entry-point.ts';

export const testNode = suite('Brief run reporter options', [
    test('returns the public reporter lifecycle contracts', function (scope) {
        scope.assert(types.equal<
            IsEqual<
                typeof createBriefFinalResultReporter,
                () => DefinedReporter<FinalResultReporter<BriefReporterSinks>>
            >,
            true
        >());
        scope.assert(
            types.equal<
                IsEqual<typeof createBriefReporter, () => DefinedReporter<RealTimeReporter<BriefReporterSinks>>>,
                true
            >()
        );
        return scope.assert.collect();
    })
]);
