import { test } from '@overkill-dev/test';
import { defineRuleTests } from '../packages/eslint-test/eslint-test.entry-point.ts';

export const testNode = test('rejects custom rule parsers in shared configurations and cases', function (scope) {
    const languageOptions = {
        parser: {
            parse() {
                throw new Error('Unexpected parser invocation.');
            }
        }
    };
    const definition = {
        name: 'custom parser',
        rule: {
            create() {
                return {};
            }
        },
        configs: {},
        valid: [],
        invalid: []
    };
    scope.assert.throws(function rejectConfig() {
        Reflect.apply(defineRuleTests, undefined, [ { ...definition, configs: { custom: { languageOptions } } } ]);
    }, { message: 'Rule tests use the default ESLint parser or the TypeScript parser selector.' });
    scope.assert.throws(function rejectCase() {
        Reflect.apply(defineRuleTests, undefined, [ { ...definition, valid: [ { code: '1;', languageOptions } ] } ]);
    }, { message: 'Rule tests use the default ESLint parser or the TypeScript parser selector.' });
    scope.assert.throws(function rejectTypeScriptSelector() {
        Reflect.apply(defineRuleTests, undefined, [ {
            ...definition,
            languageOptions: { parser: 'typescript', parserOptions: { cwd: import.meta.dirname, project: 'syntax' } }
        } ]);
    }, { message: 'Use await defineTypeScriptRuleTests when selecting the TypeScript parser.' });
    return scope.assert.collect();
});
