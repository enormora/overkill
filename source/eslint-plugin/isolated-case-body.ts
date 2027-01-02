import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';
import type { AssertionMethod } from './assertion-methods.ts';
import type { BindingAnalysis } from './binding-analysis.ts';
import type { BindingOrigin, FunctionNode } from './binding-origin.ts';

type Source = Readonly<TSESLint.SourceCode>;
type Variable = TSESLint.Scope.Variable;
type DataKind = 'boolean' | 'data' | 'null' | 'number' | 'string';
type ResolveMethod = (origin: BindingOrigin) => AssertionMethod | null;
type Scope = ReadonlyMap<Variable, DataKind>;

const checks = new Set([
    'equal',
    'notEqual',
    'deepEqual',
    'notDeepEqual',
    'true',
    'false',
    'defined',
    'undefined',
    'null',
    'notNull',
    'number',
    'string',
    'boolean',
    'array',
    'object',
    'greaterThan',
    'greaterThanOrEqual',
    'lessThan',
    'lessThanOrEqual'
]);
const arithmetic = new Set([ '+', '-', '*', '/', '%', '**' ]);
const singleOperandChecks = new Set([
    'true',
    'false',
    'defined',
    'undefined',
    'null',
    'notNull',
    'number',
    'string',
    'boolean',
    'array',
    'object'
]);
const comparisons = new Set([ '===', '!==', '<', '>', '<=', '>=' ]);

export function variableAt(source: Source, node: Tree.Identifier): Variable | null {
    return ASTUtils.findVariable(source.getScope(node), node);
}

function literalKind(node: Tree.Literal): DataKind | null {
    if (node.value === null) {
        return 'null';
    }
    const kind = typeof node.value;
    return kind === 'number' || kind === 'string' || kind === 'boolean' ? kind : null;
}

function readUnary(operator: string, operand: DataKind | null): DataKind | null {
    if (operator === '!' && operand !== null) {
        return 'boolean';
    }
    return operand === 'number' && (operator === '+' || operator === '-') ? 'number' : null;
}

function isPrimitive(kind: DataKind | null): boolean {
    return kind !== null && kind !== 'data';
}

function readArithmetic(operator: string, left: DataKind | null, right: DataKind | null): DataKind | null {
    if (operator === '+' && [ left, right ].includes('string')) {
        return 'string';
    }
    return left === 'number' && right === 'number' && arithmetic.has(operator) ? 'number' : null;
}

function readBinary(operator: string, left: DataKind | null, right: DataKind | null): DataKind | null {
    if (!isPrimitive(left) || !isPrimitive(right)) {
        return null;
    }
    return comparisons.has(operator) ? 'boolean' : readArithmetic(operator, left, right);
}

function isPrototypeKey(key: Readonly<Tree.Property['key']>): boolean {
    if (key.type === NodeType.Identifier) {
        return key.name === '__proto__';
    }
    return key.type === NodeType.Literal && key.value === '__proto__';
}

function plainProperty(property: Tree.ObjectLiteralElement): property is Tree.ObjectExpressionProperty {
    return property.type === NodeType.Property && property.kind === 'init' &&
        !property.computed && !property.method && !isPrototypeKey(property.key);
}

type ReadData = (node: Tree.Node, scope: Scope) => DataKind | null;

function readCollection(
    node: Tree.ArrayExpression | Tree.ObjectExpression,
    scope: Scope,
    read: ReadData
): DataKind | null {
    const plain = node.type === NodeType.ArrayExpression
        ? node.elements.every(function (element) {
            return element !== null && read(element, scope) !== null;
        })
        : node.properties.every(function (property) {
            return plainProperty(property) && read(property.value, scope) !== null;
        });
    return plain ? 'data' : null;
}

function parameterBinding(source: Source, parameter: Readonly<FunctionNode['params'][number]>): Variable | null {
    return parameter.type === NodeType.Identifier ? variableAt(source, parameter) : null;
}

function functionInputs(source: Source, body: FunctionNode, inputs: readonly DataKind[]): Scope | null {
    const scope = new Map<Variable, DataKind>();
    const parameters = body.params.entries();
    for (const [ index, parameter ] of parameters) {
        const variable = parameterBinding(source, parameter);
        const kind = inputs[index];
        if (variable === null || kind === undefined) {
            return null;
        }
        scope.set(variable, kind);
    }
    return scope;
}

