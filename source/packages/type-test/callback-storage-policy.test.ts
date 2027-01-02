import { suite, table, test } from '@overkill-dev/test';

import {
    type VariableStatement,
    isIdentifier,
    type CallExpression,
    factory,
    type Identifier
} from 'typescript-compiler/ast';

import {
    sourceFixture,
    sourceConstant,
    type SourceFixture,
    sourceSymbol,
    sourceFile,
    sourceCall,
    sourceTree
} from '../../test-support/native-source-fixture.ts';

import { validateCallbackStorage, supportedCall } from './source-options.ts';

function bindStorage(fixture: SourceFixture, statement: VariableStatement): void {
    const declaration = statement.declarationList.declarations[0];
    if (declaration === undefined || !isIdentifier(declaration.name)) {
        throw new Error('Expected a named storage binding.');
    }
    fixture.bindName(declaration.name.text, sourceSymbol(declaration.name.text, [ declaration ]));
}
function bindAuthoring(fixture: SourceFixture, call: CallExpression, path: string): void {
    const declaration = factory.createFunctionDeclaration(
        undefined,
        undefined,
        factory.createIdentifier('test'),
        undefined,
        []
    );
    sourceFile([ declaration ], path);
    fixture.bindSignature(call, {
        declaration: {
            async resolve() {
                return declaration;
            }
        }
    });
}
function storageUse(
    exported: boolean
): SourceFixture & { readonly reference: Identifier; readonly call: CallExpression; } {
    const fixture = sourceFixture();
    const binding = sourceConstant('options', factory.createObjectLiteralExpression([]), exported);
    const reference = factory.createIdentifier('options');
    const call = sourceCall(factory.createIdentifier('test'), [ reference ]);
    fixture.addFile(sourceFile([ binding, factory.createExpressionStatement(call) ], '/project/case.ts'));
    bindStorage(fixture, binding);
    bindAuthoring(fixture, call, '/project/source/authoring/test.ts');
    return { ...fixture, reference, call };
}
function aliasedStorage(): SourceFixture & { readonly reference: Identifier; readonly call: CallExpression; } {
    const fixture = sourceFixture();
    const original = sourceConstant('options', factory.createObjectLiteralExpression([]), false);
    const alias = sourceConstant('alias', factory.createIdentifier('options'), false);
    const reference = factory.createIdentifier('alias');
    const call = sourceCall(factory.createIdentifier('test'), [ reference ]);
    fixture.addFile(sourceFile([ original, alias, factory.createExpressionStatement(call) ], '/project/case.ts'));
    bindStorage(fixture, original);
    bindStorage(fixture, alias);
    bindAuthoring(fixture, call, '/project/source/authoring/test.ts');

    return { ...fixture, reference, call };
}
export const testNode = suite('callback storage ownership', [
    test('leaves unbound option literals unchanged', async function (scope) {
        const fixture = sourceFixture();
        const value = sourceTree(factory.createObjectLiteralExpression([]));
        await validateCallbackStorage(fixture.analysis, value);
        scope.assert.equal(value.properties.length, 0);
        return scope.assert.collect();
    }),
    test('accepts constant options passed only to supported authoring APIs', async function (scope) {
        const fixture = storageUse(false);
        await validateCallbackStorage(fixture.analysis, fixture.reference);
        scope.assert.true(await supportedCall(fixture.analysis, fixture.call));
        return scope.assert.collect();
    }),
    table({
        title: 'decides whether an installed package declares authoring APIs',
        cases: [
            { packageName: 'engine', expected: true },
            { packageName: 'resources', expected: true },
            { packageName: 'test', expected: true },
            { packageName: 'run', expected: false }
        ],
        caseTitle({ packageName, expected }) {
            return `${packageName}: ${expected}`;
        },
        async test(scope) {
            const { packageName, expected } = scope.parameters;
            const fixture = sourceFixture();
            const call = sourceCall(factory.createIdentifier('test'), []);
            bindAuthoring(fixture, call, `/project/node_modules/@overkill-dev/${packageName}/authoring.d.ts`);
            scope.assert.equal(await supportedCall(fixture.analysis, call), expected);
            return scope.assert.collect();
        }
    }),
    test('rejects exported option storage', async function (scope) {
        const fixture = storageUse(true);
        await scope.assert.rejects(async function () {
            await validateCallbackStorage(fixture.analysis, fixture.reference);
        }, { message: 'Exported callback options escape static source ownership.' });
        return scope.assert.collect();
    }),
    test('rejects option storage passed to foreign declarations', async function (scope) {
        const fixture = storageUse(false);
        bindAuthoring(fixture, fixture.call, '/project/application.ts');
        await scope.assert.rejects(async function () {
            await validateCallbackStorage(fixture.analysis, fixture.reference);
        }, { message: 'Callback options may be mutated or escape static source ownership.' });
        scope.assert.false(await supportedCall(fixture.analysis, fixture.call));
        return scope.assert.collect();
    }),
    test('rejects authoring calls without declaration evidence', async function (scope) {
        const fixture = sourceFixture();
        const actual = await supportedCall(fixture.analysis, sourceCall(factory.createIdentifier('test'), []));
        scope.assert.false(actual);
        return scope.assert.collect();
    }),
    test('rejects callback option values used as callable expressions', async function (scope) {
        const fixture = sourceFixture();
        const statement = sourceConstant('options', factory.createObjectLiteralExpression([]), false);
        const reference = factory.createIdentifier('options');
        const invocation = factory.createExpressionStatement(sourceCall(reference, []));
        fixture.addFile(
            sourceFile(
                [ statement, invocation ],
                '/project/case.ts'
            )
        );
        bindStorage(fixture, statement);
        await scope.assert.rejects(async function () {
            await validateCallbackStorage(fixture.analysis, reference);
        }, { message: 'Callback options may be mutated or escape static source ownership.' });
        return scope.assert.collect();
    }),
    test('tracks immutable aliases without treating their declarations as escapes', async function (scope) {
        const { reference, call, ...fixture } = aliasedStorage();
        await validateCallbackStorage(fixture.analysis, reference);
        scope.assert.true(await supportedCall(fixture.analysis, call));
        return scope.assert.collect();
    }),
    test('ignores unresolved references and transparent option literals', async function (scope) {
        const fixture = sourceFixture();
        const literal = sourceTree(
            factory.createParenthesizedExpression(factory.createObjectLiteralExpression([]))
        );
        await validateCallbackStorage(fixture.analysis, literal);
        const missing = factory.createIdentifier('unknown');
        sourceTree(factory.createExpressionStatement(missing));
        await validateCallbackStorage(fixture.analysis, missing);
        scope.assert.equal(fixture.analysis.compiler.isParenthesizedExpression(literal), true);
        return scope.assert.collect();
    })
]);
