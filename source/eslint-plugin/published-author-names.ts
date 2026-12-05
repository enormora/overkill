import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { type BindingAnalysis, bindingAnalysis } from './binding-analysis.ts';
import { type BindingOrigin, type FunctionNode, isFunction } from './binding-origin.ts';

type Author = 'suite' | 'test';
type Options = readonly ['support'] | readonly [];
type Message = 'alias' | 'outsideMacro';
type Call = Readonly<Tree.CallExpression>;
type RuleContext = Readonly<TSESLint.RuleContext<Message, Options>>;

const authoringModule = '@overkill-dev/test';

function isAuthor(name: string | undefined): name is Author {
    return name === 'suite' || name === 'test';
}

function authoringExport(origin: BindingOrigin | null): string | undefined {
    if (origin?.root.kind === 'import' && origin.root.source === authoringModule && origin.path.length === 1) {
        return origin.path[0];
    }
    return undefined;
}

function isAuthoringImport(node: Readonly<Tree.ProgramStatement>): node is Readonly<Tree.ImportDeclaration> {
    return node.type === NodeType.ImportDeclaration && node.source.value === authoringModule;
}

function couldBeAliased(sourceCode: Readonly<TSESLint.SourceCode>, specifier: Readonly<Tree.ImportSpecifier>): boolean {
    const { imported, local } = specifier;
    if (imported.type === NodeType.Literal && local.name !== imported.value) {
        return true;
    }
    return sourceCode.getDeclaredVariables(specifier).some(function mayEscape(variable) {
        return variable.references.some(function isUsedAsValue({ identifier }) {
            const { parent } = identifier;
            return parent.type !== NodeType.CallExpression || !Object.is(parent.callee, identifier);
        });
    });
}

function needsBindingAnalysis(
    sourceCode: Readonly<TSESLint.SourceCode>,
    specifier: Readonly<Tree.ImportClause>,
    isSupport: boolean
): boolean {
    if (specifier.type === NodeType.ImportNamespaceSpecifier) {
        return true;
    }
    if (specifier.type !== NodeType.ImportSpecifier) {
        return false;
    }
    const { imported } = specifier;
    const name = imported.type === NodeType.Identifier ? imported.name : imported.value;
    return isAuthor(name) && (isSupport || couldBeAliased(sourceCode, specifier));
}

function renamedAuthor(specifier: Readonly<Tree.ImportClause>): Author | null {
    if (specifier.type !== NodeType.ImportSpecifier || specifier.imported.type !== NodeType.Identifier) {
        return null;
    }
    const { name } = specifier.imported;
    return isAuthor(name) && name !== specifier.local.name ? name : null;
}

function reportRenamedImports(
    context: RuleContext,
    specifiers: readonly Readonly<Tree.ImportClause>[]
): Readonly<WeakSet<Readonly<Tree.Node>>> {
    const references = new WeakSet<Readonly<Tree.Node>>();
    for (const specifier of specifiers) {
        const author = renamedAuthor(specifier);
        if (author !== null) {
            context.report({ node: specifier, messageId: 'alias', data: { author } });
            for (const variable of context.sourceCode.getDeclaredVariables(specifier)) {
                for (const reference of variable.references) {
                    references.add(reference.identifier);
                }
            }
        }
    }
    return references;
}

function findMacroFactories(analysis: BindingAnalysis, calls: readonly Call[]): ReadonlySet<FunctionNode> {
    const factories = new Set<FunctionNode>();
    for (const call of calls) {
        const [ factory ] = call.arguments;
        if (factory !== undefined && authoringExport(analysis.originOf(call.callee)) === 'defineMacro') {
            const origin = analysis.originOf(factory);
            if (origin?.root.kind === 'function') {
                factories.add(origin.root.node);
            }
        }
    }
    return factories;
}

function isInsideMacro(
    factories: ReadonlySet<FunctionNode>,
    sourceCode: Readonly<TSESLint.SourceCode>,
    call: Call
): boolean {
    return sourceCode.getAncestors(call).some(function isMacroFactory(node) {
        return isFunction(node) && factories.has(node);
    });
}

function isAlias(callee: Readonly<Tree.CallExpression['callee']>, author: Author): boolean {
    return callee.type === NodeType.Identifier && callee.name !== author;
}

function analyzeCalls(
    context: RuleContext,
    isSupport: boolean,
    reportedImports: Readonly<WeakSet<Readonly<Tree.Node>>>
): TSESLint.RuleListener {
    const { sourceCode } = context;
    const calls: Call[] = [];

    function reportAuthor(analysis: BindingAnalysis, factories: ReadonlySet<FunctionNode> | null, call: Call): void {
        const { callee } = call;
        const author = authoringExport(analysis.originOf(callee));
        if (!isAuthor(author)) {
            return;
        }
        if (isAlias(callee, author) && !reportedImports.has(callee)) {
            context.report({ node: callee, messageId: 'alias', data: { author } });
        }
        if (factories !== null && !isInsideMacro(factories, sourceCode, call)) {
            context.report({ node: callee, messageId: 'outsideMacro', data: { author } });
        }
    }

    return {
        ...bindingAnalysis(sourceCode, function reportAuthors(analysis) {
            const factories = isSupport ? findMacroFactories(analysis, calls) : null;
            for (const call of calls) {
                reportAuthor(analysis, factories, call);
            }
        }, null),
        CallExpression(node) {
            if (isSupport || node.callee.type === NodeType.Identifier) {
                calls.push(node);
            }
        }
    };
}

export const publishedAuthorNames: TSESLint.RuleModule<Message, Options> = {
    meta: {
        type: 'problem',
        schema: [ { type: 'string', enum: [ 'support' ] } ],
        messages: {
            alias: 'Use the published {{author}} author without an alias.',
            outsideMacro: 'Use {{author}} inside a macro or move the call to a test file.'
        }
    },
    create(context) {
        const { sourceCode } = context;
        const specifiers = sourceCode.ast.body.filter(isAuthoringImport).flatMap(function (declaration) {
            return declaration.specifiers;
        });
        if (specifiers.length === 0) {
            return {};
        }
        const isSupport = context.options[0] === 'support';
        const reportedImports = reportRenamedImports(context, specifiers);
        const requiresAnalysis = specifiers.some(function requiresTracking(specifier) {
            return needsBindingAnalysis(sourceCode, specifier, isSupport);
        });
        return requiresAnalysis ? analyzeCalls(context, isSupport, reportedImports) : {};
    }
};
