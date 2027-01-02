import type { Locator } from 'playwright-core';
import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { AssertReferenceArguments } from '../assert/assert.entry-point.ts';
import type { RequireAssertionFacade } from '../engine/engine.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import type { ExpectedAttribute, PageChecks, WaitLimits } from './playwright.entry-point.ts';

type CheckArguments<Name extends keyof PageChecks> = AssertReferenceArguments<ReturnType<PageChecks[Name]>>;
type LocatorOnly = readonly [locator: Locator];
type LocatorWithPattern = readonly [locator: Locator, expected: RegExp | string];
type LocatorWithAttribute = readonly [locator: Locator, attribute: ExpectedAttribute];
type RequiredReference = Parameters<RequireAssertionFacade>[0];

export const testNode = suite('page check types', [
    test('takes only a locator for states', function (scope) {
        scope.assert(types.equal<IsEqual<CheckArguments<'attached'>, LocatorOnly>, true>());
        scope.assert(types.equal<IsEqual<CheckArguments<'detached'>, LocatorOnly>, true>());
        scope.assert(types.equal<IsEqual<CheckArguments<'hidden'>, LocatorOnly>, true>());
        scope.assert(types.equal<IsEqual<CheckArguments<'visible'>, LocatorOnly>, true>());
        return scope.assert.collect();
    }),
    test('takes text or a pattern for content', function (scope) {
        scope.assert(
            types.equal<IsEqual<CheckArguments<'hasText'>, LocatorWithPattern>, true>()
        );
        scope.assert(
            types.equal<IsEqual<CheckArguments<'hasValue'>, LocatorWithPattern>, true>()
        );
        return scope.assert.collect();
    }),
    test('takes the name and value of an attribute', function (scope) {
        scope.assert(
            types.equal<
                IsEqual<CheckArguments<'hasAttribute'>, LocatorWithAttribute>,
                true
            >()
        );
        return scope.assert.collect();
    }),
    test('accepts only a timeout as limit', function (scope) {
        scope.assert(types.equal<keyof WaitLimits, 'timeout'>());
        scope.assert(types.equal<IsAssignable<{ readonly timeout: string; }, WaitLimits>, false>());
        return scope.assert.collect();
    }),
    test('cannot be required', function (scope) {
        scope.assert(types.equal<IsAssignable<ReturnType<PageChecks['visible']>, RequiredReference>, false>());
        return scope.assert.collect();
    })
]);
