import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { type AssertionMethod, resolveAssertionMethod } from './assertion-methods.ts';
import { bindingAnalysis } from './binding-analysis.ts';
import { hasUnmodifiedIntrinsics } from './semantic-assertion-operand.ts';
import { type BooleanAssertion, findSemanticAssertion } from './semantic-assertion-predicate.ts';

type Call = Readonly<Tree.CallExpression>;
type Argument = Readonly<Tree.CallExpressionArgument>;
type SourceCode = Readonly<TSESLint.SourceCode>;
type BooleanAssertionCall = BooleanAssertion & { readonly options: readonly Argument[]; };

const equalityMethods = new Map([
    [ 'equal', true ],
    [ 'notEqual', false ]
]);

function isLiteralMessage(property: Readonly<Tree.Property>): boolean {
    const { value } = property;
    return property.kind === 'init' && !property.computed && ASTUtils.getPropertyName(property) === 'message' &&
        value.type === NodeType.Literal && typeof value.value === 'string';
}

function isLiteralMessageOptions(argument: Argument): boolean {
    if (argument.type !== NodeType.ObjectExpression) {
        return false;
    }
    const [ property, extra ] = argument.properties;
    return extra === undefined && property?.type === NodeType.Property && isLiteralMessage(property);
}

function preservesOptions(surface: AssertionMethod['surface'], options: readonly Argument[]): boolean {
    const [ argument, extra ] = options;
    return argument === undefined ||
        extra === undefined && surface === 'assert' && isLiteralMessageOptions(argument);
}

function readBooleanLiteral(argument: Argument | undefined): boolean | null {
    return argument?.type === NodeType.Literal && typeof argument.value === 'boolean' ? argument.value : null;
}

function readExpectedBoolean(name: string, expected: Argument | undefined, source: SourceCode): boolean | null {
    const shouldEqual = equalityMethods.get(name);
    const value = readBooleanLiteral(expected);
    return shouldEqual !== undefined && value !== null && hasUnmodifiedIntrinsics(source, 'Object')
        ? shouldEqual === value
        : null;
}

function readBooleanCall(name: string, call: Call, source: SourceCode): BooleanAssertionCall | null {
    const [ predicate, ...rest ] = call.arguments;
    if (predicate === undefined || predicate.type === NodeType.SpreadElement) {
        return null;
    }
    if (name === 'true' || name === 'false') {
        return { predicate, shouldPass: name === 'true', options: rest };
    }
    const [ expected, ...options ] = rest;
    const shouldPass = readExpectedBoolean(name, expected, source);
    return shouldPass === null ? null : { predicate, shouldPass, options };
}

function readBooleanAssertion(method: AssertionMethod, call: Call, source: SourceCode): BooleanAssertion | null {
    if (method.surface === 'require' || call.optional || call.parent.type === NodeType.ChainExpression) {
        return null;
    }
    const assertion = readBooleanCall(method.name, call, source);
    return assertion !== null && preservesOptions(method.surface, assertion.options) ? assertion : null;
}

export const preferSemanticAssertions: TSESLint.RuleModule<'preferSemanticAssertion'> = {
    meta: {
        type: 'suggestion',
        schema: [],
        messages: { preferSemanticAssertion: 'Use {{check}} for this check.' }
    },
    create(context) {
        const calls: Call[] = [];
        return bindingAnalysis(context.sourceCode, function report(analysis) {
            const resolveMethod = resolveAssertionMethod(context.sourceCode, analysis, calls);
            calls.forEach(function reportAssertion(call) {
                const origin = analysis.originOf(call.callee);
                const method = origin === null ? null : resolveMethod(origin);
                const assertion = method === null ? null : readBooleanAssertion(method, call, context.sourceCode);
                if (assertion !== null) {
                    const check = findSemanticAssertion(assertion, context.sourceCode);
                    if (check !== null) {
                        context.report({
                            node: assertion.predicate,
                            messageId: 'preferSemanticAssertion',
                            data: { check }
                        });
                    }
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
