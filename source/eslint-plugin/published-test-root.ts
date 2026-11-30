import { ESLintUtils, type TSESLint } from '@typescript-eslint/utils';
import type ts from 'typescript';

function isPublishedTestNode(type: Readonly<ts.Type>): boolean {
    const variants = type.isUnion() ? type.types : [ type ];
    return variants.every(function hasPublishedKind(variant) {
        const kind = variant.getProperty('kind')?.getDeclarations() ?? [];
        return kind.length > 0 && kind.every(function declaredInPublishedEngine(declaration) {
            return declaration.getSourceFile().fileName.includes('/node_modules/@overkill-dev/engine/');
        });
    });
}

export const publishedTestRoot: TSESLint.RuleModule<'sourceRoot'> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: { sourceRoot: 'Create the exported testNode with Overkill installed from npm.' }
    },
    create(context) {
        const services = ESLintUtils.getParserServices(context);
        const checker = services.program.getTypeChecker();
        return {
            Program(node) {
                const file = services.esTreeNodeToTSNodeMap.get(node);
                const module = checker.getSymbolAtLocation(file);
                const root = module === undefined
                    ? undefined
                    : checker.getExportsOfModule(module).find(function isTestNode(symbol) {
                        return symbol.name === 'testNode';
                    });
                if (root !== undefined && !isPublishedTestNode(checker.getTypeOfSymbol(root))) {
                    context.report({ node, messageId: 'sourceRoot' });
                }
            }
        };
    }
};
