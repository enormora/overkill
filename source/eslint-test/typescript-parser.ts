import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { manageRuleParser, type ManagedRuleParser } from './managed-rule-parser.ts';
import { createTypeScriptProject, type TypeScriptProject, type TypeScriptRuleProject } from './typescript-project.ts';

type Options = Readonly<Record<string, unknown>>;
type BundledParser = {
    readonly parseForESLint: ManagedRuleParser['parseForESLint'];
    readonly parseInTypeScriptProject: <Result>(project: TypeScriptProject, parse: () => Result) => Result;
};

const parserFile = new URL(
    import.meta.url.endsWith('.ts')
        ? '../../target/eslint-test-typescript/parser.cjs'
        : './assets/typescript-parser.cjs',
    import.meta.url
);
function isBundledParser(value: unknown): value is BundledParser {
    return typeof value === 'object' && value !== null &&
        typeof Reflect.get(value, 'parseForESLint') === 'function' &&
        typeof Reflect.get(value, 'parseInTypeScriptProject') === 'function';
}

const bundledParser: unknown = createRequire(import.meta.url)(fileURLToPath(parserFile));
if (!isBundledParser(bundledParser)) {
    throw new TypeError('The managed TypeScript parser bundle has invalid exports.');
}
const { parseForESLint, parseInTypeScriptProject } = bundledParser;

export type TypeScriptRuleParserOptions = {
    readonly cwd: string;
    readonly project: TypeScriptRuleProject | 'syntax';
};

export function createTypeScriptRuleParser(options: TypeScriptRuleParserOptions): ManagedRuleParser {
    const project = createTypeScriptProject(resolve(options.cwd), options.project);
    return manageRuleParser({
        meta: { name: '@overkill-dev/eslint-test/typescript' },
        parseForESLint(code: string, parserOptions: Options) {
            const parsed = parseInTypeScriptProject(project, function () {
                return parseForESLint(code, {
                    ...parserOptions,
                    project: false,
                    programs: undefined,
                    projectService: { EXPERIMENTAL_backend: 'tsgo' },
                    tsconfigRootDir: project.cwd
                });
            });
            return options.project === 'syntax'
                ? { ...parsed, services: { ...parsed.services, program: null } }
                : parsed;
        }
    }, project);
}
