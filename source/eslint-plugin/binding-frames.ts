import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { type FunctionNode, isFunction } from './binding-origin.ts';
import { createFrame, type Frame } from './reaching-bindings.ts';

type Node = Readonly<Tree.Node>;

const iterationTypes: ReadonlySet<NodeType> = new Set([ NodeType.ForInStatement, NodeType.ForOfStatement ]);

function isIteration(node: Readonly<Tree.Node>): node is Readonly<Tree.ForInStatement | Tree.ForOfStatement> {
    return iterationTypes.has(node.type);
}

function iterationBody(node: Readonly<Tree.Node>): Readonly<Tree.ForInStatement | Tree.ForOfStatement> | undefined {
    if (node.type === NodeType.Program) {
        return undefined;
    }
    const { parent } = node;
    return isIteration(parent) && parent.body === node ? parent : undefined;
}

export function indexFunctionFrames(root: Frame): ReadonlyMap<FunctionNode, Frame> {
    const frames = new Map<FunctionNode, Frame>();
    function visit(frame: Frame): void {
        if (isFunction(frame.node)) {
            frames.set(frame.node, frame);
        }
        frame.children.forEach(visit);
    }

    visit(root);
    return frames;
}

export function collectFrames(
    complete: (frame: Frame) => void,
    visit: (node: Node) => void
): TSESLint.RuleListener {
    const frames: Frame[] = [];
    return {
        onCodePathStart(...[ path, node ]: readonly [never] | readonly [TSESLint.CodePath, Tree.Node]) {
            if (node !== undefined) {
                const frame = createFrame(path, node);
                frames.at(-1)?.addChild(frame);
                frames.push(frame);
            }
        },
        onCodePathSegmentStart(segment: TSESLint.CodePathSegment) {
            frames.at(-1)?.enter(segment);
        },
        onCodePathSegmentEnd(segment: TSESLint.CodePathSegment) {
            frames.at(-1)?.leave(segment);
        },
        '*'(node: Readonly<Tree.Node>) {
            visit(node);
            const loop = iterationBody(node);
            if (loop !== undefined) {
                frames.at(-1)?.record({ kind: 'iteration', node: loop });
            }
        },
        '*:exit'(node: Readonly<Tree.Node>) {
            if (!isFunction(node)) {
                frames.at(-1)?.record({ kind: 'expression', node });
            }
        },
        onCodePathEnd() {
            const frame = frames.pop();
            if (frame !== undefined && isFunction(frame.node)) {
                frames.at(-1)?.record({ kind: 'expression', node: frame.node });
            }
            if (frame?.node.type === NodeType.Program) {
                complete(frame);
            }
        }
    };
}
