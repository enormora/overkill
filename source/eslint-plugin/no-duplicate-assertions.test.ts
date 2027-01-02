import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { noDuplicateAssertions } from './no-duplicate-assertions.ts';

function inTest(body: string): string {
    return `import { test } from '@overkill-dev/test';
test('checks a value', ({ assert, require }) => {
    const value = load();
    ${body}
});`;
}

function inComposite(body: string): string {
    return `import { defineCompositeAssertion as composite } from '@overkill-dev/assert';
composite({ name: 'duplicated check', assert(check, value) {
    ${body}
} });`;
}

const duplicate = { messageId: 'duplicateAssertion' };

const ruleTests = await defineTypeScriptRuleTests({
    name: 'no-duplicate-assertions',
    rule: noDuplicateAssertions,
    configs: { javascript: {} },
    defaultConfigs: [ 'javascript' ],
    valid: [
        ...[
            'assert.equal(value, 3); advance(); assert.equal(value, 3);',
            'assert.equal(value, 3), advance(), assert.equal(value, 3);',
            'assert.equal(value, 3); assert.equal(value, 4);',
            'assert.equal(value, 0); assert.equal(value, -0);',
            'assert.equal(value, 3); assert.notEqual(value, 3);',
            'assert.defined(value); require.defined(value);',
            'assert.equal(value, 3, { message: "first" }); assert.equal(value, 3, { message: "second" });',
            'assert.annotated("first").true(value); assert.annotated("second").true(value);',
            'assert.annotated("same", advance()).true(value); assert.annotated("same", advance()).true(value);',
            'assert.equal(read(), 3); assert.equal(read(), 3);',
            'assert.equal(value.status, 3); assert.equal(value.status, 3);',
            'const box = { get status() { return advance(); } }; assert.equal(box.status, 3); assert.equal(box.status, 3);',
            'assert.empty(value); assert.empty(value);',
            'assert.match(value, pattern); assert.match(value, pattern);',
            'assert.throws(operation, matcher); assert.throws(operation, matcher);',
            'assert.equal({}, value); assert.equal({}, value);',
            'let equal = assert.equal; equal = ordinary; equal(value, 3); equal(value, 3);',
            'if (value) { assert.equal(value, 3); } assert.equal(value, 3);',
            'const { equal } = ordinary; equal(value, 3); equal(value, 3);',
            'const alias = value; let changing = alias; changing = other; assert.equal(alias, 3); assert.equal(changing, 3);'
        ]
            .map(inTest),
        inComposite(
            'const first = check.equal(value, 3); next(); const second = check.equal(value, 3); return check.group([first, second]);'
        ),
        inComposite(
            'const children = [check.equal(value, 3), check.equal(value, 3)]; children.reverse(); return check.group(children);'
        ),
        inComposite('const first = check.equal(value, 3); return check.group([first, first]);'),
        inComposite('return check.group([check.equal(value, 3), check.group([check.equal(value, 3)])]);'),
        inComposite(
            'const first = check.equal(value, 3); const second = check.equal(value, 3); return check.group([second, first]);'
        )
    ],
    invalid: [
        ...[
            'assert.equal(value, 3), assert.equal(value, 3);',
            'const alias = value; const { equal } = assert; equal(alias, 3); assert.equal(value, 3);',
            'const box = { value }; assert.equal(box.value, 3); assert.equal(box["value"], 3);',
            'require.defined(value); require.defined(value);',
            'require.equal(value, 3); require.equal(value, 3);',
            'assert.annotated("detail").true(value); assert.true(value, { message: "detail" });',
            'const checks = assert.annotated("same"); checks.defined(value); checks.defined(value);',
            'assert.deepEqual({ count: 3 }, { count: 3 }); assert.deepEqual({ count: 3 }, { count: 3 });',
            'assert.match(value, /word/g); assert.match(value, /word/g);'
        ]
            .map(function reportDuplicate(body) {
                return { code: inTest(body), errors: [ duplicate ] };
            }),
        ...[
            'return check.group([check.equal(value, 3), check.equal(value, 3)]);',
            'const first = check.equal(value, 3); const second = check.equal(value, 3); return check.group([first, second]);',
            'const { group } = check; const first = check.equal(value, 3), second = check.equal(value, 3); return group([first, second]);',
            'const children = [check.equal(value, 3), check.equal(value, 3)]; return check.group(children);',
            'return check.group([check.annotated("same").defined(value), check.annotated("same").defined(value)]);'
        ]
            .map(function reportGroupedDuplicate(body) {
                return { code: inComposite(body), errors: [ duplicate ] };
            }),
        {
            code: `import { createEngine } from '@overkill-dev/engine';
const engine = createEngine();
engine.createPropertyTestCase({
    body(scope) {
        return scope.forall(generator, (value, { assert }) => {
            assert.equal(value, 3);
            assert.equal(value, 3);
            return assert.collect();
        });
    }
});`,
            errors: [ { ...duplicate, line: 7, column: 13 } ]
        },
        {
            code: inTest('assert.defined(value); assert.defined(value); assert.defined(value);'),
            errors: [ duplicate, duplicate ]
        },
        {
            code: inTest('assert.equal(value, 3);\n    assert.equal(value, 3);'),
            errors: [ { messageId: 'duplicateAssertion', line: 5, column: 5 } ]
        }
    ]
});

export const testNode = ruleTests.examples();
