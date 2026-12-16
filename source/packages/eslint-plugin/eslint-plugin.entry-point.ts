import type { ESLint } from 'eslint';
import { noConstantActualAssert } from '../../eslint-plugin/no-constant-actual-assert.ts';
import { noSingleUseTrivialAssertion } from '../../eslint-plugin/no-single-use-trivial-assertion.ts';
import { noSelfComparison } from '../../eslint-plugin/no-self-comparison.ts';
import { noScopeEscape } from '../../eslint-plugin/no-scope-escape.ts';
import { preferSemanticAssertions } from '../../eslint-plugin/prefer-semantic-assertions.ts';

export const overkillPlugin: {
    readonly meta: NonNullable<ESLint.Plugin['meta']>;
    readonly rules: {
        readonly 'no-constant-actual-assert': typeof noConstantActualAssert;
        readonly 'no-self-comparison': typeof noSelfComparison;
        readonly 'no-scope-escape': typeof noScopeEscape;
        readonly 'no-single-use-trivial-assertion': typeof noSingleUseTrivialAssertion;
        readonly 'prefer-semantic-assertions': typeof preferSemanticAssertions;
    };
} = {
    meta: { name: '@overkill-dev/eslint-plugin' },
    rules: {
        'no-constant-actual-assert': noConstantActualAssert,
        'no-self-comparison': noSelfComparison,
        'no-scope-escape': noScopeEscape,
        'no-single-use-trivial-assertion': noSingleUseTrivialAssertion,
        'prefer-semantic-assertions': preferSemanticAssertions
    }
};
