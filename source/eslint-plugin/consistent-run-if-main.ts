import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { authorResolver } from './authoring-contracts.ts';
import { bindingAnalysis } from './binding-analysis.ts';

type Policy = 'always' | 'never';
type Diagnostic = 'missingRunIfMain' | 'unexpectedRunIfMain';
type Call = Readonly<Tree.CallExpression>;

function isImportMeta(node: Readonly<Tree.Node> | undefined): boolean {
    return node?.type === NodeType.MetaProperty && node.meta.name === 'import' && node.property.name === 'meta';
}

function isMainGuard(node: Readonly<Tree.Node>): boolean {
    return node.type === NodeType.MemberExpression && !node.computed &&
        node.property.type === NodeType.Identifier && node.property.name === 'main' && isImportMeta(node.object);
}

function isEntryStatement(statement: Readonly<Tree.ExpressionStatement>): boolean {
    const owner = statement.parent;
    if (owner.type === NodeType.Program) {
        return true;
    }
    const consequent = owner.type === NodeType.BlockStatement ? owner : statement;
    const guard = consequent.parent;
    return guard.type === NodeType.IfStatement && guard.consequent === consequent &&
        guard.parent.type === NodeType.Program && isMainGuard(guard.test);
}

function bootstrapStatement(call: Call): Readonly<Tree.Node> {
    const { parent } = call;
    if (parent.type === NodeType.AwaitExpression) {
        return parent.parent;
    }
    return parent.type === NodeType.UnaryExpression && parent.operator === 'void' ? parent.parent : parent;
}

function isModuleBootstrap(call: Call): boolean {
    const [ meta, node ] = call.arguments;
    const statement = bootstrapStatement(call);
    return node !== undefined && node.type !== NodeType.SpreadElement && isImportMeta(meta) &&
        statement.type === NodeType.ExpressionStatement && isEntryStatement(statement);
}

export const consistentRunIfMain: TSESLint.RuleModule<Diagnostic, readonly [Policy]> = {
    meta: {
        type: 'problem',
        schema: {
            type: 'array',
            items: [ { type: 'string', enum: [ 'always', 'never' ] } ],
            minItems: 1,
            maxItems: 1
        },
        messages: {
            missingRunIfMain: 'Add a module-level runIfMain(import.meta, testNode) call for direct execution.',
            unexpectedRunIfMain: "This entry's ESLint policy forbids runIfMain()."
        }
    },
    create(context) {
        const [ policy ] = context.options;
        const { sourceCode } = context;
        const calls: Call[] = [];
        return {
            ...bindingAnalysis(sourceCode, function enforcePolicy(analysis) {
                const authorOf = authorResolver(sourceCode, analysis);
                const invocations = calls.filter(function invokesRunIfMain(call) {
                    return authorOf(call) === 'runIfMain';
                });
                if (policy === 'always') {
                    if (!invocations.some(isModuleBootstrap)) {
                        context.report({ node: sourceCode.ast, messageId: 'missingRunIfMain' });
                    }
                    return;
                }
                for (const call of invocations) {
                    context.report({ node: call.callee, messageId: 'unexpectedRunIfMain' });
                }
            }, null),
            CallExpression(node) {
                calls.push(node);
            }
        };
    }
};
