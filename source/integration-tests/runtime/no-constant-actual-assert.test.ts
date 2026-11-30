import { suite, test } from '@overkill-dev/test';
import * as parser from '@typescript-eslint/parser';
import { TSESLint } from '@typescript-eslint/utils';
import { overkillPlugin } from '../../packages/eslint-plugin/eslint-plugin.entry-point.ts';

const ruleId = 'overkill/no-constant-actual-assert';

function verify(lines: readonly string[], filename: string): TSESLint.Linter.LintMessage[] {
    const linter = new TSESLint.Linter();
    return linter.verify(lines.join('\n'), {
        files: [ '**/*.ts', '**/*.js' ],
        languageOptions: filename.endsWith('.ts') ? { parser } : {},
        plugins: { overkill: overkillPlugin },
        rules: { [ruleId]: 'error' }
    }, filename);
}

function readReportedOperands(lines: readonly string[], filename: string): readonly (readonly unknown[])[] {
    return verify(lines, filename).map(function (message) {
        const { line, column, endColumn, ruleId: rule, messageId, fix, suggestions } = message;
        const end = endColumn === undefined ? lines[line - 1]?.length ?? 0 : endColumn - 1;
        const operand = lines[line - 1]?.slice(column - 1, end);
        return [ rule, messageId, line, operand, fix, suggestions ];
    });
}

function buildExpectedDiagnostic(line: number, operand: string): readonly unknown[] {
    return [ ruleId, 'constantActual', line, operand, undefined, undefined ];
}

export const testNode = suite('no-constant-actual-assert', [
    test('reports each built-in pair on the actual operand in JavaScript', function (scope) {
        const calls = [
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
        const lines = [
            "import { test as scenario } from '@overkill-dev/test';",
            "scenario('checks', ({ assert }, observed) => {",
            ...calls.map(function ([ name, actual ]) {
                return `    assert.${name}(${actual}, observed);`;
            }),
            '});'
        ];
        scope.assert.deepEqual(
            readReportedOperands(lines, 'fixture.js'),
            calls.map(function ([ , actual ], index) {
                return buildExpectedDiagnostic(index + 3, actual);
            })
        );
        return scope.assert.collect();
    }),
    test('folds source expressions and resolves scalar aliases in their lexical scopes', function (scope) {
        const template = [ '`$', '{200} OK`' ].join('');
        const lines = [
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
        ];
        scope.assert.deepEqual(readReportedOperands(lines, 'fixture.ts'), [
            buildExpectedDiagnostic(9, 'duration'),
            buildExpectedDiagnostic(10, '(80 as number) + 1'),
            buildExpectedDiagnostic(11, template),
            buildExpectedDiagnostic(12, 'undefined'),
            buildExpectedDiagnostic(13, 'NaN'),
            buildExpectedDiagnostic(14, 'Infinity'),
            buildExpectedDiagnostic(15, '(1 < 2 && true) ? 3 : 4'),
            buildExpectedDiagnostic(17, '{ duration }'),
            buildExpectedDiagnostic(18, '{ status: 200 }'),
            buildExpectedDiagnostic(19, '200')
        ]);
        return scope.assert.collect();
    }),
    test('requires a proven assertion method and two direct operand positions', function (scope) {
        const lines = [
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
        ];
        scope.assert.deepEqual(readReportedOperands(lines, 'fixture.ts'), [
            buildExpectedDiagnostic(6, '200'),
            buildExpectedDiagnostic(10, '201'),
            buildExpectedDiagnostic(12, '202'),
            buildExpectedDiagnostic(14, '{}'),
            buildExpectedDiagnostic(18, '{}'),
            buildExpectedDiagnostic(19, 'null'),
            buildExpectedDiagnostic(21, '203'),
            buildExpectedDiagnostic(23, '207'),
            buildExpectedDiagnostic(27, '206')
        ]);
        return scope.assert.collect();
    })
]);
