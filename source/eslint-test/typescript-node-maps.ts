import { SyntaxKind, type Node, type SourceFile } from '@typescript/native/ast';
import { visitorKeys } from '@typescript-eslint/visitor-keys';

import { isESLintSourceNode, type ESLintSourceNode } from './typescript-eslint-node.ts';
import { indexCompilerNodes, type CompilerNodeIndex } from './typescript-node-index.ts';
import { readCompilerKinds } from './typescript-node-kinds.ts';

export type CompilerNodeMaps = {
    readonly esTreeNodeToTSNodeMap: WeakMap<WeakKey, Node>;
    readonly tsNodeToESTreeNodeMap: WeakMap<Node, Pick<ESLintSourceNode, 'range' | 'type'>>;
};

type NodeLocation = {
    readonly estree: ESLintSourceNode;
    readonly parent: ESLintSourceNode | undefined;
    readonly compilerParent: Node | undefined;
    readonly property: string;
};

const unmappedTypes = new Set([ 'TSTypeAnnotation', 'TSTypeParameterDeclaration', 'JSXEmptyExpression' ]);
const inheritedTypes = new Set([ 'ClassBody', 'TSEnumBody', 'TSInterfaceBody', 'TSTypeParameterInstantiation' ]);
const methodContainers = new Set([ 'MethodDefinition', 'TSAbstractMethodDefinition', 'Property' ]);
const methodFunctions = new Set([ 'FunctionExpression', 'TSEmptyBodyFunctionExpression' ]);
const importTypeAliases = new Set([ 'options', 'exprName', 'key' ]);
const metaKeywords = new Set([ SyntaxKind.ImportKeyword, SyntaxKind.NewKeyword ]);
const exportDeclarationTypes = new Set([ 'ExportDefaultDeclaration', 'ExportNamedDeclaration' ]);
const bindingNames = new Set([ 'Identifier', 'ObjectPattern', 'ArrayPattern' ]);

function isCompilerNode(value: unknown): value is Node {
    return typeof value === 'object' && value !== null &&
        typeof Reflect.get(value, 'kind') === 'number' && typeof Reflect.get(value, 'getStart') === 'function';
}

function readCompilerField(node: Node | undefined, field: string): Node | undefined {
    const value: unknown = node === undefined ? undefined : Reflect.get(node, field);
    return isCompilerNode(value) ? value : undefined;
}

function readCompilerFields(node: Node | undefined, field: string): readonly Node[] {
    const value: unknown = node === undefined ? undefined : Reflect.get(node, field);
    return Array.isArray(value) ? value.filter(isCompilerNode) : [];
}

function findParameter(compilerParent: Node | undefined, start: number): Node | undefined {
    return readCompilerFields(compilerParent, 'parameters').find(function startsAtName(candidate) {
        return readCompilerField(candidate, 'name')?.getStart() === start;
    });
}

function matchBindingName(location: NodeLocation): Node | undefined {
    const { estree, compilerParent } = location;
    if (!bindingNames.has(estree.type) || !(isESLintSourceNode(estree.typeAnnotation) || estree.optional === true)) {
        return undefined;
    }
    const start = estree.range[0];
    const parentName = readCompilerField(compilerParent, 'name');
    if (parentName?.getStart() === start) {
        return parentName;
    }
    return readCompilerField(findParameter(compilerParent, start), 'name');
}

function matchDefaultParameter(location: NodeLocation): Node | undefined {
    const { estree, compilerParent, property } = location;
    if (estree.type !== 'AssignmentPattern') {
        return undefined;
    }
    const parameter = property === 'params' ? findParameter(compilerParent, estree.range[0]) : compilerParent;
    return parameter?.kind === SyntaxKind.Parameter && readCompilerField(parameter, 'initializer') !== undefined
        ? parameter
        : undefined;
}

function isNamespaceName(location: NodeLocation): boolean {
    return location.parent?.type === 'TSModuleDeclaration' || location.compilerParent?.kind === SyntaxKind.Identifier;
}

function matchNamespaceName(location: NodeLocation, index: CompilerNodeIndex): Node | undefined {
    const { estree } = location;
    if (!isNamespaceName(location)) {
        return undefined;
    }
    if (estree.type !== 'TSQualifiedName' || !isESLintSourceNode(estree.right)) {
        return undefined;
    }
    return index.getNodesAtRange(...estree.right.range).find(function isNamespaceIdentifier(candidate) {
        return candidate.kind === SyntaxKind.Identifier;
    });
}

