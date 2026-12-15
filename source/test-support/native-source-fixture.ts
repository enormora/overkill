import type {
    Node as AstNode,
    Declaration,
    SourceFile,
    Statement,
    ArrowFunction,
    Expression,
    CallExpression,
    PropertyAccessExpression,
    LineAndCharacter,
    PropertyAssignment,
    VariableStatement
} from 'typescript-compiler/ast';
import {
    DiagnosticCategory,
    ModuleKind,
    ModuleResolutionKind,
    SymbolFlags,
    TypeFlags
} from 'typescript-compiler/async';
import { CaseSensitivity, toRootedFilePath, pathKey } from 'typescript-compiler/path';
import {
    createSourceAnalysis,
    isSourceNode,
    type SourceAnalysis,
    type SourceSymbol,
    type SourceSignature,
    type SourceChecker
} from '../packages/type-test/source-analysis-port.ts';

const syntax = await import('typescript-compiler/ast');

const compilerSyntax = {
    ...syntax,
    DiagnosticCategory,
    ModuleKind,
    ModuleResolutionKind,
    SymbolFlags,
    TypeFlags,
    isTypeAssertionExpression: syntax.isTypeAssertion,
    isStringLiteralLike: syntax.isStringLiteralLikeNode,
    isFunctionLike: syntax.isFunctionLikeDeclaration
};
export function rejectUnsupportedSite(_node: AstNode, error: Error): never {
    throw error;
}

export function sourceTree<Node extends AstNode>(node: Node): Node {
    node.forEachChild(function attach(child) {
        Reflect.set(child, 'parent', node);
        sourceTree(child);
    });
    return node;
}
export function sourceSymbol(name: string, declarations: readonly Declaration[]): SourceSymbol {
    return {
        name,
        flags: SymbolFlags.Function,
        declarations: declarations.map(function handle(declaration) {
            return {
                async resolve() {
                    return declaration;
                }
            };
        })
    };
}
export type SourceFixture = {
    readonly analysis: SourceAnalysis;
    readonly bindCanonicalPath: (from: string, to: string) => void;
    readonly bindSymbol: (node: AstNode, symbol: SourceSymbol) => void;
    readonly forgetSymbol: (node: AstNode) => void;
    readonly addRelationExport: (symbol: SourceSymbol) => void;
    readonly bindName: (name: string, symbol: SourceSymbol) => void;
    readonly addFile: (file: SourceFile) => void;
    readonly bindAlias: (alias: SourceSymbol, target: SourceSymbol) => void;
    readonly bindSignature: (node: AstNode, signature: SourceSignature) => void;
};
type SourceResponses = {
    readonly symbols: ReadonlyMap<AstNode, SourceSymbol>;
    readonly names: ReadonlyMap<string, SourceSymbol>;
    readonly files: ReadonlyMap<string, SourceFile>;
    readonly aliases: ReadonlyMap<SourceSymbol, SourceSymbol>;
    readonly signatures: ReadonlyMap<AstNode, SourceSignature>;
};
function sourceChecker(
    responses: SourceResponses
): SourceChecker<SourceSymbol> & {
    readonly getAliasedSymbol: (symbol: SourceSymbol) => Promise<SourceSymbol | undefined>;
} {
    function lookup(node: AstNode): SourceSymbol | undefined {
        return responses.symbols.get(node) ?? (syntax.isIdentifier(node) ? responses.names.get(node.text) : undefined);
    }
    function getSymbolAtLocation(node: AstNode): Promise<SourceSymbol | undefined>;
    function getSymbolAtLocation(nodes: readonly AstNode[]): Promise<(SourceSymbol | undefined)[]>;
    async function getSymbolAtLocation(
        input: AstNode | readonly AstNode[]
    ): Promise<(SourceSymbol | undefined)[] | SourceSymbol | undefined> {
        return isSourceNode(input) ? lookup(input) : input.map(lookup);
    }
    return {
        getSymbolAtLocation,
        async getAliasedSymbol(symbol) {
            return responses.aliases.get(symbol);
        },
        async getShorthandAssignmentValueSymbol(node) {
            return lookup(node.name);
        },
        async getResolvedSignature(node) {
            return responses.signatures.get(node) ?? { declaration: undefined };
        },
        async staticString() {
            return null;
        }
    };
}
export function sourceFixture(): SourceFixture {
    const canonical = new Map<string, string>();
    const symbols = new Map<AstNode, SourceSymbol>();
    const names = new Map<string, SourceSymbol>();
    const files = new Map<string, SourceFile>();
    const aliases = new Map<SourceSymbol, SourceSymbol>();
    const signatures = new Map<AstNode, SourceSignature>();
    const relationExports: SourceSymbol[] = [];
    const responses: SourceResponses = { symbols, names, files, aliases, signatures };
    return {
        bindCanonicalPath(from, to) {
            canonical.set(from, to);
        },
        bindSymbol(node, symbol) {
            symbols.set(node, symbol);
        },
        forgetSymbol(node) {
            symbols.delete(node);
        },
        addRelationExport(symbol) {
            relationExports.push(symbol);
        },
        bindName(name, symbol) {
            names.set(name, symbol);
        },
        addFile(file) {
            files.set(file.fileName, file);
        },
        bindAlias(alias, target) {
            aliases.set(alias, target);
        },
        bindSignature(node, signature) {
            signatures.set(node, signature);
        },
        analysis: createSourceAnalysis({
            projectConfigPath: '/project/tsconfig.json',
            async getRelationModuleExports() {
                return relationExports;
            },
            realpath(path) {
                return canonical.get(path) ?? path;
            },
            compiler: compilerSyntax,
            program: {
                async getSourceFileNames() {
                    return Array.from(files.keys());
                },
                async getSourceFile(path) {
                    return files.get(path);
                }
            },
            checker: sourceChecker(responses)
        })
    };
}
export function sourceBody(statements: readonly Statement[]): ArrowFunction {
    const tree = syntax.factory.createArrowFunction(
        undefined,
        undefined,
        [ syntax.factory.createParameterDeclaration(
            undefined,
            undefined,
            syntax.factory.createIdentifier('scope')
        ) ],
        undefined,
        syntax.factory.createToken(syntax.SyntaxKind.EqualsGreaterThanToken),
        syntax.factory.createBlock(statements)
    );
    return sourceTree(
        tree
    );
}
export function sourceCall(expression: Expression, args: readonly Expression[]): CallExpression {
    return syntax.factory.createCallExpression(expression, undefined, undefined, args, syntax.NodeFlags.None);
}
export function sourceMember(expression: Expression, name: string): PropertyAccessExpression {
    return syntax.factory.createPropertyAccessExpression(
        expression,
        undefined,
        syntax.factory.createIdentifier(name),
        syntax.NodeFlags.None
    );
}

