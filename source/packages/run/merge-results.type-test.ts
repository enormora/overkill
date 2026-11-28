import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import type { MergeResultsCommand, MergeResultsInput, MergedRunRecord, mergeResults } from './run.entry-point.ts';

export const testNode = suite('Merging results from multiple runs', [
    test('requires nonempty inputs and returns a merged record', function (scope) {
        scope.assert(
            types.equal<
                IsEqual<typeof mergeResults, (command: MergeResultsCommand) => Promise<MergedRunRecord>>,
                true
            >()
        );
        scope.assert(types.equal<IsEqual<ReturnType<typeof mergeResults>, Promise<MergedRunRecord>>, true>());
        scope.assert(types.equal<IsEqual<MergeResultsCommand['inputs'][0], MergeResultsInput>, true>());
        scope.assert(
            types.equal<IsAssignable<{ readonly kind: 'path'; readonly path: string; }, MergeResultsInput>, true>()
        );
        scope.assert(types.equal<MergedRunRecord['kind'], 'merged'>());
        return scope.assert.collect();
    })
]);
