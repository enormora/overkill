import assert from 'node:assert/strict';
import type { RuleTester } from 'eslint';
import { defineTypeScriptRuleTests, type TypeScriptRuleDefinition } from '@overkill-dev/eslint-test';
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

function expectOperand(lines: readonly string[], line: number, operand: string): RuleTester.TestCaseError {
    const text = lines[line - 1];
    assert.ok(text !== undefined);
    const offset = text.indexOf(operand);
    assert.ok(offset !== -1);
    const column = offset + 1;
    return {
        messageId: 'constantActual',
        line,
        column,
        endLine: line,
        endColumn: column + operand.length,
        suggestions: 0
    };
}

const methods = [
    [ 'equal', '200' ],
    [ 'notEqual', 'null' ],
    [ 'deepEqual', '{ ok: true }' ],
    [ 'notDeepEqual', '[1, { ok: false }]' ],
    [ 'partialDeepEqual', '{ status: 200 }' ],
    [ 'arrayContainsPartial', '[{ id: 1 }]' ],
    [ 'membersPartialDeepEqual', '[1]' ],
    [ 'greaterThan', '-1' ],
    [ 'greaterThanOrEqual', '0' ],
    [ 'lessThan', '9' ],
    [ 'lessThanOrEqual', '10' ],
    [ 'includes', '"fixed input"' ],
    [ 'startsWith', '"prefix"' ],
    [ 'endsWith', '"suffix"' ],
    [ 'match', '""' ],
    [ 'notMatch', '/pattern/' ],
    [ 'length', '[]' ],
    [ 'hasProperty', '{}' ],
    [ 'instanceOf', '42' ]
] as const;
const methodSource = [
    "import { test as scenario } from '@overkill-dev/test';",
    "scenario('checks', ({ assert }, observed) => {",
    ...methods.map(function writeCall([ name, actual ]) {
        return `    assert.${name}(${actual}, observed);`;
    }),
    '});'
];
const methodErrors = methods.map(function expectMethod([ check, operand ], index) {
    return { ...expectOperand(methodSource, index + 3, operand), data: { check } };
});

function buildTypedCase(
    name: string,
    lines: readonly string[],
    operands: readonly (readonly [line: number, operand: string])[]
): TypeScriptRuleDefinition<'typescript'>['invalid'][number] {
    return {
        name,
        configs: [ 'typescript' ],
        filename: 'example.ts',
        code: lines.join('\n'),
        output: null,
        errors: operands.map(function expectDiagnostic([ line, operand ]) {
            return expectOperand(lines, line, operand);
        })
    };
}

const template = [ '`$', '{200} OK`' ].join('');
const constantCase = buildTypedCase('folds source expressions and resolves lexical constants', [
    "import { test } from '@overkill-dev/test';",
    "import { expectation } from './values.js';",
    'const seconds = 60;',
    'const duration = seconds * 1000;',
    'const named = { status: 200 };',
    'const early = late;',
    'const late = 9;',
    "test('constants', ({ assert }, seconds) => {",
    '    assert.equal(duration, seconds);',
    '    assert.equal((80 as number) + 1, expectation);',
    `    assert.equal(${template}, remote.status);`,
    '    assert.equal(undefined, observed());',
    '    assert.equal(NaN, observed());',
    '    assert.equal(Infinity, observed());',
    '    assert.equal((1 < 2 && true) ? 3 : 4, observed());',
    '    { const undefined = observed(); assert.equal(undefined, observed()); }',
    '    assert.deepEqual({ duration }, observed());',
    '    assert.deepEqual({ status: 200 }, named);',
    '    assert.equal(200, seconds + 1);',
    '    assert.equal(duration, 60_000);',
    '    assert.equal(observed(), 200);',
    '    assert.equal(observed(), seconds);',
    '    assert.equal(early, observed());',
    '    assert.equal(void observed(), seconds);',
    '    assert.equal((1n + 1), seconds);',
    '    const dynamic = observed(); assert.equal(dynamic, seconds);',
    '    let mutable = 200; mutable = observed(); assert.equal(mutable, seconds);',
    '    assert.deepEqual(named, observed());',
    '    assert.deepEqual({ get status() { return 200; } }, observed());',
    '    assert.deepEqual({ ["status"]: 200 }, observed());',
    '    assert.deepEqual({ ...named }, observed());',
    '    assert.deepEqual([ ...named ], observed());',
    '    assert.match("OK", /OK/);',
    '});'
], [
    [ 9, 'duration' ],
    [ 10, '(80 as number) + 1' ],
    [ 11, template ],
    [ 12, 'undefined' ],
    [ 13, 'NaN' ],
    [ 14, 'Infinity' ],
    [ 15, '(1 < 2 && true) ? 3 : 4' ],
    [ 17, '{ duration }' ],
    [ 18, '{ status: 200 }' ],
    [ 19, '200' ]
]);

