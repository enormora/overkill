import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';
import ts from 'typescript';
import type { BindingAnalysis } from './binding-analysis.ts';
import type { BindingOrigin, FunctionNode } from './binding-origin.ts';

type Call = Readonly<Tree.CallExpression>;
type Node = Readonly<Tree.Node>;
type ScopeRole = 'case' | 'propertyCase' | 'trial' | 'trialStep';
type ScopePosition = { readonly index: number; readonly role: ScopeRole; };
export type ScopeParameter = ScopePosition & { readonly body: FunctionNode; };
const testPackage = '@overkill-dev/test';
const enginePackage = '@overkill-dev/engine';
const propertyPackage = '@overkill-dev/property';
const nodeAuthors = [ 'test', 'suite', 'table', 'defineParameterizedTestBody' ] as const;
const testAuthors = [ ...nodeAuthors, 'runIfMain' ] as const;
const wrappers = [ 'withRuntime', 'withResource', 'withResources' ] as const;
const propertyAuthors = [ 'property', 'withProperties', 'relation' ] as const;
const engineAuthors = [
    'createRoot',
    'createSuite',
    'createTestCase',
    'createThrowingTestCase',
    'createPropertyTestCase',
    'createTable',
    'createWorkloadTestCase'
] as const;

const compositeFactory = 'defineCompositeAssertion';

const authoringExports = [
    [ '@overkill-dev/assert', [ compositeFactory ] ],
    [ '@overkill-dev/test/assert', [ compositeFactory ] ],
    [ testPackage, [ ...testAuthors, 'createTestFacade' ] ],
    [ '@overkill-dev/bench', nodeAuthors ],
    [ `${testPackage}/bench`, nodeAuthors ],
    [ '@overkill-dev/run', [ 'runIfMain' ] ],
    [ `${testPackage}/compatibility`, [ 'throwingTest' ] ],
    [ `${testPackage}/resources`, wrappers ],
    [ `${testPackage}/property`, propertyAuthors ],
    [ propertyPackage, propertyAuthors ],
    [ '@overkill-dev/differential', [ 'differential' ] ],
    [ '@overkill-dev/model', [ 'model', 'modelScenario' ] ],
    [ '@overkill-dev/linearizability', [ 'linearizability' ] ],
    [ enginePackage, [ 'createEngine', ...engineAuthors ] ]
] as const;

type Author = typeof authoringExports[number][1][number] | 'facadeTest';
const publicAuthors = new Map<string, readonly Author[]>(authoringExports);

function listed(authors: readonly Author[], name: string | undefined): Author | null {
    return authors.find(function (author) {
        return author === name;
    }) ?? null;
}

function fromImport(origin: BindingOrigin): Author | null {
    return origin.root.kind === 'import' && origin.path.length === 1
        ? listed(publicAuthors.get(origin.root.source) ?? [], origin.path[0])
        : null;
}

function exportTarget(checker: ts.TypeChecker, symbol: Readonly<ts.Symbol>): ts.Symbol {
    return symbol.declarations?.some(ts.isExportSpecifier) === true ? checker.getAliasedSymbol(symbol) : symbol;
}

function typeAt(checker: ts.TypeChecker, symbol: Readonly<ts.Symbol>): ts.Type {
    return checker.getTypeOfSymbol(exportTarget(checker, symbol));
}

function moduleSpecifier(statement: Readonly<ts.Statement>): ts.Expression | undefined {
    return ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
        ? statement.moduleSpecifier
        : undefined;
}

function authoringModules(program: ts.Program): ReadonlyMap<ts.Symbol, string> {
    const checker = program.getTypeChecker();
    const modules = new Map<ts.Symbol, string>();

    function record(statement: Readonly<ts.Statement>): void {
        const specifier = moduleSpecifier(statement);
        if (specifier !== undefined && ts.isStringLiteral(specifier) && publicAuthors.has(specifier.text)) {
            const module = checker.getSymbolAtLocation(specifier);
            if (module !== undefined) {
                modules.set(module, specifier.text);
            }
        }
    }

    for (const source of program.getSourceFiles()) {
        source.statements.forEach(record);
    }
    return modules;
}

