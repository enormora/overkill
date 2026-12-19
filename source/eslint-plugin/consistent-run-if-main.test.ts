import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { overkillPlugin } from '../packages/eslint-plugin/eslint-plugin.entry-point.ts';

const runImport = "import { runIfMain } from '@overkill-dev/run';";
const call = 'runIfMain(import.meta, testNode)';
const always = [ 'always' ];
const never = [ 'never' ];
const entry = 'entry.ts';
const typed = { configs: [ 'typescript' ], filename: entry };
const missing = { messageId: 'missingRunIfMain' } as const;
const unexpected = { messageId: 'unexpectedRunIfMain' } as const;

const ruleTests = await defineTypeScriptRuleTests({
    name: 'consistent-run-if-main',
    rule: overkillPlugin.rules['consistent-run-if-main'],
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
                            [entry]: '',
                            'overkill.d.ts': `declare module '@overkill-dev/test' {
                                export function runIfMain(meta: ImportMeta, node: unknown): Promise<void>;
                                type FacadeBootstrap = (meta: ImportMeta, node: unknown) => Promise<void>;
                                export function createTestFacade(): { readonly runIfMain: FacadeBootstrap };
                            }`,
                            'facade.ts': `import { createTestFacade, runIfMain } from '@overkill-dev/test';
                                export const { runIfMain: launch } = createTestFacade();
                                export function wrap(meta: ImportMeta, node: unknown) {
                                    return runIfMain(meta, node);
                                }`,
                            'barrel.ts': "export { launch, wrap } from './facade.js';"
                        }
                    }
                }
            }
        }
    },
    defaultConfigs: [ 'javascript' ],
    valid: [
        ...[
            `${runImport} ${call};`,
            `${runImport} await ${call};`,
            `${runImport} void ${call};`,
            `${runImport} if (import.meta.main) await ${call};`,
            `${runImport} if (import.meta.main) { await ${call}; }`,
            "import * as facade from '@overkill-dev/test'; const { runIfMain: start } = facade; " +
            "const launchers = { start }; await launchers['start'](import.meta, testNode);",
            "import { runIfMain as start } from '@overkill-dev/test'; let launch = fallback; " +
            'launch = start; await launch(import.meta, testNode);'
        ]
            .map(function example(code) {
                return { code, options: always };
            }),
        ...[
            runImport,
            "import { runIfMain } from './unrelated.js'; runIfMain(import.meta, testNode);",
            `${runImport} function launch(runIfMain) { ${call}; }`,
            `${runImport} let launch = runIfMain; launch = fallback; launch(import.meta, testNode);`,
            `${runImport} let launch = runIfMain; if (flag) launch = fallback; launch(import.meta, testNode);`
        ]
            .map(function example(code) {
                return { code, options: never };
            }),
        { ...typed, code: "import { wrap } from './barrel.js'; await wrap(import.meta, {});", options: never },
        {
            ...typed,
            code: "import type { runIfMain } from '@overkill-dev/test'; runIfMain(import.meta, {});",
            options: never
        }
    ],
    invalid: [
        ...[
            'export const testNode = {};',
            runImport,
            `${runImport} runIfMain(otherMeta, testNode);`,
            `${runImport} runIfMain(import.meta);`,
            `${runImport} function launch() { ${call}; }`,
            `${runImport} if (flag) { ${call}; }`,
            `${runImport} if (import.meta.main) {} else { ${call}; }`
        ]
            .map(function example(code) {
                return { code, options: always, errors: [ missing ] };
            }),
        {
            code: `${runImport}\n${call};\nfunction launch() { ${call}; }`,
            options: never,
            errors: [
                { ...unexpected, line: 2, column: 1 },
                { ...unexpected, line: 3, column: 21 }
            ]
        },
        {
            ...typed,
            code: "import { launch } from './barrel.js'; await launch(import.meta, {});",
            options: never,
            errors: [ unexpected ]
        },
        {
            ...typed,
            code: "import { createTestFacade } from '@overkill-dev/test'; " +
                'await createTestFacade().runIfMain(import.meta, {});',
            options: never,
            errors: [ unexpected ]
        }
    ]
});

export const testNode = ruleTests.examples();
