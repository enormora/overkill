import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import { type IsAssignable, isAssignableTo, isEqualTo } from '../../test-support/type-relations.ts';
import {
    testAsyncDisposable,
    testAsyncIterable,
    testAsyncIterator,
    testDisposable,
    testIterable,
    testIterator,
    type TestAsyncDisposable,
    type TestAsyncIterable,
    type TestAsyncIterator,
    type TestDisposable,
    type TestDouble,
    type TestIterable,
    type TestIterator
} from './doubles.entry-point.ts';

export const testNode = suite('Protocol doubles and member inference', [
    test('exports sync iterator and iterable doubles', function (scope) {
        const iterator = testIterator.yields([ 'created' ], 1);
        const iterable = testIterable.yields([ 'created' ], 1);

        scope.assert(types.equal<IsEqual<typeof iterator, TestIterator<string, number>>, true>());
        scope.assert(types.equal<
            IsAssignable<
                typeof iterator.next,
                TestDouble<
                    (...arguments_: readonly unknown[]) => IteratorResult<
                        string,
                        number
                    >
                >
            >,
            true
        >());
        const inferredResult3 = isEqualTo<IteratorObject<string, number>>()(iterator[Symbol.iterator]());
        scope.assert(types.equal<typeof inferredResult3, true>());
        scope.assert(types.equal<IsEqual<typeof iterable, TestIterable<string, number>>, true>());
        const inferredResult5 = isAssignableTo<TestDouble<() => TestIterator<string, number>>>()(
            iterable[Symbol.iterator]
        );
        scope.assert(types.equal<typeof inferredResult5, true>());
        return scope.assert.collect();
    }),
    test('exports async iterator and iterable doubles', function (scope) {
        const iterator = testAsyncIterator.yields([ 'created' ], 1);
        const iterable = testAsyncIterable.yields([ 'created' ], 1);

        scope.assert(types.equal<IsEqual<typeof iterator, TestAsyncIterator<string, number>>, true>());
        scope.assert(
            types.equal<
                IsAssignable<
                    typeof iterator.next,
                    TestDouble<(...arguments_: readonly unknown[]) => Promise<IteratorResult<string, number>>>
                >,
                true
            >()
        );
        const inferredResult8 = isAssignableTo<AsyncIterator<string, number, unknown>>()(
            iterator[Symbol.asyncIterator]()
        );
        scope.assert(types.equal<typeof inferredResult8, true>());
        scope.assert(types.equal<IsEqual<typeof iterable, TestAsyncIterable<string, number>>, true>());
        const inferredResult10 = isAssignableTo<TestDouble<() => TestAsyncIterator<string, number>>>()(
            iterable[Symbol.asyncIterator]
        );
        scope.assert(types.equal<typeof inferredResult10, true>());
        return scope.assert.collect();
    }),
    test('exports disposable doubles', function (scope) {
        const disposable = testDisposable();
        const asyncDisposable = testAsyncDisposable();

        scope.assert(types.equal<IsEqual<typeof disposable, TestDisposable>, true>());
        scope.assert(types.equal<IsAssignable<typeof disposable, Disposable>, true>());
        scope.assert(types.equal<IsAssignable<typeof disposable.dispose, TestDouble<() => void>>, true>());
        scope.assert(types.equal<IsEqual<typeof asyncDisposable, TestAsyncDisposable>, true>());
        scope.assert(types.equal<IsAssignable<typeof asyncDisposable, AsyncDisposable>, true>());
        scope.assert(
            types.equal<IsAssignable<typeof asyncDisposable.asyncDispose, TestDouble<() => Promise<void>>>, true>()
        );
        return scope.assert.collect();
    })
]);
