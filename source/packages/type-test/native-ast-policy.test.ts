import { table, suite, test } from '@overkill-dev/test';

import { type Identifier, factory, SyntaxKind, TokenFlags } from 'typescript-compiler/ast';
import { SymbolFlags } from 'typescript-compiler/async';

import {
    rejectUnsupportedSite,
    sourceFixture,
    type SourceFixture,
    sourceSymbol as makeSymbol,
    sourceTree,
    sourceBody,
    sourceCall,
    sourceMember
} from '../../test-support/native-source-fixture.ts';
import {
    sourceChildren,
    sourceDeclarations,
    sourceSymbol,
    loadSourceSymbols,
    transparentExpression,
    immutableInitializer,
    validateFunctionBinding
} from './source-analysis.ts';
import { declaredBody, namedBodyParameter } from './source-ownership.ts';
import { scopeAssertions, assertionAnnotation } from './scope-assertions.ts';
import { nativeReference } from './native-reference.ts';

function aliasedFixture(): SourceFixture & { readonly node: Identifier; } {
    const fixture = sourceFixture();
    const node = factory.createIdentifier('value');
    sourceTree(factory.createExpressionStatement(node));
    const alias = makeSymbol('alias', []);
    Reflect.set(alias, 'flags', SymbolFlags.Alias);
    const target = makeSymbol('target', []);
    fixture.bindSymbol(node, alias);
    fixture.bindAlias(alias, target);

    return { ...fixture, node };
}

