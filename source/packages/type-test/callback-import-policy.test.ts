import { table, suite } from '@overkill-dev/test';

import { type Statement, factory, TokenFlags } from 'typescript-compiler/ast';

import {
    sourceFixture,
    sourceConstant,
    sourceSymbol,
    sourceFile,
    sourceCall
} from '../../test-support/native-source-fixture.ts';
import { bindAuthoringCall } from '../../test-support/callback-source.ts';
import { supportedCall, validateCallbackStorage } from './source-options.ts';

type ImportForm = 'default' | 'equals' | 'named' | 'namespace' | 'side-effect';
function importStatement(form: ImportForm): Statement {
    const module = factory.createStringLiteral('library', TokenFlags.None);
    if (form === 'equals') {
        return factory.createImportEqualsDeclaration(
            undefined,
            false,
            factory.createIdentifier('library'),
            factory.createExternalModuleReference(module)
        );
    }
    if (form === 'side-effect') {
        return factory.createImportDeclaration(undefined, undefined, module);
    }
    const bindings = form === 'namespace'
        ? factory.createNamespaceImport(factory.createIdentifier('library'))
        : factory.createNamedImports([
            factory.createImportSpecifier(false, undefined, factory.createIdentifier('imported'))
        ]);
    const clause = factory.createImportClause(
        undefined,
        form === 'default' ? factory.createIdentifier('defaultExport') : undefined,
        form === 'default' ? undefined : bindings
    );
    return factory.createImportDeclaration(undefined, clause, module);
}
export const testNode = suite(
    'callback options alongside module imports',
    [ table({
        title: 'retains constant ownership beside imports',
        cases: [ 'default', 'equals', 'named', 'namespace', 'side-effect' ] as const,
        caseTitle: String,
        async test(scope) {
            const fixture = sourceFixture();
            const binding = sourceConstant('options', factory.createObjectLiteralExpression([]), false);
            const reference = factory.createIdentifier('options');
            const call = sourceCall(factory.createIdentifier('test'), [
                factory.createParenthesizedExpression(reference)
            ]);
            fixture.addFile(
                sourceFile([
                    importStatement(scope.parameters),
                    binding,
                    factory.createExpressionStatement(call)
                ], '/project/case.ts')
            );
            fixture.bindName('options', sourceSymbol('options', binding.declarationList.declarations));
            bindAuthoringCall(fixture, call, 'test', '/project/source/authoring/test.ts');
            await validateCallbackStorage(fixture.analysis, reference);
            scope.assert.true(await supportedCall(fixture.analysis, call));
            return scope.assert.collect();
        }
    }) ]
);
