import {
    SyntaxKind as NativeKind,
    getShebang,
    forEachLeadingCommentRange,
    forEachTrailingCommentRange,
    isExternalModule,
    NodeFlags as NativeNodeFlags
} from '@typescript/native/ast';
import {
    findAncestor,
    isFunctionLike as isNativeFunctionLike,
    isOptionalChain as isNativeOptionalChain,
    isTypeNode as isNativeTypeNode
} from '@typescript/native/ast/is';
import { createIdentifier } from '@typescript/native/ast/factory';
import { textToKeywordObj, isIdentifierPart, isIdentifierStart, tokenToString } from '@typescript/native/ast/scanner';

export function createTypeScriptEstreeCompatibility(metadata) {
    const { SyntaxKind, NodeFlags } = metadata;
    const binaryRadix = 2;
    function toNativeKind(kind) {
        return NativeKind[SyntaxKind[kind]];
    }
    const translateKind = function (kind) {
        return SyntaxKind[NativeKind[kind]];
    };
    const nodePredicates = Object.fromEntries(
        Object
            .keys(SyntaxKind)
            .filter(function (kind) {
                return /^[A-Z]/u.test(kind);
            })
            .map(
                function (kind) {
                    return [ `is${kind}`, function (node) {
                        return node?.kind === SyntaxKind[kind];
                    } ];
                }
            )
    );

    const compilerSurface = {
        ...metadata,
        ...nodePredicates,
        sys: { useCaseSensitiveFileNames: true },
        stripQuotes(text) {
            return /^["']/u.test(text) ? text.slice(1, -1) : text;
        },
        getModifiers(node) {
            return node.modifiers?.filter(function (modifier) {
                return modifier.kind !== SyntaxKind.Decorator;
            });
        },
        getDecorators(node) {
            return node.modifiers?.filter(function (modifier) {
                return modifier.kind === SyntaxKind.Decorator;
            });
        },
        tokenToString(kind) {
            return tokenToString(toNativeKind(kind));
        },
        identifierToKeywordKind(node) {
            return translateKind(textToKeywordObj[node.escapedText ?? node.text]);
        },
        escapeLeadingUnderscores(text) {
            return text.startsWith('__') ? `_${text}` : text;
        },
        isToken(node) {
            return compilerSurface.isTokenKind(node.kind);
        },
        isTokenKind(kind) {
            return kind >= SyntaxKind.FirstToken && kind <= SyntaxKind.LastToken;
        },
        factory: { createIdentifier },
        findAncestor,
        isFunctionLike(node) {
            return node !== undefined && isNativeFunctionLike({ kind: toNativeKind(node.kind) });
        },
        isOptionalChain(node) {
            const optional = Math.floor(node.flags / NodeFlags.OptionalChain) % binaryRadix !== 0;
            return isNativeOptionalChain({
                kind: toNativeKind(node.kind),
                flags: optional ? NativeNodeFlags.OptionalChain : 0
            });
        },
        isTypeNode(node) {
            return isNativeTypeNode({ kind: toNativeKind(node.kind) });
        },
        getShebang,
        isExternalModule,
        isIdentifierPart,
        isIdentifierStart,
        forEachChild(node, visit) {
            return node?.forEachChild(visit);
        },
        forEachLeadingCommentRange(text, pos, visit) {
            return forEachLeadingCommentRange(
                text,
                pos,
                function (start, end, kind, newline) {
                    return visit(start, end, translateKind(kind), newline);
                }
            );
        },
        forEachTrailingCommentRange(text, pos, visit) {
            return forEachTrailingCommentRange(
                text,
                pos,
                function (start, end, kind, newline) {
                    return visit(start, end, translateKind(kind), newline);
                }
            );
        },
        isClassLike(node) {
            return node?.kind === SyntaxKind.ClassDeclaration || node?.kind === SyntaxKind.ClassExpression;
        },
        canHaveModifiers() {
            return true;
        },
        canHaveDecorators() {
            return true;
        }
    };

    return compilerSurface;
}
