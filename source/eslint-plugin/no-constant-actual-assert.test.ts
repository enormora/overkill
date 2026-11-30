import { defineRuleTests } from '@overkill-dev/eslint-test';
import * as parser from '@typescript-eslint/parser';
import { noConstantActualAssert } from './no-constant-actual-assert.ts';

function wrapInTest(statement: string): string {
    return [
        "import { test } from '@overkill-dev/test';",
        "test('example', ({ assert }, observed) => {",
        `    ${statement}`,
        '});'
    ]
        .join('\n');
}

const fixedActual = [
    { name: 'reports a numeric literal', actual: '200', expected: 'observed' },
    { name: 'reports a folded expression', actual: '20 * 10', expected: 'observed' },
    { name: 'reports fresh nested data', actual: '{ status: [200] }', expected: 'observed' },
    { name: 'reports against an opaque read', actual: '200', expected: 'response.status' },
    { name: 'reports against an opaque call', actual: '200', expected: 'status()' }
];

export const testNode = defineRuleTests({
    name: 'no-constant-actual-assert',
    rule: noConstantActualAssert,
    configs: { javascript: {}, typescript: { languageOptions: { parser } } },
    defaultConfigs: [ 'javascript' ],
    valid: [
        { name: 'accepts a fixed expectation', code: wrapInTest('assert.equal(observed, 200);') },
        { name: 'accepts two fixed operands', code: wrapInTest('assert.equal(20 * 10, 200);') },
        { name: 'accepts two unknown operands', code: wrapInTest('assert.equal(observed, status());') },
        {
            name: 'does not classify a const call result as fixed',
            code: wrapInTest(
                'const actual = status(); assert.equal(actual, observed);'
            )
        },
        {
            name: 'does not classify a mutable object as fixed',
            code: wrapInTest(
                'const actual = { status: 200 }; actual.status = observed; assert.deepEqual(actual, response);'
            )
        },
        {
            name: 'respects a shadowed constant global',
            code: wrapInTest(
                'const NaN = observed; assert.equal(NaN, status());'
            )
        },
        { name: 'ignores a spread in the expected position', code: wrapInTest('assert.equal(200, ...operands);') },
        { name: 'ignores a custom reference call', code: wrapInTest('assert(reference, 200, observed);') },
        { name: 'ignores a lookalike outside an Overkill body', code: 'application.assert.equal(200, observed);' },
        {
            name: 'preserves a constant alias shadowed at the use site',
            code: [
                "import { test } from '@overkill-dev/test';",
                'const status = 200;',
                'const expected = status;',
                "test('example', ({ assert }, status) => assert.equal(200, expected));"
            ]
                .join('\n')
        }
    ],
    invalid: [
        ...fixedActual.map(function ({ name, actual, expected }) {
            const actualColumn = 18;
            return {
                name,
                code: wrapInTest(`assert.equal(${actual}, ${expected});`),
                output: null,
                errors: [ {
                    messageId: 'constantActual',
                    data: { check: 'equal' },
                    line: 3,
                    column: actualColumn,
                    endLine: 3,
                    endColumn: actualColumn + actual.length,
                    suggestions: 0
                } ]
            };
        }),
        {
            name: 'reports an annotated require method through an extracted alias',
            code: [
                "import { test } from '@overkill-dev/test';",
                "test('example', ({ require }, key) => {",
                "    const { hasProperty } = require.annotated('fixture');",
                '    hasProperty({}, key);',
                '});'
            ]
                .join('\n'),
            output: null,
            errors: [ { messageId: 'constantActual', data: { check: 'hasProperty' }, line: 4, column: 17 } ]
        },
        {
            name: 'reports a TypeScript assertion over a fixed literal',
            configs: [ 'typescript' ],
            filename: 'example.ts',
            code: wrapInTest('assert.equal(200 as number, observed);'),
            output: null,
            errors: [ { messageId: 'constantActual', data: { check: 'equal' }, line: 3, column: 18, endColumn: 31 } ]
        }
    ]
})
    .examples();
