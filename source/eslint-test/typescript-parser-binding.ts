import type { Linter } from 'eslint';
import { z } from 'zod';
import type { ConfigProject, ConfigSource } from './config-definition.ts';
import { projectRoot } from './config-project.ts';
import { readTypeLookup } from './parser-type-lookup.ts';
import {
    readTypeScriptProject,
    type LoadedTypeScriptProject,
    type ProgramRequest
} from './typescript-config-project.ts';

type LanguageOptions = NonNullable<Linter.Config['languageOptions']>;
type ParserOptions = Readonly<Record<string, unknown>>;
type ParseForESLint = (code: string, options: ParserOptions) => unknown;
type TypeScriptParser = { readonly parseForESLint: ParseForESLint; };

const typeScriptParserSchema = z.object({
    meta: z.object({ name: z.literal('typescript-eslint/parser') }),
    parseForESLint: z.function()
});

function isTypeScriptParser(value: unknown): value is TypeScriptParser {
    return typeScriptParserSchema.safeParse(value).success;
}

type BindParser = (parser: TypeScriptParser) => TypeScriptParser;

function readLoadedProject(project: ConfigProject): LoadedTypeScriptProject {
    if (project.kind === 'virtual') {
        throw new TypeError('Type-aware configs need a project from loadTypeScriptProject(...).');
    }
    return readTypeScriptProject(project);
}

function bindTypeLookup(
    parser: TypeScriptParser,
    project: ConfigProject,
    parseTypeAware: (code: string, options: ParserOptions, lookup: ProgramRequest) => unknown
): TypeScriptParser {
    return {
        ...parser,
        parseForESLint(code, options) {
            const lookup = readTypeLookup(code, options, projectRoot(project));
            return lookup === null
                ? parser.parseForESLint(code, options)
                : parseTypeAware(code, { ...options, project: null, projectService: false }, lookup);
        }
    };
}

function bindParserValue(value: unknown, bindParser: BindParser): unknown {
    return isTypeScriptParser(value) ? bindParser(value) : value;
}

function isParserByLanguage(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Object.hasOwn(value, 'parseForESLint') &&
        !Object.hasOwn(value, 'parse');
}

function bindNestedParser(value: unknown, bindParser: BindParser): unknown {
    if (!isParserByLanguage(value)) {
        return bindParserValue(value, bindParser);
    }
    return Object.fromEntries(
        Object.entries(value).map(function bindLanguage([ language, parser ]) {
            return [ language, bindParserValue(parser, bindParser) ];
        })
    );
}

function bindParserOptions(parserOptions: unknown, bindParser: BindParser): unknown {
    if (typeof parserOptions !== 'object' || parserOptions === null || !Object.hasOwn(parserOptions, 'parser')) {
        return parserOptions;
    }
    return { ...parserOptions, parser: bindNestedParser(Reflect.get(parserOptions, 'parser'), bindParser) };
}

function bindLanguageOptions(options: LanguageOptions, bindParser: BindParser): LanguageOptions {
    return Object.fromEntries(
        Object.entries(options).map(function bindOption([ name, value ]) {
            if (name === 'parser') {
                return [ name, bindParserValue(value, bindParser) ];
            }
            return [ name, name === 'parserOptions' ? bindParserOptions(value, bindParser) : value ];
        })
    );
}

function bindParsers(configs: ConfigSource, bindParser: BindParser): readonly Linter.Config[] {
    return configs.map(function bindConfig(config) {
        return config.languageOptions === undefined
            ? config
            : { ...config, languageOptions: bindLanguageOptions(config.languageOptions, bindParser) };
    });
}

export function bindTypedParsers(configs: ConfigSource, project: ConfigProject): readonly Linter.Config[] {
    return bindParsers(configs, function bindTypes(parser) {
        return bindTypeLookup(parser, project, function parseWithTypes(code, options, lookup) {
            const programs = readLoadedProject(project).openPrograms(lookup);
            return parser.parseForESLint(code, { ...options, programs });
        });
    });
}

export function bindSyntaxParsers(configs: ConfigSource, project: ConfigProject): readonly Linter.Config[] {
    return bindParsers(configs, function bindSyntax(parser) {
        return bindTypeLookup(parser, project, function parseWithoutTypes(code, options) {
            readLoadedProject(project);
            return parser.parseForESLint(code, options);
        });
    });
}
