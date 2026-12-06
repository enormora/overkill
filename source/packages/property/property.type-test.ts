import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import {
    type defineCodec,
    type property,
    type relation,
    type sampleGenerator,
    withProperties,
    type Generator as standardGenerator,
    type PropertyBody,
    type PropertyExample
} from '../test/property.entry-point.ts';
import { type IsAssignable, isEqualTo } from '../../test-support/type-relations.ts';
import type {
    AssertionResult,
    BodyImplementation,
    BodyReference,
    TestBody,
    TestScope,
    TestCase
} from '../engine/engine.entry-point.ts';
import {
    withProperties as leafWithProperties,
    property as leafProperty,
    type Generator as leafGenerator,
    type PropertyCaseScope,
    type PropertySampleScope,
    type PropertyBody as leafPropertyBody,
    type PropertyExample as leafPropertyExample,
    defineCodec as leafDefineCodec,
    type PropertyInputCodec,
    type PropertySettings,
    relation as leafRelation,
    sampleGenerator as leafSampleGenerator
} from './property.entry-point.ts';

declare const namedGenerator: leafGenerator<{ readonly name: string; }>;
declare const numberGenerator: leafGenerator<number>;
declare const booleanGenerator: leafGenerator<boolean>;
declare const propertyBody: BodyImplementation<PropertyCaseScope, ReturnType<TestBody>>;

function wrongExample(): boolean {
    return true;
}

