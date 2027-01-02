import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { CompositeCheckBuilder } from '../assert/assertion-extension.ts';
import type { RequireAssertionFacade } from '../test-backbone/require-assertion-facade.ts';
import { resolveAssertionMethod } from './assertion-methods.ts';
import { bindingAnalysis } from './binding-analysis.ts';
import { createConstantClassifier } from './source-constant.ts';

const assertPairs: readonly (keyof CompositeCheckBuilder)[] = [
    'equal',
    'notEqual',
    'deepEqual',
    'notDeepEqual',
    'partialDeepEqual',
    'arrayContainsPartial',
    'membersPartialDeepEqual',
    'greaterThan',
    'greaterThanOrEqual',
    'lessThan',
    'lessThanOrEqual',
    'includes',
    'startsWith',
    'endsWith',
    'match',
    'notMatch',
    'length',
    'hasProperty',
    'instanceOf'
];

const requirePairs: readonly (keyof RequireAssertionFacade)[] = [ 'equal', 'hasProperty', 'instanceOf' ];

const operandPairs = {
    assert: new Set<string>(assertPairs),
    require: new Set<string>(requirePairs),
    builder: new Set<string>(assertPairs)
};

function isDirectOperand(node: Readonly<Tree.CallExpressionArgument> | undefined): node is Readonly<Tree.Expression> {
    return node !== undefined && node.type !== NodeType.SpreadElement;
}

type OperandPair = readonly [Readonly<Tree.Expression>, Readonly<Tree.Expression>];

function readDirectOperands(call: Readonly<Tree.CallExpression>): OperandPair | null {
    const [ actual, expected ] = call.arguments;
    return isDirectOperand(actual) && isDirectOperand(expected) ? [ actual, expected ] : null;
}

function areOperandsLikelyReversed(
    [ actual, expected ]: OperandPair,
    isConstant: ReturnType<typeof createConstantClassifier>
): boolean {
    return isConstant(actual) && !isConstant(expected);
}

export const noConstantActualAssert: TSESLint.RuleModule<'constantActual'> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: {
            constantActual: 'The actual operand of {{check}} is constant. ' +
                'Check whether the actual and expected operands are reversed.'
        }
    },
    create(context) {
        const calls: Readonly<Tree.CallExpression>[] = [];
        const isConstant = createConstantClassifier(context.sourceCode);

        return bindingAnalysis(context.sourceCode, function report(analysis) {
            const method = resolveAssertionMethod(context.sourceCode, analysis, calls);
            calls.forEach(function reportCall(call) {
                const origin = analysis.originOf(call.callee);
                const operands = readDirectOperands(call);
                if (origin === null || operands === null) {
                    return;
                }

                const check = method(origin);
                if (
                    check !== null && operandPairs[check.surface].has(check.name) &&
                    areOperandsLikelyReversed(operands, isConstant)
                ) {
                    const [ actual ] = operands;
                    context.report({ node: actual, messageId: 'constantActual', data: { check: check.name } });
                }
            });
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
