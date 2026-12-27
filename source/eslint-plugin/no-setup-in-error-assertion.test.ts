import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { noSetupInErrorAssertion } from './no-setup-in-error-assertion.ts';

function wrapInTest(statement: string): string {
    return `import { test } from '@overkill-dev/test';
test('parses input', ({ assert }) => {
    ${statement}
    return assert.collect();
});`;
}

const matcher = '{ message: "invalid input" }';

const ruleTests = await defineTypeScriptRuleTests({
    name: 'no-setup-in-error-assertion',
    rule: noSetupInErrorAssertion,
    configs: { javascript: {} },
    defaultConfigs: [ 'javascript' ],
    valid: [
        `const assert = { throws() {} }; assert.throws(() => { prepare(); parse(); }, ${matcher});`,
        ...[
            `assert.throws(() => parse(load()), ${matcher});`,
            `assert.throws(() => loader().parser.parse(input), ${matcher});`,
            `assert.throws(() => { const input = 'bad'; return parse(input); }, ${matcher});`,
            `assert.throws(() => { const result = parse(input); return result; }, ${matcher});`,
            `assert.throws(() => { if (flag) return first(); return second(); }, ${matcher});`,
            `assert.throws(() => { return parse(); prepare(); }, ${matcher});`,
            `assert.throws(() => register(() => { prepare(); parse(); }), ${matcher});`,
            `assert.throws(() => { throw new Error('invalid input'); }, ${matcher});`,
            `assert.rejects(async () => { const pending = parse(input); await pending; }, ${matcher});`,
            `assert.rejects(async () => { const first = parse(); const last = first; await last; }, ${matcher});`,
            `assert.throws(importedCallback, ${matcher});`,
            `let check = assert.throws; check = other; check(() => { prepare(); parse(); }, ${matcher});`,
            `const check = assert.throws.bind(null, actual); check(() => { prepare(); parse(); }, ${matcher});`,
            `function run(assert) { assert.throws(() => { prepare(); parse(); }, ${matcher}); }\nrun(other);`
        ]
            .map(wrapInTest)
    ],
    invalid: [
        ...[
            `assert.throws(() => { const input = load(); return parse(input); }, ${matcher});`,
            `assert.throws(() => parse((prepare(), input)), ${matcher});`,
            `assert.throws(() => (prepare(), parse()), ${matcher});`,
            `assert.throws(() => { if (flag) prepare(); return parse(); }, ${matcher});`,
            `assert.throws(() => { options.mode = 'invalid'; return parse(options); }, ${matcher});`,
            `assert.throws(() => { prepare(); throw new Error('invalid input'); }, ${matcher});`,
            `assert.rejects(async () => { await prepare(); await load(); }, ${matcher});`,
            `assert.rejects(async () => (await preparation, await load()), ${matcher});`,
            `assert.rejects(() => { prepare(); return load(); }, ${matcher});`,
            `assert.rejects(async () => { const input = open(); await parse(input); }, ${matcher});`,
            `assert.rejects(async () => { const pending = parse(); prepare(); await pending; }, ${matcher});`,
            `assert.rejects(async () => { prepare(); await (input, parse()); }, ${matcher});`,
            `assert.rejects(async () => { const { pending } = parse(); await pending; }, ${matcher});`,
            `const pending = prepare(); assert.rejects(async () => { await pending; await parse(); }, ${matcher});`,
            `const { throws: check } = assert.annotated('fixture');
    function operation() { prepare(); parse(); }
    const alias = operation;
    check(alias, ${matcher});
    check(alias, ${matcher});`
        ]
            .map(function reportSetup(statement) {
                return { code: wrapInTest(statement), errors: [ { messageId: 'separateSetup' } ] };
            }),
        {
            name: 'reports the setup operation itself',
            code: wrapInTest(`assert.throws(() => { prepare(); parse(); }, ${matcher});`),
            errors: [ { messageId: 'separateSetup', line: 3, column: 27, endLine: 3, endColumn: 36 } ]
        },
        {
            name: 'recognizes an annotated composite check builder',
            code: `import { defineCompositeAssertion } from '@overkill-dev/assert';
defineCompositeAssertion({
    name: 'parse',
    assert(check) {
        return check.annotated('input').throws(() => { prepare(); parse(); }, ${matcher});
    }
});`,
            errors: [ { messageId: 'separateSetup' } ]
        },
        {
            name: 'recognizes a direct engine property trial',
            code: `import { createEngine } from '@overkill-dev/engine';
const engine = createEngine();
engine.createPropertyTestCase({
    body(scope) {
        return scope.forall(generator, (input, trial) => {
            trial.assert.throws(() => { prepare(); parse(input); }, ${matcher});
            return trial.assert.collect();
        });
    }
});`,
            errors: [ { messageId: 'separateSetup' } ]
        }
    ]
});

export const testNode = ruleTests.examples();
