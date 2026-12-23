import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { overkillPlugin } from '../packages/eslint-plugin/eslint-plugin.entry-point.ts';

function inTest(body: string): string {
    return `import { test } from '@overkill-dev/test';
test('checks a value', async (scope) => {
    const { assert, require } = scope;
    ${body}
});`;
}

function inPropertyTest(body: string): string {
    return `import { test } from '@overkill-dev/test';
import { withProperties } from '@overkill-dev/test/property';
test('holds', withProperties(async (scope) => {
    ${body}
}));`;
}

function inTypeTest(body: string): string {
    return `import { test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
declare const ready: boolean;
test('relates types', (scope) => {
    ${body}
    return scope.assert.collect();
});`;
}

const skipped = { messageId: 'conditionalAssertion' };

const branches = [
    'if (ready) { assert.true(value); }',
    'if (ready) { advance(); } else { assert.true(value); }',
    'ready && assert.true(value);',
    'ready ?? assert.true(value);',
    'ready ? assert.true(value) : advance();',
    'switch (state) { case 1: assert.true(value); break; default: advance(); }',
    'const { fallback = assert.true(value) } = options;',
    'if (scope.parameters.ready) { assert.true(value); }'
];

const earlyExits = [
    'if (ready) { return assert.collect(); } assert.true(value);',
    'block: { if (ready) { break block; } assert.true(value); }',
    'try { advance(); } catch { return; } assert.true(value);',
    'try { if (ready) { return; } assert.true(value); } finally { recover(); }',
    'try { if (ready) { return other ? 1 : 2; } assert.true(value); } finally { recover(); }',
    'try { if (ready) { return; } } finally { recover(); } assert.true(value);',
    'try { advance(); assert.true(value); } finally { if (ready) { return; } }',
    'try { try { if (ready) { return; } } finally { recover(); } assert.true(value); } finally { recover(); }',
    'try { advance(); } catch { return; } finally { recover(); } assert.true(value);'
];

const swallowedErrors = [
    'try { await advance(); assert.true(value); } catch {}',
    'try { await advance(); assert.true(value); } catch { recover(); } finally { close(); }',
    'try { await advance(); } catch (error) { assert.equal(error, value); }',
    'try { try { await advance(); assert.true(value); } finally { closed = true; } } catch { recover(); }',
    'try { try { advance(); } finally { closed = true; } } catch { return; } assert.true(value);',
    `try { try { try { advance(); assert.true(value); } finally { closed = true; } } finally { done = true; } }
    catch { recover(); }`
];

const unprovenLoops = [
    'for (const row of rows) { assert.true(row); }',
    'for (const row of load()) { assert.true(row); }',
    'for (const row of [...rows]) { assert.true(row); }',
    'for (const row of []) { assert.true(row); }',
    'let list = [1]; for (const row of list) { assert.true(row); }',
    'for (const [index, row] of rows.entries()) { assert.equal(index, row); }',
    'for (const key in record) { assert.true(key); }',
    'while (ready) { assert.true(value); }',
    'for (let index = 0; index < count; index++) { assert.true(value); }',
    'for (let index = 3; index < 3; index++) { assert.true(value); }',
    'assert.notEmpty(rows); for (const row of rows) { assert.true(row); }'
];

const skippedIterations = [
    'for (const row of [1, 2]) { if (row === 1) { continue; } assert.true(row); }',
    'for (const row of [1, 2]) { if (row === 1) { break; } assert.true(row); }',
    'outer: for (const row of [1]) { for (const cell of [2]) { if (cell) { continue outer; } assert.true(cell); } }',
    'for (const row of [1]) { for (const cell of row) { assert.true(cell); } }',
    'for (let index = 0; index < 3; index++) { if (index) { continue; } assert.true(index); }',
    'do { if (ready) { continue; } assert.true(value); } while (advance());',
    'if (ready) { for (const row of [1]) { assert.true(row); } }',
    'if (ready) { return; } for (const row of [1]) { assert.true(row); }'
];

const callbacks = [
    'rows.forEach((row) => { assert.true(row); });',
    'const values = rows.map((row) => assert.true(row));',
    '[1].reduce((total, row) => { assert.true(row); return total; });',
    'await load().catch((error) => { assert.equal(error, value); });',
    'await load().then(advance, (error) => { assert.equal(error, value); });',
    'await withServer(async () => { if (ready) { assert.true(value); } });',
    'if (ready) { await withServer(async () => { assert.true(value); }); }',
    'if (ready) { start({ run() { assert.true(value); } }); }'
];

