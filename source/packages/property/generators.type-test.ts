import type { IsEqual, Writable } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type * as standard from '../test/property.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import * as leaf from './property.entry-point.ts';

type Tree = { readonly left: Tree; readonly right: Tree; } | null;

export const testNode = suite('fluent generator constructors', [
    test('infers primitive domains and scalar literals', function (scope) {
        const comparisons = {
            boolean: isEqualTo<leaf.Generator<boolean>>()(leaf.gen.boolean()),
            integer: isEqualTo<leaf.Generator<number>>()(leaf.gen.integer({ min: 0, max: 100 })),
            number: isEqualTo<leaf.Generator<number>>()(leaf.gen.number()),
            number2: isEqualTo<leaf.Generator<number>>()(leaf.gen.number({ min: -1, max: 1 })),
            bigint: isEqualTo<leaf.Generator<bigint>>()(leaf.gen.bigint({ min: 0n, max: 100n })),
            string: isEqualTo<leaf.Generator<string>>()(leaf.gen.string()),
            string2: isEqualTo<leaf.Generator<string>>()(leaf.gen.string({ minLength: 1, maxLength: 20 })),
            bytes: isEqualTo<leaf.Generator<Uint8Array>>()(leaf.gen.bytes()),
            bytes2: isEqualTo<leaf.Generator<Uint8Array>>()(
                leaf.gen.bytes({ minLength: 0, maxLength: 20 })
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
        const inferredResult10 = isEqualTo<leaf.Generator<'value'>>()(leaf.gen.constant('value'));
        scope.assert(types.equal<typeof inferredResult10, true>());
        const inferredResult11 = isEqualTo<leaf.Generator<null>>()(leaf.gen.constant(null));
        scope.assert(types.equal<typeof inferredResult11, true>());
        const inferredResult12 = isEqualTo<leaf.Generator<undefined>>()(leaf.gen.constant(undefined));
        scope.assert(types.equal<typeof inferredResult12, true>());
        const literal = 1n;
        const inferredResult13 = isEqualTo<leaf.Generator<typeof literal>>()(leaf.gen.constant(literal));
        scope.assert(types.equal<typeof inferredResult13, true>());
        return scope.assert.collect();
    }),
    test('preserves heterogeneous tuples, required fields, unions, and dependent outputs', function (scope) {
        const integer = leaf.gen.integer({ min: 0, max: 100 });
        const comparisons2 = {
            array: isEqualTo<leaf.Generator<number[]>>()(leaf.gen.array(integer)),
            array2: isEqualTo<leaf.Generator<number[]>>()(
                leaf.gen.array(integer, { minLength: 0, maxLength: 4 })
            ),
            tuple: isEqualTo<leaf.Generator<['name', number]>>()(
                leaf.gen.tuple(leaf.gen.constant('name'), integer)
            ),
            record: isEqualTo<
                leaf.Generator<Writable<{ readonly name: string; readonly age: number; }>>
            >()(
                leaf.gen.record({ name: leaf.gen.string(), age: integer })
            ),
            choice: isEqualTo<leaf.Generator<number | string | null>>()(
                leaf.gen.choice(leaf.gen.constant(null), integer, leaf.gen.string())
            ),
            tuple2: isEqualTo<leaf.Generator<[]>>()(leaf.gen.tuple()),
            record2: isEqualTo<leaf.Generator<Record<PropertyKey, never>>>()(leaf.gen.record({})),
            flatMap: isEqualTo<leaf.Generator<string[]>>()(integer.flatMap(function dependent(value) {
                return leaf.gen.array(leaf.gen.string(), { minLength: value, maxLength: value });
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
        const tree = leaf.gen.recursive<Tree>({
            leaf: leaf.gen.constant(null),
            branch(child) {
                scope.assert(types.equal<IsEqual<typeof child, leaf.Generator<Tree>>, true>());
                return leaf.gen.record({ left: child, right: child });
            },
            maxDepth: 4
        });
        scope.assert(types.equal<IsEqual<typeof tree, leaf.Generator<Tree>>, true>());
        scope.assert(
            types.equal<
                IsEqual<standard.RecursiveGeneratorDefinition<Tree>, leaf.RecursiveGeneratorDefinition<Tree>>,
                true
            >()
        );
        return scope.assert.collect();
    }),
    test('exposes identical types across property entry points without backend operations', function (scope) {
        scope.assert(types.equal<IsEqual<typeof standard.gen, typeof leaf.gen>, true>());
        scope.assert(types.equal<IsEqual<standard.NumberBounds, leaf.NumberBounds>, true>());
        scope.assert(types.equal<IsEqual<standard.BigintBounds, leaf.BigintBounds>, true>());
        scope.assert(types.equal<IsEqual<standard.LengthBounds, leaf.LengthBounds>, true>());
        scope.assert(types.equal<IsEqual<standard.GeneratorConstant, leaf.GeneratorConstant>, true>());
        scope.assert(types.lacksKey<leaf.Generator<number>, 'generate'>());
        scope.assert(types.lacksKey<leaf.Generator<number>, 'shrink'>());
        scope.assert(types.lacksKey<leaf.Generator<number>, 'prepare'>());
        return scope.assert.collect();
    }),
    suite('rejects incomplete constraints, empty choices, sampling functions, and mutable constants', [
        test('rejects incomplete constraints and mutable constants', function (scope) {
            scope.assert(types.rejectsCall('argument-count'), function () {
                return leaf.gen.integer();
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leaf.gen.integer({ min: 0 });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leaf.gen.bigint({ min: 0, max: 10 });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leaf.gen.string({ maxLength: 10 });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leaf.gen.bytes({ minLength: 1 });
            });
            return scope.assert.collect();
        }),
        test('rejects empty choices and invalid generators', function (scope) {
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leaf.gen.constant({ value: 1 });
            });
            scope.assert(types.rejectsCall('argument-count'), function () {
                return leaf.gen.choice();
            });
            function sample(): number {
                return 1;
            }
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leaf.gen.array(sample);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return leaf.gen.recursive({
                    leaf: leaf.gen.constant(null),
                    branch: function branch(child: leaf.Generator<null>) {
                        return child;
                    }
                });
            });
            return scope.assert.collect();
        })
    ])
]);
