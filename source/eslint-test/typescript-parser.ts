import { resolve } from 'node:path';

import { version as babelVersion } from '@babel/core';
import { parseForESLint } from '@babel/eslint-parser';
import { visitorKeys } from '@typescript-eslint/visitor-keys';

import { manageRuleParser, type ManagedRuleParser } from './managed-rule-parser.ts';
import { createTypeScriptServices } from './typescript-parser-services.ts';
import {
    createTypeScriptProject,
    type TypeScriptProjectFile,
    type TypeScriptRuleProject
} from './typescript-project.ts';

const parserMetadata = { name: '@overkill-dev/eslint-test/typescript', version: babelVersion };

type Options = Readonly<Record<string, unknown>>;

export type TypeScriptRuleParserOptions = {
    readonly cwd: string;
    readonly project: TypeScriptRuleProject | 'syntax';
};

function readFilePath(cwd: string, value: unknown): string {
    return resolve(cwd, typeof value === 'string' ? value : 'rule-test.ts');
}

function parseTypeScript(code: string, options: Options, filePath: string): ReturnType<typeof parseForESLint> {
    const typescriptOptions = { dts: /\.d\.[cm]?ts$/u.test(filePath) };
    const plugins = [
        [ 'typescript', typescriptOptions ],
        'decorators-legacy',
        'decoratorAutoAccessors',
        'deferredImportEvaluation',
        ...filePath.endsWith('.tsx') || filePath.endsWith('.jsx') ? [ 'jsx' ] : []
    ];
    return parseForESLint(code, {
        ...options,
        filePath,
        requireConfigFile: false,
        babelOptions: {
            configFile: false,
            babelrc: false,
            parserOpts: { errorRecovery: true, allowUndeclaredExports: true, plugins }
        }
    });
}

function checkTypeScriptSyntax(file: TypeScriptProjectFile, filePath: string): void {
    const diagnostic = file.project.program.getSyntacticDiagnostics(filePath)[0];
    if (diagnostic === undefined) {
        return;
    }
    const position = diagnostic.startPosition ??
        file.sourceFile.getLineAndCharacterOfPosition(diagnostic.pos);
    throw Object.assign(new SyntaxError(diagnostic.text), {
        index: diagnostic.pos,
        lineNumber: position.line + 1,
        column: position.character + 1
    });
}

export function createTypeScriptRuleParser(options: TypeScriptRuleParserOptions): ManagedRuleParser {
    const project = createTypeScriptProject(resolve(options.cwd), options.project);
    const shouldCheckTypes = options.project !== 'syntax';
    return manageRuleParser({
        meta: parserMetadata,
        parseForESLint(code, parserOptions) {
            const filePath = readFilePath(project.cwd, parserOptions.filePath);
            const file = project.openFile(filePath, code);
            checkTypeScriptSyntax(file, filePath);
            const parsed = parseTypeScript(code, parserOptions, filePath);
            return {
                ...parsed,
                scopeManager: parsed.scopeManager,
                visitorKeys,
                services: createTypeScriptServices(parsed.ast, file, shouldCheckTypes)
            };
        }
    }, project);
}
