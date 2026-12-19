import { AST_NODE_TYPES as NodeType, TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { BindingOrigin } from './binding-origin.ts';
import { observeModuleBindingOrigins } from './module-binding-origins.ts';
import { rootName, testRootExports, type TestRootExports } from './test-root-exports.ts';

type Source = Readonly<TSESLint.SourceCode>;
type RootExport =
    { readonly kind: 'local'; readonly node: Tree.Node; readonly binding: TSESLint.Scope.Variable | undefined; } |
    { readonly kind: 'namespace'; } |
    { readonly kind: 'reexport'; readonly node: Tree.Node; readonly source: string; readonly name: string; };

function exportName(node: Readonly<Tree.Identifier | Tree.StringLiteral>): string {
    return node.type === NodeType.Identifier ? node.name : node.value;
}

function exportSpecifierRoot(
    statement: Readonly<Tree.ExportNamedDeclaration>,
    source: Source
): RootExport | null {
    const specifier = statement.specifiers.find(function exportsRoot(candidate) {
        return candidate.exportKind !== 'type' && exportName(candidate.exported) === rootName;
    });
    if (specifier === undefined) {
        return null;
    }
    const name = exportName(specifier.local);
    if (statement.source !== null) {
        return { kind: 'reexport', node: specifier.exported, source: statement.source.value, name };
    }
    const module = source.getScope(source.ast).childScopes.find(function isModule(scope) {
        return scope.type === TSESLint.Scope.ScopeType.module;
    });
    return { kind: 'local', node: specifier.exported, binding: module?.set.get(name) };
}

function declarationRoot(declaration: Readonly<Tree.Node>, source: Source): RootExport | null {
    const bindings = source.getDeclaredVariables(declaration);
    for (const binding of bindings) {
        const node = binding.identifiers.find(function namesRoot(identifier) {
            return identifier.name === rootName;
        });
        if (node !== undefined) {
            return { kind: 'local', node, binding };
        }
    }
    return null;
}

function isNamespaceRoot(statement: Readonly<Tree.ProgramStatement>): boolean {
    return statement.type === NodeType.ExportAllDeclaration && statement.exportKind !== 'type' &&
        statement.exported !== null && exportName(statement.exported) === rootName;
}

function rootExport(statement: Readonly<Tree.ProgramStatement>, source: Source): RootExport | null {
    if (statement.type === NodeType.ExportNamedDeclaration && statement.exportKind !== 'type') {
        return statement.declaration === null
            ? exportSpecifierRoot(statement, source)
            : declarationRoot(statement.declaration, source);
    }
    return isNamespaceRoot(statement) ? { kind: 'namespace' } : null;
}

function explicitRoot(source: Source): RootExport | null {
    for (const statement of source.ast.body) {
        const root = rootExport(statement, source);
        if (root !== null) {
            return root;
        }
    }
    return null;
}

function isImportedRoot(origin: BindingOrigin, importsRoot: TestRootExports['importsRoot']): boolean {
    const { root, path } = origin;
    const [ name ] = path;
    return root.kind === 'import' && name !== undefined && path.length === 1 && importsRoot(root.source, name);
}

export const noReexportedTestNode: TSESLint.RuleModule<'forwardedRoot'> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: {
            forwardedRoot:
                'Create a local testNode, for example by composing a suite with the imported root as a child.'
        }
    },
    create(context) {
        const source = context.sourceCode;
        const root = explicitRoot(source);
        const { importsRoot, forwardedStar } = testRootExports(source);
        function report(node: Readonly<Tree.Node>): void {
            context.report({ node, messageId: 'forwardedRoot' });
        }
        if (root?.kind === 'local' && root.binding !== undefined) {
            return observeModuleBindingOrigins(source, root.binding, function reportForwardedRoot(origins) {
                if (
                    origins.some(function forwardsRoot(origin) {
                        return isImportedRoot(origin, importsRoot);
                    })
                ) {
                    report(root.node);
                }
            });
        }
        return {
            Program() {
                const forwarded = root === null ? forwardedStar() : null;
                if (forwarded !== null) {
                    report(forwarded);
                }
                if (root?.kind === 'reexport' && importsRoot(root.source, root.name)) {
                    report(root.node);
                }
            }
        };
    }
};
