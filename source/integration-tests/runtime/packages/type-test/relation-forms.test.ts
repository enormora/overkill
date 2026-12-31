import { suite, test } from '@overkill-dev/test';

import { runNativeProject } from '../../../../test-support/native-type-project.ts';

export const testNode = suite('public type comparisons', [
    test('checks equality, assignability, and keys without executing callback fixtures', async function (scope) {
        const definitions = `function literal(): 'literal' { bodyCalls++; throw new Error('executed operand'); }
const nodes=[test('comparisons',scope=>{
    bodyCalls++;
    const value = literal();
    scope.assert(types.of(value).equal<'literal'>());
    scope.assert(types.of(value).notEqual<string>());
    scope.assert(types.of(value).assignableTo<string>());
    scope.assert(types.of<string>().notAssignableTo<typeof value>());
    scope.assert(types.of<{ value?: string }>().hasKey<'value'>());
    scope.assert(types.of<{ value?: string }>().lacksKey<'load'>());
    return scope.assert.collect();
})];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.deepEqual(result.errors, []);
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.equal(result.checkerFacts?.compilers[0]?.evidence?.length, 6);
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    }),
    test('compares recursive aliases with explicit and implicit defaults', async function (scope) {
        const definitions = `type Recursive<Value, Metadata = { readonly kind: 'entry' }> = {
    readonly value: Value;
    readonly metadata: Metadata;
    readonly next: Recursive<Value, Metadata> | undefined;
};
type Inferred = { readonly label: string };
type Expected = { readonly label: string };
type Mutable = { label: string };
const nodes = [test('recursive aliases', scope => {
    scope.assert(types.of<Recursive<Inferred, { readonly kind: 'entry' }> | undefined>()
        .equal<Recursive<Expected> | undefined>());
    scope.assert(types.of<Recursive<Mutable, { readonly kind: 'entry' }> | undefined>()
        .notEqual<Recursive<Expected> | undefined>());
    return scope.assert.collect();
})];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.deepEqual(result.errors, []);
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.equal(result.checkerFacts?.compilers[0]?.evidence?.length, 2);
        return scope.assert.collect();
    }),
    test('treats containers as equal when their separately written elements are equal', async function (scope) {
        const definitions = `type Named = { readonly name: string };
interface Tagged<Tag> { readonly label: string; readonly next: Tagged<Tag> | undefined }
const nodes = [test('equal containers', scope => {
    scope.assert(types.of<readonly Named[]>().equal<readonly { readonly name: string }[]>());
    scope.assert(types.of<Set<Named>>().equal<Set<{ readonly name: string }>>());
    scope.assert(types.of<{ readonly names: Named[] }>().equal<{ readonly names: { readonly name: string }[] }>());
    scope.assert(types.of<Tagged<string>>().equal<Tagged<number>>());
    return scope.assert.collect();
})];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.deepEqual(result.errors, []);
        scope.assert.deepEqual(result.completions, [ { title: 'equal containers', verdict: 'pass' } ]);
        return scope.assert.collect();
    }),
    test('distinguishes containers whose elements differ', async function (scope) {
        const definitions = `type Named = { readonly name: string };
type Mutable = { name: string };
type ListValues = <T>(value: T) => readonly { readonly value: T }[];
type ListMutableValues = <U>(value: U) => readonly { value: U }[];
const nodes = [test('different containers', scope => {
    scope.assert(types.of<readonly Named[]>().notEqual<readonly Mutable[]>());
    scope.assert(types.of<Set<Named>>().notEqual<Set<Mutable>>());
    scope.assert(types.of<readonly (readonly Named[])[]>().notEqual<readonly (readonly Mutable[])[]>());
    scope.assert(types.of<ListValues>().notEqual<ListMutableValues>());
    return scope.assert.collect();
})];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.deepEqual(result.errors, []);
        scope.assert.deepEqual(result.completions, [ { title: 'different containers', verdict: 'pass' } ]);
        return scope.assert.collect();
    }),
    test('leaves containers undecided when their elements are undecided', async function (scope) {
        const definitions = `type ListKinds = <T>(value: T) => readonly { readonly kind: T extends string ? 1 : 2 }[];
type ListSameKinds = <U>(value: U) => readonly { readonly kind: U extends string ? 1 : 2 }[];
const nodes = [test('undecided containers', scope => {
    scope.assert(types.of<ListKinds>().equal<ListSameKinds>());
    return scope.assert.collect();
})];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.deepEqual(result.completions, [ { title: 'undecided containers', verdict: 'inconclusive' } ]);
        return scope.assert.collect();
    })
]);
