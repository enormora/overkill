import { AST_NODE_TYPES as NodeType, type TSESTree as Tree } from '@typescript-eslint/utils';
import {
    type Allocation,
    allocationsOf,
    alternatives,
    possibleValues,
    originValue,
    type BindingValues,
    bindingValues,
    forgetObject,
    propertyOf,
    type State,
    type Value,
    type Variable
} from './binding-state.ts';
import { bindPattern, unknownInput, type Variables } from './binding-patterns.ts';
import type { BindingOrigin, FunctionNode } from './binding-origin.ts';
import { branchResult, ownFields, propertyKey, recordFields, recordOperand } from './binding-expressions.ts';
import { handleNode, type NodeHandlers, type WrapperExpression } from './node-handlers.ts';

function allocateObject(state: State, node: Allocation, properties: ReadonlyMap<string, Value>): Value | undefined {
    state.expressions.store(node, undefined);
    function aliasesAllocation(value: Value): boolean {
        return Array.from(allocationsOf(value)).includes(node);
    }
    if (
        Array.from(state.bindings.values()).some(aliasesAllocation) ||
        Array.from(state.objects.values()).some(function (fields) {
            return Array.from(fields.values()).some(aliasesAllocation);
        })
    ) {
        forgetObject(state, { kind: 'object', allocation: node });
    } else {
        state.setObject(node, bindingValues(properties));
    }
    return { kind: 'object', allocation: node };
}

function propertyValue(state: State, property: Readonly<Tree.Property | Tree.SpreadElement>): Value | undefined {
    const expression = property.type === NodeType.SpreadElement ? property.argument : property.value;
    return state.expressions.get(expression);
}

function isOpaqueProperty(state: State, property: Readonly<Tree.Property | Tree.SpreadElement>): boolean {
    return property.type === NodeType.Property &&
        (property.kind !== 'init' || propertyKey(state, property.key, property.computed) === '__proto__');
}

function clearOpaqueProperties(state: State, properties: BindingValues<string>): void {
    const entries = Array.from(properties);
    for (const [ key, value ] of entries) {
        forgetObject(state, value);
        properties.store(key, undefined);
    }
}

function spreadProperties(state: State, value: Value | undefined, target: BindingValues<string>): boolean {
    if (!state.trackAlternatives || value?.kind !== 'object') {
        return false;
    }
    const source = state.objects.get(value.allocation);
    if (source === undefined) {
        return false;
    }
    for (const [ key, field ] of source) {
        target.store(key, field);
    }
    return true;
}

function storeProperty(
    state: State,
    properties: BindingValues<string>,
    property: Readonly<Tree.Property | Tree.SpreadElement>
): void {
    const key = property.type === NodeType.Property ? propertyKey(state, property.key, property.computed) : undefined;
    const value = propertyValue(state, property);
    if (property.type === NodeType.SpreadElement && spreadProperties(state, value, properties)) {
        return;
    }
    if (key === undefined) {
        forgetObject(state, value);
        clearOpaqueProperties(state, properties);
    } else {
        properties.store(key, value);
    }
}

function dataProperties(
    state: State,
    fields: readonly (Tree.Property | Tree.SpreadElement)[]
): ReadonlyMap<string, Value> {
    const properties = bindingValues<string>(new Map());
    for (const property of fields) {
        storeProperty(state, properties, property);
    }
    return properties;
}

function objectLiteral(state: State, node: Readonly<Tree.ObjectExpression>): Value | undefined {
    const opaque = node.properties.some(function (property) {
        return isOpaqueProperty(state, property);
    });
    if (opaque) {
        for (const property of node.properties) {
            forgetObject(state, propertyValue(state, property));
        }
        return undefined;
    }
    const value = allocateObject(state, node, dataProperties(state, node.properties));
    if (state.operands !== null) {
        recordFields(state, node, ownFields(state, node));
    }
    return value;
}

function recordArrayFields(state: State, node: Readonly<Tree.ArrayExpression>, knownLength: number): void {
    if (state.operands === null) {
        return;
    }
    const fields = new Map<string, Tree.Node>();
    node.elements.slice(0, knownLength).forEach(function (element, index) {
        if (element !== null) {
            fields.set(String(index), element);
        }
    });
    recordFields(state, node, fields);
}

function assignedValue(state: State, node: Tree.AssignmentExpression): Value | undefined {
    return node.operator === '=' ? state.expressions.get(node.right) : undefined;
}

function arrayLiteral(state: State, node: Readonly<Tree.ArrayExpression>): Value | undefined {
    const spreadIndex = node.elements.findIndex(function (element) {
        return element?.type === NodeType.SpreadElement;
    });
    const knownLength = spreadIndex === -1 ? node.elements.length : spreadIndex;
    const properties = bindingValues<string>(new Map());
    node.elements.slice(0, knownLength).forEach(function (element, index) {
        if (element !== null) {
            properties.store(String(index), state.expressions.get(element));
        }
    });
    node.elements.slice(knownLength).forEach(function (element) {
        if (element !== null) {
            const source = element.type === NodeType.SpreadElement ? element.argument : element;
            forgetObject(state, state.expressions.get(source));
        }
    });
    const value = allocateObject(state, node, properties);
    recordArrayFields(state, node, knownLength);
    return value;
}

