import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { isGlobalIdentifier, readLocalOperand } from './semantic-assertion-operand.ts';

export function isPatternOperand(
    source: Readonly<TSESLint.SourceCode>,
    expression: Readonly<Tree.Expression>
): boolean {
    const value = readLocalOperand(source, expression);
    if (value.type === NodeType.NewExpression || value.type === NodeType.CallExpression) {
        return isGlobalIdentifier(source, value.callee, 'RegExp');
    }
    return value.type === NodeType.Literal && Object.hasOwn(value, 'regex');
}
