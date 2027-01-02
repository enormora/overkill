import { suite, test } from '@overkill-dev/test';
import { TSESLint } from '@typescript-eslint/utils';
import { overkillPlugin } from '../../packages/eslint-plugin/eslint-plugin.entry-point.ts';
import { eslintTypeScriptParser as parser } from '../../test-support/eslint-typescript-parser.ts';

const fixture = `
import { test } from '@overkill-dev/test';
const log = [];
export const testNode = test('case', (scope) => {
    log.push('entry');
    register(scope);
    const total = read();
    scope.assert.equal(total, 2);
    scope.assert.equal(total, 2);
    const count = read();
    scope.assert.equal(count, count);
    if (count > 1) {
        scope.assert.equal(count, 3);
    }
    return scope.assert.collect();
});
`;

const expectedFindings = [
    [ 5, 'overkill/no-shared-mutable-test-state' ],
    [ 6, 'overkill/no-scope-escape' ],
    [ 9, 'overkill/no-duplicate-assertions' ],
    [ 11, 'overkill/no-self-comparison' ],
    [ 13, 'overkill/no-conditional-assertions' ]
];

const rules: TSESLint.FlatConfig.Rules = {
    'overkill/no-conditional-assertions': 'error',
    'overkill/no-duplicate-assertions': 'error',
    'overkill/no-scope-escape': 'error',
    'overkill/no-self-comparison': 'error',
    'overkill/no-shared-mutable-test-state': 'error'
};

const interruptedTraversal: TSESLint.RuleModule<never> = {
    meta: { type: 'problem', messages: {}, schema: [] },
    create() {
        return {
            IfStatement() {
                throw new Error('interrupted traversal');
            }
        };
    }
};

function lintConfig(enabled: TSESLint.FlatConfig.Rules): TSESLint.FlatConfig.Config {
    return {
        files: [ '**/*.ts' ],
        languageOptions: { parser },
        plugins: { overkill: overkillPlugin, fixture: { rules: { interrupted: interruptedTraversal } } },
        rules: enabled
    };
}

type Finding = readonly [line: number, rule: string | null];

function lint(
    linter: TSESLint.Linter,
    source: Readonly<TSESLint.SourceCode> | string,
    enabled: TSESLint.FlatConfig.Rules
): readonly Finding[] {
    const messages = linter.verify(source, [ lintConfig(enabled) ], { filename: 'fixture.ts' });
    return messages.map(function (message) {
        return [ message.line, message.ruleId ];
    });
}

export const testNode = suite('analysis shared between ESLint rules', [
    test('reports the findings of every rule', function (scope) {
        scope.assert.deepEqual(lint(new TSESLint.Linter(), fixture, rules), expectedFindings);
        return scope.assert.collect();
    }),
    test('reports the findings of a rule that runs alone', function (scope) {
        const findings = lint(new TSESLint.Linter(), fixture, { 'overkill/no-scope-escape': 'error' });
        scope.assert.deepEqual(findings, [ [ 6, 'overkill/no-scope-escape' ] ]);
        return scope.assert.collect();
    }),
    test('reports the same findings when one source is linted again', function (scope) {
        const linter = new TSESLint.Linter();
        lint(linter, fixture, rules);
        scope.assert.deepEqual(lint(linter, linter.getSourceCode(), rules), expectedFindings);
        return scope.assert.collect();
    }),
    test('reports every finding after an interrupted traversal of the same source', function (scope) {
        const linter = new TSESLint.Linter();
        scope.assert.throws(function interruptTraversal() {
            lint(linter, fixture, { ...rules, 'fixture/interrupted': 'error' });
        }, { message: /interrupted traversal/u });
        scope.assert.deepEqual(lint(linter, linter.getSourceCode(), rules), expectedFindings);
        return scope.assert.collect();
    })
]);
