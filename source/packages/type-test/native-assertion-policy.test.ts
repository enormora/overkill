import { table, suite, test } from '@overkill-dev/test';

import {
    factory,
    type Expression,
    SyntaxKind,
    NodeFlags,
    type CallExpression,
    TokenFlags
} from 'typescript-compiler/ast';

import {
    rejectUnsupportedSite,
    sourceFixture,
    type SourceFixture,
    sourceSymbol,
    sourceFile,
    sourceTree,
    sourceBody,
    sourceCall,
    sourceMember
} from '../../test-support/native-source-fixture.ts';
import { nativeReference } from './native-reference.ts';
import { scopeAssertions, assertionAnnotation } from './scope-assertions.ts';
import { namedBodyParameter } from './source-ownership.ts';

const adapterSource = '/project/packages/type-test/type-test.entry-point.ts';
function matcher(declarationPath: string, exported: boolean): SourceFixture {
    const fixture = sourceFixture();
    const declaration = factory.createFunctionDeclaration(
        undefined,
        undefined,
        factory.createIdentifier('types'),
        undefined,
        []
    );
    sourceFile([ declaration ], declarationPath);
    const symbol = sourceSymbol('types', [ declaration ]);
    fixture.bindName('types', symbol);
    if (exported) {
        fixture.addRelationExport(symbol);
    }
    return fixture;
}
function referenceCall(member: string, called: boolean): Expression {
    const subject = factory.createCallExpression(
        sourceMember(factory.createIdentifier('types'), 'of'),
        undefined,
        [ factory.createKeywordTypeNode(SyntaxKind.StringKeyword) ],
        [],
        NodeFlags.None
    );
    const expression = sourceMember(subject, member);
    const node = called
        ? factory.createCallExpression(
            expression,
            undefined,
            [ factory.createKeywordTypeNode(SyntaxKind.NumberKeyword) ],
            [],
            NodeFlags.None
        )
        : expression;
    sourceTree(factory.createExpressionStatement(node));
    return node;
}
function annotatedCall(messages: readonly Expression[]): CallExpression {
    const assertion = sourceMember(factory.createIdentifier('scope'), 'assert');
    const annotate = sourceMember(assertion, 'annotated');
    return sourceTree(sourceCall(sourceCall(annotate, messages), []));
}
export const testNode = suite('native assertion boundary validation', [
    test('recognizes the symbol exported by the installed declaration module', async function (scope) {
        const fixture = matcher('/project/node_modules/@overkill-dev/type-test/index.d.ts', true);
        const result = await nativeReference(fixture.analysis, referenceCall('equal', true));
        scope.assert.equal(result.relation, 'equal');
        return scope.assert.collect();
    }),
    test('rejects a same-name declaration at a matching path', async function (scope) {
        const fixture = matcher(adapterSource, false);
        await scope.assert.rejects(async function () {
            return nativeReference(fixture.analysis, referenceCall('equal', true));
        }, { message: 'Assertion reference is not an export of the type-test package.' });
        return scope.assert.collect();
    }),
    test('rejects detached require methods in checker callbacks', async function (scope) {
        const fixture = matcher(adapterSource, true);
        const scopeIdentifier2 = factory
            .createIdentifier('scope');
        const statements = [ factory.createExpressionStatement(sourceMember(
            sourceMember(
                scopeIdentifier2,
                'require'
            ),
            'equal'
        )) ];
        const body = sourceBody(statements);
        await scope.assert.rejects(async function () {
            return scopeAssertions(
                fixture.analysis,
                body,
                namedBodyParameter(fixture.analysis, body),
                rejectUnsupportedSite
            );
        }, { message: 'Detached assertion methods are unsupported in checker-backed bodies.' });
        return scope.assert.collect();
    }),
    test(
        'retains ordinary property reads without treating them as assertion calls',
        async function (scope) {
            const fixture = matcher(adapterSource, true);
            const statements2 = [
                factory.createExpressionStatement(sourceMember(factory.createIdentifier('scope'), 'signal'))
            ];
            const body = sourceBody(statements2);
            scope.assert.deepEqual(
                await scopeAssertions(
                    fixture.analysis,
                    body,
                    namedBodyParameter(fixture.analysis, body),
                    rejectUnsupportedSite
                ),
                []
            );
            return scope.assert.collect();
        }
    ),
    test('accepts comparisons at direct native assertion boundaries', async function (scope) {
        const fixture = matcher(adapterSource, true);
        const call = sourceCall(sourceMember(factory.createIdentifier('scope'), 'assert'), [
            referenceCall('equal', true)
        ]);
        const body = sourceBody([ factory.createExpressionStatement(call) ]);
        scope.assert.deepEqual(
            await scopeAssertions(
                fixture.analysis,
                body,
                namedBodyParameter(fixture.analysis, body),
                rejectUnsupportedSite
            ),
            [ call ]
        );
        return scope.assert.collect();
    }),
    test('recognizes typed adapter references', async function (scope) {
        const fixture = matcher(adapterSource, true);
        const result = await nativeReference(fixture.analysis, referenceCall('equal', true));
        if (result.kind !== 'relation') {
            throw new Error('Expected a type relation.');
        }
        scope.assert.equal(result.actual.node.kind, SyntaxKind.StringKeyword);
        scope.assert.equal(result.expected.kind, SyntaxKind.NumberKeyword);
        scope.assert.false(result.negated);
        return scope.assert.collect();
    }),
    test('retains negated typed references', async function (scope) {
        const fixture = matcher(adapterSource, true);
        const result = await nativeReference(fixture.analysis, referenceCall('notEqual', true));
        if (result.kind !== 'relation') {
            throw new Error('Expected a type relation.');
        }
        scope.assert.true(result.negated);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects uncalled reference factories',
        cases: [ 'equal', 'assignableTo', 'notEqual' ],
        caseTitle(member) {
            return member;
        },
        async test(scope) {
            const member = scope.parameters;

            const fixture = matcher(adapterSource, true);
            await scope.assert.rejects(async function () {
                return nativeReference(fixture.analysis, referenceCall(member, false));
            }, { message: 'Assertion reference is not an export of the type-test package.' });
            return scope.assert.collect();
        }
    }),
    test('rejects unknown reference members', async function (scope) {
        const fixture = matcher(adapterSource, true);
        await scope.assert.rejects(async function () {
            return nativeReference(fixture.analysis, referenceCall('unknown', true));
        }, { message: 'Unknown type comparison.' });
        const nested = sourceMember(referenceCall('equal', false), 'extra');
        sourceTree(factory.createExpressionStatement(nested));
        await scope.assert.rejects(async function () {
            return nativeReference(fixture.analysis, nested);
        }, { message: 'Assertion reference is not an export of the type-test package.' });
        return scope.assert.collect();
    }),
    test('rejects runtime operands on reference factories', async function (scope) {
        const fixture = matcher(adapterSource, true);
        const subject = sourceCall(sourceMember(factory.createIdentifier('types'), 'of'), []);
        const tree2 = sourceCall(sourceMember(subject, 'equal'), [
            factory.createStringLiteral('value', TokenFlags.None)
        ]);
        const reference = sourceTree(
            tree2
        );
        sourceTree(factory.createExpressionStatement(reference));
        await scope.assert.rejects(async function () {
            return nativeReference(fixture.analysis, reference);
        }, { message: 'Type comparisons require one expected type and no value arguments.' });
        return scope.assert.collect();
    }),
    test(
        'rejects native matcher references outside direct assertion boundaries',
        async function (scope) {
            const fixture = matcher(adapterSource, true);
            const body = sourceBody([
                factory.createExpressionStatement(referenceCall('equal', true))
            ]);
            await scope.assert.rejects(async function () {
                return scopeAssertions(
                    fixture.analysis,
                    body,
                    namedBodyParameter(fixture.analysis, body),
                    rejectUnsupportedSite
                );
            }, { message: 'Native assertion references require a direct scope.assert boundary.' });
            return scope.assert.collect();
        }
    ),
    test('accepts annotated assertion boundaries with a static message', async function (scope) {
        const fixture = matcher(adapterSource, true);
        const call = annotatedCall([ factory.createStringLiteral('type contract', TokenFlags.None) ]);
        const body = sourceBody([ factory.createExpressionStatement(call) ]);
        const analysis = {
            ...fixture.analysis,
            checker: {
                ...fixture.analysis.checker,
                async staticString() {
                    return 'type contract';
                }
            }
        };
        scope.assert.deepEqual(
            await scopeAssertions(
                analysis,
                body,
                namedBodyParameter(analysis, body),
                rejectUnsupportedSite
            ),
            [ call ]
        );
        scope.assert.equal(await assertionAnnotation(analysis, call), 'type contract');
        return scope.assert.collect();
    }),
    table({
        title: 'rejects annotation arity',
        cases: [
            { description: 'missing annotation', input: [] },
            {
                description: 'multiple annotations',
                input: [
                    factory.createStringLiteral('one', TokenFlags.None),
                    factory.createStringLiteral('two', TokenFlags.None)
                ]
            }
        ],
        caseTitle({ description }) {
            return description;
        },
        async test(scope) {
            const messages = scope.parameters.input;

            const fixture = sourceFixture();
            await scope.assert.rejects(async function () {
                return assertionAnnotation(fixture.analysis, annotatedCall(messages));
            }, { message: 'Native assertion annotations require one message.' });
            return scope.assert.collect();
        }
    }),
    test('rejects annotations without a statically known string', async function (scope) {
        const fixture = sourceFixture();
        await scope.assert.rejects(async function () {
            return assertionAnnotation(fixture.analysis, annotatedCall([ factory.createIdentifier('dynamic') ]));
        }, { message: 'Native assertion annotations require a statically known string message.' });
        return scope.assert.collect();
    }),
    test(
        'allows nested callbacks that do not capture native scope operations',
        async function (scope) {
            const fixture = sourceFixture();
            const nested = factory.createArrowFunction(
                undefined,
                undefined,
                [],
                undefined,
                factory.createToken(SyntaxKind.EqualsGreaterThanToken),
                factory.createStringLiteral('value', TokenFlags.None)
            );
            const body = sourceBody([ factory.createExpressionStatement(nested) ]);
            scope.assert.deepEqual(
                await scopeAssertions(
                    fixture.analysis,
                    body,
                    namedBodyParameter(fixture.analysis, body),
                    rejectUnsupportedSite
                ),
                []
            );
            return scope.assert.collect();
        }
    ),
    test('rejects assertion references detached inside nested callbacks', async function (scope) {
        const fixture = sourceFixture();
        const nested = factory.createArrowFunction(
            undefined,
            undefined,
            [],
            undefined,
            factory.createToken(SyntaxKind.EqualsGreaterThanToken),
            sourceMember(factory.createIdentifier('scope'), 'assert')
        );
        const body = sourceBody([ factory.createExpressionStatement(nested) ]);
        await scope.assert.rejects(async function () {
            return scopeAssertions(
                fixture.analysis,
                body,
                namedBodyParameter(fixture.analysis, body),
                rejectUnsupportedSite
            );
        }, { message: 'Detached assertion methods are unsupported in checker-backed bodies.' });
        return scope.assert.collect();
    })
]);
