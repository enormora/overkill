import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { noConstantActualAssert } from './no-constant-actual-assert.ts';

function wrapInTest(statement: string): string {
    return `import { test } from '@overkill-dev/test';
test('example', ({ assert, require }) => {
    ${statement}
    return assert.collect();
});`;
}

const reportedAssertions = [
    { expectedCheck: 'equal', code: 'assert.equal(20 * 10, Number("200"));' },
    { expectedCheck: 'equal', code: 'assert.equal(200, { status: 200 }.status);' },
    { expectedCheck: 'notEqual', code: 'assert.notEqual(null, JSON.parse("null"));' },
    { expectedCheck: 'deepEqual', code: 'assert.deepEqual({ status: [200] }, JSON.parse("{}"));' },
    { expectedCheck: 'notDeepEqual', code: 'assert.notDeepEqual([1, { ok: false }], JSON.parse("[]"));' },
    { expectedCheck: 'partialDeepEqual', code: 'assert.partialDeepEqual({ status: 200 }, JSON.parse("{}"));' },
    { expectedCheck: 'arrayContainsPartial', code: 'assert.arrayContainsPartial([{ id: 1 }], JSON.parse("{}"));' },
    { expectedCheck: 'membersPartialDeepEqual', code: 'assert.membersPartialDeepEqual([1], JSON.parse("[]"));' },
    { expectedCheck: 'greaterThan', code: 'assert.greaterThan(-1, Number("0"));' },
    { expectedCheck: 'greaterThanOrEqual', code: 'assert.greaterThanOrEqual(0, Number("0"));' },
    { expectedCheck: 'lessThan', code: 'assert.lessThan(9, Number("10"));' },
    { expectedCheck: 'lessThanOrEqual', code: 'assert.lessThanOrEqual(10, Number("10"));' },
    { expectedCheck: 'includes', code: 'assert.includes("fixed input", String("input"));' },
    { expectedCheck: 'startsWith', code: 'assert.startsWith("prefix", String("pre"));' },
    { expectedCheck: 'endsWith', code: 'assert.endsWith("suffix", String("fix"));' },
    { expectedCheck: 'match', code: 'assert.match("", new RegExp("pattern"));' },
    { expectedCheck: 'notMatch', code: 'assert.notMatch("fixed", new RegExp("pattern"));' },
    { expectedCheck: 'equal', code: 'assert.equal(/pattern/, new RegExp("pattern"));' },
    { expectedCheck: 'length', code: 'assert.length([], Number("0"));' },
    { expectedCheck: 'hasProperty', code: 'assert.hasProperty({}, String("key"));' },
    { expectedCheck: 'instanceOf', code: 'assert.instanceOf(42, Number);' },
    { expectedCheck: 'equal', code: 'assert.equal(undefined, JSON.parse("null"));' },
    { expectedCheck: 'equal', code: 'assert.equal(NaN, Number("200"));' },
    { expectedCheck: 'equal', code: 'assert.equal(Infinity, Number("200"));' },
    { expectedCheck: 'equal', code: 'assert.equal(1 < 2, Boolean(0));' },
    { expectedCheck: 'equal', code: 'assert.equal(true && false, Boolean(0));' },
    { expectedCheck: 'equal', code: 'assert.equal(true ? 3 : 4, Number("200"));' },
    {
        expectedCheck: 'equal',
        code: `assert.equal(
        \`\${200} OK\`,
        String('200 OK')
    );`
    },
    {
        expectedCheck: 'equal',
        code: 'const seconds = 60; const duration = seconds * 1000; assert.equal(duration, Number("0"));'
    },
    { expectedCheck: 'deepEqual', code: 'const duration = 60_000; assert.deepEqual({ duration }, JSON.parse("{}"));' },
    { expectedCheck: 'deepEqual', code: 'const named = { status: 200 }; assert.deepEqual({ status: 200 }, named);' },
    { expectedCheck: 'equal', code: 'const status = Number("200"); assert.equal(200, status + 1);' },
    {
        expectedCheck: 'hasProperty',
        code: 'const { hasProperty } = require.annotated("fixture"); hasProperty({}, String("key"));'
    },
    { expectedCheck: 'instanceOf', code: 'require.instanceOf(null, Number);' },
    { expectedCheck: 'equal', code: 'require.equal(200, Number("200"));' },
    { expectedCheck: 'equal', code: 'const { equal } = assert.annotated("fixture"); equal(200, Number("200"));' },
    { expectedCheck: 'equal', code: 'const equal = assert.equal.bind(null); equal(200, Number("200"));' }
];

