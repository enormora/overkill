import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { DiagnosticOmission } from '../../diff/diff-shape.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import {
    defineCompositeAssertion,
    defineNarrowingCompositeAssertion,
    type CompositeCheckBuilder,
    type AssertReferenceArguments,
    type AssertReferenceReturn
} from '../assert/assert.entry-point.ts';
import type {
    captureSourceLocation,
    createThrowingTestCase,
    unknownSourceLocation,
    AssertAssertionFacade,
    AssertAssertionNode,
    AssertionNode,
    AssertionResult,
    RequireAssertionNode,
    AssertionSource,
    DeepComparable,
    NonEmptyReadonlyArray,
    ResolvableSourceLocation,
    SourceLocation,
    SourceLocationProvider,
    ErrorMatcher,
    ExactThrownMatcher,
    ThrownMatcher,
    RequireAssertionFacade,
    TestDebugScope,
    ThrowingTestBody,
    TestRandom,
    ThrowingTestScope
} from './engine.entry-point.ts';

type SyncAssertionReturn = ReturnType<() => void>;

const syncAssertion = defineCompositeAssertion({
    assert(check, value: boolean) {
        return check.true(value);
    },
    name: 'syncAssertion'
});

const asyncAssertion = defineCompositeAssertion({
    async assert(check, value: boolean) {
        await Promise.resolve();
        return check.true(value);
    },
    name: 'asyncAssertion'
});

const narrowingAssertion = defineNarrowingCompositeAssertion({
    name: 'narrowingAssertion',
    narrows(value: unknown): value is string {
        return typeof value === 'string';
    }
});

type FailedMeasurement = { readonly status: 'failed'; readonly message: string; };
type Measurement = FailedMeasurement | { readonly status: 'measured'; readonly value: number; };

declare const measurement: Measurement;
declare const pendingMeasurement: Measurement | undefined;
declare const requireFacade: RequireAssertionFacade;
declare const assertFacade: AssertAssertionFacade;
declare const compositeCheckBuilder: CompositeCheckBuilder<'assert'>;
declare const functionValue: () => number;
declare const throwingBody: ThrowingTestBody;
declare const mixedDeepValue: string | { readonly id: string; };
declare const objectValues: readonly { readonly id: number; }[];
declare const unknownValue: unknown;
declare const unknownValues: readonly unknown[];

declare const createThrowingTestCaseUnderTest: typeof createThrowingTestCase;

async function rejectUnexpectedValue(): Promise<void> {
    await Promise.reject(new Error('expected'));
}

function returnValue(): undefined {
    return undefined;
}

function throwUnexpectedValue(): void {
    throw new Error('expected');
}

