import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { type BindingAnalysis, bindingAnalysis } from './binding-analysis.ts';
import { type BindingOrigin, type FunctionNode, isFunction } from './binding-origin.ts';

type Author = 'suite' | 'test';
type Options = readonly ['support'] | readonly [];
type Message = 'alias' | 'outsideMacro';
type Call = Readonly<Tree.CallExpression>;
type AuthorCall = { readonly author: Author; readonly call: Call; };
type DirectSupportAuthoring = {
    readonly authors: readonly AuthorCall[];
    readonly factories: ReadonlySet<FunctionNode>;
};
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

function directCallOf(identifier: Readonly<Tree.Identifier | Tree.JSXIdentifier>): Call | null {
    const { parent } = identifier;
    return parent.type === NodeType.CallExpression && Object.is(parent.callee, identifier) ? parent : null;
}

function couldBeAliased(sourceCode: Readonly<TSESLint.SourceCode>, specifier: Readonly<Tree.ImportSpecifier>): boolean {
    const { imported, local } = specifier;
    if (imported.type === NodeType.Literal && local.name !== imported.value) {
        return true;
    }
    return sourceCode.getDeclaredVariables(specifier).some(function mayEscape(variable) {
        return variable.references.some(function isUsedAsValue({ identifier }) {
            return directCallOf(identifier) === null;
        });
    });
}

function needsBindingAnalysis(
    sourceCode: Readonly<TSESLint.SourceCode>,
    specifier: Readonly<Tree.ImportClause>
): boolean {
    if (specifier.type === NodeType.ImportNamespaceSpecifier) {
        return true;
    }
    if (specifier.type !== NodeType.ImportSpecifier) {
        return false;
    }
    const { imported } = specifier;
    const name = imported.type === NodeType.Identifier ? imported.name : imported.value;
    return isAuthor(name) && couldBeAliased(sourceCode, specifier);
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
    function recordRenamedAuthor(specifier: Readonly<Tree.ImportClause>, author: Author): void {
        context.report({ node: specifier, messageId: 'alias', data: { author } });
        for (const variable of context.sourceCode.getDeclaredVariables(specifier)) {
            for (const reference of variable.references) {
                references.add(reference.identifier);
            }
        }
    }

    for (const specifier of specifiers) {
        const author = renamedAuthor(specifier);
        if (author !== null) {
            recordRenamedAuthor(specifier, author);
        }
    }
    return references;
}

function directImportCalls(
    sourceCode: Readonly<TSESLint.SourceCode>,
    specifier: Readonly<Tree.ImportSpecifier>
): readonly Call[] | null {
    const calls: Call[] = [];
    for (const variable of sourceCode.getDeclaredVariables(specifier)) {
        for (const reference of variable.references) {
            const call = directCallOf(reference.identifier);
            if (call === null) {
                return null;
            }
            calls.push(call);
        }
    }
    return calls;
}

function immutableFunction(
    sourceCode: Readonly<TSESLint.SourceCode>,
    identifier: Readonly<Tree.Identifier>
): FunctionNode | null {
    const variable = ASTUtils.findVariable(sourceCode.getScope(identifier), identifier.name);
    if (
        variable?.defs.length !== 1 || variable.references.some(function isReassigned(reference) {
            return reference.isWrite();
        })
    ) {
        return null;
    }
    const [ definition ] = variable.defs;
    return definition !== undefined && isFunction(definition.node) ? definition.node : null;
}

function directMacroFactory(sourceCode: Readonly<TSESLint.SourceCode>, call: Call): FunctionNode | null {
    const [ factory ] = call.arguments;
    if (factory === undefined) {
        return null;
    }
    if (isFunction(factory)) {
        return factory;
    }
    return factory.type === NodeType.Identifier ? immutableFunction(sourceCode, factory) : null;
}

function isRuntimeImport(specifier: Readonly<Tree.ImportClause>): specifier is Readonly<Tree.ImportSpecifier> {
    return specifier.type === NodeType.ImportSpecifier && specifier.importKind !== 'type' &&
        specifier.parent.type === NodeType.ImportDeclaration && specifier.parent.importKind !== 'type';
}