const acceptedAssertions = [
    'assert.equal(Number("200"), 200);',
    'assert.equal(20 * 10, 200);',
    'assert.equal(Number("200"), Number("200"));',
    'const actual = Number("200"); assert.equal(actual, Number("200"));',
    'let actual = 200; actual = Number("200"); assert.equal(actual, Number("200"));',
    'const actual = { status: 200 }; actual.status = Number("200"); assert.deepEqual(actual, JSON.parse("{}"));',
    'const NaN = Number("200"); assert.equal(NaN, Number("200"));',
    'const undefined = Number("200"); assert.equal(undefined, Number("200"));',
    'assert.equal(200, ...[Number("200")]);',
    'assert.equal(...[200], Number("200"));',
    'assert.true(true);',
    'assert.throws(() => { throw new Error("error"); }, Error);',
    'assert.rejects(Promise.reject(new Error("error")), Error);',
    'assert.between(1, Number("5"), 10);',
    'const equal = assert.equal.bind(null, Number("200")); equal(200);',
    'let equal = assert.equal; equal = () => {}; equal(200, Number("200"));',
    'assert.deepEqual({ get status() { return 200; } }, JSON.parse("{}"));',
    'assert.deepEqual({ ["status"]: 200 }, JSON.parse("{}"));',
    'assert.deepEqual({ ...{ status: 200 } }, JSON.parse("{}"));',
    'assert.deepEqual([...[]], JSON.parse("[]"));',
    'assert.equal(void Number("200"), JSON.parse("null"));',
    'assert.match("OK", /OK/);'
];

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
                        files: {
                            'tsconfig.json': '{"files":["example.ts","values.ts"]}',
                            'example.ts': '',
                            'values.ts': 'export const status = 200;'
                        }
                    }
                }
            }
        }
    },
    defaultConfigs: [ 'javascript' ],
    valid: [
        ...acceptedAssertions.map(wrapInTest),
        'const assert = { equal() {} }; assert.equal(200, Number("200"));',
        `import { test } from '@overkill-dev/test';
const status = 200;
const expected = status;
test('shadowed alias', ({ assert }) => {
    const status = Number('201');
    assert.equal(200, expected);
    return assert.collect();
});`,
        `import { test } from '@overkill-dev/test';
test('later declaration', ({ assert }) => {
    assert.equal(status, Number('200'));
    return assert.collect();
});
const status = 200;`
    ],
    invalid: [
        ...reportedAssertions.map(function buildRuleCase({ expectedCheck, code }) {
            return {
                code: wrapInTest(code),
                errors: [ { messageId: 'constantActual', data: { check: expectedCheck } } ]
            };
        }),
        {
            name: 'reports only the actual operand',
            code: wrapInTest('assert.equal(200, Number("200"));'),
            errors: [ { messageId: 'constantActual', line: 3, column: 18, endLine: 3, endColumn: 21 } ]
        },
        {
            name: 'reports the full TypeScript assertion over a fixed literal',
            configs: [ 'typescript' ],
            filename: 'example.ts',
            code: wrapInTest('assert.equal(200 as number, Number("200"));'),
            errors: [ { messageId: 'constantActual', line: 3, column: 18, endLine: 3, endColumn: 31 } ]
        },
        {
            name: 'folds a TypeScript assertion inside a binary expression against an opaque import',
            configs: [ 'typescript' ],
            filename: 'example.ts',
            code: `import { status } from './values.js';
${wrapInTest('assert.equal((80 as number) + 1, status);')}`,
            errors: [ { messageId: 'constantActual', data: { check: 'equal' } } ]
        },
        {
            name: 'reports inside a table body',
            code: `import { table } from '@overkill-dev/test';
table({
    title: 'statuses',
    cases: [200, 201],
    test({ assert, parameters }) {
        assert.equal(200, parameters);
        return assert.collect();
    }
});`,
            errors: [ { messageId: 'constantActual', data: { check: 'equal' } } ]
        },
        {
            name: 'reports inside a reusable parameterized body',
            code: `import { defineParameterizedTestBody } from '@overkill-dev/test';
defineParameterizedTestBody(({ assert }, status) => {
    assert.equal(200, status);
    return assert.collect();
});`,
            errors: [ { messageId: 'constantActual', data: { check: 'equal' } } ]
        },
        {
            name: 'reports inside a throwing test body',
            code: `import { throwingTest } from '@overkill-dev/test/compatibility';
throwingTest('status', ({ assert }) => {
    assert.equal(200, Number('200'));
});`,
            errors: [ { messageId: 'constantActual', data: { check: 'equal' } } ]
        },
        {
            name: 'reports inside a resource-wrapped body',
            code: `import { test } from '@overkill-dev/test';
import { createTemporaryDirectoryResource, withResource } from '@overkill-dev/test/resources';
const scratch = createTemporaryDirectoryResource('scratch');
test('path', withResource(scratch, ({ assert, resources }) => {
    assert.startsWith('/tmp', resources.scratch.path);
    return assert.collect();
}));`,
            errors: [ { messageId: 'constantActual', data: { check: 'startsWith' } } ]
        },
        {
            name: 'reports inside a property trial',
            code: `import { gen, property } from '@overkill-dev/test/property';
property({
    title: 'statuses',
    generator: gen.constant(200),
    test(status, { assert }) {
        assert.equal(200, status);
        return assert.collect();
    }
});`,
            errors: [ { messageId: 'constantActual', data: { check: 'equal' } } ]
        },
        {
            name: 'reports inside a composite assertion builder',
            code: `import { defineCompositeAssertion } from '@overkill-dev/assert';
defineCompositeAssertion({
    name: 'body',
    assert(check, body) {
        return check.group([check.annotated('body').deepEqual({}, body)]);
    }
});`,
            errors: [ { messageId: 'constantActual', data: { check: 'deepEqual' } } ]
        }
    ]
});

export const testNode = ruleTests.examples();
