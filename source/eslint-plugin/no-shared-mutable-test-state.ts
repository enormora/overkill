import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { authorResolver, scopeParameters } from './authoring-contracts.ts';
import {
    type BindingAnalysis,
    isAllocationReceiver,
    observeBindingOwnership,
    type Receiver
} from './binding-analysis.ts';
import { type FunctionNode, isFunction, sameOrigin } from './binding-origin.ts';
import { readMemberName } from './semantic-assertion-operand.ts';
import { mutatesReceiver, receiverOf, sharedStateWrites, type Write } from './shared-state-writes.ts';

type Node = Readonly<Tree.Node>;
type Call = Readonly<Tree.CallExpression>;
type Source = Readonly<TSESLint.SourceCode>;
type Context = TSESLint.RuleContext<'sharedMutation', []>;

function enclosingFunction(node: Node): FunctionNode | null {
    let parent = node.parent ?? undefined;
    while (parent !== undefined) {
        if (isFunction(parent)) {
            return parent;
        }
        parent = parent.parent ?? undefined;
    }
    return null;
}

function isInside(node: Node, body: FunctionNode): boolean {
    for (let ancestor: Node | undefined = node; ancestor !== undefined; ancestor = ancestor.parent ?? undefined) {
        if (ancestor === body) {
            return true;
        }
    }
    return false;
}

function caseLifetimes(owners: ReturnType<typeof scopeParameters>): ReadonlyMap<FunctionNode, FunctionNode> {
    const propertyCases = new Set(
        owners
            .filter(function (owner) {
                return owner.propertyCase;
            })
            .map(function (owner) {
                return owner.body;
            })
    );
    return new Map(owners.map(function resolveLifetime({ body, index }) {
        const parent = enclosingFunction(body);
        return [ body, index === 1 && parent !== null && propertyCases.has(parent) ? parent : body ];
    }));
}

function isSharedReceiver(receiver: Receiver, body: FunctionNode): boolean {
    if (isAllocationReceiver(receiver)) {
        return !isInside(receiver, body);
    }
    const { root } = receiver;
    if (root.kind === 'import') {
        return true;
    }
    return root.kind === 'parameter' ? !isInside(root.owner, body) : !isInside(root.node, body);
}

function isSharedBinding(source: Source, target: Readonly<Tree.Identifier>, body: FunctionNode): boolean {
    const binding = ASTUtils.findVariable(source.getScope(target), target);
    return binding?.defs.some(function (definition) {
        return !isInside(definition.node, body);
    }) === true;
}

function sharedWrites(source: Source, analysis: BindingAnalysis, wasReplaced: ReplacedMethod) {
    return function writesSharedState(site: Node, write: Write, body: FunctionNode): boolean {
        if (write.kind === 'target' && write.target.type === NodeType.Identifier) {
            return analysis.observed(site) && isSharedBinding(source, write.target, body);
        }
        const receiver = receiverOf(write);
        return receiver !== null && analysis.receiversAt(receiver, site).some(function isSharedMutation(value) {
            return isSharedReceiver(value, body) && (write.kind === 'target' ||
                mutatesReceiver(source, write.method, value) && !wasReplaced(value, write.method));
        });
    };
}

type ReplacedMethod = (receiver: Receiver, method: string | null) => boolean;
type MemberWrite = { readonly method: string | null; readonly receivers: readonly Receiver[]; };

function sameReceiver(left: Receiver, right: Receiver): boolean {
    return isAllocationReceiver(left) || isAllocationReceiver(right) ? left === right : sameOrigin(left, right);
}

function replacedMethods(analysis: BindingAnalysis, sites: ReadonlyMap<Node, readonly Write[]>): ReplacedMethod {
    const changes: MemberWrite[] = [];
    for (const [ site, writes ] of sites) {
        for (const write of writes) {
            if (write.kind === 'target' && write.target.type === NodeType.MemberExpression) {
                changes.push({
                    method: readMemberName(write.target),
                    receivers: analysis.receiversAt(write.target.object, site)
                });
            }
        }
    }
    return function (receiver, method) {
        return method !== null && changes.some(function (change) {
            return (change.method === null || change.method === method) &&
                change.receivers.some(function (candidate) {
                    return sameReceiver(candidate, receiver);
                });
        });
    };
}

function reportWrites(
    context: Context,
    analysis: BindingAnalysis,
    calls: readonly Call[],
    sites: ReadonlyMap<Node, readonly Write[]>
): void {
    const cases = caseLifetimes(scopeParameters(context.sourceCode, analysis, calls));
    const writesSharedState = sharedWrites(context.sourceCode, analysis, replacedMethods(analysis, sites));
    for (const [ site, writes ] of sites) {
        const owner = enclosingFunction(site);
        const body = owner === null ? undefined : cases.get(owner);
        if (body !== undefined) {
            writes.forEach(function (write) {
                if (writesSharedState(site, write, body)) {
                    context.report({
                        node: write.kind === 'target' ? write.target : write.call,
                        messageId: 'sharedMutation'
                    });
                }
            });
        }
    }
}

export const noSharedMutableTestState: TSESLint.RuleModule<'sharedMutation'> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: {
            sharedMutation:
                'This test mutates shared state. Create the state inside the case or use a declared resource.'
        }
    },
    create(context) {
        const source = context.sourceCode;
        const calls: Call[] = [];
        const sites = new Map<Node, readonly Write[]>();
        return observeBindingOwnership(source, function report(analysis) {
            reportWrites(context, analysis, calls, sites);
        }, {
            visit(node) {
                if (node.type === NodeType.CallExpression) {
                    calls.push(node);
                }
                const writes = sharedStateWrites(source, node);
                if (writes.length > 0) {
                    sites.set(node, writes);
                }
            },
            query(site) {
                return (sites.get(site) ?? []).flatMap(function (write) {
                    return receiverOf(write) ?? [];
                });
            }
        }, function preserveAuthoringCaptures(analysis) {
            const authorOf = authorResolver(source, analysis);
            return function (call) {
                return authorOf(call) !== null;
            };
        });
    }
};
