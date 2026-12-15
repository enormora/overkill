import type { Symbol as compilerApiSymbol, Program, Checker } from 'typescript-compiler/async';
import type { Declaration, Node, ShorthandPropertyAssignment, SourceFile } from 'typescript-compiler/ast';
import type { CompilerSyntax } from './installed-compiler.ts';

export type SourceDeclaration = { readonly resolve: () => Promise<Declaration | undefined>; };
export type SourceSymbol = {
    readonly name: string;
    readonly flags: compilerApiSymbol['flags'];
    readonly declarations: readonly SourceDeclaration[];
};
export type AnalyzedSymbol = SourceSymbol & { readonly alias: () => Promise<AnalyzedSymbol | undefined>; };
export type SourceSignature = { readonly declaration: SourceDeclaration | undefined; };
type SymbolLookup<Symbol extends SourceSymbol> = {
    (node: Node): Promise<Symbol | undefined>;
    (nodes: readonly Node[]): Promise<readonly (Symbol | undefined)[]>;
};
export type SourceChecker<Symbol extends SourceSymbol> = {
    readonly getSymbolAtLocation: SymbolLookup<Symbol>;
    readonly getShorthandAssignmentValueSymbol: (
        node: ShorthandPropertyAssignment
    ) => Promise<Symbol | undefined>;
    readonly getResolvedSignature: (node: Node) => Promise<SourceSignature>;
    readonly staticString: (node: Node) => Promise<string | null>;
};
export type SourceAnalysis = {
    readonly projectConfigPath: string;
    readonly getRelationModuleExports: () => Promise<readonly AnalyzedSymbol[]>;
    readonly realpath: (path: string) => string;
    readonly compiler: CompilerSyntax;
    readonly checker: SourceChecker<AnalyzedSymbol>;
    readonly program: {
        readonly getSourceFile: (path: string) => Promise<SourceFile | undefined>;
        readonly getSourceFileNames: () => Promise<readonly string[]>;
    };
};
type SourceInput<Symbol extends SourceSymbol> = {
    readonly projectConfigPath: string;
    readonly getRelationModuleExports: () => Promise<readonly Symbol[]>;
    readonly realpath: (path: string) => string;
    readonly compiler: CompilerSyntax;
    readonly checker: SourceChecker<Symbol> & {
        readonly getAliasedSymbol: (symbol: Symbol) => Promise<Symbol | undefined>;
    };
    readonly program: SourceAnalysis['program'];
};
const programSymbolIdentities = new WeakMap<SourceAnalysis['program'], WeakMap<SourceSymbol, AnalyzedSymbol>>();
function symbolIdentities(program: SourceAnalysis['program']): WeakMap<SourceSymbol, AnalyzedSymbol> {
    const existing = programSymbolIdentities.get(program);
    if (existing !== undefined) {
        return existing;
    }
    const symbols = new WeakMap<SourceSymbol, AnalyzedSymbol>();
    programSymbolIdentities.set(program, symbols);
    return symbols;
}
export function isSourceNode(input: Node | readonly Node[]): input is Node {
    return !Array.isArray(input);
}

export function createSourceAnalysis<Symbol extends SourceSymbol>(input: SourceInput<Symbol>): SourceAnalysis {
    const symbols = symbolIdentities(input.program);
    function analyzed(symbol: Symbol | undefined): AnalyzedSymbol | undefined {
        if (symbol === undefined) {
            return undefined;
        }
        const existing = symbols.get(symbol);
        if (existing !== undefined) {
            return existing;
        }
        const result: AnalyzedSymbol = {
            name: symbol.name,
            flags: symbol.flags,
            declarations: symbol.declarations,
            async alias() {
                return analyzed(await input.checker.getAliasedSymbol(symbol));
            }
        };
        symbols.set(symbol, result);
        return result;
    }
    function getSymbolAtLocation(node: Node): Promise<AnalyzedSymbol | undefined>;
    function getSymbolAtLocation(nodes: readonly Node[]): Promise<readonly (AnalyzedSymbol | undefined)[]>;
    async function getSymbolAtLocation(
        inputNode: Node | readonly Node[]
    ): Promise<AnalyzedSymbol | readonly (AnalyzedSymbol | undefined)[] | undefined> {
        if (isSourceNode(inputNode)) {
            return analyzed(await input.checker.getSymbolAtLocation(inputNode));
        }
        const resolved = await input.checker.getSymbolAtLocation(inputNode);
        return resolved.map(analyzed);
    }
    let relationExports: Promise<readonly AnalyzedSymbol[]> | null = null;
    async function readRelationExports(): Promise<readonly AnalyzedSymbol[]> {
        const exports = await input.getRelationModuleExports();
        return exports.map(analyzed).filter(function available(symbol) {
            return symbol !== undefined;
        });
    }
    return {
        ...input,
        async getRelationModuleExports() {
            relationExports = relationExports ?? readRelationExports();
            return await relationExports;
        },
        checker: {
            ...input.checker,
            getSymbolAtLocation,
            async getShorthandAssignmentValueSymbol(node) {
                return analyzed(await input.checker.getShorthandAssignmentValueSymbol(node));
            },
            getResolvedSignature: input.checker.getResolvedSignature.bind(input.checker),
            staticString: input.checker.staticString.bind(input.checker)
        }
    };
}

export type TypeAnalysis = {
    readonly signal: AbortSignal;
    readonly program: Pick<Program, 'isSourceFileDefaultLibrary'>;
    readonly compiler: CompilerSyntax;
    readonly checker: {
        readonly getAliasedSymbol: Checker['getAliasedSymbol'];
        readonly getSymbolAtLocation: Checker['getSymbolAtLocation'];
        readonly getParameterType: Checker['getParameterType'];
        readonly getReturnTypeOfSignature: Checker['getReturnTypeOfSignature'];
        readonly getTypeAtLocation: Checker['getTypeAtLocation'];
        readonly getTypeFromTypeNode: Checker['getTypeFromTypeNode'];
        readonly getTypeArguments: Checker['getTypeArguments'];
        readonly getTypeOfSymbol: Checker['getTypeOfSymbol'];
        readonly getTypePredicateOfSignature: Checker['getTypePredicateOfSignature'];
        readonly isReadonlySymbol: Checker['isReadonlySymbol'];
        readonly isTypeAssignableTo: Checker['isTypeAssignableTo'];
        readonly typeToString: Checker['typeToString'];
    };
};
