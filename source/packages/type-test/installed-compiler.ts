import { createRequire } from 'node:module';
import { readFile, realpath, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hash } from 'node:crypto';
import { z } from 'zod';
import pLimit from 'p-limit';
import type { Except } from 'type-fest';

import type { isTypeAssertion, isStringLiteralLikeNode, isFunctionLikeDeclaration } from 'typescript-compiler/ast';

type CompilerFile = {
    readonly path: string;
    readonly fingerprint: string;
};
type CompilerResolution = { readonly path: string; readonly target: string | null; };
type NativeModule = Pick<
    typeof import('typescript-compiler/async'),
    'API' | 'DiagnosticCategory' | 'ModuleKind' | 'ModuleResolutionKind' | 'SymbolFlags' | 'TypeFlags'
>;
type NativeSyntax = Pick<
    NativeModule,
    'DiagnosticCategory' | 'ModuleKind' | 'ModuleResolutionKind' | 'SymbolFlags' | 'TypeFlags'
>;
type SyntaxAliases = {
    readonly isTypeAssertionExpression: typeof isTypeAssertion;
    readonly isStringLiteralLike: typeof isStringLiteralLikeNode;
    readonly isFunctionLike: typeof isFunctionLikeDeclaration;
};
type CompilerAst = Readonly<typeof import('typescript-compiler/ast')>;
export type CompilerSyntax = Readonly<
    Except<CompilerAst, Extract<keyof CompilerAst, keyof SyntaxAliases>> & NativeSyntax & SyntaxAliases
>;
export type InstalledCompilerEvidence = {
    readonly version: string;
    readonly packageUrl: string;
    readonly files: readonly CompilerFile[];
    readonly resolutions: readonly CompilerResolution[];
};
export type InstalledCompiler = InstalledCompilerEvidence & {
    readonly syntax: CompilerSyntax;
    readonly native: NativeModule;
};
type Installation = {
    readonly root: string;
    readonly packageUrl: string;
    readonly files: readonly CompilerFile[];
    readonly resolutions: readonly CompilerResolution[];
    readonly version: string;
};
const compilerReadConcurrency = 8;
const maximumRetainedExecutableBytes = 33_554_432;
const readCompilerFile = pLimit(compilerReadConcurrency);
const retainedExecutables = new WeakMap<CompilerFile, { readonly contents: Buffer; readonly fingerprint: string; }>();
const manifestSchema = z.object({ version: z.string() });
const compilerSpecifier = 'typescript-compiler';
const requireCompiler = createRequire(import.meta.url);
const loadedImplementations = new Map<string, string>();
const nativeSchema = z.custom<NativeModule>(function nativeModule(value) {
    return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'API') === 'function' &&
        [ 'SymbolFlags', 'TypeFlags', 'ModuleKind', 'ModuleResolutionKind', 'DiagnosticCategory' ].every(
            function exported(name) {
                return typeof Reflect.get(value, name) === 'object';
            }
        );
});
const syntaxSchema = z.custom<typeof import('typescript-compiler/ast')>(function syntaxModule(value) {
    return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'SyntaxKind') === 'object' &&
        [ 'isIdentifier', 'isTypeAssertion', 'isStringLiteralLikeNode', 'isFunctionLikeDeclaration' ].every(
            function exported(name) {
                return typeof Reflect.get(value, name) === 'function';
            }
        );
});
async function compilerFile(path: string, isExecutable: boolean): Promise<CompilerFile> {
    const canonicalPath = await realpath(path);
    const contents = await readFile(path);
    const fingerprint = hash('sha256', contents);
    const file = { path: canonicalPath, fingerprint };
    if (isExecutable && contents.byteLength <= maximumRetainedExecutableBytes) {
        retainedExecutables.set(file, { contents, fingerprint });
    }
    return file;
}

async function matchesCompilerFingerprint(file: CompilerFile): Promise<boolean> {
    const retained = retainedExecutables.get(file);
    const contents = await readFile(file.path);
    return retained?.fingerprint === file.fingerprint
        ? contents.equals(retained.contents)
        : hash('sha256', contents) === file.fingerprint;
}
async function compilerFiles(
    root: string,
    binaryManifestPath: string,
    signal: AbortSignal
): Promise<readonly CompilerFile[]> {
    const executable = join(dirname(binaryManifestPath), 'lib', process.platform === 'win32' ? 'tsc.exe' : 'tsc');
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const paths = entries
        .filter(function implementation(entry) {
            return entry.isFile() && /\.(?:js|cjs|json|ts)$/u.test(entry.name);
        })
        .map(function implementationPath(entry) {
            return join(entry.parentPath, entry.name);
        });
    const unique = Array.from(new Set([ binaryManifestPath, executable, ...paths ])).toSorted(
        function byPath(left, right) {
            return left.localeCompare(right);
        }
    );
    return await Promise.all(unique.map(async function readImplementation(path) {
        return readCompilerFile(async function () {
            signal.throwIfAborted();
            return compilerFile(path, path === executable);
        });
    }));
}
async function resolutionTarget(path: string): Promise<string | null> {
    try {
        return await realpath(path);
    } catch (error: unknown) {
        if (error instanceof Error && [ 'ENOENT', 'ENOTDIR' ].includes(String(Reflect.get(error, 'code')))) {
            return null;
        }
        throw error;
    }
}