const localFunctions = [
    'function verify() { assert.true(value); } if (ready) { verify(); }',
    'const verify = () => { assert.true(value); }; ready && verify();',
    'const verify = (row) => { assert.true(row); }; rows.forEach(verify);',
    'const verify = () => { assert.true(value); }; const both = () => { verify(); }; if (ready) { both(); }',
    'function verify(depth) { assert.true(depth); if (depth) { verify(depth - 1); } } verify(3);'
];

const assertionForms = [
    'if (ready) { require.defined(value); }',
    'if (ready) { scope.assert.equal(value, 1); }',
    'if (ready) { assert(successful, value); }',
    'if (ready) { require(successful, value); }',
    'if (ready) { assert.annotated("detail").true(value); }',
    'const checks = assert.annotated("detail"); if (ready) { checks.true(value); }',
    'const { equal: same } = assert; if (ready) { same(value, 1); }',
    'const isOne = assert.equal.bind(null, value); if (ready) { isOne(1); }',
    'scope.plan(2); assert.true(value); if (ready) { assert.true(value); }'
];

const gated = [
    'require.defined(value); assert.true(value);',
    'if (!ready) { throw new Error("not ready"); } assert.true(value);',
    'switch (state) { case 1: assert.true(value); break; default: throw state; }',
    'switch (state) { case 1: advance(); default: assert.true(value); }',
    'try { advance(); } finally { assert.true(value); }',
    'try { advance(); } catch { recover(); } assert.true(value);',
    'try { advance(); assert.true(value); return assert.collect(); } finally { recover(); }',
    'try { return assert.true(value); } finally { recover(); }',
    'try { try { advance(); assert.true(value); return; } finally { recover(); } } finally { recover(); }',
    'try { advance(); if (ready) { assert.true(value); return; } throw value; } finally { recover(); }',
    'try { advance(); assert.true(value); } catch (error) { throw error; }',
    `try { try { advance(); } finally { close(); } } catch { recover(); }
    try { advance(); assert.true(value); return; } finally { close(); }`,
    'try { advance(); assert.true(value); } finally { try { close(); } catch { recover(); } }',
    'try { advance(); assert.true(value); } catch (error) { throw error; } finally { recover(); }',
    `try { try { advance(); assert.true(value); } finally { try { close(); } catch { recover(); } } }
    catch (error) { throw error; }`,
    'assert.true(value); if (ready) { return; } advance();',
    'if (ready) { assert.true(value); } throw value;'
];

const provenLoops = [
    'for (const row of [1, 2]) { assert.true(row); }',
    'const rows = [1, 2]; for (const row of rows) { assert.true(row); }',
    'const rows = [1, ...others]; for (const [index, row] of rows.entries()) { assert.equal(index, row); }',
    'for (const row of [1]) { for (const cell of [2]) { assert.equal(row, cell); } }',
    'for (const row of [1]) { if (!row) { throw row; } assert.true(row); }',
    'for (let index = 0; index < 3; index++) { assert.true(index); }',
    'const count = 3; for (let index = count; index > 0; index--) { assert.true(index); }',
    'do { assert.true(value); } while (advance());',
    'while (true) { assert.true(value); if (ready) { break; } }'
];

const reachedCallbacks = [
    '[1, 2].forEach((row) => { assert.true(row); });',
    '[1, 2].reduce((total, row) => { assert.true(row); return total; });',
    '[1].reduce((total, row) => { assert.true(row); return total; }, 0);',
    'const rows = [1, 2]; rows.forEach((row) => { assert.true(row); });',
    'const verify = (row) => { assert.true(row); }; [1].forEach(verify);',
    'await withServer(async () => { assert.true(value); });',
    'await load().then((loaded) => { assert.true(loaded); });',
    'function verify() { assert.true(value); } verify();'
];

const unconditional = [
    'assert.equal(ready ? 1 : 2, value ?? 3);',
    'if (ready) { return assert.collect(); } return assert.collect();',
    'if (ready) { scope.plan(1); }',
    'if (ready) { const checks = assert.annotated("detail"); }',
    'if (ready) { const assert = application; assert.true(value); }',
    'if (ready) { application.assert.true(value); }',
    'let same = assert.equal; if (other) { same = application.equal; } if (ready) { same(value, 1); }',
    'if (ready) { test("inner", (inner) => { inner.assert.true(value); }); }'
];

const conditionalImplementation = `import { defineCompositeAssertion } from '@overkill-dev/assert';
import { test } from '@overkill-dev/test';
const successful = defineCompositeAssertion({
    name: 'successful response',
    assert(check, response) {
        if ('error' in response) {
            return check.annotated(response.error).fail();
        }
        return check.equal(response.status, 200);
    }
});`;

