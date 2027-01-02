import { ESLintUtils } from '@typescript-eslint/utils';
import type { Linter } from 'eslint';
import { z } from 'zod';
import type { ConfigFixture } from '../packages/eslint-test/eslint-test.entry-point.ts';
import { nativeRule } from '../eslint-test/rule-implementation.ts';
import { eslintTypeScriptParser } from './eslint-typescript-parser.ts';

type TypedVariable = { readonly name: string; readonly type: string; readonly source: string; };
type VariableReport = { readonly message: string; readonly replacement: string | null; };
type VariableCheck = (variable: TypedVariable) => VariableReport | null;

function variableRule(check: VariableCheck): ReturnType<typeof nativeRule> {
    return nativeRule(ESLintUtils.RuleCreator.withoutDocs({
        defaultOptions: [],
        meta: { type: 'problem', schema: [], fixable: 'code', messages: { variable: '{{message}}' } },
        create(context) {
            const services = ESLintUtils.getParserServices(context);
            const checker = services.program.getTypeChecker();
            return {
                VariableDeclarator(node) {
                    const report = check({
                        name: context.sourceCode.getText(node.id),
                        type: checker.typeToString(services.getTypeAtLocation(node.id)),
                        source: context.sourceCode.text
                    });
                    if (report === null) {
                        return;
                    }
                    const { message, replacement } = report;
                    context.report({
                        node,
                        messageId: 'variable',
                        data: { message },
                        fix(fixer) {
                            return replacement === null ? null : fixer.replaceText(node, replacement);
                        }
                    });
                }
            };
        }
    }));
}

export function typeAwareConfig(parserOptions: Linter.ParserOptions, check: VariableCheck): readonly Linter.Config[] {
    return [ {
        files: [ '**/*.ts', '**/*.component' ],
        languageOptions: { parser: eslintTypeScriptParser, parserOptions },
        plugins: { types: { rules: { variable: variableRule(check) } } },
        rules: { 'types/variable': 'error' }
    } ];
}

export function reportType(variable: TypedVariable): VariableReport {
    return { message: variable.type, replacement: null };
}

export function requireExpectedType(variable: TypedVariable): null {
    const { name, type, source } = variable;
    if (name === 'value' && !source.includes(`expects ${type};`)) {
        throw new Error(`Unexpected type ${type} in ${source}`);
    }
    return null;
}

export function replaceNumberThenText(variable: TypedVariable): VariableReport | null {
    const { type } = variable;
    if (type === 'number') {
        return { message: 'Replace the number.', replacement: 'value = "text"' };
    }
    return type === 'string' ? { message: 'Replace the text.', replacement: 'value = true' } : null;
}

export function reportedTypeFixture(code: string, type: string): ConfigFixture<'basic'> {
    return {
        title: 'reported type',
        configs: 'all',
        source: { kind: 'inline', filename: 'entry.ts', code },
        expect: { kind: 'lint', diagnostics: { kind: 'messages', rules: 'all', expected: [ { message: type } ] } }
    };
}

const typeScriptParserSchema = z.object({
    parseForESLint: z.custom<typeof eslintTypeScriptParser.parseForESLint>(function isParseFunction(value) {
        return typeof value === 'function';
    })
});
const nestedParserSchema = z.union([
    typeScriptParserSchema,
    z.object({ ts: typeScriptParserSchema }).transform(function selectTypeScript({ ts }) {
        return ts;
    })
]);

export const componentParser = {
    meta: { name: 'component-parser' },
    parseForESLint(
        code: string,
        options: Linter.ParserOptions
    ): ReturnType<typeof eslintTypeScriptParser.parseForESLint> {
        const { parseForESLint } = nestedParserSchema.parse(options.parser);
        return parseForESLint(code, { ...options, parser: undefined });
    }
};
