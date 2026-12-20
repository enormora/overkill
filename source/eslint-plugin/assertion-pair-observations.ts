import { AST_NODE_TYPES as NodeType, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { State, Value } from './binding-state.ts';
import type { OperandIdentity } from './operand-identity.ts';

export type AssertionCall = Readonly<Tree.CallExpression>;
export type PreviousCall = (call: AssertionCall) => AssertionCall | undefined;
type GroupChildren = readonly (AssertionCall | null)[];

function compareOperands(identity: OperandIdentity, previous: AssertionCall, call: AssertionCall): readonly boolean[] {
    return call.arguments.map(function matches(argument, index) {
        const earlier = previous.arguments[index];
        return earlier !== undefined && identity.isRead(earlier) && identity.isRead(argument) &&
            identity.same(earlier, argument);
    });
}

function callResult(value: Value | undefined): AssertionCall | null {
    if (value?.kind !== 'origin' || value.origin.path.length > 0 || value.origin.root.kind !== 'call') {
        return null;
    }
    const { node } = value.origin.root;
    return node.optional ? null : node;
}

function readGroupChildren(state: State, call: AssertionCall): GroupChildren {
    const [ argument ] = call.arguments;
    const value = argument === undefined ? undefined : state.expressions.get(argument);
    if (value?.kind !== 'object' || value.allocation.type !== NodeType.ArrayExpression) {
        return [];
    }
    const fields = state.objects.get(value.allocation);
    if (fields === undefined) {
        return [];
    }
    return value.allocation.elements.map(function read(element, index) {
        const field = fields.get(String(index));
        return element === null || element.type === NodeType.SpreadElement ? null : callResult(field);
    });
}

function agreeOnChildren(previous: GroupChildren | undefined, current: GroupChildren): GroupChildren {
    if (previous === undefined) {
        return current;
    }
    if (current.length !== previous.length) {
        return [];
    }
    return current.map(function agree(child, index) {
        return child === previous[index] ? child : null;
    });
}

type PairObservations = {
    readonly observe: (state: State, call: AssertionCall) => void;
    readonly samePreviousOperand: (call: AssertionCall, index: number) => boolean;
    readonly groupChildren: (call: AssertionCall) => GroupChildren;
};

function agreeOnOperands(previous: readonly boolean[] | undefined, current: readonly boolean[]): readonly boolean[] {
    return previous === undefined ? current : current.map(function agree(value, index) {
        return value && previous[index] === true;
    });
}

function isGroupCall(state: State, call: AssertionCall): boolean {
    const callee = state.expressions.get(call.callee);
    return callee?.kind === 'origin' && callee.origin.path.at(-1) === 'group';
}

export function observeAssertionPairs(previousCall: PreviousCall | null): PairObservations {
    const pairs = new Map<AssertionCall, readonly boolean[]>();
    const groups = new Map<AssertionCall, GroupChildren>();

    return {
        observe(state: State, call: AssertionCall): void {
            if (previousCall === null || state.operands === null) {
                return;
            }
            if (isGroupCall(state, call)) {
                const children = readGroupChildren(state, call);
                groups.set(call, agreeOnChildren(groups.get(call), children));
            }
            const previous = previousCall(call);
            if (previous !== undefined) {
                const matches = compareOperands(state.operands.identity, previous, call);
                pairs.set(call, agreeOnOperands(pairs.get(call), matches));
            }
        },
        samePreviousOperand(call: AssertionCall, index: number): boolean {
            return pairs.get(call)?.[index] === true;
        },
        groupChildren(call: AssertionCall): GroupChildren {
            return groups.get(call) ?? [];
        }
    };
}
