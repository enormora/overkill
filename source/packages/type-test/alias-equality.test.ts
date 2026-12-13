import { suite, table, test } from '@overkill-dev/test';
import { factory, isIdentifier, isTypeAliasDeclaration, SyntaxKind, type TypeNode } from 'typescript-beta/ast';
import { sourceSymbol } from '../../test-support/native-source-fixture.ts';
import { sameAliasArguments } from './alias-equality.ts';
import type { SourceSymbol } from './source-analysis-port.ts';
import { established, type RelationEvidence } from './relation-evidence.ts';

type TypeIdentity = { readonly id: number; };
type AliasSymbol = SourceSymbol & TypeIdentity;
type AliasOperand = Parameters<typeof sameAliasArguments<TypeIdentity>>[1];

function alias(defaultType: TypeNode | undefined, id: number): AliasSymbol {
    const declaration = factory.createTypeAliasDeclaration(undefined, factory.createIdentifier('Container'), [
        factory.createTypeParameterDeclaration(undefined, factory.createIdentifier('Value')),
        factory.createTypeParameterDeclaration(
            undefined,
            factory.createIdentifier('Metadata'),
            undefined,
            undefined,
            defaultType
        )
    ], factory.createKeywordTypeNode(SyntaxKind.UnknownKeyword));
    return { ...sourceSymbol('Container', [ declaration ]), id };
}

function operand(symbol: AliasSymbol | undefined, ids: readonly number[]): AliasOperand {
    return {
        async getAliasSymbol() {
            return symbol;
        },
        async getAliasTypeArguments() {
            return ids.map(function argument(id) {
                return { id };
            });
        }
    };
}

const stringType = factory.createKeywordTypeNode(SyntaxKind.StringKeyword);
const independentDefault = alias(stringType, 1);
const dependentDefault = alias(factory.createTypeReferenceNode(factory.createIdentifier('Value')), 2);
const noDefault = alias(undefined, 3);

const analysis = {
    compiler: { isIdentifier, isTypeAliasDeclaration },
    checker: {
        async getTypeFromTypeNode(node: TypeNode): Promise<TypeIdentity> {
            if (node !== stringType) {
                throw new Error('Expected only the independent default to be resolved.');
            }
            return { id: 2 };
        }
    }
};

async function compare(
    actual: TypeIdentity,
    expected: TypeIdentity
): Promise<RelationEvidence> {
    return established(actual.id === expected.id);
}

export const testNode = suite('recursive type alias evidence', [
    table({
        title: 'accepts only compatible alias arguments',
        cases: [
            {
                title: 'explicit default on the left',
                actual: operand(independentDefault, [ 1, 2 ]),
                expected: operand(independentDefault, [ 1 ]),
                equal: true
            },
            {
                title: 'explicit default on the right',
                actual: operand(independentDefault, [ 1 ]),
                expected: operand(independentDefault, [ 1, 2 ]),
                equal: true
            },
            {
                title: 'different declared alias',
                actual: operand(independentDefault, [ 1 ]),
                expected: operand(noDefault, [ 1 ]),
                equal: false
            },
            {
                title: 'explicit value differs from default',
                actual: operand(independentDefault, [ 1, 3 ]),
                expected: operand(independentDefault, [ 1 ]),
                equal: false
            },
            {
                title: 'default depends on an earlier argument',
                actual: operand(dependentDefault, [ 1, 2 ]),
                expected: operand(dependentDefault, [ 1 ]),
                equal: false
            },
            {
                title: 'missing parameter has no default',
                actual: operand(noDefault, [ 1 ]),
                expected: operand(noDefault, [ 1, 2 ]),
                equal: false
            },
            {
                title: 'different supplied argument',
                actual: operand(independentDefault, [ 1, 2 ]),
                expected: operand(independentDefault, [ 3, 2 ]),
                equal: false
            }
        ],
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { actual, expected, equal } = scope.parameters;
            scope.assert.equal(await sameAliasArguments(analysis, actual, expected, compare), equal);
            return scope.assert.collect();
        }
    }),
    test('rejects missing alias evidence', async function (scope) {
        scope.assert.false(
            await sameAliasArguments(analysis, operand(undefined, [ 1 ]), operand(independentDefault, [ 1 ]), compare)
        );
        return scope.assert.collect();
    })
]);