function declaredAuthors(program: ts.Program): ReadonlyMap<ts.SignatureDeclaration, Author> {
    const checker = program.getTypeChecker();
    const signatures = new Map<ts.SignatureDeclaration, Author>();

    function register(type: Readonly<ts.Type>, author: Author): void {
        for (const signature of type.getCallSignatures()) {
            signatures.set(signature.getDeclaration(), author);
        }
    }

    function registerFacade(type: Readonly<ts.Type>): void {
        for (const signature of type.getCallSignatures()) {
            const members = signature.getReturnType().getProperties();
            for (const member of members) {
                const author = listed(testAuthors, member.getName());
                if (author !== null) {
                    register(typeAt(checker, member), author === 'test' ? 'facadeTest' : author);
                }
            }
        }
    }

    function registerExport(name: string, symbol: Readonly<ts.Symbol>): void {
        const author = listed(publicAuthors.get(name) ?? [], symbol.getName());
        if (author !== null) {
            const type = typeAt(checker, symbol);
            register(type, author);
            if (name === testPackage && author === 'createTestFacade') {
                registerFacade(type);
            }
        }
    }

    const modules = authoringModules(program);
    modules.forEach(function (name, module) {
        const exports = checker.getExportsOfModule(module);
        for (const symbol of exports) {
            registerExport(name, symbol);
        }
    });
    return signatures;
}

const signaturesByProgram = new WeakMap<ts.Program, ReadonlyMap<ts.SignatureDeclaration, Author>>();

function registeredSignatures(program: ts.Program): ReadonlyMap<ts.SignatureDeclaration, Author> {
    const signatures = signaturesByProgram.get(program) ?? declaredAuthors(program);
    signaturesByProgram.set(program, signatures);
    return signatures;
}

function importsFrom(statement: ts.Statement, source: string): statement is ts.ImportDeclaration {
    return ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === source;
}

function importedSymbol(
    checker: ts.TypeChecker,
    file: Readonly<ts.SourceFile>,
    source: string,
    name: string | undefined
): ts.Symbol | undefined {
    const statement = file.statements.find(function (candidate): candidate is ts.ImportDeclaration {
        return importsFrom(candidate, source);
    });
    const module = statement === undefined ? undefined : checker.getSymbolAtLocation(statement.moduleSpecifier);
    return module === undefined ? undefined : checker.getExportsOfModule(module).find(function (symbol) {
        return symbol.getName() === name;
    });
}

function importedDeclaration(
    checker: ts.TypeChecker,
    file: Readonly<ts.SourceFile>,
    origin: BindingOrigin,
    declaration: Readonly<ts.SignatureDeclaration>
): boolean {
    if (origin.root.kind !== 'import' || origin.path.length !== 1) {
        return false;
    }
    const exported = importedSymbol(checker, file, origin.root.source, origin.path[0]);
    if (exported === undefined) {
        return false;
    }
    const target = exportTarget(checker, exported);
    return (target.declarations ?? []).includes(declaration);
}

function resolvedCallDeclaration(node: ts.Node, checker: ts.TypeChecker): ts.SignatureDeclaration | undefined {
    return ts.isCallExpression(node) ? checker.getResolvedSignature(node)?.getDeclaration() : undefined;
}

function typedAuthor(sourceCode: Readonly<TSESLint.SourceCode>): (call: Call, origin: BindingOrigin) => Author | null {
    const { program, esTreeNodeToTSNodeMap } = sourceCode.parserServices ?? {};
    if (program === null || program === undefined || esTreeNodeToTSNodeMap === undefined) {
        return function () {
            return null;
        };
    }
    const checker = program.getTypeChecker();
    return function (call, origin) {
        const node = esTreeNodeToTSNodeMap.get(call);
        const declaration = resolvedCallDeclaration(node, checker);
        if (declaration === undefined) {
            return null;
        }
        const author = registeredSignatures(program).get(declaration) ?? null;
        return author === compositeFactory && !importedDeclaration(checker, node.getSourceFile(), origin, declaration)
            ? null
            : author;
    };
}