const facadeMembers = new Set([ 'assert', 'require' ]);
const bindableMembers = new Set([ ...facadeMembers, 'plan' ]);
const facadeMethodPathLength = 2;
const scopeBindPathLength = 3;

function derivesFacade(path: readonly string[]): boolean {
    const [ member, method ] = path;
    return member !== undefined && facadeMembers.has(member) &&
        path.length === facadeMethodPathLength && method === 'annotated';
}

function derivesBoundMethod(path: readonly string[]): boolean {
    const [ member ] = path;
    return member !== undefined && bindableMembers.has(member) && path.at(-1) === 'bind';
}

function withBoundOperands(call: Readonly<Tree.CallExpression>): boolean {
    return call.arguments.length > 1 || call.arguments[0]?.type === NodeType.SpreadElement;
}

function isScopeBind(path: readonly string[]): boolean {
    const [ facade, , method ] = path;
    return facade !== undefined && facadeMembers.has(facade) && path.length === scopeBindPathLength &&
        method === 'bind';
}

function bindKind(state: State, path: readonly string[]): 'builder' | 'scope' | null {
    if (state.operands === null) {
        return derivesBoundMethod(path) ? 'scope' : null;
    }
    if (path.length === facadeMethodPathLength && path[1] === 'bind') {
        return 'builder';
    }
    return isScopeBind(path) ? 'scope' : null;
}

function boundMethod(state: State, origin: BindingOrigin, call: Readonly<Tree.CallExpression>): BindingOrigin | null {
    const { path } = origin;
    const kind = bindKind(state, path);
    return kind === null ? null : {
        ...origin,
        builderOnly: origin.builderOnly || kind === 'builder',
        preboundOperands: origin.preboundOperands || state.operands !== null && withBoundOperands(call),
        path: path.slice(0, -1)
    };
}

function readAnnotation(state: State, call: Readonly<Tree.CallExpression>): BindingOrigin['annotation'] {
    if (state.operands?.trackAnnotations !== true) {
        return null;
    }
    const [ message ] = call.arguments;
    return message === undefined || message.type === NodeType.SpreadElement ? 'unknown' : message;
}

function derivedMethod(state: State, origin: BindingOrigin, call: Readonly<Tree.CallExpression>): BindingOrigin | null {
    const { path } = origin;
    const builderAnnotation = path.length === 1 && path[0] === 'annotated';
    const hasOperands = state.operands !== null;
    const annotation = readAnnotation(state, call);
    if (hasOperands && builderAnnotation) {
        return { ...origin, annotation, builderOnly: true, path: [] };
    }
    if (derivesFacade(path)) {
        return { ...origin, annotation, path: path.slice(0, -1) };
    }
    return boundMethod(state, origin, call);
}

function callResult(state: State, call: Tree.CallExpression): Value | undefined {
    const callee = state.expressions.get(call.callee);
    const derived = alternatives(callee).flatMap(function (value) {
        if (value.kind !== 'origin' || value.origin.root.kind !== 'parameter') {
            return [];
        }
        const origin = derivedMethod(state, value.origin, call);
        return origin === null ? [] : { kind: 'origin' as const, origin };
    });
    return callee?.kind === 'alternatives'
        ? possibleValues(derived)
        : derived[0] ?? originValue({ kind: 'call', node: call }, []);
}

type ValueContext = { readonly state: State; readonly variables: Variables; };
type ValueReaders = NodeHandlers<ValueContext, Value | undefined>;

function functionValue(node: FunctionNode): Value {
    return originValue({ kind: 'function', node }, []);
}

function wrappedValue(node: Readonly<WrapperExpression>, context: ValueContext): Value | undefined {
    return context.state.expressions.get(node.expression);
}

function branchValue(
    node: Readonly<Tree.ConditionalExpression | Tree.LogicalExpression>,
    context: ValueContext
): Value | undefined {
    return context.state.expressions.get(node);
}

