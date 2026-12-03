import type { AnalyzeOptions } from '@typescript-eslint/scope-manager';

type Options = Readonly<Record<string, unknown>>;

export type CompilerScopeOptions = {
    readonly libraryFiles: readonly string[];
    readonly jsxFactory: string | undefined;
    readonly jsxFragmentFactory: string | undefined;
    readonly automaticJsx: boolean;
};

type ScopeLibrary = NonNullable<AnalyzeOptions['lib']>[number];

function isScopeLibrary(library: unknown): library is ScopeLibrary {
    return typeof library === 'string';
}

function readLibraryName(fileName: string): ScopeLibrary {
    const library = /lib(?:\.(?<library>.+))?\.d\.[cm]?ts$/u.exec(fileName.toLowerCase())?.groups?.library;
    return isScopeLibrary(library) ? library : 'lib';
}

function readDefaultLibraries(compilerOptions: CompilerScopeOptions | null): AnalyzeOptions['lib'] {
    if (compilerOptions === null) {
        return undefined;
    }
    return compilerOptions.libraryFiles.map(readLibraryName);
}

function readJsxName(explicit: unknown, configured: string | undefined): string | null | undefined {
    if (explicit === null || typeof explicit === 'string') {
        return explicit;
    }
    return configured?.split('.', 1)[0]?.trim();
}

function readJsxPragma(options: Options, compilerOptions: CompilerScopeOptions | null): string | null | undefined {
    const pragma = readJsxName(options.jsxPragma, compilerOptions?.jsxFactory);
    if (pragma !== undefined) {
        return pragma;
    }
    return compilerOptions?.automaticJsx === true ? null : undefined;
}

function readGlobalReturn(value: unknown): boolean {
    return typeof value === 'object' && value !== null && Reflect.get(value, 'globalReturn') === true;
}

function hasLibraryNames(value: unknown): value is NonNullable<AnalyzeOptions['lib']> {
    return Array.isArray(value) && value.every(isScopeLibrary);
}

function readSourceType(value: unknown): 'module' | 'script' {
    return value === 'module' ? 'module' : 'script';
}

export function readAnalyzeOptions(
    options: Options,
    compilerOptions: CompilerScopeOptions | null
): AnalyzeOptions & { readonly sourceType: 'module' | 'script'; } {
    const jsxFragmentName = readJsxName(options.jsxFragmentName, compilerOptions?.jsxFragmentFactory);
    const jsxPragma = readJsxPragma(options, compilerOptions);
    const lib = hasLibraryNames(options.lib) ? options.lib : readDefaultLibraries(compilerOptions);
    return {
        globalReturn: readGlobalReturn(options.ecmaFeatures),
        ...jsxFragmentName === undefined ? {} : { jsxFragmentName },
        ...jsxPragma === undefined ? {} : { jsxPragma },
        ...lib === undefined ? {} : { lib },
        sourceType: readSourceType(options.sourceType)
    };
}
