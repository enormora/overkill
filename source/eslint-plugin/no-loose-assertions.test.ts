import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { noLooseAssertions } from './no-loose-assertions.ts';

function wrapInTest(statement: string): string {
    return `import { test } from '@overkill-dev/test';
test('status', async ({ assert }) => {
    ${statement}
    return assert.collect();
});`;
}

const accepted = [
    'assert.equal(readStatus(), "ready");',
    'assert.partialDeepEqual(readResult(), { status: "ready" });',
    'assert.arrayContainsPartial(readUsers(), { id: "first" });',
    'assert.membersPartialDeepEqual(readUsers(), [ { id: "first" } ]);',
    'assert.true(readEvents().includes("closed"));',
    'assert.true(["ready"].includes(readStatus()));',
    'assert.true(readUsers().some((user) => user.name.startsWith("A")));',
    'assert.true(schema.test(readStatus()));',
    'assert.true(isReady());',
    'assert.throws(parse, { message: "invalid input" });',
    'assert.throws(parse, { type: SyntaxError, cause: { code: "ENOENT" } });',
    'assert.throws(parse, matcher);',
    'const pattern = /ready/u; assert.deepEqual(readPattern(), pattern);'
];

const reported = [
    'assert.includes(readStatus(), "ready");',
    'assert.startsWith(readStatus(), "ready");',
    'assert.endsWith(readStatus(), "ready");',
    'assert.match(readStatus(), /ready/u);',
    'assert.notMatch(readStatus(), /failed/u);',
    'assert.annotated("status").includes(readStatus(), "ready");',
    'const { match: check } = assert; check(readStatus(), /ready/u);',
    'assert.true(readStatus().startsWith("ready"));',
    'assert.true(result?.message.endsWith("ready"));',
    'assert.false(!readStatus().startsWith("ready"));',
    'const status = "ready now"; assert.true(status.includes("ready"));',
    'assert.true(/ready/u.test(readStatus()));',
    'const pattern = new RegExp("ready", "u"); assert.false(pattern.test(readStatus()));',
    'assert.throws(parse, { message: /invalid/u });',
    'assert.throws(parse, { type: SyntaxError, message: RegExp("invalid") });',
    'await assert.rejects(load, { message: "failed", cause: { message: /denied/u } });',
    'const matcher = { message: /invalid/u }; assert.throws(parse, matcher);'
];

const ruleTests = await defineTypeScriptRuleTests({
    name: 'no-loose-assertions',
    rule: noLooseAssertions,
    configs: {
        javascript: {},
        typescript: {
            languageOptions: {
                parser: 'typescript',
                parserOptions: {
                    cwd: import.meta.dirname,
                    project: {
                        configPath: 'tsconfig.json',
                        files: { 'tsconfig.json': '{"include":["*.ts"]}', 'consumer.ts': '' }
                    }
                }
            }
        }
    },
    defaultConfigs: [ 'javascript' ],
    valid: [
        ...accepted.map(wrapInTest),
        'const assert = { includes() {} }; assert.includes(readStatus(), "ready");',
        {
            name: 'accepts a typed array membership check',
            configs: [ 'typescript' ],
            filename: 'consumer.ts',
            code: `declare const events: readonly string[];
${wrapInTest('assert.true(events.includes("closed"));')}`
        },
        {
            name: 'accepts a membership check of a value without a known type',
            configs: [ 'typescript' ],
            filename: 'consumer.ts',
            code: `declare const events: any;
${wrapInTest('assert.true(events.includes("closed"));')}`
        },
        {
            name: 'accepts a prefix method of another type',
            configs: [ 'typescript' ],
            filename: 'consumer.ts',
            code: `declare const path: { startsWith(root: string): boolean };
${wrapInTest('assert.true(path.startsWith("root"));')}`
        }
    ],
    invalid: [
        ...reported.map(function buildRuleCase(statement) {
            return { code: wrapInTest(statement), errors: [ { messageId: 'looseAssertion' as const } ] };
        }),
        {
            name: 'reports a part of a typed string',
            configs: [ 'typescript' ],
            filename: 'consumer.ts',
            code: `declare const result: { readonly message: string } | undefined;
${wrapInTest('assert.true(result?.message.includes("ready"));')}`,
            errors: [ { messageId: 'looseAssertion' } ]
        },
        {
            name: 'reports only the pattern of an error matcher',
            code: wrapInTest('assert.throws(parse, { message: /invalid/u });'),
            errors: [ { messageId: 'looseAssertion', line: 3, column: 37, endLine: 3, endColumn: 47 } ]
        },
        {
            name: 'recognizes a composite check builder',
            code: `import { defineCompositeAssertion } from '@overkill-dev/assert';
defineCompositeAssertion({
    name: 'ready',
    assert(check, status) {
        return check.includes(status, 'ready');
    }
});`,
            errors: [ { messageId: 'looseAssertion' } ]
        }
    ]
});

export const testNode = ruleTests.examples();
