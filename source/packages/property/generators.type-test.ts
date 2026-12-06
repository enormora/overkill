import type { IsEqual, Writable } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type {
    gen,
    RecursiveGeneratorDefinition,
    NumberBounds,
    BigintBounds,
    LengthBounds,
    GeneratorConstant
} from '../test/property.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import {
    type RecursiveGeneratorDefinition as leafRecursiveGeneratorDefinition,
    type NumberBounds as leafNumberBounds,
    type BigintBounds as leafBigintBounds,
    type LengthBounds as leafLengthBounds,
    type GeneratorConstant as leafGeneratorConstant,
    type Generator as PropertyGenerator,
    gen as leafGen
} from './property.entry-point.ts';

type Tree = { readonly left: Tree; readonly right: Tree; } | null;

function sample(): number {
    return 1;
}

export const testNode = suite('fluent generator constructors', [
    test('infers primitive domains and scalar literals', function (scope) {
        const comparisons = {
            boolean: isEqualTo<PropertyGenerator<boolean>>()(leafGen.boolean()),
            integer: isEqualTo<PropertyGenerator<number>>()(leafGen.integer({ min: 0, max: 100 })),
            number: isEqualTo<PropertyGenerator<number>>()(leafGen.number()),
            number2: isEqualTo<PropertyGenerator<number>>()(leafGen.number({ min: -1, max: 1 })),
            bigint: isEqualTo<PropertyGenerator<bigint>>()(leafGen.bigint({ min: 0n, max: 100n })),
            string: isEqualTo<PropertyGenerator<string>>()(leafGen.string()),
            string2: isEqualTo<PropertyGenerator<string>>()(leafGen.string({ minLength: 1, maxLength: 20 })),
            bytes: isEqualTo<PropertyGenerator<Uint8Array>>()(leafGen.bytes()),
            bytes2: isEqualTo<PropertyGenerator<Uint8Array>>()(
                leafGen.bytes({ minLength: 0, maxLength: 20 })
            )
        } as const;
        scope.assert(types.equal<typeof comparisons, {
            readonly boolean: true;
            readonly integer: true;
            readonly number: true;
            readonly number2: true;
            readonly bigint: true;
            readonly string: true;
            readonly string2: true;
            readonly bytes: true;
            readonly bytes2: true;
        }>());
        return scope.assert.collect();
    }),
    test('preserves scalar literal types', function (scope) {
        const inferredResult10 = isEqualTo<PropertyGenerator<'value'>>()(leafGen.constant('value'));
        scope.assert(types.equal<typeof inferredResult10, true>());
        const inferredResult11 = isEqualTo<PropertyGenerator<null>>()(leafGen.constant(null));
        scope.assert(types.equal<typeof inferredResult11, true>());
        const inferredResult12 = isEqualTo<PropertyGenerator<undefined>>()(leafGen.constant(undefined));
        scope.assert(types.equal<typeof inferredResult12, true>());
        const literal = 1n;
        const inferredResult13 = isEqualTo<PropertyGenerator<typeof literal>>()(leafGen.constant(literal));
        scope.assert(types.equal<typeof inferredResult13, true>());
        return scope.assert.collect();
    }),
    test('preserves heterogeneous tuples, required fields, unions, and dependent outputs', function (scope) {
        const integer = leafGen.integer({ min: 0, max: 100 });
        const comparisons2 = {
            array: isEqualTo<PropertyGenerator<number[]>>()(leafGen.array(integer)),
            array2: isEqualTo<PropertyGenerator<number[]>>()(
                leafGen.array(integer, { minLength: 0, maxLength: 4 })
            ),
            tuple: isEqualTo<PropertyGenerator<['name', number]>>()(
                leafGen.tuple(leafGen.constant('name'), integer)
            ),
            record: isEqualTo<
                PropertyGenerator<Writable<{ readonly name: string; readonly age: number; }>>
            >()(
                leafGen.record({ name: leafGen.string(), age: integer })
            ),
            choice: isEqualTo<PropertyGenerator<number | string | null>>()(
                leafGen.choice(leafGen.constant(null), integer, leafGen.string())
            ),
            tuple2: isEqualTo<PropertyGenerator<[]>>()(leafGen.tuple()),
            record2: isEqualTo<PropertyGenerator<Record<PropertyKey, never>>>()(leafGen.record({})),
            flatMap: isEqualTo<PropertyGenerator<string[]>>()(integer.flatMap(function dependent(value) {
                return leafGen.array(leafGen.string(), { minLength: value, maxLength: value });
            }))
        } as const;
        scope.assert(types.equal<typeof comparisons2, {
            readonly array: true;
            readonly array2: true;
            readonly tuple: true;
            readonly record: true;
            readonly choice: true;
            readonly tuple2: true;
            readonly record2: true;
            readonly flatMap: true;
        }>());
        return scope.assert.collect();
    }),
    test('accepts union leaves and branches in bounded recursion', function (scope) {
        const tree = leafGen.recursive<Tree>({
            leaf: leafGen.constant(null),
            branch(child) {
                scope.assert(types.equal<IsEqual<typeof child, PropertyGenerator<Tree>>, true>());
                return leafGen.record({ left: child, right: child });
            },
            maxDepth: 4
        });
        scope.assert(types.equal<IsEqual<typeof tree, PropertyGenerator<Tree>>, true>());
        scope.assert(
            types.equal<
                IsEqual<RecursiveGeneratorDefinition<Tree>, leafRecursiveGeneratorDefinition<Tree>>,
                true
            >()
        );
        return scope.assert.collect();
    }),
    test('exposes identical types across property entry points without backend operations', function (scope) {
        scope.assert(types.equal<IsEqual<typeof gen, typeof leafGen>, true>());
        scope.assert(types.equal<IsEqual<NumberBounds, leafNumberBounds>, true>());
        scope.assert(types.equal<IsEqual<BigintBounds, leafBigintBounds>, true>());
        scope.assert(types.equal<IsEqual<LengthBounds, leafLengthBounds>, true>());
        scope.assert(types.equal<IsEqual<GeneratorConstant, leafGeneratorConstant>, true>());
        scope.assert(types.lacksKey<PropertyGenerator<number>, 'generate'>());
        scope.assert(types.lacksKey<PropertyGenerator<number>, 'shrink'>());
        scope.assert(types.lacksKey<PropertyGenerator<number>, 'prepare'>());
        return scope.assert.collect();
    }),
    suite('rejects incomplete constraints, empty choices, sampling functions, and mutable constants', [
        test('rejects incomplete constraints and mutable constants', function (scope) {
            scope.assert(types.rejectsCall('argument-count'), function () {
                return leafGen.integer();
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leafGen.integer({ min: 0 });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leafGen.bigint({ min: 0, max: 10 });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leafGen.string({ maxLength: 10 });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leafGen.bytes({ minLength: 1 });
            });
            return scope.assert.collect();
        }),
        test('rejects empty choices and invalid generators', function (scope) {
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leafGen.constant({ value: 1 });
            });
            scope.assert(types.rejectsCall('argument-count'), function () {
                return leafGen.choice();
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leafGen.array(sample);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leafGen.recursive({
                    leaf: leafGen.constant(null),
                    branch: function branch(child: PropertyGenerator<null>) {
                        return child;
                    }
                });
            });
            return scope.assert.collect();
        })
    ])
]);
