import { resolve } from 'node:path';

import { analyze } from '@typescript-eslint/scope-manager';
import { version } from '@typescript-eslint/typescript-estree';
import { visitorKeys } from '@typescript-eslint/visitor-keys';
import { getDefaultLibFileName, JsxEmit, type CompilerOptions } from 'typescript';

import { manageRuleParser, type ManagedRuleParser } from './managed-rule-parser.ts';
import { readAnalyzeOptions, type CompilerScopeOptions } from './typescript-parser-options.ts';
import { convertTypeScriptSource } from './typescript-parser-services.ts';
import { createTypeScriptProject, type TypeScriptRuleProject } from './typescript-project.ts';

const parserMetadata = { name: '@overkill-dev/eslint-test/typescript', version };

export type TypeScriptRuleParserOptions = {
    readonly cwd: string;
    readonly project: TypeScriptRuleProject | 'syntax';
};

function readFilePath(cwd: string, value: unknown): string {
    return resolve(cwd, typeof value === 'string' ? value : 'rule-test.ts');
}

function resolveCompilerScope(options: Readonly<CompilerOptions> | null): CompilerScopeOptions | null {
    if (options === null) {
        return null;
    }
    const libraries = options.lib ?? [ getDefaultLibFileName(options) ];
    return {
        libraryFiles: options.noLib === true ? [] : libraries,
        jsxFactory: options.jsxFactory,
        jsxFragmentFactory: options.jsxFragmentFactory,
        automaticJsx: options.jsx === JsxEmit.ReactJSX || options.jsx === JsxEmit.ReactJSXDev
    };
}

export function createTypeScriptRuleParser(options: TypeScriptRuleParserOptions): ManagedRuleParser {
    const project = createTypeScriptProject(resolve(options.cwd), options.project);
    const shouldCheckTypes = options.project !== 'syntax';
    return manageRuleParser({
        meta: parserMetadata,
        parseForESLint(code, parserOptions) {
            const filePath = readFilePath(project.cwd, parserOptions.filePath);
            const file = project.openFile(filePath, code);
            const { ast, compilerOptions, services } = convertTypeScriptSource(file, shouldCheckTypes, parserOptions);
            const analyzeOptions = readAnalyzeOptions(parserOptions, resolveCompilerScope(compilerOptions));
            ast.sourceType = analyzeOptions.sourceType;
            return {
                ast,
                scopeManager: analyze(ast, analyzeOptions),
                visitorKeys,
                services: {
                    ...services,
                    emitDecoratorMetadata: services.emitDecoratorMetadata ??
                        parserOptions.emitDecoratorMetadata === true,
                    experimentalDecorators: services.experimentalDecorators ??
                        parserOptions.experimentalDecorators === true,
                    isolatedDeclarations: services.isolatedDeclarations ??
                        parserOptions.isolatedDeclarations === true
                }
            };
        }
    }, project);
}
