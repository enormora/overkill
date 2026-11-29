import type { Rule } from 'eslint';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { Suite } from '../engine/engine.entry-point.ts';
import { isEqualTo, isAssignableTo } from '../../test-support/type-relations.ts';
import { defineRuleTests, type ConfigSelection } from './eslint-test.entry-point.ts';

const rule: Rule.RuleModule = {
    create() {
        return {};
    }
};

export const testNode = suite('Typed ESLint rule verification', [
    test('returns ordinary suite builders for shared configurations', function (scope) {
        const definition = defineRuleTests({
            name: 'rule',
            rule,
            configs: { js: {}, ts: {} },
            valid: [ 'value', { code: 'value', configs: [ 'ts' ] } ],
            invalid: []
        });
        const inferredResult = isEqualTo<Suite>()(definition.examples());
        scope.assert(types.equal<typeof inferredResult, true>());
        const inferredResult2 = isEqualTo<Suite>()(definition.properties());
        scope.assert(types.equal<typeof inferredResult2, true>());
        return scope.assert.collect();
    }),
    test('restricts configuration selections to declared names', function (scope) {
        const inferredResult3 = isAssignableTo<ConfigSelection<'js' | 'ts'>>()([ 'js' ] as const);
        scope.assert(types.equal<typeof inferredResult3, true>());
        const inferredResult4 = isAssignableTo<ConfigSelection<'js' | 'ts'>>()([ 'missing' ] as const);
        scope.assert(types.equal<typeof inferredResult4, false>());
        const inferredResult5 = isAssignableTo<ConfigSelection<'js' | 'ts'>>()([] as const);
        scope.assert(types.equal<typeof inferredResult5, false>());
        scope.assert(types.rejectsCall('argument-type'), function () {
            return defineRuleTests<'js'>({
                name: 'rule',
                rule,
                configs: { js: {} },
                valid: [ { code: 'value', configs: [ 'missing' ] } ],
                invalid: []
            });
        });
        return scope.assert.collect();
    })
]);
