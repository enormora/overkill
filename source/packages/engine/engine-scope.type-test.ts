import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import type {
    AssertAssertionFacade,
    AssertionOptions,
    InFlightTask,
    RequireAssertionFacade,
    TestScope,
    TestScopeAssertContext,
    TestRandom,
    ThrownMatcher
} from './engine.entry-point.ts';

type ExpectedAssertFacadeKeys = keyof {
    readonly annotated: true;
    readonly array: true;
    readonly arrayContainsPartial: true;
    readonly between: true;
    readonly boolean: true;
    readonly deepEqual: true;
    readonly defined: true;
    readonly empty: true;
    readonly endsWith: true;
    readonly equal: true;
    readonly fail: true;
    readonly false: true;
    readonly function: true;
    readonly greaterThan: true;
    readonly greaterThanOrEqual: true;
    readonly hasProperty: true;
    readonly includes: true;
    readonly instanceOf: true;
    readonly length: true;
    readonly lessThan: true;
    readonly lessThanOrEqual: true;
    readonly match: true;
    readonly membersPartialDeepEqual: true;
    readonly notDeepEqual: true;
    readonly notEmpty: true;
    readonly notEqual: true;
    readonly notMatch: true;
    readonly notNull: true;
    readonly null: true;
    readonly number: true;
    readonly object: true;
    readonly partialDeepEqual: true;
    readonly rejects: true;
    readonly startsWith: true;
    readonly string: true;
    readonly throws: true;
    readonly true: true;
    readonly undefined: true;
};
type ExpectedTestScopeAssertContextKeys = ExpectedAssertFacadeKeys | 'collect';
type ExpectedTestScopeKeys = keyof {
    readonly debug: true;
    readonly seed: true;
    readonly random: true;
    readonly assert: true;
    readonly cleanup: true;
    readonly drainMicrotasks: true;
    readonly plan: true;
    readonly require: true;
    readonly settleAsyncWork: true;
    readonly signal: true;
    readonly startInFlight: true;
    readonly yieldToNextTurn: true;
};
type ExpectedRequireFacadeKeys = keyof {
    readonly annotated: true;
    readonly array: true;
    readonly boolean: true;
    readonly defined: true;
    readonly function: true;
    readonly hasProperty: true;
    readonly instanceOf: true;
    readonly notNull: true;
    readonly null: true;
    readonly number: true;
    readonly object: true;
    readonly string: true;
};

declare const callUnderTest: InFlightTask<string>['rejects'];

export const testNode = suite('Injected test scope capabilities', [
    test('exposes case seeds and splittable randomness', function (scope) {
        scope.assert(types.equal<TestScope['seed'], bigint>());
        scope.assert(types.equal<IsEqual<TestScope['random'], TestRandom>, true>());
        scope.assert(types.equal<IsEqual<TestRandom['split'], () => readonly [TestRandom, TestRandom]>, true>());
        return scope.assert.collect();
    }),
    test('exposes the concept assert catalog without ok', function (scope) {
        scope.assert(types.equal<IsEqual<keyof AssertAssertionFacade, ExpectedAssertFacadeKeys>, true>());
        scope.assert(types.lacksKey<AssertAssertionFacade, 'collect'>());
        return scope.assert.collect();
    }),
    test('keeps builder collection on the test scope assert context only', function (scope) {
        scope.assert(types.equal<IsEqual<keyof TestScopeAssertContext, ExpectedTestScopeAssertContextKeys>, true>());
        return scope.assert.collect();
    }),
    test('exposes the narrow require catalog without equality or collect', function (scope) {
        scope.assert(types.equal<IsEqual<keyof RequireAssertionFacade, ExpectedRequireFacadeKeys>, true>());
        return scope.assert.collect();
    }),
    test('uses explicit message options and facades on test scope', function (scope) {
        scope.assert(types.equal<IsEqual<AssertionOptions, { readonly message: string; }>, true>());
        scope.assert(types.equal<IsEqual<keyof TestScope, ExpectedTestScopeKeys>, true>());
        scope.assert(types.equal<IsEqual<TestScope['assert'], TestScopeAssertContext>, true>());
        scope.assert(
            types.equal<IsEqual<TestScope['cleanup'], (callback: () => Promise<void> | void) => void>, true>()
        );
        scope.assert(types.equal<IsEqual<TestScope['drainMicrotasks'], () => Promise<void>>, true>());
        scope.assert(types.equal<IsEqual<TestScope['settleAsyncWork'], () => Promise<void>>, true>());
        scope.assert(types.equal<
            IsEqual<
                TestScope['startInFlight'],
                <Value>(operation: () => PromiseLike<Value>) => InFlightTask<Value>
            >,
            true
        >());
        scope.assert(types.equal<IsEqual<TestScope['yieldToNextTurn'], () => Promise<void>>, true>());
        scope.assert(types.equal<IsEqual<TestScope['require'], RequireAssertionFacade>, true>());
        return scope.assert.collect();
    }),
    test('types the in-flight task handle', function (scope) {
        scope.assert(types.equal<IsEqual<InFlightTask<string>['wait'], () => Promise<string>>, true>());
        scope.assert(
            types.equal<
                IsAssignable<InFlightTask<string>['rejects'], (matcher: ThrownMatcher) => Promise<void>>,
                true
            >()
        );
        scope.assert(types.acceptsCall, async function () {
            return callUnderTest({ type: Error, code: 'ECONNREFUSED' });
        });
        scope.assert(types.rejectsCall('argument-type'), async function () {
            return callUnderTest({ type: Error });
        });
        return scope.assert.collect();
    })
]);