export const testNode = suite('Property authoring, previews, and relations', [
    suite('property authoring types', [
        test('accepts property body unions', function (scope) {
            const inferredResult = isEqualTo<BodyReference | TestBody>()(leafWithProperties(propertyBody));
            scope.assert(types.equal<typeof inferredResult, true>());
            const inferredResult2 = isEqualTo<BodyReference | TestBody>()(withProperties(propertyBody));
            scope.assert(types.equal<typeof inferredResult2, true>());
            return scope.assert.collect();
        }),
        test('integration properties retain input inference', function (scope) {
            const node = leafProperty({
                testFamily: 'integration',
                title: 'project inputs',
                generator: numberGenerator,
                test(value, sample) {
                    scope.assert(types.equal<typeof value, number>());
                    scope.assert(types.equal<IsEqual<typeof sample, PropertySampleScope<number>>, true>());
                    sample.assert.equal(value, 1);
                    return sample.assert.collect();
                }
            });
            scope.assert(types.equal<IsEqual<typeof node, TestCase>, true>());
            return scope.assert.collect();
        }),
        test('infers custom codec values on both entry points', function (scope) {
            const codec = leafDefineCodec({
                name: 'numeric',
                version: 1,
                previousDecoders: [],
                encode(value: number) {
                    return value;
                },
                decode: Number
            });
            scope.assert(types.equal<IsEqual<typeof codec, PropertyInputCodec<number>>, true>());
            scope.assert(types.equal<IsEqual<typeof defineCodec, typeof leafDefineCodec>, true>());
            return scope.assert.collect();
        }),
        test('infers property inputs and injected sample scope', function (scope) {
            const generator = namedGenerator;
            const node = leafProperty({
                title: 'typed input',
                coverage: [ { label: 'empty', minimumPercent: 20 } ],
                generator,
                test(value, sample) {
                    scope.assert(types.equal<IsEqual<typeof value, { readonly name: string; }>, true>());
                    scope.assert(
                        types.equal<
                            IsEqual<typeof sample, PropertySampleScope<{ readonly name: string; }>>,
                            true
                        >()
                    );
                    const inferredResult6 = isEqualTo<{ readonly name: string; }>()(sample.reconstructInput());
                    scope.assert(types.equal<typeof inferredResult6, true>());
                    sample.failureKey('name');
                    sample.target('length', value.name.length);
                    sample.cover('empty', value.name === '');
                    sample.assert.equal(value.name, 'Ada');
                    return sample.assert.collect();
                }
            });
            scope.assert(types.equal<IsEqual<typeof node, TestCase>, true>());
            scope.assert(types.equal<IsEqual<typeof property, typeof leafProperty>, true>());
            scope.assert(types.equal<IsEqual<standardGenerator<string>, leafGenerator<string>>, true>());
            scope.assert(types.equal<IsEqual<PropertyBody<string>, leafPropertyBody<string>>, true>());
            return scope.assert.collect();
        }),
        test('infers factory examples for first-class and nested properties', function (scope) {
            const node = leafProperty({
                title: 'examples',
                generator: namedGenerator,
                examples: [ function () {
                    return { name: 'Ada' };
                } ],
                test(value, sample) {
                    scope.assert(types.equal<IsEqual<typeof value, { readonly name: string; }>, true>());
                    sample.assert.equal(value.name, 'Ada');
                    return sample.assert.collect();
                }
            });
            scope.assert(types.equal<IsEqual<typeof node, TestCase>, true>());
            scope.assert(types.equal<IsEqual<PropertyExample<number>, leafPropertyExample<number>>, true>());
            withProperties(async function (callbackScope) {
                const authoredValue = callbackScope.forall({
                    generator: numberGenerator,
                    examples: [ function () {
                        return 0;
                    } ],
                    test(value, sample) {
                        scope.assert(types.equal<typeof value, number>());
                        sample.assert.equal(value, 0);
                        return sample.assert.collect();
                    }
                });
                scope.assert(types.equal<IsEqual<typeof authoredValue, Promise<AssertionResult>>, true>());
                return callbackScope.assert.collect();
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leafProperty({
                    title: 'wrong example',
                    generator: numberGenerator,
                    examples: [ wrongExample ],
                    test(value: number, sample: PropertySampleScope) {
                        sample.assert.equal(value, 0);
                        return sample.assert.collect();
                    }
                });
            });
            return scope.assert.collect();
        }),
        test('nested authoring adds forall without changing the base scope', function (scope) {
            const generator = numberGenerator;
            const body = withProperties(async function (callbackScope) {
                scope.assert(types.equal<IsEqual<typeof callbackScope, PropertyCaseScope>, true>());
                const authoredValue2 = callbackScope.forall(generator, function (value, sample) {
                    scope.assert(types.equal<typeof value, number>());
                    sample.assert.equal(value, 1);
                    return sample.assert.collect();
                });
                scope.assert(types.equal<IsEqual<typeof authoredValue2, Promise<AssertionResult>>, true>());
                return callbackScope.assert.collect();
            });
            scope.assert(types.equal<IsEqual<typeof body, TestBody>, true>());
            scope.assert(types.lacksKey<TestScope, 'forall'>());
            scope.assert(types.lacksKey<TestScope, 'target'>());
            scope.assert(types.lacksKey<TestScope, 'cover'>());
            scope.assert(types.equal<[() => void] extends [leafPropertyBody<number>] ? true : false, false>());
            return scope.assert.collect();
        }),
        test('accepts collected overrides without changing forall or the base scope', function (scope) {
            scope.assert(types.acceptsCall, function () {
                return leafProperty({
                    title: 'configured',
                    generator: numberGenerator,
                    test(value: number, sample: PropertySampleScope) {
                        sample.assert.equal(value, 1);
                        return sample.assert.collect();
                    },
                    settings: { newTrials: 200, maxShrinkWork: 0 }
                });
            });
            scope.assert(types.acceptsCall, function () {
                return leafWithProperties(
                    function (callbackScope: PropertyCaseScope) {
                        return callbackScope.assert.collect();
                    },
                    { maxWork: 20_000 }
                );
            });
            scope.assert(types.lacksKey<PropertySettings, 'timeouts'>());
            scope.assert(types.lacksKey<PropertySettings, 'coverage'>());
            return scope.assert.collect();
        }),
        test('fluent generator composition preserves input types and branding', function (scope) {
            const generator = numberGenerator;
            const comparisons = {
                map: isEqualTo<leafGenerator<string>>()(generator.map(String)),
                flatMap: isEqualTo<leafGenerator<boolean>>()(generator.flatMap(function () {
                    return booleanGenerator;
                })),
                filter: isEqualTo<leafGenerator<number>>()(generator.filter(function (value) {
                    return value > 0;
                }))
            } as const;
            scope.assert(types.equal<typeof comparisons, {
                readonly map: true;
                readonly flatMap: true;
                readonly filter: true;
            }>());
            scope.assert(types.acceptsCall, function () {
                return generator.withCodec({
                    name: 'number',
                    version: 1,
                    previousDecoders: [],
                    encode(value: number) {
                        return value;
                    },
                    decode: Number
                });
            });
            scope.assert(types.equal<
                IsAssignable<
                    Pick<leafGenerator<number>, 'filter' | 'flatMap' | 'map' | 'withCodec'>,
                    leafGenerator<number>
                >,
                false
            >());
            scope.assert(types.equal<IsAssignable<() => number, leafGenerator<number>>, false>());
            return scope.assert.collect();
        })
    ]),
    suite('preview and relation types', [
        test('shares exports and infers relation inputs and asynchronous outputs', function (scope) {
            scope.assert(types.equal<IsEqual<typeof relation, typeof leafRelation>, true>());
            scope.assert(types.equal<IsEqual<typeof sampleGenerator, typeof leafSampleGenerator>, true>());
            const inferredResult16 = isEqualTo<readonly number[]>()(
                leafSampleGenerator(numberGenerator, { seed: 42n, count: 2, size: 3, depth: 0 })
            );
            scope.assert(types.equal<typeof inferredResult16, true>());
            leafProperty({
                title: 'typed relation',
                generator: numberGenerator,
                test: leafRelation({
                    transform(value) {
                        return -value;
                    },
                    async run(value) {
                        await Promise.resolve();
                        return String(value);
                    },
                    check({ original }, sample) {
                        scope.assert(types.equal<typeof original.input, number>());
                        scope.assert(types.equal<typeof original.output, string>());
                        sample.assert.equal(original.output, '1');
                        return sample.assert.collect();
                    }
                })
            });
            return scope.assert.collect();
        })
    ])
]);
