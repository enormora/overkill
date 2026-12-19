import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import ts from 'typescript';

type Source = Readonly<TSESLint.SourceCode>;
type NodeMap = { readonly get: (node: Tree.Node) => ts.Node; };
type Symbol = Readonly<ts.Symbol>;
type Resolution =
    { readonly kind: 'ambiguous'; } |
    { readonly kind: 'binding'; readonly binding: Symbol; readonly isRoot: boolean; } |
    { readonly kind: 'missing'; };

type ResolveExport = (module: Symbol, name: string) => Resolution;

export const rootName = 'testNode';

function starExports(module: Symbol): readonly ts.ExportDeclaration[] {
    const statements = module.getDeclarations()?.flatMap(function sourceStatements(declaration) {
        return ts.isSourceFile(declaration) ? declaration.statements : [];
    }) ?? [];
    return statements.filter(function isRuntimeStarDeclaration(statement): statement is ts.ExportDeclaration {
        return ts.isExportDeclaration(statement) && !statement.isTypeOnly && statement.exportClause === undefined;
    });
}

type ResolveLink = (specifier: Readonly<ts.Expression>, name: string) => Resolution;

function resolveExportSpecifier(
    declaration: Readonly<ts.ExportSpecifier>,
    checker: Readonly<ts.TypeChecker>,
    resolveLink: ResolveLink,
    follow: (symbol: Symbol) => Resolution
): Resolution {
    const statement = declaration.parent.parent;
    if (ts.isTypeOnlyExportDeclaration(declaration)) {
        return { kind: 'missing' };
    }
    if (statement.moduleSpecifier !== undefined) {
        return resolveLink(statement.moduleSpecifier, (declaration.propertyName ?? declaration.name).text);
    }
    const target = checker.getExportSpecifierLocalTargetSymbol(declaration);
    return target === undefined ? { kind: 'missing' } : follow(target);
}

function resolveImport(
    declaration: Readonly<ts.ImportClause | ts.ImportSpecifier>,
    resolveLink: ResolveLink
): Resolution {
    if (ts.isTypeOnlyImportDeclaration(declaration)) {
        return { kind: 'missing' };
    }
    if (ts.isImportSpecifier(declaration)) {
        const statement = declaration.parent.parent.parent;
        return resolveLink(statement.moduleSpecifier, (declaration.propertyName ?? declaration.name).text);
    }
    return ts.isImportDeclaration(declaration.parent)
        ? resolveLink(declaration.parent.moduleSpecifier, 'default')
        : { kind: 'missing' };
}

function resolveImportedBinding(
    declaration: Readonly<ts.Declaration> | undefined,
    resolveLink: ResolveLink
): Resolution {
    const isImport = declaration !== undefined && (ts.isImportSpecifier(declaration) || ts.isImportClause(declaration));
    return isImport ? resolveImport(declaration, resolveLink) : { kind: 'missing' };
}

function resolveBinding(
    checker: Readonly<ts.TypeChecker>,
    symbol: Symbol,
    resolveLink: ResolveLink
): Resolution {
    if (symbol.valueDeclaration !== undefined) {
        return { kind: 'binding', binding: symbol, isRoot: false };
    }
    const declaration = symbol.getDeclarations()?.[0];
    if (declaration !== undefined && ts.isExportSpecifier(declaration)) {
        return resolveExportSpecifier(declaration, checker, resolveLink, function follow(target) {
            return target === symbol ? { kind: 'missing' } : resolveBinding(checker, target, resolveLink);
        });
    }
    return resolveImportedBinding(declaration, resolveLink);
}

type ResolvedBinding = Extract<Resolution, { readonly kind: 'binding'; }>;

function mergeBindings(current: ResolvedBinding, candidate: ResolvedBinding): Resolution {
    return current.binding === candidate.binding
        ? { ...current, isRoot: current.isRoot || candidate.isRoot }
        : { kind: 'ambiguous' };
}

function mergeStarExports(current: Resolution, candidate: Resolution): Resolution {
    if (current.kind === 'missing') {
        return candidate;
    }
    if (candidate.kind === 'missing') {
        return current;
    }
    return current.kind === 'binding' && candidate.kind === 'binding'
        ? mergeBindings(current, candidate)
        : { kind: 'ambiguous' };
}

function resolveStars(module: Symbol, name: string, resolveLink: ResolveLink): Resolution {
    if (name === 'default') {
        return { kind: 'missing' };
    }
    let result: Resolution = { kind: 'missing' };
    for (const statement of starExports(module)) {
        if (statement.moduleSpecifier !== undefined) {
            result = mergeStarExports(result, resolveLink(statement.moduleSpecifier, name));
        }
    }
    return result;
}