const ruleTests = await defineTypeScriptRuleTests({
    name: 'no-conditional-assertions',
    rule: overkillPlugin.rules['no-conditional-assertions'],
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
                            'tsconfig.json': '{"include":["*.ts"]}',
                            'consumer.ts': '',
                            'overkill.d.ts': `declare module '@overkill-dev/test' {
                                type Scope = { assert: { true(actual: unknown): void; collect(): unknown } };
                                type FacadeTest = (title: string, body: (scope: Scope) => unknown) => unknown;
                                export function createTestFacade(): { readonly test: FacadeTest };
                            }`,
                            'facade.ts': `import { createTestFacade } from '@overkill-dev/test';
                                export const { test } = createTestFacade();`,
                            'barrel.ts': "export { test as scenario } from './facade.js';"
                        }
                    }
                }
            }
        }
    },
    defaultConfigs: [ 'javascript' ],
    valid: [
        ...[ ...gated, ...provenLoops, ...reachedCallbacks, ...unconditional ].map(inTest),
        `${conditionalImplementation}
test('loads', (scope) => { scope.assert(successful, load()); return scope.assert.collect(); });`,
        inPropertyTest('return scope.forall(generator, (value, trial) => { trial.assert.true(value); });'),
        "import { test } from 'other-framework'; test('unrelated', ({ assert }) => { if (ready) { assert.true(1); } });",
        {
            configs: [ 'typescript' ],
            filename: 'consumer.ts',
            code: inTypeTest('if (ready) { scope.assert(types.of<string>().equal<string>()); }')
        },
        {
            configs: [ 'typescript' ],
            filename: 'consumer.ts',
            code: inTypeTest('const rows = [1] as const; for (const row of rows) { scope.assert.true(row); }')
        }
    ],
    invalid: [
        ...[
            ...branches,
            ...earlyExits,
            ...swallowedErrors,
            ...unprovenLoops,
            ...skippedIterations,
            ...callbacks,
            ...localFunctions,
            ...assertionForms
        ]
            .map(function reportOnce(body) {
                return { code: inTest(body), errors: [ skipped ] };
            }),
        ...[
            'if (ready) { assert.true(value); } else { assert.false(value); }',
            'if (ready) { rows.forEach((row) => { assert.true(row); assert.defined(row); }); }',
            'const verify = () => { if (other) { assert.true(value); } }; if (ready) { verify(); }'
        ]
            .map(function reportTwice(body) {
                return { code: inTest(body), errors: [ skipped, skipped ] };
            }),
        {
            code: `${conditionalImplementation}
test('loads', (scope) => { const response = load(); if (response) { scope.assert(successful, response); } });`,
            errors: [ { ...skipped, line: 12, column: 69 } ]
        },
        {
            code: inPropertyTest(
                'if (ready) { await scope.forall(generator, (value, trial) => { trial.assert.true(value); }); }'
            ),
            errors: [ { ...skipped, line: 4, column: 24 } ]
        },
        {
            code: inPropertyTest(
                'return scope.forall(generator, (value, trial) => {\n if (value) { trial.assert.true(value); } });'
            ),
            errors: [ { ...skipped, line: 5 } ]
        },
        {
            code: `import { table, defineParameterizedTestBody } from '@overkill-dev/test';
import { throwingTest } from '@overkill-dev/test/compatibility';
import { withResource } from '@overkill-dev/test/resources';
import { property } from '@overkill-dev/test/property';
import { createEngine } from '@overkill-dev/engine';
table({ test(scope) { if (ready) { scope.assert.true(1); } } });
defineParameterizedTestBody((scope, value) => { if (ready) { scope.assert.true(value); } });
throwingTest('throws', withResource(resource, (scope) => { if (ready) { scope.assert.true(1); } }));
property({ test(value, sample) { if (value) { sample.assert.true(value); } } });
createEngine().createTestCase({ body(scope) { if (ready) { scope.assert.true(1); } } });`,
            errors: [ 6, 7, 8, 9, 10 ].map(function reportLine(line) {
                return { ...skipped, line };
            })
        },
        {
            configs: [ 'typescript' ],
            filename: 'consumer.ts',
            code: `import { scenario } from './barrel.js';
declare const ready: boolean;
scenario('checks', (scope) => { if (ready) { scope.assert.true(1); } return scope.assert.collect(); });`,
            errors: [ { ...skipped, line: 3, column: 46 } ]
        },
        {
            code: inTest('if (ready) {\n        assert.true(value);\n    }'),
            errors: [ { ...skipped, line: 5, column: 9 } ]
        },
        {
            code: inTest('const verify = () => { assert.true(value); };\n    if (ready) { verify(); }'),
            errors: [ { ...skipped, line: 5, column: 18 } ]
        }
    ]
});

export const testNode = ruleTests.examples();
