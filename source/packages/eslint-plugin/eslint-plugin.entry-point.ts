import type { ESLint } from 'eslint';
import { consistentRunIfMain } from '../../eslint-plugin/consistent-run-if-main.ts';
import { noConditionalAssertions } from '../../eslint-plugin/no-conditional-assertions.ts';
import { noConstantActualAssert } from '../../eslint-plugin/no-constant-actual-assert.ts';
import { noDuplicateAssertions } from '../../eslint-plugin/no-duplicate-assertions.ts';
import { noLooseAssertions } from '../../eslint-plugin/no-loose-assertions.ts';
import { noReexportedTestNode } from '../../eslint-plugin/no-reexported-test-node.ts';
import { noSingleUseTrivialAssertion } from '../../eslint-plugin/no-single-use-trivial-assertion.ts';
import { noSelfComparison } from '../../eslint-plugin/no-self-comparison.ts';
import { noScopeEscape } from '../../eslint-plugin/no-scope-escape.ts';
import { noSetupInErrorAssertion } from '../../eslint-plugin/no-setup-in-error-assertion.ts';
import { noSharedMutableTestState } from '../../eslint-plugin/no-shared-mutable-test-state.ts';
import { preferSemanticAssertions } from '../../eslint-plugin/prefer-semantic-assertions.ts';
import { preferTable } from '../../eslint-plugin/prefer-table.ts';

export const overkillPlugin: {
    readonly meta: NonNullable<ESLint.Plugin['meta']>;
    readonly rules: {
        readonly 'consistent-run-if-main': typeof consistentRunIfMain;
        readonly 'no-conditional-assertions': typeof noConditionalAssertions;
        readonly 'no-constant-actual-assert': typeof noConstantActualAssert;
        readonly 'no-duplicate-assertions': typeof noDuplicateAssertions;
        readonly 'no-loose-assertions': typeof noLooseAssertions;
        readonly 'no-reexported-test-node': typeof noReexportedTestNode;
        readonly 'no-self-comparison': typeof noSelfComparison;
        readonly 'no-scope-escape': typeof noScopeEscape;
        readonly 'no-setup-in-error-assertion': typeof noSetupInErrorAssertion;
        readonly 'no-shared-mutable-test-state': typeof noSharedMutableTestState;
        readonly 'no-single-use-trivial-assertion': typeof noSingleUseTrivialAssertion;
        readonly 'prefer-semantic-assertions': typeof preferSemanticAssertions;
        readonly 'prefer-table': typeof preferTable;
    };
} = {
    meta: { name: '@overkill-dev/eslint-plugin' },
    rules: {
        'consistent-run-if-main': consistentRunIfMain,
        'no-conditional-assertions': noConditionalAssertions,
        'no-constant-actual-assert': noConstantActualAssert,
        'no-duplicate-assertions': noDuplicateAssertions,
        'no-loose-assertions': noLooseAssertions,
        'no-reexported-test-node': noReexportedTestNode,
        'no-self-comparison': noSelfComparison,
        'no-scope-escape': noScopeEscape,
        'no-setup-in-error-assertion': noSetupInErrorAssertion,
        'no-shared-mutable-test-state': noSharedMutableTestState,
        'no-single-use-trivial-assertion': noSingleUseTrivialAssertion,
        'prefer-semantic-assertions': preferSemanticAssertions,
        'prefer-table': preferTable
    }
};
