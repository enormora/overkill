import { isExpression, isTypeNode } from '@typescript/native/ast/is';
import type { Node, SourceFile } from '@typescript/native/ast';
import type {
    Checker,
    CompilerOptions,
    Program,
    Signature,
    Symbol as TypeScriptSymbol,
    Type
} from '@typescript/native/sync';

import { isESLintSourceNode, requireESLintProgram } from './typescript-eslint-node.ts';
import { matchCompilerNodes, type CompilerNodeMaps } from './typescript-node-maps.ts';
import type { TypeScriptProjectFile } from './typescript-project.ts';

type TypeScriptProgram = {
    readonly getTypeChecker: () => Checker;
    readonly getCompilerOptions: () => CompilerOptions;
    readonly getSourceFile: (filePath: string) => SourceFile | undefined;
    readonly getSourceFileNames: () => readonly string[];
    readonly isSourceFileDefaultLibrary: (sourceFile: SourceFile) => boolean;
    readonly isSourceFileFromExternalLibrary: (sourceFile: SourceFile) => boolean;
};

type TypeInformation = {
    readonly compilerProgram: Program;
    readonly program: TypeScriptProgram;
    readonly getContextualType: (node: WeakKey) => Type | undefined;
    readonly getResolvedSignature: (node: WeakKey) => Signature | undefined;
    readonly getSymbolAtLocation: (node: WeakKey) => TypeScriptSymbol | undefined;
    readonly getTypeAtLocation: (node: WeakKey) => Type;
    readonly getTypeFromTypeNode: (node: WeakKey) => Type;
    readonly getTypeOfSymbolAtLocation: (symbol: TypeScriptSymbol, node: WeakKey) => Type;
};

export type TypeScriptRuleServices = CompilerNodeMaps & {
    readonly emitDecoratorMetadata: boolean;
    readonly experimentalDecorators: boolean;
    readonly isolatedDeclarations: boolean;
} & (TypeInformation | { readonly program: null; readonly compilerProgram: null; });

export function createTypeScriptServices(
    ast: unknown,
    file: TypeScriptProjectFile,
    shouldCheckTypes: boolean
): TypeScriptRuleServices {
    const { program, checker } = file.project;
    const maps = matchCompilerNodes(requireESLintProgram(ast), file.sourceFile);
    const compilerOptions = program.getCompilerOptions();

    function requireCompilerNode(node: WeakKey): Node {
        const compilerNode = maps.esTreeNodeToTSNodeMap.get(node);
        if (compilerNode === undefined) {
            const description = isESLintSourceNode(node)
                ? `${node.type} at ${node.range.join(':')}`
                : 'the supplied node';
            throw new TypeError(`The TypeScript project has no compiler node for ${description}.`);
        }
        return compilerNode;
    }

    const typeInformation = shouldCheckTypes
        ? {
            compilerProgram: program,
            program: {
                getTypeChecker() {
                    return checker;
                },
                getCompilerOptions() {
                    return compilerOptions;
                },
                getSourceFile(filePath: string) {
                    return program.getSourceFile(filePath);
                },
                getSourceFileNames() {
                    return program.getSourceFileNames();
                },
                isSourceFileDefaultLibrary(sourceFile: SourceFile) {
                    return program.isSourceFileDefaultLibrary(sourceFile);
                },
                isSourceFileFromExternalLibrary(sourceFile: SourceFile) {
                    return program.isSourceFileFromExternalLibrary(sourceFile);
                }
            },
            getContextualType(node: WeakKey) {
                const compilerNode = requireCompilerNode(node);
                return isExpression(compilerNode) ? checker.getContextualType(compilerNode) : undefined;
            },
            getResolvedSignature(node: WeakKey) {
                return checker.getResolvedSignature(requireCompilerNode(node));
            },
            getSymbolAtLocation(node: WeakKey) {
                return checker.getSymbolAtLocation(requireCompilerNode(node));
            },
            getTypeAtLocation(node: WeakKey) {
                return checker.getTypeAtLocation(requireCompilerNode(node));
            },
            getTypeFromTypeNode(node: WeakKey) {
                const compilerNode = requireCompilerNode(node);
                if (!isTypeNode(compilerNode)) {
                    throw new TypeError('Expected a TypeScript type node.');
                }
                return checker.getTypeFromTypeNode(compilerNode);
            },
            getTypeOfSymbolAtLocation(symbol: TypeScriptSymbol, node: WeakKey) {
                return checker.getTypeOfSymbolAtLocation(symbol, requireCompilerNode(node));
            }
        }
        : { program: null, compilerProgram: null };

    return {
        ...maps,
        ...typeInformation,
        emitDecoratorMetadata: compilerOptions.emitDecoratorMetadata === true,
        experimentalDecorators: compilerOptions.experimentalDecorators === true,
        isolatedDeclarations: compilerOptions.isolatedDeclarations === true
    };
}