async function observeResolution(
    require: ReturnType<typeof createRequire>,
    specifier: string,
    manifest: string
): Promise<readonly CompilerResolution[]> {
    const resolutions: CompilerResolution[] = [];
    const candidates = (require.resolve.paths(specifier) ?? []).map(function packageManifest(directory) {
        return join(directory, specifier, 'package.json');
    });
    for (const path of candidates) {
        const target = await resolutionTarget(path);
        resolutions.push({ path, target });
        if (target === manifest) {
            return resolutions;
        }
        if (target !== null) {
            throw new Error('Compiler resolution changed after loading; restart the execution host.');
        }
    }
    throw new Error('Cannot verify the resolved compiler package.');
}

async function installation(signal: AbortSignal): Promise<Installation> {
    signal.throwIfAborted();
    const manifestPath = await realpath(requireCompiler.resolve('typescript-compiler/package.json'));
    const { version } = manifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
    const root = dirname(manifestPath);
    const nativeSpecifier = `@typescript/typescript-${process.platform}-${process.arch}`;
    const compilerRequire = createRequire(manifestPath);
    const nativeManifest = await realpath(compilerRequire.resolve(`${nativeSpecifier}/package.json`));
    const resolutions = [
        ...await observeResolution(requireCompiler, compilerSpecifier, manifestPath),
        ...await observeResolution(compilerRequire, nativeSpecifier, nativeManifest)
    ];
    return {
        root,
        resolutions,
        packageUrl: pathToFileURL(`${root}/`).href,
        files: await compilerFiles(root, nativeManifest, signal),
        version
    };
}
function verifyLoadedImplementation(input: Installation): void {
    const loaded = loadedImplementations.get(input.packageUrl);
    if (loaded !== undefined && loaded !== JSON.stringify(input.files)) {
        throw new Error('Compiler implementation changed after loading; restart the execution host.');
    }
}
async function verifyCompilerResolution(
    compiler: InstalledCompilerEvidence,
    signal: AbortSignal
): Promise<void> {
    for (const entry of compiler.resolutions) {
        signal.throwIfAborted();
        if (await resolutionTarget(entry.path) !== entry.target) {
            throw new Error('Compiler resolution changed after preparation.');
        }
    }
}

async function verifyCompilerContents(compiler: InstalledCompilerEvidence, signal: AbortSignal): Promise<void> {
    await Promise.all(compiler.files.map(async function verify(file) {
        return readCompilerFile(async function verifyFingerprint() {
            signal.throwIfAborted();
            if (!await matchesCompilerFingerprint(file)) {
                throw new Error('Compiler implementation changed after preparation.');
            }
        });
    }));
}
export async function verifyInstalledCompiler(compiler: InstalledCompilerEvidence, signal: AbortSignal): Promise<void> {
    const results = await Promise.allSettled([
        verifyCompilerResolution(compiler, signal),
        verifyCompilerContents(compiler, signal)
    ]);
    for (const result of results) {
        if (result.status === 'rejected') {
            throw result.reason;
        }
    }
}

function installationEvidence(input: Installation): InstalledCompilerEvidence {
    return {
        version: input.version,
        packageUrl: input.packageUrl,
        files: input.files,
        resolutions: input.resolutions
    };
}

async function loadCompiler(input: Installation): Promise<InstalledCompiler> {
    const native = nativeSchema.parse(await import('typescript-compiler/async'));
    const ast = syntaxSchema.parse(await import('typescript-compiler/ast'));
    const syntax = {
        ...ast,
        SymbolFlags: native.SymbolFlags,
        TypeFlags: native.TypeFlags,
        DiagnosticCategory: native.DiagnosticCategory,
        ModuleKind: native.ModuleKind,
        ModuleResolutionKind: native.ModuleResolutionKind,
        isTypeAssertionExpression: ast.isTypeAssertion,
        isStringLiteralLike: ast.isStringLiteralLikeNode,
        isFunctionLike: ast.isFunctionLikeDeclaration
    };
    return { ...installationEvidence(input), syntax, native };
}

export async function resolveCompilerEvidence(
    signal: AbortSignal
): Promise<InstalledCompilerEvidence> {
    const input = await installation(signal);
    verifyLoadedImplementation(input);
    return installationEvidence(input);
}
export async function resolveInstalledCompiler(
    signal: AbortSignal
): Promise<InstalledCompiler> {
    const input = await installation(signal);
    verifyLoadedImplementation(input);
    const compiler = await loadCompiler(input);
    await verifyInstalledCompiler(compiler, signal);
    loadedImplementations.set(input.packageUrl, JSON.stringify(input.files));
    return compiler;
}