const valueReaders: ValueReaders = {
    [NodeType.Identifier](node, { state, variables }) {
        const variable = variables.get(node);
        return variable === undefined ? undefined : state.bindings.get(variable);
    },
    [NodeType.Literal]({ value }) {
        return typeof value === 'string' || typeof value === 'number'
            ? { kind: 'key', key: String(value) }
            : undefined;
    },
    [NodeType.MemberExpression](node, { state }) {
        return propertyOf(
            state,
            state.expressions.get(node.object),
            propertyKey(state, node.property, node.computed)
        );
    },
    [NodeType.ConditionalExpression]: branchValue,
    [NodeType.LogicalExpression]: branchValue,
    [NodeType.CallExpression](node, { state }) {
        return callResult(state, node);
    },
    [NodeType.NewExpression](node, { state }) {
        return state.trackOwnership ? originValue({ kind: 'construction', node }, []) : undefined;
    },
    [NodeType.AssignmentExpression](node, { state }) {
        return assignedValue(state, node);
    },
    [NodeType.ArrayExpression](node, { state }) {
        return arrayLiteral(state, node);
    },
    [NodeType.ObjectExpression](node, { state }) {
        return objectLiteral(state, node);
    },
    [NodeType.TSAsExpression]: wrappedValue,
    [NodeType.TSInstantiationExpression]: wrappedValue,
    [NodeType.TSNonNullExpression]: wrappedValue,
    [NodeType.TSSatisfiesExpression]: wrappedValue,
    [NodeType.TSTypeAssertion]: wrappedValue,
    [NodeType.ChainExpression]: wrappedValue,
    [NodeType.SequenceExpression](node, { state }) {
        const last = node.expressions.at(-1);
        return last === undefined ? undefined : state.expressions.get(last);
    },
    [NodeType.ArrowFunctionExpression]: functionValue,
    [NodeType.FunctionExpression]: functionValue,
    [NodeType.FunctionDeclaration]: functionValue
};

function forgetCapturedObjects(state: State, captured: ReadonlySet<Variable>): void {
    if (state.operands !== null) {
        const { identity, liveImports } = state.operands;
        liveImports.forEach(function (variable) {
            identity.forget(variable);
        });
    }
    for (const variable of captured) {
        forgetObject(state, state.bindings.get(variable));
    }
}

function escapeArguments(
    state: State,
    node: Tree.CallExpression | Tree.NewExpression,
    captured: ReadonlySet<Variable>,
    preservesCaptures: boolean
): void {
    for (const argument of node.arguments) {
        forgetObject(
            state,
            state.expressions.get(argument.type === NodeType.SpreadElement ? argument.argument : argument)
        );
    }
    if (node.callee.type === NodeType.MemberExpression) {
        forgetObject(state, state.expressions.get(node.callee.object));
    }
    if (!preservesCaptures) {
        forgetCapturedObjects(state, captured);
    }
}

type CapturedBindings = {
    readonly captured: ReadonlySet<Variable>;
    readonly preservesCaptures: ((call: Tree.CallExpression) => boolean) | null;
};

type TransferContext = CapturedBindings & ValueContext & { readonly value: Value | undefined; };

function forgetResult(
    node: Readonly<Tree.ReturnStatement | Tree.ThrowStatement>,
    context: TransferContext
): void {
    const { state } = context;
    if (node.argument !== null) {
        forgetObject(state, state.expressions.get(node.argument));
    }
}

function forgetSuspendedObjects(
    _node: Readonly<Tree.AwaitExpression | Tree.YieldExpression>,
    context: TransferContext
): void {
    const { state, captured } = context;
    if (state.operands !== null) {
        forgetCapturedObjects(state, captured);
    }
}

const transferEffects: NodeHandlers<TransferContext, void> = {
    [NodeType.VariableDeclarator](node, { state, variables }) {
        if (node.init !== null) {
            bindPattern(state, variables, node.id, { value: state.expressions.get(node.init), source: node.init });
        }
    },
    [NodeType.AssignmentExpression](node, { state, variables, value }) {
        bindPattern(state, variables, node.left, { value, source: node.operator === '=' ? node.right : null });
    },
    [NodeType.UpdateExpression](node, { state, variables }) {
        bindPattern(state, variables, node.argument, unknownInput);
    },
    [NodeType.UnaryExpression](node, { state, variables }) {
        if (node.operator === 'delete') {
            if (state.operands !== null && node.argument.type === NodeType.MemberExpression) {
                forgetObject(state, state.expressions.get(node.argument.object));
            }
            bindPattern(state, variables, node.argument, unknownInput);
        }
    },
    [NodeType.CallExpression](node, { state, captured, preservesCaptures }) {
        escapeArguments(state, node, captured, preservesCaptures?.(node) === true);
    },
    [NodeType.NewExpression](node, { state, captured }) {
        escapeArguments(state, node, captured, false);
    },
    [NodeType.MemberExpression](node, { state, captured }) {
        if (state.operands?.identity.isRead(node) === false) {
            forgetCapturedObjects(state, captured);
        }
    },
    [NodeType.AwaitExpression]: forgetSuspendedObjects,
    [NodeType.YieldExpression]: forgetSuspendedObjects,
    [NodeType.ReturnStatement]: forgetResult,
    [NodeType.ThrowStatement]: forgetResult
};

export function transfer(
    state: State,
    variables: Variables,
    node: Tree.Node,
    captures: CapturedBindings
): void {
    const value = handleNode(valueReaders, node, { state, variables });
    state.expressions.store(node, value);
    recordOperand(state, variables, node);
    const result = branchResult(node);
    if (result !== undefined) {
        state.expressions.store(result, value);
    }
    handleNode(transferEffects, node, { ...captures, state, variables, value });
}
