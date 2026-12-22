import { AST_NODE_TYPES as NodeType, TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { resolveAssertionMethod } from './assertion-methods.ts';
import { authoringField, type AuthorOf, authorResolver } from './authoring-contracts.ts';
import { bindingAnalysis, type BindingAnalysis } from './binding-analysis.ts';
import { type BindingOrigin, type FunctionNode, isFunction, sameOrigin } from './binding-origin.ts';
import { isolateCaseBody, variableAt } from './isolated-case-body.ts';

type Source = Readonly<TSESLint.SourceCode>;
type Call = Readonly<Tree.CallExpression>;
const tableApi = {
    createTestCase: 'createTable()',
    facadeTest: 'the same facade’s table()',
    test: 'table()'
} as const;
type TableApi = typeof tableApi[keyof typeof tableApi];
type ResolveMethod = ReturnType<typeof resolveAssertionMethod>;
type Candidate = {
    readonly call: Call;
    readonly author: BindingOrigin;
    readonly api: TableApi;
    readonly metadata: readonly string[];
    readonly tokens: readonly Tree.Token[];
    readonly operands: ReadonlyMap<number, Tree.Literal>;
    readonly localNames: ReadonlyMap<number, number>;
};
type CandidateOptions = {
    readonly metadata: readonly string[];
    readonly title: Tree.Node | undefined;
    readonly body: Tree.Node | undefined;
};

function isSingleUse(variable: TSESLint.Scope.Variable, at: Tree.Identifier): boolean {
    const reads = variable.references.filter(function (reference) {
        return reference.init !== true;
    });
    return reads.length === 1 && reads[0]?.identifier === at && reads[0].isReadOnly();
}

function enclosingStatementBlock(node: Tree.Node): Tree.Node | undefined {
    let { parent } = node;
    while (parent !== undefined && parent.type !== NodeType.Program && parent.type !== NodeType.BlockStatement) {
        parent = parent.parent;
    }
    return parent;
}

function readConstDeclaration(variable: TSESLint.Scope.Variable): Tree.VariableDeclarator | null {
    const [ definition ] = variable.defs;
    const localConst = variable.defs.length === 1 && definition?.type === TSESLint.Scope.DefinitionType.Variable &&
        definition.parent.kind === 'const' && definition.parent.parent.type !== NodeType.ExportNamedDeclaration;
    return localConst ? definition.node : null;
}

function isLocalDeclaration(definition: Tree.VariableDeclarator, use: Tree.Identifier): boolean {
    return definition.id.type === NodeType.Identifier && definition.range[1] < use.range[0] &&
        enclosingStatementBlock(definition) === enclosingStatementBlock(use);
}

function arrayInitializer(node: Readonly<Tree.Node> | null): Tree.ArrayExpression | null {
    return node?.type === NodeType.ArrayExpression ? node : null;
}

function singleUseArray(source: Source, node: Tree.Identifier): Tree.ArrayExpression | null {
    const variable = variableAt(source, node);
    if (variable === null || !isSingleUse(variable, node)) {
        return null;
    }
    const declaration = readConstDeclaration(variable);
    return declaration !== null && isLocalDeclaration(declaration, node) ? arrayInitializer(declaration.init) : null;
}

function readChildren(source: Source, node: Readonly<Tree.Node> | undefined): Tree.ArrayExpression | null {
    if (node?.type === NodeType.ArrayExpression) {
        return node;
    }
    return node?.type === NodeType.Identifier ? singleUseArray(source, node) : null;
}

function childField(definition: Readonly<Tree.Node> | undefined): Tree.Node | undefined {
    if (definition?.type !== NodeType.ObjectExpression) {
        return undefined;
    }
    const explicit = definition.properties.every(function hasStaticKey(property) {
        return property.type === NodeType.Property && !property.computed && property.kind === 'init';
    });
    return explicit ? authoringField(definition, 'children') : undefined;
}

function childrenOf(call: Call, resolve: AuthorOf): Tree.Node | undefined {
    const author = resolve(call);
    if (author === 'suite') {
        return call.arguments[1] ?? childField(call.arguments[0]);
    }
    return author === 'createRoot' || author === 'createSuite'
        ? childField(call.arguments[0])
        : undefined;
}

function isLiteralData(value: Readonly<Tree.Property['value']>): boolean {
    return value.type === NodeType.Literal ||
        value.type === NodeType.ArrayExpression && value.elements.every(function (element) {
            return element?.type === NodeType.Literal;
        });
}

function isLiteralMetadata(property: Tree.ObjectLiteralElement): boolean {
    return property.type === NodeType.Property && !property.computed && !property.shorthand &&
        property.kind === 'init' && isLiteralData(property.value);
}

function isStaticMetadata(source: Source, node: Readonly<Tree.Node>, locations: boolean): boolean {
    if (locations && node.type === NodeType.ArrayExpression) {
        return node.elements.every(function (element) {
            return element?.type === NodeType.Identifier &&
                variableAt(source, element)?.defs[0]?.type === TSESLint.Scope.DefinitionType.ImportBinding;
        });
    }
    return node.type === NodeType.ObjectExpression && node.properties.every(isLiteralMetadata);
}

function readMetadata(source: Source, node: Readonly<Tree.Node> | undefined, locations: boolean): string | null {
    if (node === undefined || node.type === NodeType.ObjectExpression && node.properties.length === 0) {
        return '';
    }
    if (!isStaticMetadata(source, node, locations)) {
        return null;
    }
    return source
        .getTokens(node)
        .map(function (token) {
            return token.value;
        })
        .join(' ');
}

const caseFields = new Set([ 'title', 'body', 'annotations', 'controls', 'definitionLocations' ]);

function isCaseField(property: Tree.ObjectLiteralElement): boolean {
    return property.type === NodeType.Property && !property.computed && !property.shorthand &&
        property.kind === 'init' && property.key.type === NodeType.Identifier && caseFields.has(property.key.name);
}

function readObjectOptions(
    source: Source,
    definition: Tree.ObjectExpression,
    engine: boolean
): CandidateOptions | null {
    if (
        definition.properties.some(function (property) {
            return !isCaseField(property);
        })
    ) {
        return null;
    }
    const fields = engine ? [ 'annotations', 'controls', 'definitionLocations' ] : [ 'annotations', 'controls' ];
    const metadata = fields.map(function (field) {
        return readMetadata(source, authoringField(definition, field), field === 'definitionLocations');
    });
    const complete = metadata.every(function (value) {
        return value !== null;
    });
    if (!complete) {
        return null;
    }
    return {
        metadata,
        title: authoringField(definition, 'title'),
        body: authoringField(definition, 'body')
    };
}

const positionalArgumentCount = 2;

function readOptions(source: Source, call: Call, engine: boolean): CandidateOptions | null {
    const [ definition, positionalBody ] = call.arguments;
    if (!engine && call.arguments.length === positionalArgumentCount) {
        return { title: definition, body: positionalBody, metadata: [ '', '' ] };
    }
    return call.arguments.length === 1 && definition?.type === NodeType.ObjectExpression
        ? readObjectOptions(source, definition, engine)
        : null;
}

function bindingIdentifiers(variable: TSESLint.Scope.Variable): readonly Tree.Identifier[] {
    const identifiers = [
        ...variable.identifiers,
        ...variable.references.map(function (reference) {
            return reference.identifier;
        })
    ];
    return identifiers.filter(function (identifier): identifier is Tree.Identifier {
        return identifier.type === NodeType.Identifier &&
            (identifier.parent.type !== NodeType.Property || !identifier.parent.shorthand);
    });
}

function localNames(source: Source, body: Readonly<Tree.Node>): ReadonlyMap<number, number> {
    const variables = source.scopeManager?.scopes.flatMap(function (scope) {
        return scope.variables;
    }) ?? [];
    const locals = variables.filter(function (variable) {
        return variable.identifiers.some(function (node) {
            return node.range[0] >= body.range[0] && node.range[1] <= body.range[1];
        });
    });
    const names = new Map<number, number>();
    for (const [ index, variable ] of locals.entries()) {
        for (const identifier of bindingIdentifiers(variable)) {
            names.set(identifier.range[0], index);
        }
    }
    return names;
}

function caseAuthor(authors: AuthorOf, node: Call): keyof typeof tableApi | null {
    const kind = authors(node);
    return kind === 'test' || kind === 'facadeTest' || kind === 'createTestCase' ? kind : null;
}

function readCaseBody(options: CandidateOptions): FunctionNode | null {
    const hasLiteralTitle = options.title?.type === NodeType.Literal && typeof options.title.value === 'string';
    return hasLiteralTitle && options.body !== undefined && isFunction(options.body) ? options.body : null;
}

function candidateReader(
    source: Source,
    analysis: BindingAnalysis,
    authors: AuthorOf,
    methods: ResolveMethod
): (node: Readonly<Tree.Node> | null) => Candidate | null {
    function candidate(call: Call, kind: keyof typeof tableApi, author: BindingOrigin): Candidate | null {
        const options = readOptions(source, call, kind === 'createTestCase');
        const body = options === null ? null : readCaseBody(options);
        if (body === null || options === null) {
            return null;
        }
        const operands = isolateCaseBody(source, analysis, methods, body);
        return operands === null ? null : {
            call,
            api: tableApi[kind],
            author,
            metadata: options.metadata,
            tokens: source.getTokens(body),
            operands: new Map(Array.from(operands, function indexOperand(operand) {
                return [ operand.range[0], operand ];
            })),
            localNames: localNames(source, body)
        };
    }

    return function readCandidate(node) {
        if (node?.type !== NodeType.CallExpression || node.optional) {
            return null;
        }
        const kind = caseAuthor(authors, node);
        const author = analysis.originOf(node.callee);
        return kind === null || author === null ? null : candidate(node, kind, author);
    };
}

type Comparison = 'different' | 'same' | 'varying';

function compareOperands(left: Tree.Literal['value'], right: Tree.Literal['value']): Comparison {
    if (typeof left !== typeof right || left === null !== (right === null)) {
        return 'different';
    }
    return Object.is(left, right) ? 'same' : 'varying';
}

function compareSyntax(left: Candidate, right: Candidate, first: Tree.Token, second: Tree.Token): Comparison {
    const firstName = left.localNames.get(first.range[0]);
    const secondName = right.localNames.get(second.range[0]);
    const matches = firstName === undefined && secondName === undefined
        ? first.value === second.value
        : firstName === secondName;
    return matches && first.type === second.type ? 'same' : 'different';
}

function compareTokens(left: Candidate, right: Candidate, first: Tree.Token, second: Tree.Token): Comparison {
    const firstOperand = left.operands.get(first.range[0]);
    const secondOperand = right.operands.get(second.range[0]);
    if (firstOperand !== undefined && secondOperand !== undefined) {
        return compareOperands(firstOperand.value, secondOperand.value);
    }
    return compareSyntax(left, right, first, second);
}

function shareAuthor(left: Candidate, right: Candidate): boolean {
    const sameMetadata = left.metadata.every(function matches(value, index) {
        return value === right.metadata[index];
    });
    return sameMetadata && left.tokens.length === right.tokens.length &&
        left.api === right.api && sameOrigin(left.author, right.author);
}

function compareCases(left: Candidate, right: Candidate): Comparison {
    if (!shareAuthor(left, right)) {
        return 'different';
    }
    let comparison: Comparison = 'same';
    for (const [ index, token ] of left.tokens.entries()) {
        const other = right.tokens[index];
        const match = other === undefined ? 'different' : compareTokens(left, right, token, other);
        if (match === 'different') {
            return match;
        }
        comparison = match === 'varying' ? match : comparison;
    }
    return comparison;
}

function compareNeighbors(previous: Candidate | null, candidate: Candidate | null): Comparison {
    return previous === null || candidate === null ? 'different' : compareCases(previous, candidate);
}

type Group = { readonly first: Candidate | null; readonly varies: boolean; };

function reportGroups(cases: readonly (Candidate | null)[], report: (candidate: Candidate) => void): void {
    let group: Group = { first: null, varies: false };
    let previous: Candidate | null = null;
    for (const candidate of [ ...cases, null ]) {
        const comparison = compareNeighbors(previous, candidate);
        if (comparison === 'different') {
            if (group.first !== null && group.varies) {
                report(group.first);
            }
            group = { first: candidate, varies: false };
        } else if (comparison === 'varying') {
            group = { ...group, varies: true };
        }
        previous = candidate;
    }
}

export const preferTable: TSESLint.RuleModule<'preferTable'> = {
    meta: {
        type: 'suggestion',
        schema: [],
        messages: { preferTable: 'Use {{api}} for these independent repeated cases.' }
    },
    create(context) {
        const source = context.sourceCode;
        const calls: Call[] = [];
        return bindingAnalysis(source, function report(analysis) {
            const authors = authorResolver(source, analysis);
            const read = candidateReader(source, analysis, authors, resolveAssertionMethod(source, analysis, calls));
            for (const call of calls) {
                const children = readChildren(source, childrenOf(call, authors));
                if (children !== null) {
                    reportGroups(children.elements.map(read), function reportGroup({ call: node, api }) {
                        context.report({ node, messageId: 'preferTable', data: { api } });
                    });
                }
            }
        }, {
            visit(node) {
                if (node.type === NodeType.CallExpression) {
                    calls.push(node);
                }
            },
            query: null,
            stableOperands: false
        });
    }
};