function readDirectSupportAuthoring(
    sourceCode: Readonly<TSESLint.SourceCode>,
    specifiers: readonly Readonly<Tree.ImportClause>[]
): DirectSupportAuthoring | null {
    const authors: AuthorCall[] = [];
    const factories = new Set<FunctionNode>();

    function addCalls(specifier: Readonly<Tree.ImportSpecifier>): boolean {
        const { imported } = specifier;
        const name = imported.type === NodeType.Identifier ? imported.name : imported.value;
        const isNotAuthor = !isAuthor(name);
        if (isNotAuthor && name !== 'defineMacro') {
            return true;
        }
        const calls = directImportCalls(sourceCode, specifier);
        if (calls === null) {
            return false;
        }
        return calls.every(function addAuthoringCall(call) {
            if (isAuthor(name)) {
                authors.push({ author: name, call });
                return true;
            }
            const factory = directMacroFactory(sourceCode, call);
            if (factory === null) {
                return false;
            }
            factories.add(factory);
            return true;
        });
    }

    for (const specifier of specifiers) {
        if (
            specifier.type === NodeType.ImportNamespaceSpecifier || isRuntimeImport(specifier) && !addCalls(specifier)
        ) {
            return null;
        }
    }
    return { authors, factories };
}

function findMacroFactories(analysis: BindingAnalysis, calls: readonly Call[]): ReadonlySet<FunctionNode> {
    const factories = new Set<FunctionNode>();
    function recordMacroFactory(factory: Tree.CallExpressionArgument): void {
        const origin = analysis.originOf(factory);
        if (origin?.root.kind === 'function') {
            factories.add(origin.root.node);
        }
    }

    for (const call of calls) {
        const [ factory ] = call.arguments;
        if (factory !== undefined && authoringExport(analysis.originOf(call.callee)) === 'defineMacro') {
            recordMacroFactory(factory);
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

function reportAuthorCall(
    context: RuleContext,
    reportedImports: Readonly<WeakSet<Readonly<Tree.Node>>>,
    factories: ReadonlySet<FunctionNode> | null,
    authorCall: Readonly<AuthorCall>
): void {
    const { author, call } = authorCall;
    const { callee } = call;
    if (isAlias(callee, author) && !reportedImports.has(callee)) {
        context.report({ node: callee, messageId: 'alias', data: { author } });
    }
    if (factories !== null && !isInsideMacro(factories, context.sourceCode, call)) {
        context.report({ node: callee, messageId: 'outsideMacro', data: { author } });
    }
}

function analyzeCalls(
    context: RuleContext,
    isSupport: boolean,
    reportedImports: Readonly<WeakSet<Readonly<Tree.Node>>>
): TSESLint.RuleListener {
    const { sourceCode } = context;
    const calls: Call[] = [];

    function reportAuthor(analysis: BindingAnalysis, factories: ReadonlySet<FunctionNode> | null, call: Call): void {
        const author = authoringExport(analysis.originOf(call.callee));
        if (isAuthor(author)) {
            reportAuthorCall(context, reportedImports, factories, { author, call });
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

function checkSupportAuthoring(
    context: RuleContext,
    specifiers: readonly Readonly<Tree.ImportClause>[],
    reportedImports: Readonly<WeakSet<Readonly<Tree.Node>>>
): TSESLint.RuleListener {
    const direct = readDirectSupportAuthoring(context.sourceCode, specifiers);
    if (direct === null) {
        return analyzeCalls(context, true, reportedImports);
    }
    for (const author of direct.authors) {
        reportAuthorCall(context, reportedImports, direct.factories, author);
    }
    return {};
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
        const reportedImports = reportRenamedImports(context, specifiers);
        if (context.options[0] === 'support') {
            return checkSupportAuthoring(context, specifiers, reportedImports);
        }
        const requiresAnalysis = specifiers.some(function requiresTracking(specifier) {
            return needsBindingAnalysis(sourceCode, specifier);
        });
        return requiresAnalysis ? analyzeCalls(context, false, reportedImports) : {};
    }
};