function matchHeritageTypeArguments(location: NodeLocation): Node | undefined {
    const { estree, compilerParent, property } = location;
    if (estree.type !== 'TSTypeParameterInstantiation' || property !== 'superTypeArguments') {
        return undefined;
    }
    const heritage = readCompilerFields(compilerParent, 'heritageClauses').find(function isExtendsClause(clause) {
        return Reflect.get(clause, 'token') === SyntaxKind.ExtendsKeyword;
    });
    return readCompilerFields(heritage, 'types')[0];
}

function matchConstructorName(location: NodeLocation): Node | undefined {
    const { estree, compilerParent, property } = location;
    if (compilerParent?.kind !== SyntaxKind.Constructor || property !== 'key') {
        return undefined;
    }
    if (estree.type === 'Literal') {
        return compilerParent.getChildren().find(function startsAtConstructorName(candidate) {
            return candidate.kind === SyntaxKind.StringLiteral && candidate.getStart() === estree.range[0];
        });
    }
    return compilerParent;
}

function matchMethodNode(location: NodeLocation): Node | undefined {
    const { estree, parent, compilerParent, property } = location;
    if (property !== 'value' || !methodContainers.has(parent?.type ?? '')) {
        return undefined;
    }
    return methodFunctions.has(estree.type) ? compilerParent : undefined;
}

function matchSyntheticNode(location: NodeLocation): Node | undefined {
    const { estree, parent, compilerParent } = location;
    if (location.property === 'superTypeArguments') {
        return matchHeritageTypeArguments(location);
    }
    if (inheritedTypes.has(estree.type) || estree.type === 'TSNamedTupleMember' && parent?.type === 'TSRestType') {
        return compilerParent;
    }
    return matchMethodNode(location);
}

function matchImportAttribute(location: NodeLocation): Node | undefined {
    const { estree, compilerParent } = location;
    if (compilerParent?.kind !== SyntaxKind.ImportAttributes || estree.type !== 'Property') {
        return undefined;
    }
    const [ start, end ] = estree.range;
    return readCompilerFields(compilerParent, 'attributes').find(function coversAttribute(candidate) {
        return candidate.getStart() === start && candidate.end === end;
    });
}

function matchImportType(location: NodeLocation): Node | undefined {
    const { estree, compilerParent, property } = location;
    if (estree.type === 'ObjectExpression' && property === 'value') {
        return readCompilerField(compilerParent, 'attributes');
    }
    return estree.type === 'Property' || importTypeAliases.has(property) ? compilerParent : undefined;
}

function matchImportNode(location: NodeLocation): Node | undefined {
    const { estree, compilerParent } = location;
    if (compilerParent?.kind === SyntaxKind.ImportDeclaration && estree.type === 'ImportDefaultSpecifier') {
        return readCompilerField(compilerParent, 'importClause');
    }
    return compilerParent?.kind === SyntaxKind.ImportType
        ? matchImportType(location)
        : matchImportAttribute(location);
}

function matchExportedDeclaration(location: NodeLocation): Node | undefined {
    const { parent, compilerParent, property } = location;
    if (property !== 'declaration' || parent?.type.startsWith('Export') !== true) {
        return undefined;
    }
    return compilerParent?.kind === SyntaxKind.ExportAssignment ? undefined : compilerParent;
}

function matchDecoratedExport(location: NodeLocation, index: CompilerNodeIndex): Node | undefined {
    const { estree } = location;
    if (!exportDeclarationTypes.has(estree.type) || !isESLintSourceNode(estree.declaration)) {
        return undefined;
    }
    const { declaration } = estree;
    if (!Array.isArray(declaration.decorators) || declaration.decorators.length === 0) {
        return undefined;
    }
    return index.getNodesAtRange(...declaration.range).find(function isClassDeclaration(candidate) {
        return candidate.kind === SyntaxKind.ClassDeclaration;
    });
}

function matchMetaKeyword(location: NodeLocation, sourceFile: SourceFile): Node | undefined {
    const { compilerParent, property } = location;
    if (compilerParent?.kind !== SyntaxKind.MetaProperty || property !== 'meta') {
        return undefined;
    }
    const keyword = compilerParent.getFirstToken(sourceFile);
    return keyword !== undefined && metaKeywords.has(keyword.kind) ? keyword : undefined;
}

