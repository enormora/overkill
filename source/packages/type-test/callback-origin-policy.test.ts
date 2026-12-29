import { table, suite, test } from '@overkill-dev/test';

import { type Expression, factory, TokenFlags, SyntaxKind } from 'typescript-compiler/ast';

import {
    ownedCallback,
    callbackOrigin,
    attachCallbackSource,
    bindAuthoringCall
} from '../../test-support/callback-source.ts';
import {
    sourceConstant,
    sourceSymbol,
    sourceProperty,
    sourceBody,
    sourceCall,
    sourceMember
} from '../../test-support/native-source-fixture.ts';
import { resolveBodyOrigin } from './source-ownership.ts';

function positional(body: Expression): readonly Expression[] {
    return [ factory.createStringLiteral('case', TokenFlags.None), body ];
}
function tableOptions(cases: Expression): readonly Expression[] {
    return [ factory.createObjectLiteralExpression([ sourceProperty('cases', cases) ]) ];
}
function singleTableCallback(body: Expression): readonly Expression[] {
    const row = factory.createObjectLiteralExpression([ sourceProperty('body', body) ]);
    return tableOptions(factory.createArrayLiteralExpression([ row ]));
}
export const testNode = suite('callback origin boundaries', [
    test('follows immutable callback aliases to their original body', async function (scope) {
        const fixture = ownedCallback('test', function () {
            return positional(factory.createIdentifier('callback'));
        });
        const statement = sourceConstant('callback', fixture.body, false);
        attachCallbackSource(fixture, [ statement ]);
        fixture.bindName('callback', sourceSymbol('callback', statement.declarationList.declarations));
        scope.assert.equal(await resolveBodyOrigin(fixture.analysis, callbackOrigin(fixture)), fixture.body);
        return scope.assert.collect();
    }),
    test('rejects cyclic callback aliases', async function (scope) {
        const fixture = ownedCallback('test', function () {
            return positional(factory.createIdentifier('callback'));
        });
        const statement = sourceConstant('callback', factory.createIdentifier('callback'), false);
        attachCallbackSource(fixture, [ statement ]);
        fixture.bindName('callback', sourceSymbol('callback', statement.declarationList.declarations));
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, callbackOrigin(fixture));
        }, { message: 'Cyclic callback source ownership.' });
        return scope.assert.collect();
    }),
    test('rejects callbacks without declaration evidence', async function (scope) {
        const fixture = ownedCallback('test', function () {
            return positional(factory.createIdentifier('unknown'));
        });
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, callbackOrigin(fixture));
        }, { message: 'Unsupported or ambiguous callback source ownership.' });
        return scope.assert.collect();
    }),
    test('resolves explicit callback methods', async function (scope) {
        const body = sourceBody([]);
        const method = factory.createMethodDeclaration(
            undefined,
            undefined,
            factory.createIdentifier('body'),
            undefined,
            undefined,
            body.parameters,
            undefined,
            factory.createBlock([])
        );
        const fixture = ownedCallback('createTestCase', function () {
            return [ factory.createObjectLiteralExpression([ method ]) ];
        });
        scope.assert.equal(await resolveBodyOrigin(fixture.analysis, callbackOrigin(fixture)), method);
        return scope.assert.collect();
    }),
    test('rejects callback getters without evaluating them', async function (scope) {
        const getter = factory.createGetAccessorDeclaration(
            undefined,
            factory.createIdentifier('body'),
            undefined,
            [],
            undefined,
            factory.createBlock([])
        );
        const fixture = ownedCallback('createTestCase', function () {
            return [ factory.createObjectLiteralExpression([ getter ]) ];
        });
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, callbackOrigin(fixture));
        }, { message: 'Unsupported callback property source.' });
        return scope.assert.collect();
    }),
    test('resolves string-named callback properties', async function (scope) {
        const fixture = ownedCallback('createTestCase', function (body) {
            return [ factory.createObjectLiteralExpression([
                factory.createPropertyAssignment(
                    undefined,
                    factory.createStringLiteral('body', TokenFlags.None),
                    undefined,
                    factory.createKeywordTypeNode(SyntaxKind.UnknownKeyword),
                    body
                )
            ]) ];
        });
        scope.assert.equal(await resolveBodyOrigin(fixture.analysis, callbackOrigin(fixture)), fixture.body);
        return scope.assert.collect();
    }),
    test('rejects computed properties that may replace a callback', async function (scope) {
        const fixture = ownedCallback('createTestCase', function (body) {
            const key = factory.createComputedPropertyName(factory.createIdentifier('key'));
            return [ factory.createObjectLiteralExpression([
                sourceProperty('body', body),
                factory.createPropertyAssignment(
                    undefined,
                    key,
                    undefined,
                    factory.createKeywordTypeNode(SyntaxKind.UnknownKeyword),
                    body
                )
            ]) ];
        });
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, callbackOrigin(fixture));
        }, { message: 'Callback options contain a potentially overriding property.' });
        return scope.assert.collect();
    }),
    test('resolves the selected low-level table callback', async function (scope) {
        const fixture = ownedCallback('createTable', singleTableCallback);
        scope.assert.equal(
            await resolveBodyOrigin(fixture.analysis, { ...callbackOrigin(fixture), tableIndex: 0, forwarded: null }),
            fixture.body
        );
        return scope.assert.collect();
    }),
    test('rejects low-level table callback indexes without source rows', async function (scope) {
        const fixture = ownedCallback('createTable', function () {
            return tableOptions(factory.createArrayLiteralExpression([]));
        });
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, { ...callbackOrigin(fixture), tableIndex: 1, forwarded: null });
        }, { message: 'Table case source index is missing.' });
        return scope.assert.collect();
    }),
    test('rejects spread table rows with ambiguous ownership', async function (scope) {
        const fixture = ownedCallback('createTable', function () {
            const rowsIdentifier = factory.createIdentifier('rows');
            return tableOptions(
                factory.createArrayLiteralExpression([ factory
                    .createSpreadElement(rowsIdentifier) ])
            );
        });
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, { ...callbackOrigin(fixture), tableIndex: 0, forwarded: null });
        }, { message: 'Low-level table case spreads have ambiguous source ownership.' });
        return scope.assert.collect();
    }),
    test('rejects table cases without a static array source', async function (scope) {
        const fixture = ownedCallback('createTable', function () {
            return tableOptions(factory.createStringLiteral('rows', TokenFlags.None));
        });
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, { ...callbackOrigin(fixture), tableIndex: 0, forwarded: null });
        }, { message: 'Low-level table cases require static source ownership.' });
        return scope.assert.collect();
    }),
    test('prefers known forwarded callback origins', async function (scope) {
        const fixture = ownedCallback('test', positional);
        scope.assert.equal(
            await resolveBodyOrigin(fixture.analysis, {
                ...callbackOrigin(fixture),
                location: { kind: 'unknown' },
                tableIndex: 0,
                forwarded: callbackOrigin(fixture)
            }),
            fixture.body
        );
        return scope.assert.collect();
    }),
    test('retains table origins when forwarded locations are unknown', async function (scope) {
        const fixture = ownedCallback('createTable', singleTableCallback);
        const origin = callbackOrigin(fixture);
        scope.assert.equal(
            await resolveBodyOrigin(fixture.analysis, {
                ...origin,
                tableIndex: 0,
                forwarded: { ...origin, location: { kind: 'unknown' } }
            }),
            fixture.body
        );
        return scope.assert.collect();
    }),
    table({
        title: 'rejects incomplete callback locations',
        cases: [
            { description: 'unknown location', input: { kind: 'unknown' } },
            { description: 'missing line', input: { kind: 'known', file: '/project/case.ts', line: null, column: 1 } },
            {
                description: 'missing column',
                input: {
                    kind: 'known',
                    file: '/project/case.ts',
                    line: 1,
                    column: null
                }
            }
        ] as const,
        caseTitle({ description }) {
            return description;
        },
        async test(scope) {
            const location = scope.parameters.input;

            const fixture = ownedCallback('test', positional);
            await scope.assert.rejects(async function () {
                return resolveBodyOrigin(fixture.analysis, { ...callbackOrigin(fixture), location });
            }, { message: 'Type-test checking requires a known callback source location.' });
            return scope.assert.collect();
        }
    }),
    test('rejects callback sources outside the frozen project', async function (scope) {
        const fixture = ownedCallback('test', positional);
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, {
                ...callbackOrigin(fixture),
                location: { kind: 'known', file: '/outside/case.ts', line: 1, column: 1 }
            });
        }, {
            message: 'Callback source is outside the checker project: /outside/case.ts. Check /project/tsconfig.json.'
        });
        return scope.assert.collect();
    }),
    test('rejects anchors outside authoring expressions', async function (scope) {
        const fixture = ownedCallback('test', positional);
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, {
                ...callbackOrigin(fixture),
                location: { kind: 'known', file: '/project/case.ts', line: 1, column: 8 }
            });
        }, { message: 'Callback source location does not identify an authoring call.' });
        return scope.assert.collect();
    }),
    test('rejects foreign authoring declarations', async function (scope) {
        const fixture = ownedCallback('test', positional);
        bindAuthoringCall(fixture, fixture.call, 'test', '/project/application.ts');
        await scope.assert.rejects(async function () {
            return resolveBodyOrigin(fixture.analysis, callbackOrigin(fixture));
        }, { message: 'Callback anchor does not identify a supported authoring API.' });
        return scope.assert.collect();
    }),
    test('recognizes namespace-qualified authoring APIs', async function (scope) {
        const fixture = ownedCallback('test', positional);
        const call = sourceCall(
            sourceMember(factory.createIdentifier('authoring'), 'test'),
            fixture.call.arguments
        );
        const qualified = { ...fixture, call };
        attachCallbackSource(qualified, []);
        bindAuthoringCall(qualified, call, 'test', '/project/source/authoring/test.ts');
        scope.assert.equal(await resolveBodyOrigin(qualified.analysis, callbackOrigin(qualified)), qualified.body);
        return scope.assert.collect();
    })
]);
