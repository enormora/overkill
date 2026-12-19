import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { overkillPlugin } from '../packages/eslint-plugin/eslint-plugin.entry-point.ts';

const rootImport = "import { testNode as existing } from './root.js';";
const entry = 'entry.ts';
const typed = [ 'typescript' ] as const;
const ruleTests = await defineTypeScriptRuleTests({
    name: 'no-reexported-test-node',
    rule: overkillPlugin.rules['no-reexported-test-node'],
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
                            'root.ts': 'export const testNode = {};',
                            'other.ts': 'export const testNode = {};',
                            'fragment.ts': 'export const fragment = {};',
                            'barrel.ts': "export { testNode as cached } from './root.js';",
                            'types.ts': "export type * from './root.js';",
                            'local-barrel.ts': "import { testNode as cached } from './root.js'; export { cached };",
                            'ambiguous.ts': "export * from './root.js'; export * from './other.js';",
                            'cycle.ts': "export * from './cycle.js';"
                        }
                    }
                }
            }
        }
    },
    defaultConfigs: [ 'javascript' ],
    valid: [
        `${rootImport} export const testNode = suite('local', [existing]);`,
        `${rootImport} export const testNode = facade.suite('local', [existing]);`,
        `${rootImport} export const testNode = engine.createSuite({ children: [existing] });`,
        `${rootImport} export let testNode = existing; testNode = suite('local', []);`,
        `${rootImport} let root = existing; export { root as testNode }; root = suite('local', []);`,
        `${rootImport} let root = suite('local', []); if (flag) { root = existing; throw Error(); }
export { root as testNode };`,
        `${rootImport} let root = suite('local', []); { const root = existing; consume(root); }
export { root as testNode };`,
        "import { fragment } from './fragment.js'; export const testNode = fragment;",
        "export { testNode as fragment } from './root.js';",
        "export * from './root.js';",
        `${rootImport} export const testNode = false ? existing : suite('local', []);`,
        `${rootImport} export let testNode = existing; if (true) testNode = suite('local', []);`,
        `${rootImport} export let testNode = suite('local', []); if (false) testNode = existing;`,
        ...[
            "export type { testNode } from './root.js';",
            "export { testNode } from './types.js';",
            "export * from './types.js';",
            "export * from './fragment.js';",
            "export * from './missing.js';",
            "export * from './cycle.js';",
            "export * from './root.js'; export * from './other.js';",
            "export * from './root.js'; export * from './ambiguous.js';",
            "export * from './root.js'; export const testNode = {};",
            "export * as testNode from './root.js';"
        ]
            .map(function typescriptExample(code) {
                return { code, configs: typed, filename: entry };
            })
    ],
    invalid: [
        ...[
            `${rootImport}
export const testNode = existing;`,
            "export { testNode } from './root.js';",
            `${rootImport} export { existing as testNode };`,
            `${rootImport} export { root as testNode }; const root = existing;`,
            "import * as catalog from './root.js'; export const { testNode } = catalog;",
            `${rootImport} const box = { existing }; const copy = box.existing; export const testNode = copy;`,
            `${rootImport} export const testNode = flag ? existing : suite('local', []);`,
            `${rootImport} export let testNode = suite('local', []); if (flag) testNode = existing;`
        ]
            .map(function forwardingExample(code) {
                return { code, errors: [ { messageId: 'forwardedRoot' } ] };
            }),
        ...[
            "export * from './root.js';",
            "export { cached as testNode } from './barrel.js';",
            "import { cached } from './barrel.js'; export const testNode = cached;",
            "export { cached as testNode } from './local-barrel.js';",
            "export * from './root.js'; export * from './fragment.js';",
            "export * from './root.js'; export type { testNode } from './other.js';"
        ]
            .map(function typedForwardingExample(code) {
                return { code, configs: typed, filename: entry, errors: [ { messageId: 'forwardedRoot' } ] };
            })
    ]
});

export const testNode = ruleTests.examples();
