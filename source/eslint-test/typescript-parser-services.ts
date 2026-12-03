import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import type { Diagnostic } from '@typescript/native/sync';
import type { CompilerOptions, Program, SourceFile, TypeChecker } from 'typescript';
import { z } from 'zod/v4';
import { TSError, type ParserServices } from '@typescript-eslint/typescript-estree';
import { astConverter, type ParseSettings } from '@typescript-eslint/typescript-estree/use-at-your-own-risk';

import type { TypeScriptProjectFile } from './typescript-project.ts';

type NativeProject = TypeScriptProjectFile['project'];

type NativeSourceFile = TypeScriptProjectFile['sourceFile'];
type NativeNodeAdapter = {
    readonly wrapNode: (node: NativeSourceFile) => SourceFile;
    readonly releaseChildren: (node: NativeSourceFile) => void;
};

type NativeNodeOptions = {
    readonly getSyntacticDiagnostics: (fileName: string) => readonly Diagnostic[];
};

type NativeTypeContext = {
    readonly checker: NativeProject['checker'];
    readonly nodeAdapter: NativeNodeAdapter;
    readonly project: NativeProject;
};

type NativeCheckerContext = Pick<NativeTypeContext, 'checker' | 'nodeAdapter'> & {
    readonly api: TypeScriptProjectFile['api'];
    readonly typeAdapter: unknown;
};

type NativeProgramContext = Pick<NativeTypeContext, 'nodeAdapter' | 'project'> & {
    readonly checker: TypeChecker;
};

type NativeCheckerResult = { readonly checker: TypeChecker; };
type CreateNativeNodeAdapter = (options: NativeNodeOptions) => NativeNodeAdapter;
type CreateNativeTypeAdapter = (context: NativeTypeContext) => unknown;
type CreateNativeChecker = (context: NativeCheckerContext) => NativeCheckerResult;
type CreateNativeProgram = (context: NativeProgramContext) => Program;
type NodeMaps = Readonly<ReturnType<typeof astConverter>['astMaps']>;
type CreateParserServices = (maps: NodeMaps, program: Program | null) => Readonly<ParserServices>;

type ConversionOptions = {
    readonly allowInvalidAST: boolean;
    readonly comment: boolean;
    readonly errorOnUnknownASTType: boolean;
    readonly loc: boolean;
    readonly range: boolean;
    readonly suppressDeprecatedPropertyWarnings: boolean;
    readonly tokens: NonNullable<ParseSettings['tokens']>;
};

type ConvertSource = (
    sourceFile: SourceFile,
    options: ConversionOptions,
    preserveNodeMaps: boolean
) => ReturnType<typeof astConverter>;

const requireFromParser = createRequire(import.meta.url);
const estreeRoot = dirname(requireFromParser.resolve('@typescript-eslint/typescript-estree/package.json'));

function loadUpstreamModule(file: string): unknown {
    return requireFromParser(join(estreeRoot, 'dist', file));
}

function isCallable(value: unknown): boolean {
    return typeof value === 'function';
}

// The pinned implementation reads only ConversionOptions. Use its public native conversion API once available.
const convertSource = z.custom<ConvertSource>(isCallable).parse(astConverter);
const { createNativeNodeAdapter } = z
    .object({
        createNativeNodeAdapter: z.custom<CreateNativeNodeAdapter>(isCallable)
    })
    .parse(loadUpstreamModule('native/nativeNodeAdapter.js'));
const { createNativeTypeAdapter } = z
    .object({
        createNativeTypeAdapter: z.custom<CreateNativeTypeAdapter>(isCallable)
    })
    .parse(loadUpstreamModule('native/nativeTypeAdapter.js'));
const { createNativeChecker } = z
    .object({
        createNativeChecker: z.custom<CreateNativeChecker>(isCallable)
    })
    .parse(loadUpstreamModule('native/nativeCheckerAdapter.js'));
const { createNativeProgram } = z
    .object({
        createNativeProgram: z.custom<CreateNativeProgram>(isCallable)
    })
    .parse(loadUpstreamModule('native/nativeProgramAdapter.js'));
const { createParserServices } = z
    .object({
        createParserServices: z.custom<CreateParserServices>(isCallable)
    })
    .parse(loadUpstreamModule('createParserServices.js'));

export type TypeScriptRuleServices = Readonly<ParserServices> & {
    readonly compilerProgram: NativeProject['program'] | null;
};

type Options = Readonly<Record<string, unknown>>;

type ConvertedSource = {
    readonly ast: ReturnType<typeof astConverter>['estree'];
    readonly services: TypeScriptRuleServices;
    readonly compilerOptions: CompilerOptions | null;
};

function adaptProgram(file: TypeScriptProjectFile, nodeAdapter: NativeNodeAdapter): Program {
    const { api, project } = file;
    const typeAdapter = createNativeTypeAdapter({ checker: project.checker, nodeAdapter, project });
    const { checker } = createNativeChecker({ api, checker: project.checker, nodeAdapter, typeAdapter });
    return createNativeProgram({ checker, nodeAdapter, project });
}

function convertUpstreamSource(
    nodeAdapter: NativeNodeAdapter,
    nativeSource: NativeSourceFile,
    options: Options
): ReturnType<typeof astConverter> {
    const conversionOptions: ConversionOptions = {
        allowInvalidAST: options.allowInvalidAST === true,
        comment: true,
        errorOnUnknownASTType: options.errorOnUnknownASTType === true,
        loc: true,
        range: true,
        suppressDeprecatedPropertyWarnings: options.suppressDeprecatedPropertyWarnings === true,
        tokens: []
    };
    const sourceFile = nodeAdapter.wrapNode(nativeSource);
    try {
        return convertSource(sourceFile, conversionOptions, true);
    } catch (error) {
        if (error instanceof TSError) {
            throw Object.assign(new SyntaxError(error.message, { cause: error }), {
                index: error.index,
                lineNumber: error.lineNumber,
                column: error.column + 1
            });
        }
        throw error;
    } finally {
        nodeAdapter.releaseChildren(nativeSource);
    }
}

export function convertTypeScriptSource(
    file: TypeScriptProjectFile,
    shouldCheckTypes: boolean,
    options: Options
): ConvertedSource {
    const nodeAdapter = createNativeNodeAdapter({
        getSyntacticDiagnostics(fileName) {
            return file.project.program.getSyntacticDiagnostics(fileName);
        }
    });
    const { astMaps, estree } = convertUpstreamSource(nodeAdapter, file.sourceFile, options);
    const program = shouldCheckTypes ? adaptProgram(file, nodeAdapter) : null;
    return {
        ast: estree,
        compilerOptions: program?.getCompilerOptions() ?? null,
        services: {
            ...createParserServices(astMaps, program),
            compilerProgram: shouldCheckTypes ? file.project.program : null
        }
    };
}
