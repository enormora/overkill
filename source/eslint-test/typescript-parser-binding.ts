import type { Linter } from 'eslint';
import { z } from 'zod';
import type { ConfigProject, ConfigSource } from './config-definition.ts';
import { projectRoot } from './config-project.ts';
import { readTypeLookup } from './parser-type-lookup.ts';
import { readTypeScriptProject } from './typescript-config-project.ts';

type LanguageOptions = NonNullable<Linter.Config['languageOptions']>;
type ParseForESLint = (code: string, options: Readonly<Record<string, unknown>>) => unknown;
type TypeScriptParser = { readonly parseForESLint: ParseForESLint; };

const typeScriptParserSchema = z.object({
    meta: z.object({ name: z.literal('typescript-eslint/parser') }),
    parseForESLint: z.function()
});

function isTypeScriptParser(value: unknown): value is TypeScriptParser {
    return typeScriptParserSchema.safeParse(value).success;
}

function bindParser(parser: TypeScriptParser, project: ConfigProject): TypeScriptParser {
    return {
        ...parser,
        parseForESLint(code, options) {
            const lookup = readTypeLookup(code, options, projectRoot(project));
            if (lookup === null) {
                return parser.parseForESLint(code, options);
            }
            if (project.kind === 'virtual') {
                throw new TypeError('Type-aware configs need a project from loadTypeScriptProject(...).');
            }
            const programs = readTypeScriptProject(project).openPrograms(lookup);
            return parser.parseForESLint(code, { ...options, project: null, projectService: false, programs });
        }
    };
}

function bindParserValue(value: unknown, project: ConfigProject): unknown {
    return isTypeScriptParser(value) ? bindParser(value, project) : value;
}

function isParserByLanguage(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Object.hasOwn(value, 'parseForESLint') &&
        !Object.hasOwn(value, 'parse');
}

function bindNestedParser(value: unknown, project: ConfigProject): unknown {
    if (!isParserByLanguage(value)) {
        return bindParserValue(value, project);
    }
    return Object.fromEntries(
        Object.entries(value).map(function bindLanguage([ language, parser ]) {
            return [ language, bindParserValue(parser, project) ];
        })
    );
}

function bindParserOptions(parserOptions: unknown, project: ConfigProject): unknown {
    if (typeof parserOptions !== 'object' || parserOptions === null || !Object.hasOwn(parserOptions, 'parser')) {
        return parserOptions;
    }
    return { ...parserOptions, parser: bindNestedParser(Reflect.get(parserOptions, 'parser'), project) };
}

function bindLanguageOptions(options: LanguageOptions, project: ConfigProject): LanguageOptions {
    return Object.fromEntries(
        Object.entries(options).map(function bindOption([ name, value ]) {
            if (name === 'parser') {
                return [ name, bindParserValue(value, project) ];
            }
            return [ name, name === 'parserOptions' ? bindParserOptions(value, project) : value ];
        })
    );
}

export function bindTypeScriptParsers(configs: ConfigSource, project: ConfigProject): readonly Linter.Config[] {
    return configs.map(function bindConfig(config) {
        return config.languageOptions === undefined
            ? config
            : { ...config, languageOptions: bindLanguageOptions(config.languageOptions, project) };
    });
}