export const testNode = suite('Assertion operands and engine contracts', [
    suite('Assertion protocol', [
        test('exports source-discriminated assertion nodes', function (scope) {
            scope.assert(types.equal<AssertionSource, 'assert' | 'require'>());
            scope.assert(types.equal<IsEqual<AssertionNode, AssertAssertionNode | RequireAssertionNode>, true>());
            scope.assert(
                types.equal<
                    IsEqual<AssertionResult, AssertAssertionNode | NonEmptyReadonlyArray<AssertAssertionNode>>,
                    true
                >()
            );
            scope.assert(types.equal<IsAssignable<readonly [], AssertionResult>, false>());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly actual: 'value';
                    readonly check: 'string';
                    readonly message: null;
                    readonly source: 'require';
                }, AssertionResult>,
                false
            >());
            return scope.assert.collect();
        }),
        test('exports source location helpers for raw assertion nodes', function (scope) {
            scope.assert(types.equal<
                IsEqual<
                    SourceLocation,
                    {
                        readonly column: number | null;
                        readonly file: string;
                        readonly kind: 'known';
                        readonly line: number | null;
                    } |
                    {
                        readonly column?: never;
                        readonly file?: never;
                        readonly kind: 'unknown';
                        readonly line?: never;
                    } & ({ readonly omission: DiagnosticOmission; } | { readonly omission?: never; })
                >,
                true
            >());
            scope.assert(types.equal<IsEqual<SourceLocationProvider, () => SourceLocation>, true>());
            scope.assert(
                types.equal<IsEqual<ResolvableSourceLocation, SourceLocation | SourceLocationProvider>, true>()
            );
            scope.assert(types.equal<IsEqual<typeof captureSourceLocation, () => SourceLocationProvider>, true>());
            scope.assert(types.equal<IsAssignable<typeof unknownSourceLocation, SourceLocation>, true>());
            scope.assert(types.equal<
                IsAssignable<AssertAssertionNode, {
                    readonly sourceLocations: NonEmptyReadonlyArray<ResolvableSourceLocation>;
                }>,
                true
            >());
            return scope.assert.collect();
        }),
        test('exposes first-class throwing test body types', function (scope) {
            scope.assert(types.equal<
                IsEqual<ThrowingTestScope, {
                    readonly debug: TestDebugScope;
                    readonly seed: bigint;
                    readonly random: TestRandom;
                    readonly assert: AssertAssertionFacade;
                    readonly require: RequireAssertionFacade;
                    readonly signal: AbortSignal;
                }>,
                true
            >());
            scope.assert(types.lacksKey<ThrowingTestScope, 'plan'>());
            scope.assert(types.lacksKey<ThrowingTestScope['assert'], 'collect'>());
            scope.assert(
                types.equal<IsEqual<ThrowingTestBody, (scope: ThrowingTestScope) => Promise<void> | void>, true>()
            );
            scope.assert(types.acceptsCall, function () {
                return createThrowingTestCaseUnderTest({
                    annotations: {},
                    body: throwingBody,
                    controls: {},
                    definitionLocations: [ { kind: 'unknown' as const } ],
                    title: 'case'
                });
            });
            return scope.assert.collect();
        }),
        test('defines explicit thrown matcher shapes', function (scope) {
            scope.assert(types.equal<IsAssignable<{ readonly exact: 'raw'; }, ExactThrownMatcher>, true>());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly message: 'expected';
                    readonly type: typeof Error;
                }, ErrorMatcher>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly cause: { readonly exact: 'raw'; };
                    readonly message: RegExp;
                }, ThrownMatcher>,
                true
            >());
            scope.assert(types.equal<IsAssignable<{ readonly unused?: never; }, ErrorMatcher>, false>());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly exact: 'raw';
                    readonly message: 'expected';
                }, ThrownMatcher>,
                false
            >());
            return scope.assert.collect();
        }),
        test('accepts explicit throws and rejects assertions', function (scope) {
            scope.assert(types.acceptsCall, function () {
                assertFacade.throws(function throwValue() {
                    throw new Error('expected');
                }, { message: 'expected' });
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.throws(function returnRawValue() {
                    return 'raw';
                }, { exact: 'raw' });
            });
            scope.assert(types.acceptsCall, async function () {
                return assertFacade.rejects(async function rejectValue() {
                    await Promise.reject(new Error('expected'));
                }, { type: Error, message: 'expected' });
            });
            scope.assert(types.acceptsCall, function () {
                return compositeCheckBuilder.throws(function throwValue() {
                    throw new Error('expected');
                }, { message: /expected/u });
            });
            scope.assert(types.acceptsCall, async function () {
                return compositeCheckBuilder.rejects(async function rejectValue() {
                    await Promise.reject(new Error('expected'));
                }, { exact: new Error('expected') });
            });
            return scope.assert.collect();
        }),
        test('requires another matcher field for the base Error constructor', function (scope) {
            class RateLimitError extends Error {
                public constructor() {
                    super('Rate limit exceeded.');
                    this.name = 'RateLimitError';
                }
            }

            function throwRateLimit(): never {
                throw new RateLimitError();
            }

            async function rejectRateLimit(): Promise<never> {
                throw new RateLimitError();
            }

            scope.assert(types.acceptsCall, function () {
                assertFacade.throws(throwRateLimit, { type: RateLimitError });
            });
            scope.assert(types.acceptsCall, async function () {
                return assertFacade.rejects(rejectRateLimit, { type: TypeError });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                assertFacade.throws(throwRateLimit, { type: Error });
            });
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return assertFacade.rejects(rejectRateLimit, { type: Error });
                }
            );
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    return compositeCheckBuilder.throws(throwRateLimit, { type: Error });
                }
            );
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return compositeCheckBuilder.rejects(rejectRateLimit, { cause: { type: Error } });
                }
            );
            return scope.assert.collect();
        }),
        test('rejects ambiguous thrown matcher calls', function (scope) {
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    assertFacade.throws(rejectUnexpectedValue, { type: Error, message: 'expected' });
                }
            );
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return assertFacade.rejects(returnValue, { type: Error, message: 'expected' });
                }
            );
            scope.assert(types.rejectsCall('argument-type'), function () {
                assertFacade.throws(throwUnexpectedValue, {});
            });
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    assertFacade.throws(throwUnexpectedValue, { exact: 'raw', message: 'expected' });
                }
            );
            return scope.assert.collect();
        }),
        test('infers callable custom assertion references', function (scope) {
            const value: unknown = null;

            scope.assert(types.equal<IsEqual<typeof syncAssertion, typeof syncAssertion>, true>());
            scope.assert(
                types.equal<IsEqual<AssertReferenceArguments<typeof syncAssertion>, readonly [value: boolean]>, true>()
            );
            scope.assert(
                types.equal<IsEqual<AssertReferenceReturn<typeof syncAssertion>, SyncAssertionReturn>, true>()
            );
            scope.assert(types.equal<IsEqual<AssertReferenceReturn<typeof asyncAssertion>, Promise<void>>, true>());
            scope.assert(
                types.equal<IsEqual<AssertReferenceReturn<typeof narrowingAssertion>, SyncAssertionReturn>, true>()
            );
            scope.assert(types.equal<IsEqual<typeof asyncAssertion, typeof asyncAssertion>, true>());
            requireFacade(narrowingAssertion, value);
            scope.assert(types.equal<typeof value, string>());
            return scope.assert.collect();
        })
    ]),
    suite('Equality requirements', [
        test('narrow a union by the required tag', function (scope) {
            requireFacade.equal(measurement.status, 'failed');
            scope.assert(types.equal<typeof measurement, FailedMeasurement>());
            return scope.assert.collect();
        }),
        test('narrow an optional union by the required tag', function (scope) {
            requireFacade.equal(pendingMeasurement?.status, 'failed');
            scope.assert(types.equal<typeof pendingMeasurement, FailedMeasurement>());
            return scope.assert.collect();
        }),
        test('narrow an unknown value to the required literal', function (scope) {
            const status: unknown = null;

            requireFacade.equal(status, 'failed');
            scope.assert(types.equal<typeof status, 'failed'>());
            return scope.assert.collect();
        }),
        test('reject a tag outside the union', function (scope) {
            scope.assert(types.rejectsCall('argument-type'), function () {
                requireFacade.equal(measurement.status, 'missing');
            });
            return scope.assert.collect();
        })
    ]),
    suite('Deep assertion operands', [
        test('defines deep comparable operands', function (scope) {
            scope.assert(types.equal<DeepComparable, unknown>());
            scope.assert(types.equal<DeepComparable<number>, never>());
            scope.assert(types.equal<DeepComparable<string | { readonly id: string; }>, never>());
            scope.assert(types.equal<DeepComparable<ReturnType<typeof JSON.parse>>, never>());
            return scope.assert.collect();
        }),
        test('accepts exact deep assertion operands', function (scope) {
            scope.assert(types.acceptsCall, function () {
                assertFacade.deepEqual({ id: 1 }, { id: 1 });
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.deepEqual([ 1 ], [ 1 ]);
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.deepEqual(functionValue, functionValue);
            });
            scope.assert(
                types.acceptsCall,
                function () {
                    assertFacade.deepEqual(new Map<string, number>(), new Map<string, number>());
                }
            );
            scope.assert(types.acceptsCall, function () {
                assertFacade.deepEqual(new Set<number>(), new Set<number>());
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.deepEqual(unknownValue, { id: 1 });
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.notDeepEqual({ id: 1 }, { id: 2 });
            });
            return scope.assert.collect();
        }),
        test('accepts partial deep assertion operands', function (scope) {
            scope.assert(types.acceptsCall, function () {
                assertFacade.partialDeepEqual({ id: 1, name: 'Ada' }, { id: 1 });
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.arrayContainsPartial(objectValues, { id: 1 });
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.arrayContainsPartial(unknownValues, { id: 1 });
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.membersPartialDeepEqual(objectValues, [ { id: 1 } ]);
            });
            scope.assert(types.acceptsCall, function () {
                assertFacade.membersPartialDeepEqual(unknownValues, unknownValues);
            });
            return scope.assert.collect();
        }),
        test('accepts composite builder deep assertion operands', function (scope) {
            scope.assert(types.acceptsCall, function () {
                return compositeCheckBuilder.deepEqual({ id: 1 }, { id: 1 });
            });
            scope.assert(types.acceptsCall, function () {
                return compositeCheckBuilder.partialDeepEqual({ id: 1 }, { id: 1 });
            });
            return scope.assert.collect();
        }),
        test('rejects exact primitive deep assertion operands', function (scope) {
            scope.assert(types.rejectsCall('argument-type'), function () {
                assertFacade.deepEqual(1, 1);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                assertFacade.notDeepEqual('a', 'b');
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                assertFacade.deepEqual(mixedDeepValue, { id: 'a' });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return compositeCheckBuilder.deepEqual(1, 1);
            });
            return scope.assert.collect();
        }),
        test('rejects partial primitive deep assertion operands', function (scope) {
            scope.assert(types.rejectsCall('argument-type'), function () {
                assertFacade.partialDeepEqual(true, false);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                assertFacade.arrayContainsPartial([ 1 ], { id: 1 });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                assertFacade.arrayContainsPartial(objectValues, 1);
            });
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    assertFacade.membersPartialDeepEqual([ 1 ], [ { id: 1 } ]);
                }
            );
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    assertFacade.membersPartialDeepEqual(objectValues, [ 1 ]);
                }
            );
            scope.assert(types.rejectsCall('argument-type'), function () {
                return compositeCheckBuilder.partialDeepEqual(true, false);
            });
            return scope.assert.collect();
        })
    ])
]);