function bindConstants(
    source: Source,
    statement: Tree.VariableDeclaration,
    bind: (variable: Variable, kind: DataKind) => void,
    read: (node: Tree.Node) => DataKind | null
): boolean {
    return statement.kind === 'const' && statement.declarations.every(function ({ id, init }) {
        const variable = id.type === NodeType.Identifier ? variableAt(source, id) : null;
        const value = init === null ? null : read(init);
        if (variable === null || value === null) {
            return false;
        }
        bind(variable, value);
        return true;
    });
}

function literalReturn(statements: readonly Tree.Statement[], scope: Scope, read: ReadData): DataKind | null {
    const last = statements.at(-1);
    return last?.type === NodeType.ReturnStatement && last.argument !== null ? read(last.argument, scope) : null;
}

function readReturn(source: Source, body: FunctionNode, inputs: Scope, read: ReadData): DataKind | null {
    if (body.body.type !== NodeType.BlockStatement) {
        return read(body.body, inputs);
    }
    const scope = new Map(inputs);
    const statements = body.body.body;
    const valid = statements.slice(0, -1).every(function bind(statement) {
        return statement.type === NodeType.VariableDeclaration &&
            bindConstants(source, statement, function (variable, kind) {
                scope.set(variable, kind);
            }, function (node) {
                return read(node, scope);
            });
    });
    return valid ? literalReturn(statements, scope, read) : null;
}

function readParameters(
    source: Source,
    body: FunctionNode,
    args: readonly Tree.Node[],
    read: (node: Tree.Node) => DataKind | null
): Scope | null {
    if (body.async || body.generator || body.params.length !== args.length) {
        return null;
    }
    const inputs = args.map(read);
    const complete = inputs.every(function (kind) {
        return kind !== null;
    });
    return complete ? functionInputs(source, body, inputs) : null;
}

function createDataReader(
    source: Source,
    analysis: BindingAnalysis,
    recordOperand: (operand: Tree.Literal) => void
): ReadData {
    const active = new Set<FunctionNode>();

    function readFunctionResult(
        body: FunctionNode,
        args: readonly Tree.Node[],
        scope: Scope,
        readData: ReadData
    ): DataKind | null {
        if (active.has(body)) {
            return null;
        }
        const parameters = readParameters(source, body, args, function readArgument(argument) {
            return readData(argument, scope);
        });
        if (parameters === null) {
            return null;
        }
        active.add(body);
        const result = readReturn(source, body, parameters, readData);
        active.delete(body);
        return result;
    }

    function readLocalCall(node: Tree.CallExpression, scope: Scope, readData: ReadData): DataKind | null {
        const origin = analysis.originOf(node.callee);
        if (node.optional || origin?.root.kind !== 'function' || origin.path.length > 0) {
            return null;
        }
        return readFunctionResult(origin.root.node, node.arguments, scope, readData);
    }

    function read(node: Tree.Node, scope: Scope): DataKind | null {
        return match(node)
            .with({ type: NodeType.Literal }, function readLiteral(literal) {
                const kind = literalKind(literal);
                if (kind !== null) {
                    recordOperand(literal);
                }
                return kind;
            })
            .with({ type: NodeType.Identifier }, function readIdentifier(identifier) {
                const variable = variableAt(source, identifier);
                return variable === null ? null : scope.get(variable) ?? null;
            })
            .with({ type: NodeType.UnaryExpression }, function readOperation({ operator, argument }) {
                return readUnary(operator, read(argument, scope));
            })
            .with({ type: NodeType.BinaryExpression }, function readOperation({ operator, left, right }) {
                return readBinary(operator, read(left, scope), read(right, scope));
            })
            .with(
                { type: NodeType.ArrayExpression },
                { type: NodeType.ObjectExpression },
                function readLiteral(collection) {
                    return readCollection(collection, scope, read);
                }
            )
            .with({ type: NodeType.CallExpression }, function readInvocation(call) {
                return readLocalCall(call, scope, read);
            })
            .otherwise(function () {
                return null;
            });
    }

    return read;
}