function chooseRangeCandidate(location: NodeLocation, candidates: readonly Node[]): Node | undefined {
    if (candidates.length <= 1) {
        return candidates[0];
    }
    const { estree, compilerParent, property } = location;
    if (estree.type === 'VariableDeclaration') {
        const wanted = property === 'left' || property === 'init'
            ? SyntaxKind.VariableDeclarationList
            : SyntaxKind.VariableStatement;
        return candidates.find(function (candidate) {
            return candidate.kind === wanted;
        });
    }
    const direct = candidates.filter(function (candidate) {
        return candidate.parent === compilerParent || candidate === compilerParent;
    });
    return direct.length === 1 ? direct[0] : undefined;
}

function matchExactRange(location: NodeLocation, index: CompilerNodeIndex): Node | undefined {
    const { estree } = location;
    const kinds = readCompilerKinds(estree.type);
    const candidates = index.getNodesAtRange(...estree.range).filter(function hasCompatibleKind(node) {
        return kinds.has(node.kind);
    });
    return chooseRangeCandidate(location, candidates);
}

function matchAnnotatedIdentifier(location: NodeLocation, index: CompilerNodeIndex): Node | undefined {
    const { estree } = location;
    if (estree.type !== 'Identifier' || !isESLintSourceNode(estree.typeAnnotation)) {
        return undefined;
    }
    const annotationStart = estree.typeAnnotation.range[0];
    const matches = index.getNodesAtStart(estree.range[0]).filter(function precedesAnnotation(candidate) {
        return candidate.kind === SyntaxKind.Identifier && candidate.end <= annotationStart;
    });
    return matches.length === 1 ? matches[0] : undefined;
}

const matchStructuralNode = [
    matchSyntheticNode,
    matchConstructorName,
    matchExportedDeclaration,
    matchBindingName,
    matchDefaultParameter
];

const matchBySourceRange = [
    matchNamespaceName,
    matchExactRange,
    matchAnnotatedIdentifier,
    matchDecoratedExport
];

function matchCompilerNode(location: NodeLocation, sourceFile: SourceFile, index: CompilerNodeIndex): Node | undefined {
    if (location.estree.type === 'Program') {
        return sourceFile;
    }
    if (unmappedTypes.has(location.estree.type)) {
        return undefined;
    }
    const structural = matchStructuralNode
        .values()
        .map(function (match) {
            return match(location);
        })
        .find(Boolean);
    const ranged = structural ?? matchBySourceRange
        .values()
        .map(function (match) {
            return match(location, index);
        })
        .find(Boolean);
    return ranged ?? matchMetaKeyword(location, sourceFile) ?? matchImportNode(location);
}

function readChildNodes(value: unknown): readonly ESLintSourceNode[] {
    const children: readonly unknown[] = Array.isArray(value) ? value : [ value ];
    return children.filter(isESLintSourceNode);
}

function isCanonicalAlias(location: NodeLocation): boolean {
    const parentType = location.parent?.type;
    return location.property === 'declaration' && parentType?.startsWith('Export') === true ||
        location.property === 'exported' && parentType === 'ExportSpecifier';
}

export function matchCompilerNodes(ast: ESLintSourceNode, sourceFile: SourceFile): CompilerNodeMaps {
    const index = indexCompilerNodes(sourceFile);
    const esTreeNodeToTSNodeMap = new WeakMap<WeakKey, Node>();
    const tsNodeToESTreeNodeMap = new WeakMap<Node, Pick<ESLintSourceNode, 'range' | 'type'>>();

    function registerNode(location: NodeLocation): void {
        const target = matchCompilerNode(location, sourceFile, index);
        if (target === undefined) {
            return;
        }
        esTreeNodeToTSNodeMap.set(location.estree, target);
        if (!tsNodeToESTreeNodeMap.has(target) || isCanonicalAlias(location)) {
            tsNodeToESTreeNodeMap.set(target, location.estree);
        }
    }

    function visitNode(estree: ESLintSourceNode, parent: ESLintSourceNode | undefined, property: string): void {
        const compilerParent = parent === undefined ? undefined : esTreeNodeToTSNodeMap.get(parent);
        registerNode({ estree, parent, compilerParent, property });
        const keys = visitorKeys[estree.type] ?? [];
        for (const key of keys) {
            const children = readChildNodes(estree[key]);
            for (const child of children) {
                visitNode(child, estree, key);
            }
        }
    }

    visitNode(ast, undefined, '');
    return { esTreeNodeToTSNodeMap, tsNodeToESTreeNodeMap };
}