function propertyName(property: Readonly<Tree.Property>): unknown {
    if (property.key.type === NodeType.Identifier && !property.computed) {
        return property.key.name;
    }
    return property.key.type === NodeType.Literal ? property.key.value : undefined;
}

export function authoringField(node: Node | undefined, key: string): Node | undefined {
    if (node?.type !== NodeType.ObjectExpression) {
        return undefined;
    }
    const property = node.properties.findLast(function (candidate) {
        return candidate.type === NodeType.SpreadElement ||
            propertyName(candidate) === key && candidate.kind === 'init';
    });
    return property?.type === NodeType.Property ? property.value : undefined;
}

function entries(node: Node | undefined): readonly Node[] {
    return node?.type === NodeType.ArrayExpression
        ? node.elements.flatMap(function (element) {
            return element === null ? [] : [ element ];
        })
        : [];
}

export type AuthorOf = (call: Call) => Author | null;
type RegisterBody = (node: Node | undefined, position: ScopePosition) => void;

export function authorResolver(
    source: Readonly<TSESLint.SourceCode>,
    analysis: Pick<BindingAnalysis, 'originOf'>
): AuthorOf {
    const fromSignature = typedAuthor(source);

    function memberOf(call: Call, origin: BindingOrigin, resolve: AuthorOf): Author | null {
        if (origin.root.kind !== 'call' || origin.path.length !== 1) {
            return null;
        }
        return match(resolve(origin.root.node))
            .with('createEngine', function () {
                return listed(engineAuthors, origin.path[0]);
            })
            .with('createTestFacade', function () {
                return fromSignature(call, origin);
            })
            .otherwise(function () {
                return null;
            });
    }

    function authorOf(call: Call): Author | null {
        const origin = analysis.originOf(call.callee);
        if (origin === null) {
            return null;
        }
        return origin.root.kind === 'import'
            ? fromImport(origin) ?? fromSignature(call, origin)
            : memberOf(call, origin, authorOf);
    }

    return authorOf;
}

const caseScope: ScopePosition = { index: 0, role: 'case' };
const propertyCaseScope: ScopePosition = { index: 0, role: 'propertyCase' };
const trialScope: ScopePosition = { index: 1, role: 'trial' };

type TrialHelper = 'differential' | 'linearizability' | 'model' | 'modelScenario' | 'relation';
type TrialCallback = { readonly field: string; readonly position: ScopePosition; };
const modelCallbacks: readonly TrialCallback[] = [
    { field: 'create', position: { index: 0, role: 'trialStep' } },
    { field: 'run', position: { index: 2, role: 'trialStep' } },
    { field: 'check', position: { index: 2, role: 'trial' } }
];
const trialCallbacks: Readonly<Record<TrialHelper, readonly TrialCallback[]>> = {
    relation: [ { field: 'run', position: trialScope }, { field: 'check', position: trialScope } ],
    differential: [ { field: 'check', position: trialScope } ],
    model: modelCallbacks,
    modelScenario: modelCallbacks,
    linearizability: [ { field: 'create', position: { index: 0, role: 'trialStep' } } ]
};

