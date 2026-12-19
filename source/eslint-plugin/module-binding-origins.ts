import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { collectFrames } from './binding-frames.ts';
import type { BindingOrigin } from './binding-origin.ts';
import { alternatives, type Variable } from './binding-state.ts';
import { lexicalBindings } from './lexical-bindings.ts';
import { type BindingEvent, type Frame, reachingBindings } from './reaching-bindings.ts';

type Branch = Readonly<Tree.ConditionalExpression | Tree.IfStatement>;

function branchForTest(node: Readonly<Tree.Literal>): Branch | null {
    const { parent } = node;
    const isBranch = parent.type === NodeType.IfStatement || parent.type === NodeType.ConditionalExpression;
    return isBranch && parent.test === node ? parent : null;
}

function literalBranch(event: Readonly<BindingEvent> | undefined): Branch | null {
    if (event?.kind !== 'expression' || event.node.type !== NodeType.Literal || typeof event.node.value !== 'boolean') {
        return null;
    }
    return branchForTest(event.node);
}

function contains(branch: Readonly<Tree.Node>, node: Readonly<Tree.Node>): boolean {
    return node.range[0] >= branch.range[0] && node.range[1] <= branch.range[1];
}

function entersChosenBranch(branch: Branch, next: Readonly<Tree.Node>): boolean {
    const condition = branch.test.type === NodeType.Literal && branch.test.value === true;
    if (contains(branch.consequent, next)) {
        return condition;
    }
    if (branch.alternate !== null) {
        return !condition || !contains(branch.alternate, next);
    }
    return next !== branch || !condition;
}

function skipInactiveBranches(frame: Readonly<Frame>): (
    previous: TSESLint.CodePathSegment,
    next: TSESLint.CodePathSegment
) => boolean {
    return function canReach(previous, next) {
        const branch = literalBranch(frame.events.get(previous)?.at(-1));
        const first = frame.events.get(next)?.[0];
        return branch === null || first === undefined || entersChosenBranch(branch, first.node);
    };
}

export function observeModuleBindingOrigins(
    sourceCode: Readonly<TSESLint.SourceCode>,
    binding: Readonly<Variable>,
    complete: (origins: readonly BindingOrigin[]) => void
): TSESLint.RuleListener {
    return collectFrames(function analyze(frame) {
        const bindings = lexicalBindings(sourceCode, false);
        const entry = bindings.entry(frame, new Map(), {
            trackAlternatives: true,
            operands: null,
            trackOwnership: false
        });
        const origins: BindingOrigin[] = [];
        reachingBindings(frame, entry, function apply(state, event) {
            bindings.apply(state, event, null);
        }, {
            canReach: skipInactiveBranches(frame),
            expression() {
                return undefined;
            },
            finish(state, segment) {
                if (frame.path.returnedSegments.includes(segment)) {
                    const values = alternatives(state.bindings.get(binding));
                    for (const value of values) {
                        if (value.kind === 'origin') {
                            origins.push(value.origin);
                        }
                    }
                }
            }
        });
        complete(origins);
    }, function ignoreNode() {
        return undefined;
    });
}
