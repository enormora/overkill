const setup = `
import React from 'react';
import { introspect } from 'react-introspect';
import type {
    IntrospectionList, IntrospectionLocator, IntrospectionNode, IntrospectionSelector
} from 'react-introspect';

type ButtonProps = { readonly disabled: boolean; readonly label: string; readonly onSave: () => number };
type ButtonPublicProps = { readonly disabled: boolean; readonly label: string; readonly onSave: () => number };
function Button(props: React.PropsWithChildren<ButtonProps>): React.ReactNode {
    Reflect.ownKeys(props);
    return null;
}
const view = introspect(React.createElement(Button, { disabled: true, label: 'Save', onSave: () => 1 }));
const button = view.find(Button);
`;

const nodeType = 'IntrospectionNode<ButtonPublicProps, typeof Button> | undefined';
const find = { expression: 'button.find(Button)', relation: 'equal', expected: nodeType };
const suite = [
    find,
    { expression: 'button.findClosest(Button)', relation: 'equal', expected: nodeType },
    { expression: 'view.find({ props: { label: "Save" }, type: Button })', relation: 'equal', expected: nodeType },
    {
        expression: 'button.findAll(Button)',
        relation: 'assignableTo',
        expected: 'IntrospectionList<ButtonPublicProps, typeof Button>'
    },
    {
        expression: 'view.locate(Button)',
        relation: 'assignableTo',
        expected: 'IntrospectionLocator<ButtonPublicProps, typeof Button>'
    },
    {
        expression: '{ type: Button, props: { label: "Save" } }',
        relation: 'assignableTo',
        expected: 'IntrospectionSelector<Readonly<Record<string, unknown>>, ButtonPublicProps, typeof Button>'
    },
    { expression: 'button.props.label', relation: 'equal', expected: 'string' }
] as const;

export function recursiveTypeAssertionCount(multiple: boolean): number {
    return multiple ? suite.length : 1;
}

export function recursiveTypeFixture(multiple: boolean, tstyche: boolean): string {
    const declarations = setup.slice(0, setup.indexOf('function Button'));
    const body = setup.slice(declarations.length);
    const assertions = (multiple ? suite : [ find ]).map(function assertion({ expression, relation, expected }) {
        if (tstyche) {
            const matcher = relation === 'equal' ? 'toBe' : 'toBeAssignableTo';
            return `expect(${expression}).type.${matcher}<${expected}>();`;
        }
        return `scope.assert(types.of(${expression}).${relation}<${expected}>());`;
    });
    const check = `${body}\nif (button !== undefined) {\n${assertions.join('\n')}\n}\n`;
    return tstyche
        ? `import { expect } from 'tstyche';\n${declarations}\n${check}`
        : `import { test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
${declarations}
export const testNode = test('recursive consumer types', scope => {
${check}
return scope.assert.collect();
});`;
}