function bodyRegistrar(
    analysis: BindingAnalysis,
    authorOf: AuthorOf,
    addOwner: (owner: ScopeParameter) => void
): RegisterBody {
    const seen = new Map<Node, ScopePosition[]>();

    function firstVisit(node: Node, position: ScopePosition): boolean {
        const positions = seen.get(node) ?? [];
        const previous = positions.some(function ({ index, role }) {
            return index === position.index && role === position.role;
        });
        positions.push(position);
        seen.set(node, positions);
        return !previous;
    }

    function registerWrapped(call: Call, position: ScopePosition, visit: RegisterBody): void {
        const author = authorOf(call);
        if (author === 'withProperties') {
            visit(call.arguments[0], { index: position.index, role: 'propertyCase' });
        } else if (listed(wrappers, author ?? undefined) !== null) {
            visit(call.arguments[1], position);
        }
    }

    function register(node: Node | undefined, position: ScopePosition): void {
        if (node === undefined || !firstVisit(node, position)) {
            return;
        }
        const origin = analysis.originOf(node);
        if (origin?.path.length !== 0) {
            return;
        }
        match(origin.root)
            .with({ kind: 'function' }, function ({ node: body }) {
                addOwner({ body, ...position });
            })
            .with({ kind: 'call' }, function ({ node: call }) {
                registerWrapped(call, position, register);
            })
            .otherwise(function () {
                return undefined;
            });
    }

    return register;
}

function registerTrial(register: RegisterBody, call: Call): void {
    register(call.arguments[1] ?? authoringField(call.arguments[0], 'test'), trialScope);
}

function registerAuthor(register: RegisterBody, call: Call, author: Author | null): void {
    const first = call.arguments[0];
    match(author)
        .with('test', 'facadeTest', 'throwingTest', function () {
            register(call.arguments[1] ?? authoringField(first, 'body'), caseScope);
        })
        .with('table', function () {
            register(authoringField(first, 'test'), caseScope);
        })
        .with('defineParameterizedTestBody', 'withProperties', function (matched) {
            register(first, matched === 'withProperties' ? propertyCaseScope : caseScope);
        })
        .with('createTable', 'createWorkloadTestCase', function (matched) {
            const definitions = entries(authoringField(first, matched === 'createTable' ? 'cases' : 'workloads'));
            for (const entry of definitions) {
                register(authoringField(entry, 'body'), caseScope);
            }
        })
        .with('createTestCase', 'createThrowingTestCase', 'createPropertyTestCase', function (matched) {
            const scope = matched === 'createPropertyTestCase' ? propertyCaseScope : caseScope;
            register(authoringField(first, 'body'), scope);
        })
        .with('property', function () {
            registerTrial(register, call);
        })
        .with('relation', 'differential', 'model', 'modelScenario', 'linearizability', function (matched) {
            const callbacks = trialCallbacks[matched];
            for (const { field, position } of callbacks) {
                register(authoringField(first, field), position);
            }
        })
        .otherwise(function () {
            return undefined;
        });
}

export function ownsNestedTrial(origin: BindingOrigin | null, owners: readonly ScopeParameter[]): boolean {
    if (origin?.root.kind !== 'parameter' || origin.path.length !== 1 || origin.path[0] !== 'forall') {
        return false;
    }
    const { owner, index } = origin.root;
    return owners.some(function (candidate) {
        return candidate.body === owner && candidate.index === index && candidate.role === 'propertyCase';
    });
}

export function scopeParameters(
    source: Readonly<TSESLint.SourceCode>,
    analysis: BindingAnalysis,
    calls: readonly Call[]
): readonly ScopeParameter[] {
    const authorOf = authorResolver(source, analysis);
    const owners: ScopeParameter[] = [];
    const register = bodyRegistrar(analysis, authorOf, function addOwner(owner) {
        owners.push(owner);
    });
    for (const call of calls) {
        registerAuthor(register, call, authorOf(call));
    }
    for (const call of calls) {
        if (ownsNestedTrial(analysis.originOf(call.callee), owners)) {
            registerTrial(register, call);
        }
    }
    return owners;
}

export function compositeAssertionFactories(
    source: Readonly<TSESLint.SourceCode>,
    analysis: BindingAnalysis,
    calls: readonly Call[]
): readonly Call[] {
    const resolve = authorResolver(source, analysis);
    return calls.filter(function (call) {
        return resolve(call) === compositeFactory;
    });
}
