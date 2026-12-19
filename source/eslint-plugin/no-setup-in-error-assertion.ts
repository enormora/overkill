import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { CompositeCheckBuilder } from '../assert/assertion-extension.ts';
import type { AssertAssertionFacade } from '../engine/assertion-facade.ts';
import { type AssertionMethod, resolveAssertionMethod } from './assertion-methods.ts';
import { type BindingAnalysis, bindingAnalysis } from './binding-analysis.ts';
import { type BindingOrigin, type FunctionNode, isFunction } from './binding-origin.ts';
import { findSetupOperation } from './error-callback-operations.ts';
import type { Frame } from './reaching-bindings.ts';

type Call = Readonly<Tree.CallExpression>;
type ErrorCheck = keyof AssertAssertionFacade & keyof CompositeCheckBuilder;
const errorChecks: ReadonlySet<string> = new Set<ErrorCheck>([ 'throws', 'rejects' ]);

function isErrorCheck(method: AssertionMethod | null): boolean {
    return method !== null && method.surface !== 'require' && errorChecks.has(method.name);
}

function readLocalCallback(origin: BindingOrigin | null): readonly FunctionNode[] {
    return origin?.root.kind === 'function' && origin.path.length === 0 ? [ origin.root.node ] : [];
}

function resolveCallbacks(
    call: Call,
    analysis: BindingAnalysis,
    resolveMethod: (origin: BindingOrigin) => AssertionMethod | null
): readonly FunctionNode[] {
    const [ argument ] = call.arguments;
    const callee = analysis.originOf(call.callee);
    if (
        argument === undefined || callee === null || argument.type === NodeType.SpreadElement ||
        !isErrorCheck(resolveMethod(callee))
    ) {
        return [];
    }
    return readLocalCallback(analysis.originOf(argument));
}

function indexCallbackFrames(root: Frame): ReadonlyMap<FunctionNode, Frame> {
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

export const noSetupInErrorAssertion: TSESLint.RuleModule<'separateSetup'> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: { separateSetup: 'Move this setup operation outside the error assertion callback.' }
    },
    create(context) {
        const calls: Call[] = [];
        return bindingAnalysis(context.sourceCode, function report(analysis, root) {
            const resolveMethod = resolveAssertionMethod(context.sourceCode, analysis, calls);
            const frames = indexCallbackFrames(root);
            const callbacks = new Set(calls.flatMap(function resolve(call) {
                return resolveCallbacks(call, analysis, resolveMethod);
            }));
            for (const callback of callbacks) {
                const frame = frames.get(callback);
                const node = frame === undefined ? null : findSetupOperation(frame);
                if (node !== null) {
                    context.report({ node, messageId: 'separateSetup' });
                }
            }
        }, {
            query: null,
            stableOperands: true,
            visit(node) {
                if (node.type === NodeType.CallExpression) {
                    calls.push(node);
                }
            }
        });
    }
};