export const sourceFixtureText = 'fixture';
export function sourceFile(statements: readonly Statement[], fileName: string): SourceFile {
    const path = toRootedFilePath(fileName, undefined);
    const file = sourceTree(
        syntax.factory.createSourceFile(
            statements,
            syntax.factory.createToken(syntax.SyntaxKind.EndOfFile),
            sourceFixtureText,
            path,
            pathKey(path, CaseSensitivity.Sensitive)
        )
    );
    Reflect.set(file, 'getPositionOfLineAndCharacter', function position(line: number, character: number): number {
        if (line !== 0) {
            throw new Error('Expected a single-line source fixture.');
        }
        return character;
    });
    Reflect.set(file, 'getLineAndCharacterOfPosition', function coordinates(position: number): LineAndCharacter {
        return { line: 0, character: position };
    });
    return file;
}

export function sourceProperty(name: string, value: Expression): PropertyAssignment {
    return syntax.factory.createPropertyAssignment(
        undefined,
        syntax.factory.createIdentifier(name),
        undefined,
        syntax.factory.createKeywordTypeNode(syntax.SyntaxKind.UnknownKeyword),
        value
    );
}

export function sourceConstant(
    name: string,
    initializer: Expression,
    exported: boolean
): VariableStatement {
    const declaration = syntax.factory.createVariableDeclaration(
        syntax.factory.createIdentifier(name),
        undefined,
        undefined,
        initializer
    );
    const list = syntax.factory.createVariableDeclarationList([ declaration ], syntax.NodeFlags.Const);
    Reflect.set(list, 'getFirstToken', function keyword() {
        return syntax.factory.createToken(syntax.SyntaxKind.ConstKeyword);
    });
    return syntax.factory.createVariableStatement(
        exported ? [ syntax.factory.createToken(syntax.SyntaxKind.ExportKeyword) ] : undefined,
        list
    );
}
