import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';
import type { CompositeCheckBuilder } from '../assert/assertion-extension.ts';
import type { AssertAssertionFacade } from '../test-backbone/assertion-facade.ts';
import { resolveAssertionMethod } from './assertion-methods.ts';
import { bindingAnalysis } from './binding-analysis.ts';
import { findPatternMessages } from './loose-error-matcher.ts';
import { isLooseStringPredicate } from './loose-string-predicate.ts';

type Call = Readonly<Tree.CallExpression>;
type Node = Readonly<Tree.Node>;
type SourceCode = Readonly<TSESLint.SourceCode>;
type Check = keyof AssertAssertionFacade & keyof CompositeCheckBuilder;

const partialChecks: ReadonlySet<string> = new Set<Check>([
    'includes',
    'startsWith',
    'endsWith',
    'match',
    'notMatch'
]);

function findLoosePredicates(source: SourceCode, call: Call): readonly Node[] {
    const [ predicate ] = call.arguments;
    const isExpression = predicate !== undefined && predicate.type !== NodeType.SpreadElement;
    return isExpression && isLooseStringPredicate(source, predicate) ? [ predicate ] : [];
}

function findLooseMatchers(source: SourceCode, call: Call): readonly Node[] {
    const [ callback, matcher ] = call.arguments;
    const hasMatcher = callback?.type !== NodeType.SpreadElement && matcher !== undefined &&
        matcher.type !== NodeType.SpreadElement;
    return hasMatcher ? findPatternMessages(source, matcher) : [];
}

function findLooseOperands(source: SourceCode, name: string, call: Call): readonly Node[] {
    if (partialChecks.has(name)) {
        return [ call.callee ];
    }
    return match(name)
        .with('true', 'false', function () {
            return findLoosePredicates(source, call);
        })
        .with('throws', 'rejects', function () {
            return findLooseMatchers(source, call);
        })
        .otherwise(function () {
            return [];
        });
}

export const noLooseAssertions: TSESLint.RuleModule<'looseAssertion'> = {
    meta: {
        type: 'suggestion',
        schema: [],
        messages: { looseAssertion: 'Compare the complete value. This check also accepts other values.' }
    },
    create(context) {
        const calls: Call[] = [];
        return bindingAnalysis(context.sourceCode, function report(analysis) {
            const resolveMethod = resolveAssertionMethod(context.sourceCode, analysis, calls);
            calls.forEach(function reportCall(call) {
                const origin = analysis.originOf(call.callee);
                const method = origin === null ? null : resolveMethod(origin);
                if (method !== null && method.surface !== 'require') {
                    findLooseOperands(context.sourceCode, method.name, call).forEach(function reportOperand(node) {
                        context.report({ node, messageId: 'looseAssertion' });
                    });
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
