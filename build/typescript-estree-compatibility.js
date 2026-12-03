import {
    SyntaxKind as NativeKind,
    getShebang,
    forEachLeadingCommentRange,
    forEachTrailingCommentRange,
    isExternalModule
} from '@typescript/native/ast';
import { createIdentifier } from '@typescript/native/ast/factory';
import { textToKeywordObj, isIdentifierPart, isIdentifierStart } from '@typescript/native/ast/scanner';

export function createTypeScriptEstreeCompatibility(metadata) {
    const { SyntaxKind } = metadata;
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
            return {
                [SyntaxKind.PlusToken]: '+',
                [SyntaxKind.MinusToken]: '-'
            }[kind];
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
