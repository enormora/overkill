import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { type FunctionNode, isFunction } from './binding-origin.ts';
import { createFrame, type Frame, type LoopStatement } from './reaching-bindings.ts';

type Node = Readonly<Tree.Node>;

const iterationTypes: ReadonlySet<NodeType> = new Set([ NodeType.ForInStatement, NodeType.ForOfStatement ]);

function isIteration(node: Readonly<Tree.Node>): node is Readonly<Tree.ForInStatement | Tree.ForOfStatement> {
    return iterationTypes.has(node.type);
}

export function loopWithBody(node: Readonly<Tree.Node>): LoopStatement | undefined {
    if (node.type === NodeType.Program) {
        return undefined;
    }
    const { parent } = node;
    return ASTUtils.isLoop(parent) && parent.body === node ? parent : undefined;
}

export function isFinalizer(node: Node): boolean {
    return node.type === NodeType.BlockStatement && node.parent.type === NodeType.TryStatement &&
        node.parent.finalizer === node;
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

function recordBlockEntry(frame: Frame, node: Node): void {
    const loop = loopWithBody(node);
    if (loop !== undefined || isFinalizer(node) || node.type === NodeType.CatchClause) {
        frame.enterBlock(node);
    }
    if (loop !== undefined && isIteration(loop)) {
        frame.record({ kind: 'iteration', node: loop });
    }
}

export function collectFrames(
    complete: (frame: Frame) => void,
    visit: (node: Node) => void
): TSESLint.RuleListener {
    const frames: Frame[] = [];

    function enterSegment(segment: TSESLint.CodePathSegment): void {
        frames.at(-1)?.enter(segment);
    }

    function leaveSegment(segment: TSESLint.CodePathSegment): void {
        frames.at(-1)?.leave(segment);
    }

    return {
        onCodePathStart(...[ path, node ]: readonly [never] | readonly [TSESLint.CodePath, Tree.Node]) {
            if (node !== undefined) {
                const frame = createFrame(path, node);
                frames.at(-1)?.addChild(frame);
                frames.push(frame);
            }
        },
        onCodePathSegmentStart: enterSegment,
        onCodePathSegmentEnd: leaveSegment,
        onUnreachableCodePathSegmentStart: enterSegment,
        onUnreachableCodePathSegmentEnd: leaveSegment,
        '*'(node: Readonly<Tree.Node>) {
            visit(node);
            const frame = frames.at(-1);
            if (frame !== undefined) {
                recordBlockEntry(frame, node);
            }
        },
        '*:exit'(node: Readonly<Tree.Node>) {
            if (!isFunction(node)) {
                frames.at(-1)?.record({ kind: 'expression', node });
            }
            if (isFinalizer(node)) {
                frames.at(-1)?.leaveBlock(node);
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
