import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { preferSemanticAssertions } from './prefer-semantic-assertions.ts';

function wrapInTest(statement: string): string {
    return `import { test } from '@overkill-dev/test';
test('status', ({ assert }) => {
    ${statement}
    return assert.collect();
});`;
}

const interpolation = '${';
const statusTemplate = `\`status ${interpolation}readStatus()}\``;

const reported = [
    { check: 'equal', statement: 'assert.true(Object.is(readStatus(), expected));' },
    { check: 'notEqual', statement: 'assert.false(Object["is"](readStatus(), expected));' },
    { check: 'equal', statement: 'assert.true(readStatus() === 200);' },
    { check: 'notEqual', statement: 'assert.true(readStatus() !== -200);' },
    { check: 'notEqual', statement: 'assert.false(readStatus() === 200);' },
    { check: 'equal', statement: 'const expected = "ready"; assert.false(readStatus() !== expected);' },
    { check: 'equal', statement: 'assert.true(readStatus() === Infinity);' },
    { check: 'equal', statement: 'assert.notEqual(readStatus() !== 200, true);' },
    { check: 'notEqual', statement: 'assert.equal(readStatus() === 200, false);' },
    { check: 'null', statement: 'assert.true(null === readStatus());' },
    { check: 'notNull', statement: 'assert.false(readStatus() === null);' },
    { check: 'notEqual', statement: 'assert.true(readStatus() !== undefined);' },
    { check: 'undefined', statement: 'assert.true(readStatus() === undefined);' },
    { check: 'undefined', statement: 'assert.false(readStatus() !== void 0);' },
    { check: 'greaterThan', statement: 'assert.true((readStatus() | 0) > 200);' },
    { check: 'lessThanOrEqual', statement: 'assert.false((readStatus() | 0) > 200);' },
    { check: 'greaterThanOrEqual', statement: 'const limit = -10; assert.true((readStatus() >>> 0) >= limit);' },
    { check: 'lessThan', statement: 'assert.true(-10 < (readStatus() | 0));' },
    { check: 'lessThanOrEqual', statement: 'assert.true((readStatus() >>> 0) <= 200);' },
    {
        check: 'includes',
        statement: `const status = ${statusTemplate}; assert.true(status.includes("ready"));`
    },
    { check: 'startsWith', statement: `assert.true(${statusTemplate}.startsWith("status"));` },
    { check: 'endsWith', statement: 'const suffix = "ready"; assert.true("status ready".endsWith(suffix));' },
    { check: 'match', statement: `const status = ${statusTemplate}; assert.true(/ready/gu.test(status));` },
    { check: 'notMatch', statement: 'assert.true(!/failed/u.test("ready"));' },
    { check: 'notMatch', statement: 'assert.false(/failed/u.test("ready"));' },
    { check: 'empty', statement: 'const statuses = []; assert.true(statuses.length === 0);' },
    { check: 'notEmpty', statement: `assert.true(0 !== ${statusTemplate}.length);` },
    { check: 'length', statement: 'assert.true([readStatus()].length === 1);' },
    { check: 'equal', statement: 'assert.true([readStatus()].length === -1);' },
    { check: 'number', statement: 'assert.true(Number.isFinite(readStatus()));' },
    { check: 'boolean', statement: 'assert.true(typeof readStatus() === "boolean");' },
    { check: 'function', statement: 'assert.equal("function" !== typeof readStatus(), false);' },
    { check: 'equal', statement: 'assert.true(readStatus() === 200, { message: "request status" });' },
    { check: 'equal', statement: 'const { true: check } = assert.annotated("status"); check(readStatus() === 200);' },
    { check: 'equal', statement: 'const check = assert.true.bind(null); check(readStatus() === 200);' },
    { check: 'equal', statement: 'let check = unrelated; check = assert.true; check(readStatus() === 200);' }
];

