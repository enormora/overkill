import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import type { CompilerOptions, Program, SourceFile, TypeChecker } from 'typescript';
import { z } from 'zod/v4';
import { TSError, type ParserServices } from '@typescript-eslint/typescript-estree';
import { astConverter, type ParseSettings } from '@typescript-eslint/typescript-estree/use-at-your-own-risk';

import type { TypeScriptProjectFile } from './typescript-project.ts';

type NativeProject = TypeScriptProjectFile['project'];

type NativeSourceFile = TypeScriptProjectFile['sourceFile'];
type NativeNodeAdapter = {
    readonly releaseChildren: (node: NativeSourceFile) => void;
};

type NativeCheckerContext = {
    readonly api: TypeScriptProjectFile['api'];
    readonly checker: NativeProject['checker'];
    readonly nodeAdapter: NativeNodeAdapter;
    readonly project: NativeProject;
};

type NativeProgramContext = Pick<NativeCheckerContext, 'nodeAdapter' | 'project'> & {
    readonly checker: TypeChecker;
};

type NativeCheckerResult = { readonly checker: TypeChecker; };
type CreateNativeNodeAdapter = () => NativeNodeAdapter;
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

function selectNativeBackend(): void {
    loadUpstreamModule('native/backends/tsgoModules.js');
}

function isCallable(value: unknown): boolean {
    return typeof value === 'function';
}

// The pinned implementation reads only ConversionOptions. Use its public native conversion API once available.
const convertSource = z.custom<ConvertSource>(isCallable).parse(astConverter);
selectNativeBackend();
const { createNativeNodeAdapter } = z
    .object({
        createNativeNodeAdapter: z.custom<CreateNativeNodeAdapter>(isCallable)
    })
    .parse(loadUpstreamModule('native/nativeNodeAdapter.js'));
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

type AdaptedProgram = {
    readonly nodeAdapter: NativeNodeAdapter;
    readonly program: Program;
};

function adaptProgram(file: TypeScriptProjectFile): AdaptedProgram {
    const { api, project } = file;
    const nodeAdapter = createNativeNodeAdapter();
    const { checker } = createNativeChecker({ api, checker: project.checker, nodeAdapter, project });
    return { nodeAdapter, program: createNativeProgram({ checker, nodeAdapter, project }) };
}

function readSourceWithParseDiagnostics(program: Program, fileName: string): SourceFile {
    const sourceFile = program.getSourceFile(fileName);
    if (sourceFile === undefined) {
        throw new Error(`The TypeScript program did not include ${fileName}.`);
    }
    return sourceFile;
}

function convertUpstreamSource(
    adapted: AdaptedProgram,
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
    const sourceFile = readSourceWithParseDiagnostics(adapted.program, nativeSource.fileName);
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
        adapted.nodeAdapter.releaseChildren(nativeSource);
    }
}

export function convertTypeScriptSource(
    file: TypeScriptProjectFile,
    shouldCheckTypes: boolean,
    options: Options
): ConvertedSource {
    const adapted = adaptProgram(file);
    const { astMaps, estree } = convertUpstreamSource(adapted, file.sourceFile, options);
    const program = shouldCheckTypes ? adapted.program : null;
    return {
        ast: estree,
        compilerOptions: program?.getCompilerOptions() ?? null,
        services: {
            ...createParserServices(astMaps, program),
            compilerProgram: shouldCheckTypes ? file.project.program : null
        }
    };
}
