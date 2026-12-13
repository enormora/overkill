const declarations = `
type ActualValue = { readonly name: string };
type ExpectedValue = { readonly name: string };
type Tree<Value, Metadata = null> = {
    readonly value: Value;
    readonly metadata: Metadata;
    readonly children: readonly Tree<Value, Metadata>[];
    find(query: { readonly value?: Value; readonly parent?: Tree<Value, Metadata> }):
        Tree<Value, Metadata> | undefined;
};
`;

const body = `
const root: Tree<ActualValue> = {
    value: { name: 'root' }, metadata: null, children: [],
    find() { return undefined; }
};
`;

const find = {
    expression: "root.find({ value: { name: 'leaf' } })",
    relation: 'equal',
    expected: 'Tree<ExpectedValue, null> | undefined'
};
const suite = [
    find,
    { expression: 'root.children', relation: 'assignableTo', expected: 'readonly Tree<ExpectedValue>[]' }
] as const;

export function recursiveTypeAssertionCount(multiple: boolean): number {
    return multiple ? suite.length : 1;
}

export function recursiveTypeFixture(multiple: boolean, tstyche: boolean): string {
    const assertions = (multiple ? suite : [ find ]).map(function assertion({ expression, relation, expected }) {
        if (tstyche) {
            const matcher = relation === 'equal' ? 'toBe' : 'toBeAssignableTo';
            return `expect(${expression}).type.${matcher}<${expected}>();`;
        }
        return `scope.assert(types.of(${expression}).${relation}<${expected}>());`;
    });
    const check = `${body}\n${assertions.join('\n')}\n`;
    return tstyche
        ? `import { expect } from 'tstyche';\n${declarations}\n${check}`
        : `import { test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
${declarations}
export const testNode = test("case 0", scope => {
${check}
return scope.assert.collect();
});`;
}