function ownedScopeOrigin(
    analysis: BindingAnalysis,
    node: Readonly<Tree.CallExpression>,
    body: FunctionNode
): BindingOrigin | null {
    const origin = analysis.originOf(node.callee);
    return origin?.root.kind === 'parameter' && origin.root.owner === body && origin.root.index === 0
        ? origin
        : null;
}

const binaryOperandCount = 2;

function readCheckCount(method: AssertionMethod | null): number | null {
    if (method === null || method.surface === 'builder' || !checks.has(method.name)) {
        return null;
    }
    return singleOperandChecks.has(method.name) ? 1 : binaryOperandCount;
}

function checkOperandCount(
    node: Tree.CallExpression,
    analysis: BindingAnalysis,
    resolve: ResolveMethod,
    body: FunctionNode
): number | null {
    const origin = ownedScopeOrigin(analysis, node, body);
    if (origin?.annotation !== null || node.optional) {
        return null;
    }
    return readCheckCount(resolve(origin));
}

function isMessageOption(property: Tree.ObjectLiteralElement): boolean {
    return plainProperty(property) && property.key.type === NodeType.Identifier &&
        property.key.name === 'message' && property.value.type === NodeType.Literal &&
        typeof property.value.value === 'string';
}

function hasStaticOptions(node: Readonly<Tree.Node> | undefined): boolean {
    return node === undefined || node.type === NodeType.ObjectExpression && node.properties.every(isMessageOption);
}

function isCheck(
    node: Tree.Expression,
    operandCount: (call: Tree.CallExpression) => number | null,
    isData: (argument: Tree.Node) => boolean
): boolean {
    if (node.type !== NodeType.CallExpression) {
        return false;
    }
    const count = operandCount(node);
    if (count === null || node.arguments.length < count || node.arguments.length > count + 1) {
        return false;
    }
    return hasStaticOptions(node.arguments[count]) && node.arguments.slice(0, count).every(isData);
}

const collectPath = [ 'assert', 'collect' ] as const;

function isCollectPath(path: readonly string[]): boolean {
    return path.length === collectPath.length && collectPath.every(function (name, index) {
        return path[index] === name;
    });
}

function isCollection(node: Readonly<Tree.Node> | null, body: FunctionNode, analysis: BindingAnalysis): boolean {
    if (node?.type !== NodeType.CallExpression || node.optional || node.arguments.length > 0) {
        return false;
    }
    const origin = ownedScopeOrigin(analysis, node, body);
    return origin === null ? false : isCollectPath(origin.path);
}

function checksAreIsolated(
    statements: readonly Tree.Statement[],
    source: Source,
    read: ReadData,
    operandCount: (call: Tree.CallExpression) => number | null
): boolean {
    const scope = new Map<Variable, DataKind>();
    let checksSeen = false;
    const valid = statements.every(function validate(statement) {
        if (statement.type === NodeType.VariableDeclaration) {
            return bindConstants(source, statement, function (variable, kind) {
                scope.set(variable, kind);
            }, function (node) {
                return read(node, scope);
            });
        }
        if (
            statement.type !== NodeType.ExpressionStatement || !isCheck(
                statement.expression,
                operandCount,
                function (argument) {
                    return read(argument, scope) !== null;
                }
            )
        ) {
            return false;
        }
        checksSeen = true;
        return true;
    });
    return valid && checksSeen;
}

function returnsCollection(
    last: Readonly<Tree.Statement> | undefined,
    body: FunctionNode,
    analysis: BindingAnalysis
): boolean {
    return last?.type === NodeType.ReturnStatement && isCollection(last.argument, body, analysis);
}

export function isolateCaseBody(
    source: Source,
    analysis: BindingAnalysis,
    resolve: ResolveMethod,
    body: FunctionNode
): ReadonlySet<Tree.Literal> | null {
    if (body.generator || body.body.type !== NodeType.BlockStatement) {
        return null;
    }
    const operands = new Set<Tree.Literal>();
    const read = createDataReader(source, analysis, function (operand) {
        operands.add(operand);
    });
    const statements = body.body.body;
    const last = statements.at(-1);
    if (!returnsCollection(last, body, analysis)) {
        return null;
    }
    const isolated = checksAreIsolated(statements.slice(0, -1), source, read, function (call) {
        return checkOperandCount(call, analysis, resolve, body);
    });
    return isolated ? operands : null;
}
