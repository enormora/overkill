import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { overkillPlugin } from '../packages/eslint-plugin/eslint-plugin.entry-point.ts';

const authors = "import { suite, test } from '@overkill-dev/test';";
const cases = [
    "test('one', scope => { scope.assert.equal(1 + 1, 2); return scope.assert.collect(); })",
    "test('two', scope => { scope.assert.equal(2 + 1, 3); return scope.assert.collect(); })",
    "test('three', scope => { scope.assert.equal(3 + 1, 4); return scope.assert.collect(); })"
]
    .join(',\n');
const inSuite = function (children: string): string {
    return `${authors}\nsuite('numbers', [\n${children}\n]);`;
};
const diagnostic = { messageId: 'preferTable', line: 3 };
const engine = "import { createEngine, unknownSourceLocation } from '@overkill-dev/engine';";
const engineCases = cases.replaceAll(
    /test\((?<title>'\w+'), (?<body>.*)\)/gu,
    'makeCase({ title: $<title>, annotations: {}, controls: {}, definitionLocations: [unknownSourceLocation], body: $<body> })'
);

const ruleTests = await defineTypeScriptRuleTests({
    name: 'prefer-table',
    rule: overkillPlugin.rules['prefer-table'],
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
                                type Scope = { assert: { equal(a: unknown, b: unknown): void; collect(): unknown } };
                                type FacadeTest = (title: string, body: (scope: Scope) => unknown) => unknown;
                                export function suite(title: string, children: unknown[]): unknown;
                                export function createTestFacade(): { readonly test: FacadeTest };
                            }`,
                            'facade.ts': `import { createTestFacade } from '@overkill-dev/test';
                                export const { test } = createTestFacade();`,
                            'barrel.ts': "export { test as check } from './facade.js';"
                        }
                    }
                }
            }
        }
    },
    defaultConfigs: [ 'javascript' ],
    valid: [
        `${authors}\nfunction compose(test) { return suite('numbers', [${cases}]); }`,
        `${authors}\nlet makeCase = test; makeCase = other; suite('numbers', [${
            cases.replaceAll('test(', 'makeCase(')
        }]);`,
        `${authors}\nexport const children = [${cases}]; suite('numbers', children);`,
        `${authors}\nconst children = [${cases}]; suite('numbers', children); consume(children);`,
        inSuite(cases.replaceAll(',\n', ', fragment,\n')),
        inSuite(cases.replaceAll(/\d \+ 1, \d/gu, '1 + 1, 2')),
        inSuite(cases.replaceAll(/(?<value>\d) \+ 1/gu, 'opaque($<value>)')),
        inSuite(cases.replaceAll('scope.assert.equal', 'shared.count++; scope.assert.equal')),
        inSuite(cases.replaceAll(/, (?<value>\d)\)/gu, ', $<value>, { message: "expected $<value>" })')),
        `${authors}
const children = [${cases}];
const first = children[0];
suite('numbers', children);`,
        `${engine}
const first = createEngine();
const second = createEngine();
first.createRoot({ title: 'numbers', annotations: {}, controls: {}, children: [
${
    engineCases
        .replace('makeCase(', 'first.createTestCase(')
        .replaceAll('makeCase(', 'second.createTestCase(')
        .split(',\n')
        .slice(0, 2)
        .join(',\n')
}
] });`,
        `let shared = 1; function increase(value) { return shared + value; }\n${
            inSuite(cases.replaceAll(/(?<value>\d) \+ 1/gu, 'increase($<value>)'))
        }`
    ],
    invalid: [
        {
            filename: 'consumer.ts',
            configs: [ 'typescript' ],
            code: `import { suite } from '@overkill-dev/test';
import { check } from './barrel.js';
suite('numbers', [
${cases.replaceAll('test(', 'check(')}
]);`,
            errors: [ { line: 4, message: 'Use the same facade’s table() for these independent repeated cases.' } ]
        },
        { code: inSuite(cases), errors: [ diagnostic ] },
        {
            code: `${authors}\nconst children = [\n${cases}\n]; suite({ title: 'numbers', children });`,
            errors: [ diagnostic ]
        },
        {
            code: `${authors}\nfunction increase(value) { return value + 1; }\nsuite('numbers', [
${cases.replaceAll(/(?<value>\d) \+ 1/gu, 'increase($<value>)')}
]);`,
            errors: [ { messageId: 'preferTable', line: 4 } ]
        },
        {
            code: `${engine}\nconst { createRoot, createTestCase: makeCase } = createEngine();\ncreateRoot({
    title: 'numbers', annotations: {}, controls: {}, children: [
${engineCases}
] });`,
            errors: [ { line: 5, message: 'Use createTable() for these independent repeated cases.' } ]
        }
    ]
});

export const testNode = ruleTests.examples();
