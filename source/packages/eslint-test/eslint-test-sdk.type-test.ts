import type { TSESLint } from '@typescript-eslint/utils';
import { test } from '../test/test.entry-point.ts';
import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import type { Suite } from '../engine/engine.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import { defineRuleTests } from './eslint-test.entry-point.ts';

export const testNode = test(
    'accepts typed SDK rule modules without weakening their own context types',
    function (scope) {
        const rule: TSESLint.RuleModule<'found'> = {
            defaultOptions: [],
            meta: { type: 'problem', schema: [], messages: { found: 'Found.' } },
            create(context) {
                scope.assert(types.equal<IsEqual<typeof context.options, []>, true>());
                return {};
            }
        };
        const rules = defineRuleTests({ name: 'typed', rule, configs: { ts: {} }, valid: [], invalid: [] });
        const inferredResult2 = isEqualTo<Suite>()(rules.examples());
        scope.assert(types.equal<typeof inferredResult2, true>());
        return scope.assert.collect();
    }
);