const accepted = [
    'assert.true(readStatus() === 0);',
    'assert.true(readStatus() === -0);',
    'assert.false(readStatus() !== NaN);',
    'assert.true(readStatus() === expected);',
    'assert.true(readStatus() == 200);',
    'const undefined = readStatus(); assert.true(readStatus() === undefined);',
    'assert.true(readStatus() === void record());',
    'assert.true(readStatus() > 0);',
    'assert.true(Infinity > 200);',
    'assert.false(NaN > 200);',
    'assert.true("200" > 100);',
    'const actual = readStatus(); if (Number.isFinite(actual)) { assert.true(actual > 0); }',
    'assert.true(readStatus().includes("ready"));',
    'assert.true(["ready"].includes("ready"));',
    'assert.true("ready".includes("ready", 1));',
    `assert.true("ready".includes(\`ready ${interpolation}record()}\`));`,
    'assert.true("ready".includes(readStatus()));',
    'assert.false("ready".includes("failed"));',
    'assert.true("ready".includes?.("ready"));',
    'assert.true(/ready/u.test(readStatus()));',
    'const pattern = /ready/gu; assert.true(pattern.test("ready"));',
    'const pattern = { test: () => true }; assert.true(pattern.test("ready"));',
    'RegExp.prototype.test = alternate; assert.true(/ready/u.test("ready"));',
    'globalThis.String.prototype.includes = alternate; assert.true("ready".includes("ready"));',
    'const collection = { length: 0 }; assert.true(collection.length === 0);',
    'assert.true(readStatus().length === 0);',
    'assert.false([readStatus()].length === 2 || readAgain());',
    'assert.true(typeof undeclared === "string");',
    'assert.true(typeof readStatus() === "number");',
    'assert.true(typeof readStatus() === "object");',
    'assert.true(readStatus() instanceof Status);',
    'assert.false(Number.isFinite(readStatus()));',
    'const Number = { isFinite: alternate }; assert.true(Number.isFinite(readStatus()));',
    'const Object = { is: alternate }; assert.true(Object.is(readStatus(), expected));',
    'Object.is = alternate; assert.true(Object.is(readStatus(), expected));',
    'globalThis.Object.is = alternate; assert.true(Object.is(readStatus(), expected));',
    'Object.is = alternate; assert.true(readStatus() === 200);',
    'assert.true(Object.is(...values));',
    'assert.true(Object.is(readStatus(), expected) && readAgain());',
    'assert.true(readStatus() === 200, { message: describe() });',
    'assert.true(readStatus() === 200, ...options);',
    'assert.true(...[readStatus() === 200]);',
    'assert?.true(readStatus() === 200);',
    'assert.true?.(readStatus() === 200);',
    'const check = assert.true.bind(null, false); check(readStatus() === 200);',
    'let check = assert.true; check = unrelated; check(readStatus() === 200);',
    'const check = assert.true; { const check = unrelated; check(readStatus() === 200); }',
    'assert.equal(readStatus(), 200);'
];

const ruleTests = await defineTypeScriptRuleTests({
    name: 'prefer-semantic-assertions',
    rule: preferSemanticAssertions,
    configs: {
        javascript: {},
        typescript: {
            languageOptions: { parser: 'typescript', parserOptions: { cwd: import.meta.dirname, project: 'syntax' } }
        }
    },
    defaultConfigs: [ 'javascript' ],
    valid: [
        ...accepted.map(wrapInTest),
        'const assert = { true() {} }; assert.true(readStatus() === 200);',
        {
            name: 'leaves typed numbers without a runtime finiteness proof alone',
            configs: [ 'typescript' ],
            filename: 'example.ts',
            code: wrapInTest('const status: number = readStatus(); assert.true(status > 200);')
        },
        {
            name: 'leaves ambient names inside typeof',
            configs: [ 'typescript' ],
            filename: 'example.ts',
            code: `declare const status: unknown;
${wrapInTest('assert.true(typeof status === "string");')}`
        },
        {
            name: 'leaves comparisons with erased constant initializers alone',
            configs: [ 'typescript' ],
            filename: 'example.ts',
            code: `declare const expectedStatus = 200;
${wrapInTest('assert.true(readStatus() === expectedStatus);')}`
        }
    ],
    invalid: [
        {
            name: 'recognizes a numeric operand in erased syntax',
            configs: [ 'typescript' ],
            filename: 'example.ts',
            code: wrapInTest('assert.true((readStatus() | 0) > (200 satisfies number));'),
            errors: [ { messageId: 'preferSemanticAssertion', data: { check: 'greaterThan' } } ]
        },
        ...reported.map(function buildRuleCase({ check, statement }) {
            return {
                code: wrapInTest(statement),
                errors: [ { messageId: 'preferSemanticAssertion', data: { check } } ]
            };
        }),
        {
            name: 'reports only the predicate',
            code: wrapInTest("const status = readStatus();\n    assert.true(typeof status === 'string');"),
            errors: [ {
                messageId: 'preferSemanticAssertion',
                data: { check: 'string' },
                line: 4,
                column: 17,
                endLine: 4,
                endColumn: 43
            } ]
        },
        {
            name: 'reports in a composite child',
            code: `import { defineCompositeAssertion as define } from '@overkill-dev/assert';
define({
    name: 'status',
    assert(check, status) {
        return check.group([check.annotated('value').true(status === 200)]);
    }
});`,
            errors: [ { messageId: 'preferSemanticAssertion', data: { check: 'equal' } } ]
        },
        {
            name: 'reports in a direct engine body',
            code: `import { createEngine } from '@overkill-dev/engine';
const engine = createEngine();
engine.createTestCase({
    body({ assert }) {
        assert.true(readStatus() === 200);
        return assert.collect();
    }
});`,
            errors: [ { messageId: 'preferSemanticAssertion', data: { check: 'equal' } } ]
        },
        {
            name: 'reports in a property trial',
            code: `import { gen, property } from '@overkill-dev/test/property';
property({
    title: 'status',
    generator: gen.constant(200),
    test(status, { assert }) {
        assert.true(status === 200);
        return assert.collect();
    }
});`,
            errors: [ { messageId: 'preferSemanticAssertion', data: { check: 'equal' } } ]
        }
    ]
});

export const testNode = ruleTests.examples();