export const testNode = suite('isolated native syntax analysis', [
    test('retains declaration identity and filters unresolved handles', async function (scope) {
        const declaration = factory.createVariableDeclaration(factory.createIdentifier('value'));
        const symbol = makeSymbol('value', [ declaration ]);
        scope.assert.deepEqual(await sourceDeclarations(symbol), [ declaration ]);
        scope.assert.deepEqual(sourceChildren(declaration), [ declaration.name ]);
        return scope.assert.collect();
    }),
    test('caches symbol evidence and resolves aliases once', async function (scope) {
        const { node, ...fixture } = aliasedFixture();
        await loadSourceSymbols(fixture.analysis, [ node ]);
        fixture.forgetSymbol(node);
        const resolved = await sourceSymbol(fixture.analysis, node);
        scope.assert.equal(resolved?.name, 'target');
        await loadSourceSymbols(fixture.analysis, [ node ]);
        return scope.assert.collect();
    }),
    test('resolves shorthand values through their value symbol', async function (scope) {
        const fixture = sourceFixture();
        const name = factory.createIdentifier('value');
        sourceTree(
            factory.createShorthandPropertyAssignment(
                undefined,
                name,
                undefined,
                factory.createKeywordTypeNode(
                    SyntaxKind
                        .UnknownKeyword
                )
            )
        );
        const symbol = makeSymbol('value', []);
        fixture.bindSymbol(name, symbol);
        await loadSourceSymbols(fixture.analysis, [ name ]);
        const resolved = await sourceSymbol(fixture.analysis, name);
        scope.assert.equal(resolved?.name, 'value');
        return scope.assert.collect();
    }),
    test('does not invent symbols for unresolved references', async function (scope) {
        const fixture = sourceFixture();
        const body = sourceBody([]);
        scope.assert.equal(await sourceSymbol(fixture.analysis, body), undefined);
        await scope.assert.rejects(async function () {
            await validateFunctionBinding(fixture.analysis, body);
        }, { message: 'Cannot establish callback function binding.' });
        return scope.assert.collect();
    }),
    test('unwraps transparent callback syntax and retains its body', async function (scope) {
        const fixture = sourceFixture();
        const body = sourceBody([]);
        const wrapped = factory.createParenthesizedExpression(body);
        scope.assert.equal(transparentExpression(fixture.analysis, wrapped), body);
        scope.assert.equal(transparentExpression(fixture.analysis, body), undefined);
        scope.assert.equal(await declaredBody(fixture.analysis, wrapped), body);
        scope.assert.equal(namedBodyParameter(fixture.analysis, body), body.parameters.at(0)?.name);
        return scope.assert.collect();
    }),
    test('rejects non-function sources and unnamed scopes', async function (scope) {
        const { analysis } = sourceFixture();
        await scope.assert.rejects(async function () {
            await declaredBody(analysis, factory.createStringLiteral('body', TokenFlags.None));
        }, { message: 'Callback source is not a statically identifiable function body.' });
        const body = factory.createArrowFunction(
            undefined,
            undefined,
            [],
            undefined,
            factory.createToken(SyntaxKind.EqualsGreaterThanToken),
            factory.createBlock([])
        );
        scope.assert.throws(function () {
            namedBodyParameter(analysis, body);
        }, { message: 'Checking requires a named first callback parameter.' });
        scope.assert.equal(immutableInitializer(analysis, body), undefined);
        return scope.assert.collect();
    }),
    test('rejects identifiers with ambiguous or cyclic callback ownership', async function (scope) {
        const fixture = sourceFixture();
        const name = factory.createIdentifier('body');
        sourceTree(factory.createExpressionStatement(name));
        fixture.bindName('body', makeSymbol('body', []));
        await scope.assert.rejects(async function () {
            await declaredBody(fixture.analysis, name);
        }, { message: 'Unsupported or ambiguous callback source ownership.' });
        return scope.assert.collect();
    }),
    test('collects direct assertions and leaves collection calls alone', async function (scope) {
        const fixture = sourceFixture();
        const assertion = sourceCall(sourceMember(factory.createIdentifier('scope'), 'assert'), []);
        const scopeIdentifier = factory.createIdentifier('scope');
        const collect = sourceCall(
            sourceMember(sourceMember(scopeIdentifier, 'assert'), 'collect'),
            []
        );
        const body = sourceBody([
            factory.createExpressionStatement(assertion),
            factory.createExpressionStatement(collect)
        ]);
        const parameter = namedBodyParameter(fixture.analysis, body);
        scope.assert.deepEqual(
            await scopeAssertions(
                fixture.analysis,
                body,
                parameter,
                rejectUnsupportedSite
            ),
            [ assertion ]
        );
        scope.assert.equal(await assertionAnnotation(fixture.analysis, assertion), null);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects runtime scope operations',
        cases: [ 'cleanup', 'require' ],
        caseTitle(operation) {
            return operation;
        },
        async test(scope) {
            const operation = scope.parameters;

            const fixture = sourceFixture();
            const call = sourceCall(sourceMember(factory.createIdentifier('scope'), operation), []);
            const body = sourceBody([ factory.createExpressionStatement(call) ]);
            await scope.assert.rejects(async function () {
                await scopeAssertions(
                    fixture.analysis,
                    body,
                    namedBodyParameter(fixture.analysis, body),
                    rejectUnsupportedSite
                );
            }, { message: `Unsupported runtime operation in a checker-backed body: scope.${operation}` });
            return scope.assert.collect();
        }
    }),
    test('rejects detached assertions and forwarded scope arguments', async function (scope) {
        const fixture = sourceFixture();
        const detached = sourceMember(factory.createIdentifier('scope'), 'assert');
        const body = sourceBody([ factory.createExpressionStatement(detached) ]);
        await scope.assert.rejects(async function () {
            await scopeAssertions(
                fixture.analysis,
                body,
                namedBodyParameter(fixture.analysis, body),
                rejectUnsupportedSite
            );
        }, { message: 'Detached assertion methods are unsupported in checker-backed bodies.' });
        const statements = [
            factory.createExpressionStatement(sourceCall(
                factory
                    .createIdentifier('forward'),
                [ factory.createIdentifier('scope') ]
            ))
        ];
        const forwarded = sourceBody(statements);
        await scope.assert.rejects(async function () {
            await scopeAssertions(
                fixture.analysis,
                forwarded,
                namedBodyParameter(fixture.analysis, forwarded),
                rejectUnsupportedSite
            );
        }, { message: 'Scope forwarding is unsupported in checker-backed bodies.' });
        return scope.assert.collect();
    }),
    test('rejects nested assertions within operands', async function (scope) {
        const fixture = sourceFixture();
        const nested = sourceCall(sourceMember(factory.createIdentifier('scope'), 'assert'), []);
        const outer = sourceCall(sourceMember(factory.createIdentifier('scope'), 'assert'), [
            factory.createIdentifier('reference'),
            nested
        ]);
        const body = sourceBody([ factory.createExpressionStatement(outer) ]);
        await scope.assert.rejects(async function () {
            await scopeAssertions(
                fixture.analysis,
                body,
                namedBodyParameter(fixture.analysis, body),
                rejectUnsupportedSite
            );
        }, { message: 'Nested native assertion boundaries are unsupported.' });
        return scope.assert.collect();
    }),
    test('rejects references that are not adapter exports', async function (scope) {
        const fixture = sourceFixture();
        const reference = sourceTree(sourceMember(factory.createIdentifier('foreign'), 'expressions'));
        await scope.assert.rejects(async function () {
            await nativeReference(fixture.analysis, reference);
        }, { message: 'Assertion reference is not an export of the type-test package.' });
        return scope.assert.collect();
    })
]);
