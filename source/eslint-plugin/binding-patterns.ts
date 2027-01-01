import { AST_NODE_TYPES as NodeType, type TSESTree as Tree } from '@typescript-eslint/utils';
import { fieldRead, propertyKey } from './binding-expressions.ts';
import { forgetObject, propertyOf, type State, type Value, type Variable } from './binding-state.ts';
import { handleNode, type NodeHandlers } from './node-handlers.ts';
import type { OperandSlot } from './operand-identity.ts';

export type Variables = ReadonlyMap<Tree.Node, Variable>;

function isArrayObject(value: Value | undefined): boolean {
    return value?.kind === 'object' && value.allocation.type === NodeType.ArrayExpression;
}

function writableProperty(receiver: Value | undefined, key: string): boolean {
    if (key === '__proto__' || receiver?.kind === 'possible-objects') {
        return false;
    }
    return key !== 'length' || !isArrayObject(receiver);
}

export type BindingInput = {
    readonly value: Value | undefined;
    readonly source: OperandSlot | null;
};

export const unknownInput: BindingInput = { value: undefined, source: null };

function recordMemberWrite(state: State, origin: Value | undefined, key: string | undefined): void {
    if (state.operands === null || origin?.kind !== 'origin' || origin.origin.root.kind !== 'parameter') {
        return;
    }
    const receiver = origin.origin;
    const write = key === undefined ? receiver : { ...receiver, path: [ ...receiver.path, key ] };
    state.operands.writeOrigin(write);
}

function writeFieldIdentity(state: State, receiver: Value | undefined, key: string, input: BindingInput): void {
    const slot = fieldRead(state, receiver, key);
    if (slot !== null) {
        state.operands?.identity.assign(slot, input.source);
    } else if (state.operands !== null) {
        forgetObject(state, input.value);
    }
}

function writeOwnField(state: State, receiver: Value | undefined, key: string, input: BindingInput): void {
    const properties = receiver?.kind === 'object' ? state.objects.get(receiver.allocation) : undefined;
    if (properties === undefined) {
        forgetObject(state, input.value);
        return;
    }
    properties.store(key, input.value);
    writeFieldIdentity(state, receiver, key, input);
}

function writeMember(state: State, target: Readonly<Tree.MemberExpression>, input: BindingInput): void {
    const receiver = state.expressions.get(target.object);
    const key = propertyKey(state, target.property, target.computed);
    recordMemberWrite(state, receiver, key);
    if (key === undefined || !writableProperty(receiver, key)) {
        forgetObject(state, receiver);
        forgetObject(state, input.value);
    } else {
        writeOwnField(state, receiver, key, input);
    }
}

type BindTarget = (target: Tree.Node, input: BindingInput) => void;
type PatternContext = {
    readonly state: State;
    readonly variables: Variables;
    readonly input: BindingInput;
    readonly bind: BindTarget;
};

const patternBinders: NodeHandlers<PatternContext, void> = {
    [NodeType.Identifier](target, { state, variables, input }) {
        const variable = variables.get(target);
        if (variable === undefined) {
            forgetObject(state, input.value);
        } else {
            state.bindings.store(variable, input.value);
            state.operands?.identity.assign(variable, input.source);
        }
    },
    [NodeType.MemberExpression](target, { state, input }) {
        writeMember(state, target, input);
    },
    [NodeType.ObjectPattern](target, { state, input, bind }) {
        for (const property of target.properties) {
            if (property.type === NodeType.RestElement) {
                forgetObject(state, propertyOf(state, input.value, undefined));
                bind(property.argument, unknownInput);
            } else {
                const key = propertyKey(state, property.key, property.computed);
                bind(property.value, {
                    value: propertyOf(state, input.value, key),
                    source: fieldRead(state, input.value, key)
                });
            }
        }
    },
    [NodeType.ArrayPattern](target, { state, input, bind }) {
        for (const [ index, element ] of target.elements.entries()) {
            if (element !== null) {
                bind(element, { value: propertyOf(state, input.value, String(index)), source: null });
            }
        }
    },
    [NodeType.AssignmentPattern](target, { bind }) {
        bind(target.left, unknownInput);
    },
    [NodeType.RestElement](target, { bind }) {
        bind(target.argument, unknownInput);
    }
};

export function bindPattern(
    state: State,
    variables: Variables,
    target: Tree.Node,
    input: BindingInput
): void {
    handleNode(patternBinders, target, {
        state,
        variables,
        input,
        bind(nested, nestedInput) {
            bindPattern(state, variables, nested, nestedInput);
        }
    });
}

export function bindIteration(
    state: State,
    variables: Variables,
    node: Tree.ForInStatement | Tree.ForOfStatement
): void {
    if (node.left.type === NodeType.VariableDeclaration) {
        for (const declaration of node.left.declarations) {
            bindPattern(state, variables, declaration.id, unknownInput);
        }
    } else {
        bindPattern(state, variables, node.left, unknownInput);
    }
}
