import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { isPatternOperand } from './pattern-operand.ts';
import { readLocalOperand } from './semantic-assertion-operand.ts';

type SourceCode = Readonly<TSESLint.SourceCode>;
type Expression = Readonly<Tree.Expression>;
type MatcherField = Readonly<Tree.Property> & { readonly value: Expression; };

function isMatcherField(property: Readonly<Tree.Property | Tree.SpreadElement>): property is MatcherField {
    return property.type === NodeType.Property && property.value.type !== NodeType.AssignmentPattern &&
        property.value.type !== NodeType.TSEmptyBodyFunctionExpression;
}

function readMatcherFields(source: SourceCode, matcher: Expression): readonly MatcherField[] {
    const value = readLocalOperand(source, matcher);
    return value.type === NodeType.ObjectExpression ? value.properties.filter(isMatcherField) : [];
}

export function findPatternMessages(source: SourceCode, matcher: Expression): readonly Expression[] {
    return readMatcherFields(source, matcher).flatMap(function findInField(field) {
        const name = ASTUtils.getPropertyName(field);
        const { value } = field;
        if (name === 'cause') {
            return findPatternMessages(source, value);
        }
        return name === 'message' && isPatternOperand(source, value) ? [ value ] : [];
    });
}
