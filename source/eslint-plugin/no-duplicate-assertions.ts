import type { TSESLint } from '@typescript-eslint/utils';
import { type AdjacentCalls, collectAdjacentAssertionCalls } from './adjacent-assertion-calls.ts';
import { type AssertionMethod, resolveAssertionMethod } from './assertion-methods.ts';
import type { AssertionCall } from './assertion-pair-observations.ts';
import { type BindingAnalysis, observeAdjacentOperands } from './binding-analysis.ts';
import { type BindingOrigin, enclosingFunction } from './binding-origin.ts';
import { type CheckPair, compareAssertionCalls } from './duplicate-assertion-operands.ts';

function belongsToBody(origin: BindingOrigin, call: AssertionCall): boolean {
    return origin.root.kind === 'parameter' && origin.root.owner === enclosingFunction(call);
}

function shareOwner(previous: BindingOrigin, later: BindingOrigin): boolean {
    return previous.root.kind === 'parameter' && later.root.kind === 'parameter' &&
        previous.root.owner === later.root.owner && previous.root.index === later.root.index;
}

function readPair(
    analysis: BindingAnalysis,
    previous: AssertionCall,
    later: AssertionCall
): CheckPair | null {
    const earlier = analysis.originOf(previous.callee);
    const origin = analysis.originOf(later.callee);
    if (
        earlier === null || origin === null || !shareOwner(earlier, origin) ||
        !belongsToBody(earlier, previous) || !belongsToBody(origin, later)
    ) {
        return null;
    }
    return { previous: { call: previous, origin: earlier }, later: { call: later, origin } };
}

function methodsMatch(earlier: AssertionMethod | null, later: AssertionMethod): boolean {
    return earlier?.surface === later.surface && earlier.name === later.name;
}

function isInSequence(
    kind: 'body' | 'group',
    method: AssertionMethod,
    call: AssertionCall,
    grouped: ReadonlySet<AssertionCall>
): boolean {
    return kind === 'body' || method.surface === 'builder' && grouped.has(call);
}

function findDuplicateAssertions(
    source: Readonly<TSESLint.SourceCode>,
    analysis: BindingAnalysis,
    candidates: AdjacentCalls
): readonly AssertionCall[] {
    const resolveMethod = resolveAssertionMethod(source, analysis, candidates.calls);
    const grouped = candidates.groupedCalls(analysis, resolveMethod);
    const equivalent = compareAssertionCalls(source, analysis);
    return candidates
        .pairs
        .entries()
        .filter(function duplicatesPrevious([ call, { previous, kind } ]) {
            const pair = readPair(analysis, previous, call);
            if (pair === null) {
                return false;
            }
            const method = resolveMethod(pair.later.origin);
            return method !== null && methodsMatch(resolveMethod(pair.previous.origin), method) &&
                isInSequence(kind, method, call, grouped) && equivalent(pair, method);
        })
        .map(function readCall([ call ]) {
            return call;
        })
        .toArray();
}

export const noDuplicateAssertions: TSESLint.RuleModule<'duplicateAssertion'> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: { duplicateAssertion: 'This check duplicates the preceding assertion.' }
    },
    create(context) {
        const candidates = collectAdjacentAssertionCalls();
        const source = context.sourceCode;
        return observeAdjacentOperands(
            source,
            function report(analysis) {
                for (const node of findDuplicateAssertions(source, analysis, candidates)) {
                    context.report({ node, messageId: 'duplicateAssertion' });
                }
            },
            candidates.visit,
            candidates.previousCall
        );
    }
};
