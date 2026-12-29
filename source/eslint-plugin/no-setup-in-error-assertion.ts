import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { CompositeCheckBuilder } from '../assert/assertion-extension.ts';
import type { AssertAssertionFacade } from '../test-backbone/assertion-facade.ts';
import { type AssertionMethod, resolveAssertionMethod } from './assertion-methods.ts';
import { type BindingAnalysis, bindingAnalysis } from './binding-analysis.ts';
import { indexFunctionFrames } from './binding-frames.ts';
import type { BindingOrigin, FunctionNode } from './binding-origin.ts';
import { findSetupOperation } from './error-callback-operations.ts';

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
            const frames = indexFunctionFrames(root);
            const callbacks = new Set(calls.flatMap(function resolve(call) {
                return resolveCallbacks(call, analysis, resolveMethod);
            }));
            for (const callback of callbacks) {
                const frame = frames.get(callback);
                const node = frame === undefined ? null : findSetupOperation(frame, analysis);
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