function declaresExport(module: Symbol, symbol: Symbol): boolean {
    const declarations = module.getDeclarations() ?? [];
    return symbol.getDeclarations()?.some(function isDeclaredHere(declaration) {
        return declarations.includes(declaration.getSourceFile());
    }) === true;
}

function resolveModuleExport(
    checker: Readonly<ts.TypeChecker>,
    module: Symbol,
    name: string,
    resolveLink: ResolveLink
): Resolution {
    const exported = checker.getExportsOfModule(module).find(function hasRequestedName(symbol) {
        return symbol.getName() === name;
    });
    if (exported === undefined) {
        return { kind: 'missing' };
    }
    if (declaresExport(module, exported)) {
        const direct = resolveBinding(checker, exported, resolveLink);
        if (direct.kind !== 'missing') {
            return direct;
        }
    }
    return resolveStars(module, name, resolveLink);
}

function markRoot(module: Symbol, name: string, resolved: Resolution, resolve: ResolveExport): Resolution {
    if (resolved.kind !== 'binding' || resolved.isRoot) {
        return resolved;
    }
    if (name === rootName) {
        return { ...resolved, isRoot: true };
    }
    const root = resolve(module, rootName);
    return root.kind === 'binding' && root.binding === resolved.binding ? { ...resolved, isRoot: true } : resolved;
}

function createExportResolver(checker: Readonly<ts.TypeChecker>): ResolveExport {
    const active = new Map<Symbol, Set<string>>();

    function resolve(module: Symbol, name: string): Resolution {
        const names = active.get(module) ?? new Set<string>();
        if (names.has(name)) {
            return { kind: 'missing' };
        }
        active.set(module, names);
        names.add(name);
        const binding = resolveModuleExport(checker, module, name, function resolveLink(specifier, exportedName) {
            const target = checker.getSymbolAtLocation(specifier);
            return target === undefined ? { kind: 'missing' } : resolve(target, exportedName);
        });
        const result = markRoot(module, name, binding, resolve);
        names.delete(name);
        return result;
    }

    return resolve;
}

export type TestRootExports = {
    readonly importsRoot: (source: string, name: string) => boolean;
    readonly forwardedStar: () => Tree.ExportAllDeclaration | null;
};

function moduleSpecifier(node: Readonly<Tree.ProgramStatement>): Tree.StringLiteral | null {
    if (
        node.type === NodeType.ImportDeclaration || node.type === NodeType.ExportNamedDeclaration ||
        node.type === NodeType.ExportAllDeclaration
    ) {
        return node.source;
    }
    return null;
}

function isRuntimeStar(statement: Readonly<Tree.ProgramStatement>): statement is Tree.ExportAllDeclaration {
    return statement.type === NodeType.ExportAllDeclaration && statement.exportKind !== 'type' &&
        statement.exported === null;
}

function resolveTestRoots(source: Source, checker: Readonly<ts.TypeChecker>, nodes: NodeMap): TestRootExports {
    const resolve = createExportResolver(checker);

    function locateModule(specifier: string): Symbol | undefined {
        for (const statement of source.ast.body) {
            const node = moduleSpecifier(statement);
            if (node?.value === specifier) {
                return checker.getSymbolAtLocation(nodes.get(node));
            }
        }
        return undefined;
    }

    return {
        importsRoot(specifier, name) {
            const module = locateModule(specifier);
            if (module === undefined) {
                return name === rootName;
            }
            const result = resolve(module, name);
            return result.kind === 'binding' && result.isRoot;
        },
        forwardedStar() {
            const entry = checker.getSymbolAtLocation(nodes.get(source.ast));
            const root: Resolution = entry === undefined ? { kind: 'missing' } : resolve(entry, rootName);
            if (root.kind !== 'binding') {
                return null;
            }
            return source.ast.body.filter(isRuntimeStar).find(function providesRoot(statement) {
                const module = checker.getSymbolAtLocation(nodes.get(statement.source));
                const forwarded: Resolution = module === undefined ? { kind: 'missing' } : resolve(module, rootName);
                return forwarded.kind === 'binding' && forwarded.binding === root.binding;
            }) ?? null;
        }
    };
}

export function testRootExports(source: Source): TestRootExports {
    const { program, esTreeNodeToTSNodeMap } = source.parserServices ?? {};
    if (program !== null && program !== undefined && esTreeNodeToTSNodeMap !== undefined) {
        return resolveTestRoots(source, program.getTypeChecker(), esTreeNodeToTSNodeMap);
    }
    return {
        importsRoot(_source, name) {
            return name === rootName;
        },
        forwardedStar() {
            return null;
        }
    };
}