const bindingCase = buildTypedCase('requires a proven assertion method and two direct operands', [
    "import { defineCompositeAssertion as composite, defineNarrowingCompositeAssertion as narrowing } from '@overkill-dev/assert';",
    "import { createEngine } from '@overkill-dev/engine';",
    "import { test, table, defineParameterizedTestBody } from '@overkill-dev/test';",
    "import { throwingTest } from '@overkill-dev/test/compatibility';",
    "import { withResource } from '@overkill-dev/test/resources';",
    'const body = ({ assert }, data) => assert.equal(200, data);',
    "test('resource', withResource(resource, body));",
    "throwingTest('throws', body);",
    'table({ test: body });',
    'defineParameterizedTestBody(({ assert }, value) => assert.equal(201, value));',
    'createEngine().createPropertyTestCase({ body(scope) {',
    '    return scope.forall(generator, (data, trial) => trial.assert.equal(202, data));',
    '} });',
    'const checkBody = (check, data) => check.group([check.annotated("check").deepEqual({}, data)]);',
    'const reference = composite({ name: "composite", assert: checkBody, formatSummary: format });',
    'narrowing({ narrows: (check, data) => check.equal(200, data) });',
    "test('aliases', ({ assert, require }, data) => {",
    '    require.annotated("property").hasProperty({}, data);',
    '    require.instanceOf(null, data);',
    '    const { equal: original } = assert.annotated("alias");',
    '    let equal = original; equal(203, data);',
    '    equal = other; equal(204, data);',
    '    const bound = original.bind(null); bound(207, data);',
    '    const prebound = original.bind(null, data); prebound(208, data);',
    '    if (replace) assert.equal = other;',
    '    assert.equal(205, data);',
    '    original(206, data);',
    '    { const assert = application; assert.equal(209, data); }',
    '    original(210); original(...items, data); original(211, ...items);',
    '    assert.between(1, data, 10); assert.true(true);',
    '    assert.throws({}, data); assert.rejects({}, data);',
    '    assert(reference, 212);',
    '    require.equal(213, data);',
    '});'
], [
    [ 6, '200' ],
    [ 10, '201' ],
    [ 12, '202' ],
    [ 14, '{}' ],
    [ 18, '{}' ],
    [ 19, 'null' ],
    [ 21, '203' ],
    [ 23, '207' ],
    [ 27, '206' ]
]);

const ruleTests = await defineTypeScriptRuleTests({
    name: 'no-constant-actual-assert',
    rule: noConstantActualAssert,
    configs: {
        javascript: {},
        typescript: {
            languageOptions: {
                parser: 'typescript',
                parserOptions: {
                    cwd: import.meta.dirname,
                    project: {
                        configPath: 'tsconfig.json',
                        files: { 'tsconfig.json': '{"files":["example.ts"]}', 'example.ts': '' }
                    }
                }
            }
        }
    },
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
        {
            name: 'reports every built-in comparison on the actual operand',
            code: methodSource.join('\n'),
            output: null,
            errors: methodErrors
        },
        constantCase,
        bindingCase,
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
});

export const testNode = ruleTests.examples();
